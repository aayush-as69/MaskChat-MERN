import { config } from './config.js';
import { logger } from './logger.js';
let transport;
async function getTransport() {
  if (transport !== undefined) return transport;
  if (!config.SMTP_URL) { transport = null; return transport; }
  const { default: nodemailer } = await import('nodemailer');
  transport = nodemailer.createTransport(config.SMTP_URL);
  return transport;
}
export async function sendMail({ to, subject, text }) {
  const t = await getTransport();
  if (!t) {
    // Never log message bodies in production: they contain single-use credentials.
    if (config.NODE_ENV === 'production') logger.warn('mail_not_configured', { subject });
    else logger.info('mail_dev_outbox', { to, subject, text });
    return false;
  }
  await t.sendMail({ from: config.MAIL_FROM, to, subject, text });
  return true;
}
