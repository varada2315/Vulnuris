const express = require("express");

const upload = require("../middleware/upload");
const { getRootMessage, testEmail, getDocuments, getSignByToken, uploadDocument, addRecipients, signDocument } = require("../controllers/rootController");

const router = express.Router();

router.get("/", getRootMessage);
router.get("/test-email", testEmail);
router.get("/documents", getDocuments);
router.get("/sign/:token", getSignByToken);
router.post("/upload", upload.single("file"), uploadDocument);
router.post("/add-recipients", addRecipients);
router.post("/sign-document", signDocument);

module.exports = router;
