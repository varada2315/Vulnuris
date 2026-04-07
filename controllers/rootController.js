const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { PDFDocument, rgb, StandardFonts } = require("pdf-lib");
const prisma = require("../lib/prisma");
const { sendEmail } = require("../lib/emailService");

const uploadsDir = path.join(__dirname, "..", "uploads");
const FRONTEND_BASE_URL = process.env.FRONTEND_BASE_URL || "http://localhost:5173";
const DEFAULT_TEST_EMAIL = process.env.GMAIL_USER || "varadakumbhar2004@gmail.com";
const DEFAULT_EXPIRY_DAYS = 7;

const getDefaultExpiryDate = () => {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + DEFAULT_EXPIRY_DAYS);
  return expiresAt;
};

const parseExpiryDate = (expiresAt) => {
  if (!expiresAt) {
    return getDefaultExpiryDate();
  }

  const parsed = new Date(expiresAt);

  if (Number.isNaN(parsed.getTime())) {
    throw new Error("expiresAt must be a valid datetime");
  }

  if (parsed <= new Date()) {
    throw new Error("expiresAt must be in the future");
  }

  return parsed;
};

const isRecipientExpired = (recipient) => {
  if (!recipient?.expiresAt) {
    return false;
  }

  return new Date(recipient.expiresAt).getTime() <= Date.now();
};

const getSigningOrderBlocker = async (recipient) => {
  return prisma.recipient.findFirst({
    where: {
      documentId: recipient.documentId,
      order: { lt: recipient.order },
      status: { not: "signed" },
    },
    orderBy: {
      order: "asc",
    },
  });
};

const validateRecipientAccess = async (recipient) => {
  if (!recipient) {
    return { status: 404, error: "Invalid signing token" };
  }

  if (recipient.status === "signed") {
    return { status: 400, error: "This signing link has already been used" };
  }

  if (isRecipientExpired(recipient)) {
    return { status: 410, error: "This signing link has expired" };
  }

  const blockingRecipient = await getSigningOrderBlocker(recipient);

  if (blockingRecipient) {
    return {
      status: 409,
      error: `Signing is blocked until recipient order #${blockingRecipient.order} completes`,
    };
  }

  return null;
};

const getRootMessage = (req, res) => {
  res.send("API running on 8000");
};

const testEmail = async (req, res) => {
  try {
    const to = req.query.to || DEFAULT_TEST_EMAIL;
    const subject = "Test Email from Node.js Gmail Service";
    const text = "This is a test email sent successfully using nodemailer with Gmail SMTP.";

    await sendEmail(to, subject, text);

    return res.status(200).json({
      message: `Test email sent successfully to ${to}`,
    });
  } catch (error) {
    return res.status(500).json({
      error: error.message || "Failed to send test email",
    });
  }
};

const getDocuments = async (req, res) => {
  try {
    const documents = await prisma.document.findMany({
      include: {
        recipients: {
          orderBy: {
            order: "asc",
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return res.status(200).json(documents);
  } catch (error) {
    return res.status(500).json({
      error: "Failed to fetch documents",
    });
  }
};

const getSignByToken = async (req, res) => {
  try {
    const { token } = req.params;

    if (!token) {
      return res.status(400).json({ error: "Token is required" });
    }

    const recipient = await prisma.recipient.findFirst({
      where: { token },
      include: {
        document: true,
      },
    });

    const validationError = await validateRecipientAccess(recipient);

    if (validationError) {
      return res.status(validationError.status).json({ error: validationError.error });
    }

    return res.status(200).json({ document: recipient.document, recipient });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Failed to validate signing token" });
  }
};

const uploadDocument = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "PDF file is required" });
    }

    const fileUrl = `/uploads/${req.file.filename}`;

    const document = await prisma.document.create({ data: { fileUrl } });

    return res.status(201).json({
      message: "File uploaded successfully",
      fileUrl: document.fileUrl,
      document,
    });
  } catch (error) {
    return res.status(500).json({ error: "Failed to upload file" });
  }
};

