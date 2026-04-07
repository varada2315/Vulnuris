const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

export const getFileUrl = (fileUrl) => {
  if (!fileUrl) {
    return "";
  }

  if (fileUrl.startsWith("http")) {
    return fileUrl;
  }

  return `${API_BASE_URL}${fileUrl}`;
};

export const fetchDocuments = async () => {
  const response = await fetch(`${API_BASE_URL}/documents`);

  if (!response.ok) {
    throw new Error("Failed to fetch documents");
  }

  return response.json();
};

export const uploadPdf = async (file) => {
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(`${API_BASE_URL}/upload`, {
    method: "POST",
    body: formData,
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Upload failed");
  }

  return data;
};

export const addRecipients = async ({ documentId, subject, message, recipients, expiresAt }) => {
  const response = await fetch(`${API_BASE_URL}/add-recipients`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ documentId, subject, message, recipients, expiresAt }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Failed to add recipients");
  }

  return data;
};

export const signDocument = async ({ documentId, signatureImage, webcamImage, email, token }) => {
  const response = await fetch(`${API_BASE_URL}/sign-document`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      documentId,
      signatureImage,
      webcamImage,
      email,
      token,
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Failed to sign document");
  }

  return data;
};

export const fetchSigningToken = async (token) => {
  const response = await fetch(`${API_BASE_URL}/sign/${token}`);
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Invalid signing token");
  }

  return data;
};
