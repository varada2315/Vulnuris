const nodemailer = require("nodemailer");

const GMAIL_USER = process.env.GMAIL_USER || "varadakumbhar2004@gmail.com";
const GMAIL_PASS = process.env.GMAIL_PASS || "mkid qrwb lumd hfdh";

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: GMAIL_USER,
    pass: GMAIL_PASS,
  },
});

const sendEmail = async (to, subject, text) => {
  try {
    if (!to || !subject || !text) {
      throw new Error("to, subject, and text are required");
    }

    const info = await transporter.sendMail({
      from: GMAIL_USER,
      to,
      subject,
      text,
    });

    console.log(`Email sent successfully to ${to}: ${info.messageId}`);
    return info;
  } catch (error) {
    console.error(`Failed to send email to ${to}:`, error.message);
    throw error;
  }
};

module.exports = {
  sendEmail,
};