const addRecipients = async (req, res) => {
  try {
    const { documentId, subject, message, recipients, expiresAt } = req.body;

    if (!documentId || !subject || !message || !Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({ error: "documentId, subject, message, and recipients array are required" });
    }

    const parsedDocumentId = Number(documentId);

    if (Number.isNaN(parsedDocumentId)) {
      return res.status(400).json({ error: "documentId must be a valid number" });
    }

    const document = await prisma.document.findUnique({ where: { id: parsedDocumentId } });

    if (!document) {
      return res.status(404).json({ error: "Document not found" });
    }

    const parsedExpiresAt = parseExpiryDate(expiresAt);

    const normalizedRecipients = recipients.map((recipient, index) => ({
      email: recipient?.email?.trim(),
      role: recipient?.role?.trim() || "signer",
      order: Number.isInteger(recipient?.order) ? recipient.order : index + 1,
      token: crypto.randomBytes(24).toString("hex"),
      expiresAt: parsedExpiresAt,
    }));

    const hasInvalidRecipient = normalizedRecipients.some(
      (recipient) =>
        !recipient.email ||
        !recipient.role ||
        Number.isNaN(recipient.order) ||
        recipient.order < 1
    );

    if (hasInvalidRecipient) {
      return res.status(400).json({ error: "Each recipient must include valid email, role, and order" });
    }

    await prisma.document.update({
      where: { id: parsedDocumentId },
      data: {
        subject,
        message,
        signed: false,
        completed: false,
      },
    });

    await prisma.recipient.deleteMany({ where: { documentId: parsedDocumentId } });

    const createdRecipients = [];

    for (const recipient of normalizedRecipients) {
      const createdRecipient = await prisma.recipient.create({
        data: {
          email: recipient.email,
          role: recipient.role,
          order: recipient.order,
          token: recipient.token,
          expiresAt: recipient.expiresAt,
          documentId: parsedDocumentId,
        },
      });

      createdRecipients.push(createdRecipient);

      const signingLink = `${FRONTEND_BASE_URL}/sign/${recipient.token}`;
      const emailText = `${message}\n\nSign here: ${signingLink}\n\nSigning order: ${recipient.order}\nExpires at: ${recipient.expiresAt.toISOString()}`;

      await sendEmail(recipient.email, subject, emailText);
    }

    return res.status(201).json({
      message: "Recipients added and emails sent successfully",
      recipients: createdRecipients,
    });
  } catch (error) {
    const statusCode = error.message === "expiresAt must be a valid datetime" || error.message === "expiresAt must be in the future"
      ? 400
      : 500;
    return res.status(statusCode).json({ error: error.message || "Failed to add recipients" });
  }
};

const parseBase64Image = (dataUrl) => {
  const match = dataUrl.match(/^data:(image\/(png|jpeg|jpg));base64,(.+)$/);

  if (!match) {
    throw new Error("Invalid image data format");
  }

  return {
    mimeType: match[1],
    buffer: Buffer.from(match[3], "base64"),
  };
};

