require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");

const prisma = require("./lib/prisma");
const rootRoutes = require("./routes/rootRoutes");

const app = express();
const PORT = 8000;

app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

app.use("/", rootRoutes);

app.use((err, req, res, next) => {
  if (err?.type === "entity.too.large") {
    return res.status(413).json({
      error: "Captured image is too large. Try recapturing with a smaller image.",
    });
  }

  if (err) {
    return res.status(400).json({
      error: err.message || "Request failed",
    });
  }

  return next();
});

const startServer = async () => {
  try {
    await prisma.$connect();

    app.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Failed to connect Prisma client", error);
    process.exit(1);
  }
};

startServer();
