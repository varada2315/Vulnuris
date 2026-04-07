# Architecture

## Overview

This project is a PDF signing system built around:

- An Express API server
- A SQLite database accessed through Prisma
- A React + Vite client in `client/`
- Local file storage for uploaded and signed PDFs
- Gmail SMTP email delivery for invite and completion notifications

The system supports:

- PDF upload
- Recipient-based invite flows
- Tokenized signing links
- Ordered multi-signer workflows
- Invite expiry enforcement
- Webcam capture with face detection
- Incremental PDF signing
- Final PDF completion and distribution

## Active Applications

There are two frontend directories in the repository:

- `client/`
  This is the active application used by the signing workflow.
- `frontend/`
  This is a separate Vite + React TypeScript scaffold and is currently not integrated with the Express backend or signing flow.

Unless otherwise noted, this document refers to the active app in `client/`.

## Runtime Topology

### Backend

- Entry point: `server.js`
- Framework: Express
- ORM: Prisma
- Database: SQLite
- File upload middleware: Multer
- PDF processing: `pdf-lib`
- Email transport: Nodemailer with Gmail SMTP

### Frontend

- App entry: `client/src/main.jsx`
- Main UI: `client/src/App.jsx`
- Bundler/dev server: Vite
- Signature capture: `react-signature-canvas`
- Webcam capture: `react-webcam`
- Face detection: `face-api.js`

### Storage

- Database file: `prisma/prisma/dev.db`
- Uploaded and signed PDFs: `uploads/`
- Face detection model assets: `client/public/models/`

## High-Level Flow

1. A user uploads a PDF.
2. The backend stores the file in `uploads/` and creates a `Document` row.
3. The dashboard user configures recipients, signing order, and expiry.
4. The backend creates `Recipient` rows, generates secure tokens, and emails invite links.
5. A signer opens `/sign/:token`.
6. The backend validates:
   - token existence
   - recipient status
   - expiry
   - signing order
7. The signer provides:
   - a drawn signature
   - a webcam snapshot gated by face detection
8. The backend writes the signature into the latest PDF version.
9. If more signers remain, the document stays in progress.
10. After the last signer completes:
    - the latest signed PDF becomes the final PDF
    - the final PDF link is emailed to all recipients
    - the document is marked completed

## Backend Architecture

### Entry and Middleware

`server.js` is responsible for:

- loading environment variables
- creating the Express app
- enabling CORS
- enabling JSON and URL-encoded body parsing
- exposing `/uploads` as a static directory
- mounting application routes
- handling oversized payload errors
- connecting Prisma before starting the server

### Routing

Routes are defined in `routes/rootRoutes.js`.

Current HTTP endpoints:

- `GET /`
  Health-style root message
- `GET /test-email`
  Sends a test email
- `GET /documents`
  Returns documents with recipients
- `GET /sign/:token`
  Validates an invite token and returns signing context
- `POST /upload`
  Uploads a PDF via Multer
- `POST /add-recipients`
  Creates recipients and sends invite emails
- `POST /sign-document`
  Processes dashboard signing or token-based signing

### Controllers

Core backend logic lives in `controllers/rootController.js`.

Important responsibilities:

- `getDocuments`
  Reads all documents with recipients ordered by signing order
- `getSignByToken`
  Resolves a signing token and validates recipient eligibility
- `uploadDocument`
  Stores a PDF and creates a `Document`
- `addRecipients`
  Saves invite metadata and sends tokenized emails
- `signDocument`
  Applies signatures to PDFs, updates recipient/document state, and sends result emails

### Upload Pipeline

`middleware/upload.js` uses Multer with:

- disk storage into `uploads/`
- unique filenames
- file type validation that only allows PDFs

### Email Service

`lib/emailService.js` wraps Nodemailer.

It currently:

- creates a Gmail transporter
- sends plaintext emails
- is used for:
  - invite notifications
  - signing confirmations
  - final completion distribution

## Data Model

The Prisma schema is defined in `prisma/schema.prisma`.

### Document

Represents a single uploaded PDF and its workflow state.

Fields:

- `id`
- `fileUrl`
  Path to the original uploaded PDF
- `subject`
  Invite email subject
- `message`
  Invite email body
- `signed`
  Indicates at least one completed signing result exists
- `completed`
  Indicates all required recipients have finished signing
- `webcamHash`
  SHA-256 hash of the latest webcam image payload
- `signedFileUrl`
  Path to the most recent signed PDF
- `createdAt`
- `recipients`

### Recipient

Represents one invited signer for a document.

Fields:

- `id`
- `email`
- `role`
- `order`
  Signing sequence position
- `expiresAt`
  Signing link expiration timestamp
- `status`
  `pending` or `signed`
- `token`
  Unique signing token
- `documentId`

### State Semantics

The system currently uses `Document` state like this:

- `signed = false`, `completed = false`
  No successful recipient signatures yet
- `signed = true`, `completed = false`
  Partial progress exists; at least one signer has signed, but not all
- `signed = true`, `completed = true`
  All recipients have signed and the final PDF has been distributed

## Signing Workflow Details

### Invite Creation

The dashboard submits:

- `documentId`
- `subject`
- `message`
- `recipients[]`
- `expiresAt`

For each recipient, the backend:

- normalizes email, role, and order
- generates a random token
- stores a shared expiry timestamp
- sends an email containing:
  - the signing link
  - the signing order
  - the expiry time

When a new recipient batch is created for a document, the document is reset to:

