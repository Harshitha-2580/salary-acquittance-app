const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.MAIL_USER,
    pass: process.env.MAIL_PASS,
  },
});

// ✅ Password Setup Mail
const sendPasswordSetupMail = (email, staffId, token, baseUrl) => {
  const setupLink = `${baseUrl}/set-password.html?staffId=${staffId}&token=${token}`;
  const mailOptions = {
    from: process.env.MAIL_USER,
    to: email,
    subject: "Set Your Staff Portal Password",
    html: `
      <p>Hello, Welcome to Narayana Group of Institutions!!</p>
      <p>Your Staff ID is <strong>${staffId}</strong>.</p>
      <p>Please click the link below to set your password:</p>
      <p><a href="${setupLink}">${setupLink}</a></p>
      <p>This link is confidential and expires after first use.</p>
    `,
  };

  transporter.sendMail(mailOptions, (err, info) => {
    if (err) console.error("❌ Mail Error:", err);
    else console.log("✅ Email sent:", info.response);
  });
};

// ✅ Reset Password Mail
const sendResetPasswordMail = (email, staffId, token, baseUrl) => {
  const resetLink = `${baseUrl}/reset-password.html?staffId=${staffId}&token=${token}`;
  const mailOptions = {
    from: process.env.MAIL_USER,
    to: email,
    subject: "Reset Your Staff Portal Password",
    html: `
      <p>Hello,</p>
      <p>You requested to reset your password.</p>
      <p>Click the link below to reset it:</p>
      <p><a href="${resetLink}">${resetLink}</a></p>
      <p>This link will expire after use.</p>
    `,
  };

  transporter.sendMail(mailOptions, (err, info) => {
    if (err) console.error("❌ Reset Mail Error:", err);
    else console.log("✅ Reset email sent:", info.response);
  });
};

module.exports = { sendPasswordSetupMail, sendResetPasswordMail };
