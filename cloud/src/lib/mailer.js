'use strict'
const nodemailer = require('nodemailer')

// transport=smtp sends real mail (Hostinger: smtp.hostinger.com, port 465).
// transport=console only logs the mail; handy for local runs. Tests read `sent`.
function createMailer(cfg) {
  const sent = []
  let transporter = null
  if (cfg.transport === 'smtp') {
    transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: { user: cfg.user, pass: cfg.password }
    })
  }
  return {
    sent,
    async send({ to, subject, text, html }) {
      sent.push({ to, subject, text })
      if (!transporter) {
        if (cfg.transport !== 'silent') console.log(`[mail] to=${to} subject=${subject}\n${text}`)
        return
      }
      await transporter.sendMail({ from: cfg.from, to, subject, text, html })
    }
  }
}

module.exports = { createMailer }
