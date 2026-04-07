import { useEffect, useRef, useState } from "react";
import * as faceapi from "face-api.js";
import SignatureCanvas from "react-signature-canvas";
import Webcam from "react-webcam";
import { addRecipients, fetchDocuments, fetchSigningToken, getFileUrl, signDocument, uploadPdf } from "./api";

const webcamVideoConstraints = {
  width: 480,
  height: 270,
  facingMode: "user",
};

const createRecipientRow = (order = 1) => ({
  email: "",
  role: "signer",
  order,
});

const toDateTimeLocalValue = (value) => {
  const date = value ? new Date(value) : new Date();

  if (!value) {
    date.setDate(date.getDate() + 7);
  }

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const timezoneOffset = date.getTimezoneOffset() * 60 * 1000;
  return new Date(date.getTime() - timezoneOffset).toISOString().slice(0, 16);
};

const formatExpiryLabel = (value) => {
  if (!value) {
    return "No expiry set";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
};

function FaceVerifiedWebcam({
  onCapture,
  actionLabel = "Capture & Sign",
  actionInProgress = false,
  successText = "Face detected. Ready to capture.",
  onError,
  capturedImage = "",
}) {
  const webcamRef = useRef(null);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [faceDetected, setFaceDetected] = useState(false);
  const [loadingModels, setLoadingModels] = useState(true);
  const [localError, setLocalError] = useState("");

  useEffect(() => {
    let cancelled = false;

    const loadModels = async () => {
      try {
        setLoadingModels(true);
        setLocalError("");
        await faceapi.nets.tinyFaceDetector.loadFromUri("/models");

        if (!cancelled) {
          setModelsLoaded(true);
        }
      } catch {
        if (!cancelled) {
          const message = "Failed to load face detection models from public/models.";
          setLocalError(message);
          onError?.(message);
        }
      } finally {
        if (!cancelled) {
          setLoadingModels(false);
        }
      }
    };

    loadModels();

    return () => {
      cancelled = true;
    };
  }, [onError]);

  useEffect(() => {
    if (!modelsLoaded) {
      return undefined;
    }

    let cancelled = false;

    const detectFace = async () => {
      const video = webcamRef.current?.video;

      if (!video || video.readyState !== 4) {
        if (!cancelled) {
          setFaceDetected(false);
        }
        return;
      }

      try {
        const detection = await faceapi.detectSingleFace(
          video,
          new faceapi.TinyFaceDetectorOptions({
            inputSize: 224,
            scoreThreshold: 0.5,
          })
        );

        if (!cancelled) {
          setFaceDetected(Boolean(detection));
        }
      } catch {
        if (!cancelled) {
          setFaceDetected(false);
        }
      }
    };

    detectFace();
    const intervalId = window.setInterval(detectFace, 700);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [modelsLoaded]);

  const handleCapture = async () => {
    const screenshot = webcamRef.current?.getScreenshot({ width: 480, height: 270 });

    if (!screenshot) {
      const message = "Allow webcam access and try again.";
      setLocalError(message);
      onError?.(message);
      return;
    }

    setLocalError("");
    await onCapture(screenshot);
  };

  const webcamStatus = localError
    ? localError
    : loadingModels
      ? "Loading face detection models..."
      : faceDetected
        ? successText
        : "No human detected";

  return (
    <>
      <div className="webcam-frame">
        <Webcam
          ref={webcamRef}
          audio={false}
          mirrored
          screenshotFormat="image/jpeg"
          screenshotQuality={0.7}
          videoConstraints={webcamVideoConstraints}
          className="webcam-feed"
        />
      </div>

      <p className={`webcam-status${faceDetected ? " ready" : ""}${localError ? " error" : ""}`}>
        {webcamStatus}
      </p>

      <div className="button-row">
        <button type="button" onClick={handleCapture} disabled={!modelsLoaded || !faceDetected || actionInProgress}>
          {actionInProgress ? "Processing..." : actionLabel}
        </button>
      </div>

      <textarea
        className="base64-output"
        readOnly
        value={capturedImage}
        placeholder="Captured webcam base64 output will appear here."
      />
    </>
  );
}

function DashboardPage() {
  const signatureRef = useRef(null);

  const [documents, setDocuments] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [emailSubject, setEmailSubject] = useState("Please sign this document");
  const [emailMessage, setEmailMessage] = useState("Please review and sign the document using the secure link below.");
  const [signingExpiresAt, setSigningExpiresAt] = useState(() => toDateTimeLocalValue());
  const [recipientRows, setRecipientRows] = useState([createRecipientRow(1)]);
  const [uploading, setUploading] = useState(false);
  const [signing, setSigning] = useState(false);
  const [sendingInvites, setSendingInvites] = useState(false);
  const [loadingDocuments, setLoadingDocuments] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [signatureImage, setSignatureImage] = useState("");
  const [webcamImage, setWebcamImage] = useState("");

  const syncRecipientRows = (documentId, docs) => {
    const activeDocument = docs.find((document) => String(document.id) === String(documentId));

    if (activeDocument?.recipients?.length) {
      setEmailSubject(activeDocument.subject || "Please sign this document");
      setEmailMessage(activeDocument.message || "Please review and sign the document using the secure link below.");
      setSigningExpiresAt(toDateTimeLocalValue(activeDocument.recipients[0]?.expiresAt));
      setRecipientRows(
        activeDocument.recipients.map((recipient, index) => ({
          email: recipient.email,
          role: recipient.role,
          order: recipient.order || index + 1,
        }))
      );
      return;
    }

    setSigningExpiresAt(toDateTimeLocalValue());
    setRecipientRows([createRecipientRow(1)]);
  };

  const loadDocuments = async () => {
    try {
      setLoadingDocuments(true);
      const data = await fetchDocuments();
      setDocuments(data);

      const currentDocumentId =
        data.length > 0 && data.some((document) => String(document.id) === selectedDocumentId)
          ? selectedDocumentId
          : data[0]
            ? String(data[0].id)
            : "";

      setSelectedDocumentId(currentDocumentId);

      if (currentDocumentId) {
        syncRecipientRows(currentDocumentId, data);
      }
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setLoadingDocuments(false);
    }
  };

  useEffect(() => {
    loadDocuments();
  }, []);

  const handleDocumentSelect = (documentId) => {
    setSelectedDocumentId(String(documentId));
    syncRecipientRows(documentId, documents);
    setErrorMessage("");
    setSuccessMessage("");
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    setSelectedFile(file || null);
    setErrorMessage("");
    setSuccessMessage("");
  };

  const handleUpload = async (event) => {
    event.preventDefault();

    if (!selectedFile) {
      setErrorMessage("Choose a PDF file before uploading.");
      return;
    }

    try {
      setUploading(true);
      setErrorMessage("");
      setSuccessMessage("");

      const response = await uploadPdf(selectedFile);
      setSelectedFile(null);
      event.target.reset();
      await loadDocuments();
      handleDocumentSelect(response.document.id);
      setSuccessMessage(`Uploaded successfully. Document #${response.document.id} is ready for invites or signing.`);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setUploading(false);
    }
  };

  const updateRecipientRow = (index, field, value) => {
    setRecipientRows((currentRows) =>
      currentRows.map((row, rowIndex) =>
        rowIndex === index
          ? {
              ...row,
              [field]: field === "order" ? Number(value) || index + 1 : value,
            }
          : row
      )
    );
  };

  const addRecipientRow = () => {
    setRecipientRows((currentRows) => [...currentRows, createRecipientRow(currentRows.length + 1)]);
  };

  const removeRecipientRow = (index) => {
    setRecipientRows((currentRows) => {
      const nextRows = currentRows.filter((_, rowIndex) => rowIndex !== index);
      return nextRows.length ? nextRows.map((row, rowIndex) => ({ ...row, order: rowIndex + 1 })) : [createRecipientRow(1)];
    });
  };

  const handleSendInvites = async () => {
    if (!selectedDocumentId) {
      setErrorMessage("Select a document before adding recipients.");
      return;
    }

    const validRecipients = recipientRows
      .map((recipient, index) => ({
        email: recipient.email.trim(),
        role: recipient.role.trim() || "signer",
        order: recipient.order || index + 1,
      }))
      .filter((recipient) => recipient.email);

    if (!emailSubject.trim() || !emailMessage.trim()) {
      setErrorMessage("Subject and message are required before sending invites.");
      return;
    }

    if (!signingExpiresAt) {
      setErrorMessage("Choose when the invite should expire.");
      return;
    }

    if (!validRecipients.length) {
      setErrorMessage("Add at least one recipient email before sending invites.");
      return;
    }

    try {
      setSendingInvites(true);
      setErrorMessage("");
      setSuccessMessage("");

      const response = await addRecipients({
        documentId: Number(selectedDocumentId),
        subject: emailSubject.trim(),
        message: emailMessage.trim(),
        recipients: validRecipients,
        expiresAt: new Date(signingExpiresAt).toISOString(),
      });

      setSuccessMessage(`Recipient invites sent successfully to ${response.recipients.length} recipient(s).`);
      await loadDocuments();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSendingInvites(false);
    }
  };

  const handleSaveSignature = () => {
    if (!signatureRef.current || signatureRef.current.isEmpty()) {
      setErrorMessage("Draw a signature before saving it.");
      return;
    }

    const trimmedCanvas = signatureRef.current.getTrimmedCanvas();
    setErrorMessage("");
    setSuccessMessage("Signature captured as base64.");
    setSignatureImage(trimmedCanvas.toDataURL("image/png"));
  };

  const handleClearSignature = () => {
    signatureRef.current?.clear();
    setSignatureImage("");
  };

  const handleSignDocument = async (documentId = selectedDocumentId, capturedWebcamImage = webcamImage) => {
    if (!documentId) {
      setErrorMessage("Select a document to sign.");
      return;
    }

    if (!recipientEmail.trim()) {
      setErrorMessage("Enter the recipient email before signing the document.");
      return;
    }

    if (!signatureImage) {
      setErrorMessage("Save a signature before signing the document.");
      return;
    }

    if (!capturedWebcamImage) {
      setErrorMessage("Capture a webcam image before signing the document.");
      return;
    }

    try {
      setSigning(true);
      setSelectedDocumentId(String(documentId));
      setErrorMessage("");
      setSuccessMessage("");

      const response = await signDocument({
        documentId: Number(documentId),
        signatureImage,
        webcamImage: capturedWebcamImage,
        email: recipientEmail.trim(),
      });

      setWebcamImage(capturedWebcamImage);
      setSuccessMessage(response.message || `Document #${response.document.id} signed and emailed to ${recipientEmail.trim()}. Hash: ${response.webcamHash}`);
      await loadDocuments();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSigning(false);
    }
  };

  return (
    <div className="app-shell">
      <main className="layout">
        <section className="hero">
          <p className="eyebrow">Vite + React</p>
          <h1>PDF Upload, Recipient Invites, and Signing</h1>
          <p className="hero-copy">
            Upload PDFs to the Express API, configure invite emails, send secure token links,
            and sign stored documents with signature plus webcam verification.
          </p>
        </section>

        <section className="status-row">
          {errorMessage ? <div className="alert error">{errorMessage}</div> : null}
          {successMessage ? <div className="alert success">{successMessage}</div> : null}
        </section>

        <section className="grid">
          <article className="panel">
            <div className="panel-header">
              <h2>Upload PDF</h2>
              <p>Choose a file, then click Upload PDF. After upload it will appear in the document list.</p>
            </div>

            <form className="upload-form" onSubmit={handleUpload}>
              <label className="file-picker">
                <span>Select file</span>
                <input type="file" accept="application/pdf,.pdf" onChange={handleFileChange} />
              </label>

              <div className="selection">
                {selectedFile ? selectedFile.name : "No PDF selected yet"}
              </div>

              <button type="submit" disabled={uploading}>
                {uploading ? "Uploading..." : "Upload PDF"}
              </button>
            </form>
          </article>

          <article className="panel">
            <div className="panel-header">
              <h2>Signature Pad</h2>
              <p>Export the signature as a base64 PNG.</p>
            </div>

            <div className="signature-stage">
              <SignatureCanvas ref={signatureRef} penColor="#102542" canvasProps={{ className: "signature-canvas" }} />
            </div>

            <div className="button-row">
              <button type="button" onClick={handleSaveSignature}>Save Signature</button>
              <button type="button" className="ghost" onClick={handleClearSignature}>Clear</button>
            </div>

            <textarea className="base64-output" readOnly value={signatureImage} placeholder="Signature base64 output will appear here." />
          </article>

          <article className="panel">
            <div className="panel-header">
              <h2>Webcam Capture</h2>
              <p>Face detection runs continuously. When a face is found, you can capture and sign.</p>
            </div>

            <FaceVerifiedWebcam
              capturedImage={webcamImage}
              actionInProgress={signing}
              onError={(message) => {
                setErrorMessage(message);
                setSuccessMessage("");
              }}
              onCapture={async (screenshot) => {
                setWebcamImage(screenshot);
                await handleSignDocument(selectedDocumentId, screenshot);
              }}
            />
          </article>

          <article className="panel recipients-panel">
            <div className="panel-header">
              <h2>Add Recipients</h2>
              <p>Set the email subject, message, recipient order, and shared expiration for the selected document.</p>
            </div>

            <label className="field-block">
              <span>Subject</span>
              <input className="text-input" value={emailSubject} onChange={(event) => setEmailSubject(event.target.value)} placeholder="Please sign this document" />
            </label>

            <label className="field-block">
              <span>Message</span>
              <textarea className="text-area" value={emailMessage} onChange={(event) => setEmailMessage(event.target.value)} placeholder="Please review and sign the document using the secure link below." />
            </label>

            <label className="field-block">
              <span>Expires At</span>
              <input className="text-input" type="datetime-local" value={signingExpiresAt} onChange={(event) => setSigningExpiresAt(event.target.value)} />
            </label>

            <div className="recipient-stack">
              {recipientRows.map((recipient, index) => (
                <div className="recipient-row" key={`${index}-${recipient.order}`}>
                  <input type="email" className="text-input recipient-email" placeholder="recipient@example.com" value={recipient.email} onChange={(event) => updateRecipientRow(index, "email", event.target.value)} />
                  <input type="text" className="text-input recipient-role" placeholder="role" value={recipient.role} onChange={(event) => updateRecipientRow(index, "role", event.target.value)} />
                  <input type="number" min="1" className="text-input recipient-order" value={recipient.order} onChange={(event) => updateRecipientRow(index, "order", event.target.value)} />
                  <button type="button" className="ghost small-button" onClick={() => removeRecipientRow(index)}>Remove</button>
                </div>
              ))}
            </div>

            <div className="button-row">
              <button type="button" className="ghost" onClick={addRecipientRow}>Add Recipient</button>
              <button type="button" onClick={handleSendInvites} disabled={sendingInvites || !selectedDocumentId}>
                {sendingInvites ? "Sending..." : "Save Recipients & Send Invites"}
              </button>
            </div>
          </article>

          <article className="panel">
            <div className="panel-header">
              <h2>Email Signed PDF</h2>
              <p>Use this if you want to sign from the dashboard and send the final PDF to one address.</p>
            </div>

            <div className="email-field">
              <input type="email" className="email-input" placeholder="example@domain.com" value={recipientEmail} onChange={(event) => setRecipientEmail(event.target.value)} />
            </div>
          </article>

          <article className="panel documents-panel">
            <div className="panel-header">
              <h2>Uploaded PDFs</h2>
              <p>Select a document, review existing recipients, or sign it directly.</p>
            </div>

            {loadingDocuments ? <p className="empty-state">Loading documents...</p> : null}
            {!loadingDocuments && documents.length === 0 ? <p className="empty-state">No PDFs uploaded yet.</p> : null}

            <div className="document-list">
              {documents.map((document) => (
                <label className="document-card selectable" key={document.id}>
                  <div className="document-meta">
                    <div>
                      <strong>Document #{document.id}</strong>
                      {document.subject ? <p className="subtle-copy">{document.subject}</p> : null}
                    </div>
                    <div className="status-stack">
                      {selectedDocumentId === String(document.id) ? <span className="badge current">Current</span> : null}
                      <span className={document.completed ? "badge completed" : document.signed ? "badge signed" : "badge pending"}>{document.completed ? "Completed" : document.signed ? "In Progress" : "Pending"}</span>
                    </div>
                  </div>

                  <div className="document-actions document-links">
                    <input type="radio" name="selectedDocument" checked={selectedDocumentId === String(document.id)} onChange={() => handleDocumentSelect(document.id)} />
                    <a href={getFileUrl(document.fileUrl)} target="_blank" rel="noreferrer">Original PDF</a>
                    {document.signedFileUrl ? <a href={getFileUrl(document.signedFileUrl)} target="_blank" rel="noreferrer">Signed PDF</a> : null}
                  </div>

                  {document.recipients?.length ? (
                    <div className="recipient-summary">
                      {document.recipients.map((recipient) => (
                        <div className="recipient-pill" key={recipient.id}>
                          <span>{recipient.email}</span>
                          <span>Order {recipient.order}</span>
                          <span>{recipient.status}</span>
                          <span>Expires {formatExpiryLabel(recipient.expiresAt)}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </label>
              ))}
            </div>
          </article>
        </section>
      </main>
    </div>
  );
}

function TokenSignPage({ token }) {
  const signatureRef = useRef(null);

  const [documentData, setDocumentData] = useState(null);
  const [recipient, setRecipient] = useState(null);
  const [signatureImage, setSignatureImage] = useState("");
  const [webcamImage, setWebcamImage] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        setErrorMessage("");
        const response = await fetchSigningToken(token);
        setDocumentData(response.document);
        setRecipient(response.recipient);
      } catch (error) {
        setErrorMessage(error.message);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [token]);

  const handleSaveSignature = () => {
    if (!signatureRef.current || signatureRef.current.isEmpty()) {
      setErrorMessage("Draw a signature before saving it.");
      return;
    }

    setErrorMessage("");
    setSignatureImage(signatureRef.current.getTrimmedCanvas().toDataURL("image/png"));
  };

  const handleSubmit = async (capturedWebcamImage = webcamImage) => {
    if (!signatureImage) {
      setErrorMessage("Save your signature before submitting.");
      return;
    }

    if (!capturedWebcamImage) {
      setErrorMessage("Capture a webcam image before submitting.");
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage("");
      setSuccessMessage("");

      const response = await signDocument({
        token,
        signatureImage,
        webcamImage: capturedWebcamImage,
      });

      setWebcamImage(capturedWebcamImage);
      setSuccessMessage(response.message || `Document signed successfully. Hash: ${response.webcamHash}`);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="app-shell token-shell">
      <main className="layout token-layout">
        <section className="hero">
          <p className="eyebrow">Secure Sign Link</p>
          <h1>Review and Sign</h1>
          <p className="hero-copy">
            Opened from a tokenized invite. Review the PDF, add your signature, capture your webcam verification, and submit.
          </p>
        </section>

        <section className="status-row">
          {errorMessage ? <div className="alert error">{errorMessage}</div> : null}
          {successMessage ? <div className="alert success">{successMessage}</div> : null}
        </section>

        {loading ? <p className="empty-state">Loading signing link...</p> : null}

        {!loading && documentData && recipient ? (
          <section className="grid token-grid">
            <article className="panel token-info-panel">
              <div className="panel-header">
                <h2>Invite Details</h2>
                <p>{recipient.email} â€¢ {recipient.role}</p>
              </div>

              <div className="token-doc-meta">
                <strong>Document #{documentData.id}</strong>
                <p>Signing order: {recipient.order}</p>
                <p>Expires: {formatExpiryLabel(recipient.expiresAt)}</p>
                {documentData.subject ? <p>{documentData.subject}</p> : null}
                {documentData.message ? <p>{documentData.message}</p> : null}
              </div>

              <div className="pdf-preview">
                <iframe title="Document preview" src={getFileUrl(documentData.signedFileUrl || documentData.fileUrl)} className="pdf-frame" />
              </div>
            </article>

            <article className="panel">
              <div className="panel-header">
                <h2>Signature Pad</h2>
                <p>Draw your signature and save it before submitting.</p>
              </div>

              <div className="signature-stage">
                <SignatureCanvas ref={signatureRef} penColor="#102542" canvasProps={{ className: "signature-canvas" }} />
              </div>

              <div className="button-row">
                <button type="button" onClick={handleSaveSignature}>Save Signature</button>
                <button type="button" className="ghost" onClick={() => signatureRef.current?.clear()}>Clear</button>
              </div>

              <textarea className="base64-output" readOnly value={signatureImage} placeholder="Saved signature preview data will appear here." />
            </article>

            <article className="panel">
              <div className="panel-header">
                <h2>Webcam Verification</h2>
                <p>Keep your face visible in the webcam. The button activates only when a face is detected.</p>
              </div>

              <FaceVerifiedWebcam
                capturedImage={webcamImage}
                actionInProgress={submitting}
                onError={(message) => {
                  setErrorMessage(message);
                  setSuccessMessage("");
                }}
                onCapture={async (screenshot) => {
                  setWebcamImage(screenshot);
                  await handleSubmit(screenshot);
                }}
              />
            </article>
          </section>
        ) : null}
      </main>
    </div>
  );
}

function App() {
  const pathName = window.location.pathname;
  const signMatch = pathName.match(/^\/sign\/([^/]+)$/);

  if (signMatch) {
    return <TokenSignPage token={signMatch[1]} />;
  }

  return <DashboardPage />;
}

export default App;