- `signed = false`
- `completed = false`

### Token Validation

Recipient access is validated before the signing page is allowed to proceed.

Validation rules:

- token must exist
- recipient must not already be signed
- invite must not be expired
- all recipients with a lower `order` must already be signed

This logic prevents signers from bypassing the intended sequence.

### Incremental PDF Signing

When signing occurs:

- the backend chooses the latest PDF source:
  - `signedFileUrl` if one exists
  - otherwise `fileUrl`
- the submitted signature image is decoded from base64
- the signature is embedded onto the last page using `pdf-lib`
- a SHA-256 hash is generated from the webcam image payload
- the hash text is also written into the PDF
- the new signed PDF is saved to `uploads/`
- `signedFileUrl` is updated to point to the newest signed file

This means multi-recipient signing is cumulative rather than overwriting from the original file each time.

### Completion Logic

After a recipient signs:

- that `Recipient.status` becomes `signed`
- the backend counts remaining unsigned recipients

If unsigned recipients remain:

- the document stays `completed = false`
- the current signer receives a confirmation email
- the workflow remains in progress

If no unsigned recipients remain:

- the document becomes `completed = true`
- the newest signed PDF is treated as the final PDF
- all recipient email addresses are collected
- each recipient receives a final completion email containing the final PDF link

## Frontend Architecture

### API Layer

`client/src/api.js` contains the browser-side API wrapper.

It provides:

- `getFileUrl`
- `fetchDocuments`
- `uploadPdf`
- `addRecipients`
- `signDocument`
- `fetchSigningToken`

This keeps fetch logic separate from UI components.

### Main UI Composition

`client/src/App.jsx` contains:

- `FaceVerifiedWebcam`
- `DashboardPage`
- `TokenSignPage`
- route switching logic based on `window.location.pathname`

There is no client-side router library; route switching is handled manually for the `/sign/:token` path.

### DashboardPage

The dashboard supports:

- PDF upload
- signature capture
- webcam capture and signing
- recipient management
- subject/message editing
- shared expiry input
- document list with recipient summaries

The dashboard view also shows document status badges:

- `Pending`
- `In Progress`
- `Completed`

### TokenSignPage

The invitee signing page:

- loads token context from `GET /sign/:token`
- shows invite metadata
- previews the current latest PDF version
- captures signature input
- captures webcam evidence
- submits the signing request

Any backend rejection, including expired or out-of-order tokens, is surfaced to the user as an error message.

## Face Detection Subsystem

`FaceVerifiedWebcam` encapsulates the webcam validation flow.

It:

- loads the `TinyFaceDetector` model from `/models`
- continuously checks the webcam video feed
- sets UI state to:
  - loading model
  - face detected
  - no human detected
  - webcam/model error
- only enables `Capture & Sign` when a face is detected
- captures a base64 screenshot when triggered

The required model files are stored in:

- `client/public/models/tiny_face_detector_model-weights_manifest.json`
- `client/public/models/tiny_face_detector_model-shard1`

These are copied into the Vite build output under `client/dist/models/`.

## File and Asset Layout

### Important Backend Files

- `server.js`
- `controllers/rootController.js`
- `routes/rootRoutes.js`
- `middleware/upload.js`
- `lib/emailService.js`
- `lib/prisma.js`
- `prisma/schema.prisma`

### Important Frontend Files

- `client/src/main.jsx`
- `client/src/App.jsx`
- `client/src/api.js`
- `client/src/styles.css`
- `client/public/models/*`

### Persistent Runtime Directories

- `uploads/`
  Original and signed PDFs
- `prisma/prisma/`
  SQLite database
- `tmp/`
  Temporary local server logs used during development

## Migrations

The Prisma migration history shows the evolution of the system:

- initial database setup
- webcam hash support
- signed file URL support
- recipients and email metadata
- recipient expiry support
- document completion state

Recent workflow-related migrations:

- `20260402193428_add_recipients_and_document_fields`
- `20260403000000_add_recipient_expiry`
- `20260403003000_add_document_completed`

## Security and Operational Notes

### Current Strengths

- invite links use random unique tokens
- signers are blocked from signing out of order
- expired links are rejected
- uploaded file type is restricted to PDFs

### Current Limitations

- Gmail credentials are currently present in code fallback values, which is not suitable for production
- signed PDF links are emailed as plaintext URLs rather than attachments
- there is no authentication or admin authorization around dashboard actions
- files are stored locally rather than in object storage
- the frontend bundle is large because `face-api.js` is bundled into the client
- route handling on the frontend is manual and minimal

## Recommended Next Steps

If this project continues, the highest-value architecture improvements would be:

- move secrets entirely to environment variables
- add authentication/authorization for dashboard users
- add explicit document status enum instead of using two booleans
- split the frontend by route or code-split face detection to reduce bundle size
- send final PDFs as attachments or signed expiring URLs
- add backend tests for:
  - invite expiry
  - signing order enforcement
  - final completion behavior
  - repeated signing attempts
- unify or remove the unused `frontend/` scaffold to reduce confusion

## Summary

The active system is a locally hosted, token-based multi-signer PDF workflow with webcam-backed signing verification, ordered recipient enforcement, expiry support, incremental PDF mutation, and final completion distribution. The active production path is:

- Express API in the repo root
- Prisma + SQLite for persistence
- React client in `client/`

The `frontend/` TypeScript Vite app is currently unrelated to the implemented signing workflow.
