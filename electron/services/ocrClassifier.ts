import type { OcrCategory } from '../../src/shared/types.ts';
import { maskSensitiveIds } from '../../src/shared/ocrUtils.ts';

export { maskSensitiveIds };

export interface OcrClassificationResult {
  cleanText: string;
  category: OcrCategory;
  tags: string[];
}

/* Stripped non-greeting matchers for now (Govt. docs, bank/tax, certificates, tickets, receipts, screenshots):
const AADHAAR_KEYWORD_RE =
  /\b(?:aadhaar|aadhar|uidai|unique\s+identification|enrolment\s+no)\b|m[ea]ra\s*aadh[ae]+r|आधार|मेरा\s+आधार/i;
const AADHAAR_NUMBER_RE = /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/;
const PAN_KEYWORD_RE =
  /permanent\s+account\s+number|income\s+tax\s+department|govt\.?\s+of\s+india|स्थायी\s+खाता\s+संख्या/i;
const PAN_NUMBER_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
const PASSPORT_RE = /\bpassport\b|republic\s+of\s+india|P<[A-Z]{3}/i;
const DL_RE =
  /driving\s+licen[cs]e|driver'?s\s+licen[cs]e|transport\s+department|\bdl\s*no\.?\b/i;
const VOTER_RE = /election\s+commission|elector'?s\s+photo|\bepic\s*no\b/i;
const BANK_TAX_RE =
  /\bifsc\b|\bgstin\b|\bform\s*16\b|account\s*(?:no|number)|bank\s+statement|cheque|passbook|insurance\s+policy/i;
const CERT_RE =
  /\bcertificate\b|\bmarksheet\b|\bdegree\b|\bdiploma\b|birth\s+certificate|marriage\s+certificate/i;
*/

const GREETING_BIRTHDAY_RE =
  /happy\s+(?:b['’]?day|birthday|anniversary)|many\s+happy\s+returns|blessed\s+birthday|janamdin|जन्मदिन/i;
const GREETING_FESTIVAL_RE =
  /happy\s+diwali|deepavali|happy\s+holi|eid\s+mubarak|merry\s+christmas|happy\s+new\s+year|raksha\s+bandhan|ganesh\s+chaturthi|navratri|mahashivratri|shivratri|dussehra|pongal|onam|janmashtami|lohri|makar\s+sankranti|ram\s+navami|karwa\s+chauth|gurpurab|दिवाली|दीपावली|होली|नवरात्रि|ईद|रक्षाबंधन/i;
const GREETING_WISHES_RE =
  /good\s+morning|good\s+night|good\s+evening|shubh\s*prabhat|suprabhat|congratulations|best\s+wishes|warm\s+wishes|heartfelt\s+wishes|stay\s+blessed|god\s+bless|have\s+a\s+(?:great|nice|wonderful|blessed)\s+day|wedding\s+invitation|save\s+the\s+date|सुप्रभात|शुभ\s*प्रभात|शुभ\s*रात्रि|शुभकामनाएं|बधाई/i;

/* Stripped non-target categories for now:
const TICKET_RE =
  /boarding\s+pass|\bpnr\b|\birctc\b|\bindigo\b|air\s+india|spicejet|vistara|flight\s+(?:no|number|time)|departure|arrival|boarding\s+gate|booking\s+(?:id|ref)|seat\s+no|e-ticket/i;
const RECEIPT_RE =
  /total\s*(?:amount|payable)|grand\s+total|\bsubtotal\b|\bcgst\b|\bsgst\b|\binvoice\b|\breceipt\b|\bupi\b|\butr\b|transaction\s*(?:id|ref)|payment\s+successful|paid\s+to|order\s*(?:id|no)|bill\s*(?:no|amount)|(?:₹|rs\.?)\s*\d+/i;
const SCREENSHOT_RE =
  /https?:\/\/|www\.|type\s+a\s+message|last\s+seen\s+today|forwarded|whatsapp|telegram|instagram|\b\d{1,2}:\d{2}\s*(?:am|pm)\b/i;
*/

export function normalizeOcrText(rawText: string): string {
  const lines = rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => {
      if (line.length < 3) return false;
      const nonSpace = line.replace(/\s+/g, '');
      if (nonSpace.length < 3) return false;
      // Require at least 3 alphanumeric or Devanagari characters and >=50% signal
      const validChars = nonSpace.match(/[A-Za-z0-9\u0900-\u097F]/g);
      const validCount = validChars?.length ?? 0;
      return validCount >= 3 && validCount / nonSpace.length >= 0.5;
    });

  return lines.join('\n').trim();
}

/**
 * Classifies extracted OCR text strictly into Greetings Media (Birthday, Festival, Daily Wishes).
 * All other OCR classification rules are commented out for now.
 */
export function classifyOcrText(rawText: string): OcrClassificationResult {
  const cleanText = normalizeOcrText(rawText);
  if (!cleanText) {
    return { cleanText: '', category: 'other', tags: [] };
  }

  const tags: string[] = [];

  /* Govt. Documents classification commented out for now:
  if (AADHAAR_KEYWORD_RE.test(cleanText) || AADHAAR_NUMBER_RE.test(cleanText)) {
    tags.push('aadhaar');
  }
  if (PAN_KEYWORD_RE.test(cleanText) || PAN_NUMBER_RE.test(cleanText)) {
    tags.push('pan');
  }
  if (PASSPORT_RE.test(cleanText)) {
    tags.push('passport');
  }
  if (DL_RE.test(cleanText)) {
    tags.push('driving-license');
  }
  if (VOTER_RE.test(cleanText)) {
    tags.push('voter-id');
  }
  if (BANK_TAX_RE.test(cleanText)) {
    tags.push('bank-tax');
  }
  if (CERT_RE.test(cleanText)) {
    tags.push('certificate');
  }

  if (tags.length > 0) {
    return { cleanText, category: 'document', tags };
  }
  */

  // Greetings & Invitations
  if (GREETING_BIRTHDAY_RE.test(cleanText)) tags.push('birthday');
  if (GREETING_FESTIVAL_RE.test(cleanText)) tags.push('festival');
  if (GREETING_WISHES_RE.test(cleanText)) tags.push('wishes');
  if (tags.length > 0) {
    return { cleanText, category: 'greeting', tags };
  }

  /* Stripped other classifications (tickets, receipts, screenshots, dense notes, generic text):
  if (TICKET_RE.test(cleanText)) {
    return { cleanText, category: 'ticket', tags: ['ticket'] };
  }
  if (RECEIPT_RE.test(cleanText)) {
    return { cleanText, category: 'receipt', tags: ['receipt'] };
  }
  if (SCREENSHOT_RE.test(cleanText)) {
    return { cleanText, category: 'screenshot', tags: ['screenshot'] };
  }
  const words = cleanText.split(/\s+/).filter(Boolean);
  if (words.length >= 14 || cleanText.length >= 75) {
    return { cleanText, category: 'note', tags: ['note'] };
  }
  */

  return { cleanText: '', category: 'other', tags: [] };
}
