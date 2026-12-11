/**
 * Bytes -> text for files chosen by the user. Pure functions (TextDecoder is
 * available in browsers, workers and Node).
 */

export interface DecodedText {
  readonly text: string;
  /** Set when the encoding itself is something the user should know about. */
  readonly note: string | null;
}

/**
 * Decode a fixed-width bank file (NACHA, ABA). These files are single-byte ASCII, and bank systems
 * count bytes, so every byte becomes exactly one character here: column
 * positions in the viewer are the byte positions a bank would see. A UTF-8
 * accented letter therefore shows up as two invalid characters and makes the
 * record one character too long, which is how a bank system reads it too.
 */
export function decodeFixedWidthBytes(bytes: Uint8Array): DecodedText {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    const encoding = bytes[0] === 0xff ? 'utf-16le' : 'utf-16be';
    return {
      text: new TextDecoder(encoding).decode(bytes),
      note: 'This file is saved as UTF-16 ("Unicode" in some editors), which uses two bytes per character. It was converted for display here, but a bank system cannot read it. Save it as plain ASCII (or "ANSI") text.',
    };
  }
  let start = 0;
  let prefix = '';
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    start = 3;
    prefix = '﻿'; // reported by the validator as BYTE_ORDER_MARK
  }
  // Latin-1: one byte, one character. Built in chunks to stay within argument limits.
  let text = prefix;
  const CHUNK = 0x8000;
  for (let i = start; i < bytes.length; i += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
  }
  return { text, note: null };
}

/** Decode a CSV file: UTF-8 if valid, UTF-16 if marked, otherwise Windows-1252. */
export function decodeCsvBytes(bytes: Uint8Array): DecodedText {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes), note: null };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes), note: null };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), note: null };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), note: null };
  }
}

/** The NACHA tools' name for decodeFixedWidthBytes. */
export const decodeNachaBytes = decodeFixedWidthBytes;