const signDocument = async (req, res) => {
  try {
    const { documentId, signatureImage, webcamImage, email, token } = req.body;

    if (!signatureImage || !webcamImage) {
      return res.status(400).json({
        error: "signatureImage and webcamImage are required",
      });
    }

    let parsedDocumentId = Number(documentId);
    let recipient = null;
    let targetEmail = email;

    if (token) {
      recipient = await prisma.recipient.findFirst({
        where: { token },
        include: { document: true },
      });

      const validationError = await validateRecipientAccess(recipient);

      if (validationError) {
        return res.status(validationError.status).json({ error: validationError.error });
      }

      parsedDocumentId = recipient.documentId;
      targetEmail = recipient.email;
    }

    if (Number.isNaN(parsedDocumentId)) {
      return res.status(400).json({ error: "documentId must be a valid number" });
    }

    if (!targetEmail) {
      return res.status(400).json({ error: "email is required when token is not provided" });
    }

    const existingDocument = await prisma.document.findUnique({
      where: { id: parsedDocumentId },
      include: {
        recipients: {
          orderBy: {
            order: "asc",
          },
        },
      },
    });

    if (!existingDocument) {
      return res.status(404).json({ error: "Document not found" });
    }

    const sourceFileUrl = existingDocument.signedFileUrl || existingDocument.fileUrl;
    const sourcePdfPath = path.join(__dirname, "..", sourceFileUrl.replace(/^\//, ""));

    if (!fs.existsSync(sourcePdfPath)) {
      return res.status(404).json({ error: "Original PDF file not found" });
    }

    const signature = parseBase64Image(signatureImage);
    const pdfBytes = fs.readFileSync(sourcePdfPath);
    const pdfDoc = await PDFDocument.load(pdfBytes);
    const pages = pdfDoc.getPages();
    const lastPage = pages[pages.length - 1];

    if (!lastPage) {
      return res.status(400).json({ error: "PDF has no pages to sign" });
    }

    const webcamHash = crypto.createHash("sha256").update(webcamImage).digest("hex");
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const embeddedSignature =
      signature.mimeType === "image/png"
        ? await pdfDoc.embedPng(signature.buffer)
        : await pdfDoc.embedJpg(signature.buffer);

    const pageWidth = lastPage.getWidth();
    const signatureDims = embeddedSignature.scale(0.35);
    const maxSignatureWidth = Math.min(180, pageWidth - 72);
    const signatureWidth = Math.min(signatureDims.width, maxSignatureWidth);
    const signatureHeight = (signatureDims.height / signatureDims.width) * signatureWidth;
    const margin = 36;
    const signatureX = pageWidth - signatureWidth - margin;
    const signatureY = margin + 46;
    const hashLabel = "Signed Hash:";
    const hashChunks = webcamHash.match(/.{1,32}/g) || [webcamHash];
    const hashLines = [hashLabel, ...hashChunks];
    const hashFontSize = 8;
    const lineHeight = 10;
    const hashBlockWidth = Math.max(...hashLines.map((line) => font.widthOfTextAtSize(line, hashFontSize)));
    const hashX = pageWidth - hashBlockWidth - margin;
    const hashStartY = margin;

    lastPage.drawImage(embeddedSignature, {
      x: signatureX,
      y: signatureY,
      width: signatureWidth,
      height: signatureHeight,
    });

    hashLines.forEach((line, index) => {
      lastPage.drawText(line, {
        x: hashX,
        y: hashStartY + (hashLines.length - 1 - index) * lineHeight,
        size: hashFontSize,
        font,
        color: rgb(0.1, 0.16, 0.26),
      });
    });

    lastPage.drawText("Digitally signed", {
      x: pageWidth - font.widthOfTextAtSize("Digitally signed", 10) - margin,
      y: signatureY + signatureHeight + 8,
      size: 10,
      font,
      color: rgb(0.6, 0.13, 0.15),
    });

    const signedPdfBytes = await pdfDoc.save();
    const signedFileName = `signed-${parsedDocumentId}-${Date.now()}.pdf`;
    const signedPdfPath = path.join(uploadsDir, signedFileName);

    fs.writeFileSync(signedPdfPath, signedPdfBytes);

    const signedFileUrl = `/uploads/${signedFileName}`;

    if (recipient) {
      await prisma.recipient.update({
        where: { id: recipient.id },
        data: { status: "signed" },
      });
    }

    const pendingRecipientsCount = recipient
      ? await prisma.recipient.count({
          where: {
            documentId: parsedDocumentId,
            status: { not: "signed" },
          },
        })
      : 0;

    const isCompleted = recipient ? pendingRecipientsCount === 0 : true;

    const document = await prisma.document.update({
      where: { id: parsedDocumentId },
      data: {
        signed: true,
        completed: isCompleted,
        webcamHash,
        signedFileUrl,
      },
      include: {
        recipients: {
          orderBy: {
            order: "asc",
          },
        },
      },
    });

    if (isCompleted) {
      const finalRecipients = recipient
        ? document.recipients.map((item) => item.email)
        : [targetEmail];
      const uniqueRecipientEmails = [...new Set(finalRecipients.filter(Boolean))];
      const completionText = `The document is now completed. Final PDF: ${signedFileUrl}\n\nFinal signed hash: ${webcamHash}`;

      for (const recipientEmail of uniqueRecipientEmails) {
        await sendEmail(
          recipientEmail,
          `Completed PDF for Document #${parsedDocumentId}`,
          completionText
        );
      }
    } else {
      await sendEmail(
        targetEmail,
        `Signed PDF for Document #${parsedDocumentId}`,
        `Your signature has been recorded. Current PDF: ${signedFileUrl}\n\nSigned hash: ${webcamHash}`
      );
    }

    return res.status(200).json({
      message: isCompleted
        ? "All recipients have signed. Final PDF emailed to all recipients and document marked as completed."
        : "Signature captured successfully. Waiting for the remaining recipients in order.",
      signedFileUrl,
      webcamHash,
      document,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message || "Failed to sign document" });
  }
};

module.exports = {
  getRootMessage,
  testEmail,
  getDocuments,
  getSignByToken,
  uploadDocument,
  addRecipients,
  signDocument,
};