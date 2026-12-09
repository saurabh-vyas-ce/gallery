import type { OcrCategory, OcrCategoryCounts } from './types.ts';

export function createEmptyOcrCounts(): OcrCategoryCounts {
  return {
    totalWithText: 0,
    categories: {
      document: 0,
      greeting: 0,
      receipt: 0,
      ticket: 0,
      note: 0,
      screenshot: 0,
      other: 0,
    },
    tags: {},
  };
}

/**
 * Redacts Aadhaar 12-digit numbers and 10-character PAN identifiers for safe previews.
 */
export function maskSensitiveIds(text: string): string {
  return text
    .replace(/\b([2-9]\d{3})[\s-]?(\d{4})[\s-]?(\d{4})\b/g, 'XXXX XXXX $3')
    .replace(/\b([A-Z]{5})(\d{4})([A-Z])\b/g, '$1****$3');
}

export const OCR_CATEGORY_LABELS: Record<OcrCategory, string> = {
  document: 'Govt. Documents',
  greeting: 'Greetings Media',
  receipt: 'Receipts & Bills',
  ticket: 'Tickets & Travel',
  note: 'Notes & Whiteboards',
  screenshot: 'Screenshots & Chats',
  other: 'Other Text',
};

export const DOCUMENT_SUBTYPE_TAGS: Array<{ id: string; label: string }> = [
  { id: 'aadhaar', label: 'Aadhaar' },
  { id: 'pan', label: 'PAN' },
  { id: 'passport', label: 'Passport' },
  { id: 'driving-license', label: 'Driving License' },
  { id: 'voter-id', label: 'Voter ID' },
  // { id: 'bank-tax', label: 'Bank / Tax' },
  // { id: 'certificate', label: 'Certificates' },
];

export const GREETING_SUBTYPE_TAGS: Array<{ id: string; label: string }> = [
  { id: 'birthday', label: 'Birthday' },
  { id: 'festival', label: 'Festivals' },
  { id: 'wishes', label: 'Daily Wishes' },
];

export function formatOcrTagLabel(tag: string): string {
  const found =
    DOCUMENT_SUBTYPE_TAGS.find((t) => t.id === tag) ??
    GREETING_SUBTYPE_TAGS.find((t) => t.id === tag);
  if (found) return found.label;
  return tag.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
