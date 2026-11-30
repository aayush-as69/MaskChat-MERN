// Shared contact-detail filter. Deterrent, not a guarantee: it normalises common obfuscations
// ("name [at] gmail dot com", spaced digits) before matching.
const EMAIL = /[\w.+-]+\s*(?:@|\[at\]|\(at\))\s*[\w-]+(?:\s*(?:\.|\[dot\]|\(dot\))\s*[\w-]+)+|\b[\w.+-]+\s+at\s+[\w-]+\s+dot\s+[a-z]{2,}\b/i;
const PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/;
const URL_HANDLE = /(?:https?:\/\/|www\.)\S+|\b(?:instagram|insta|snapchat|snap|telegram|whatsapp|discord|linkedin)\b[^\n]{0,20}[@:/]\s*\w+/i;
export const PII_ERROR = 'For your privacy, do not share email addresses, phone numbers or social handles.';
export function containsContactDetails(value) {
  const text = String(value || '');
  if (EMAIL.test(text) || URL_HANDLE.test(text)) return true;
  const digits = text.replace(/\D/g, '');
  return PHONE.test(text) && digits.length >= 9;
}
export function assertNoContactDetails(...values) {
  if (values.some(containsContactDetails)) { const err = new Error(PII_ERROR); err.status = 400; err.expose = true; throw err; }
}
