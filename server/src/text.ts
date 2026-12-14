export function countWords(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  return t.split(/\s+/u).length;
}

const CONTROL = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]', 'g');

export function cleanText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(CONTROL, '').trim();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Basic format checks only. No verification, by design (blueprint s.2.2). */
export function normaliseContact(type: 'email' | 'phone', raw: string): string | null {
  const v = raw.trim();
  if (type === 'email') return EMAIL.test(v) && v.length <= 254 ? v.toLowerCase() : null;
  let p = v.replace(/[\s\-().]/g, '');
  if (/^0[17]\d{8}$/.test(p)) p = '+254' + p.slice(1); // Kenyan local format
  if (/^254[17]\d{8}$/.test(p)) p = '+' + p;
  if (/^00[1-9]/.test(p)) p = '+' + p.slice(2);
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}
