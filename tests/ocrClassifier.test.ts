import { describe, expect, it } from 'vitest';
import {
  classifyOcrText,
  maskSensitiveIds,
  normalizeOcrText,
} from '../electron/services/ocrClassifier.ts';

describe('ocrClassifier', () => {
  it('ignores non-greeting Govt. document identifiers while keeping greeting classification and ID masking util', () => {
    const aadhaar = classifyOcrText(
      'Government of India\nUnique Identification Authority\nMera Aadhaar\n4567 8912 3456'
    );
    expect(aadhaar.cleanText).toBe('');
    expect(maskSensitiveIds('4567 8912 3456')).toContain('XXXX XXXX 3456');

    const pan = classifyOcrText(
      'INCOME TAX DEPARTMENT\nGOVT. OF INDIA\nPermanent Account Number\nABCDE1234F'
    );
    expect(pan.cleanText).toBe('');
    expect(maskSensitiveIds('ABCDE1234F')).toContain('ABCDE****F');
  });

  it('supports Hindi Devanagari greetings and ignores non-greeting Hindi/Govt text', () => {
    const hiAadhaar = classifyOcrText('भारत सरकार\nमेरा आधार मेरी पहचान\n2345 6789 0123');
    expect(hiAadhaar.cleanText).toBe('');

    const hiDiwali = classifyOcrText('शुभ दीपावली\nदीपावली की हार्दिक शुभकामनाएं');
    expect(hiDiwali.category).toBe('greeting');
    expect(hiDiwali.tags).toContain('festival');
  });

  it('ignores passports, driving licenses, voter IDs, bank/tax docs, and certificates for now', () => {
    expect(classifyOcrText('REPUBLIC OF INDIA PASSPORT P<IND...').cleanText).toBe('');
    expect(classifyOcrText('Driving Licence Transport Department DL No MH01...').cleanText).toBe(
      ''
    );
    expect(classifyOcrText('Election Commission of India EPIC No XYZ123').cleanText).toBe('');
    expect(classifyOcrText('HDFC Bank IFSC Code HDFC0001234 GSTIN Form 16').cleanText).toBe('');
    expect(classifyOcrText('University Degree Certificate Marksheet Grade Card').cleanText).toBe('');
  });

  it('classifies greetings media and filters out receipts, tickets, screenshots, and notes', () => {
    const birthday = classifyOcrText('Happy Birthday Rahul! Wishing you a great day');
    expect(birthday.category).toBe('greeting');
    expect(birthday.tags).toContain('birthday');

    const wishes = classifyOcrText('Good Morning! Have a nice day ahead');
    expect(wishes.category).toBe('greeting');
    expect(wishes.tags).toContain('wishes');

    // Non-target categories are ignored
    expect(
      classifyOcrText('IRCTC E-Ticket PNR: 4521897632 Boarding Gate 4 Seat 12A').cleanText
    ).toBe('');
    expect(
      classifyOcrText('Tax Invoice Subtotal 450.00 GST 22.50 Total Paid via UPI').cleanText
    ).toBe('');
    expect(
      classifyOcrText('Battery 84% 4G Type a message WhatsApp Last seen today').cleanText
    ).toBe('');
    expect(
      classifyOcrText(
        'Project architecture review checklist covering local SQLite indexing, adaptive thumbnail sizing, offline reverse geocoding caches, and background tray scanning loops.'
      ).cleanText
    ).toBe('');
  });

  it('normalizes whitespace and rejects hallucinated fragments like ae, or punctuation noise', () => {
    expect(normalizeOcrText('  a  \n  !@#  \n  ae,  \n  Hello   world  ')).toBe('Hello world');
    expect(classifyOcrText('ae,').cleanText).toBe('');
    expect(classifyOcrText('  a  \n  ---  ').category).toBe('other');
    expect(classifyOcrText('  a  \n  ---  ').cleanText).toBe('');
    expect(classifyOcrText('xy z').cleanText).toBe('');
  });
});
