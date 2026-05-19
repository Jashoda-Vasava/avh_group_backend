require('dotenv').config();
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.MAIL_HOST || 'smtp.gmail.com',
  port: Number(process.env.MAIL_PORT) || 587,
  secure: false, // true for 465
  auth: {
    user: 'jaenterprise03@gmail.com',
    pass: `jjnq srfe drcj kmvt`,
  },
});

/**
 * Generate a 6-digit numeric OTP
 */
const generateOtp = () => String(Math.floor(100000 + Math.random() * 900000));

/**
 * Send OTP email
 * @param {string} toEmail
 * @param {string} otp
 */
const sendOtpEmail = async (toEmail, otp) => {
  const mailOptions = {
    from: process.env.MAIL_FROM || process.env.MAIL_USER,
    to: toEmail,
    subject: 'Your Email Verification OTP',
    html: `
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e0e0e0;border-radius:8px;">
        <h2 style="color:#333;">Email Verification</h2>
        <p style="font-size:16px;color:#555;">Use the OTP below to verify your email address. It is valid for <strong>10 minutes</strong>.</p>
        <div style="font-size:36px;font-weight:bold;letter-spacing:8px;color:#4f46e5;text-align:center;padding:16px 0;">${otp}</div>
        <p style="font-size:13px;color:#999;">If you did not request this, please ignore this email.</p>
      </div>
    `,
  };

  await transporter.sendMail(mailOptions);
};

const sendMail = async ({ to, subject, html, text }) => {
  if (!to) return;
  await transporter.sendMail({
    from: process.env.MAIL_FROM || process.env.MAIL_USER,
    to,
    subject,
    html,
    text,
  });
};

module.exports = { generateOtp, sendOtpEmail, sendMail };
