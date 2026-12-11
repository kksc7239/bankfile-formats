/**
 * Bytes -> text for an XML file chosen by the user. TextDecoder is available
 * in browsers, workers and Node. Never throws.
 */

export interface DecodedCamtText {
  readonly text: string;
  /** Encoding the bytes were decoded with. */
  readonly encoding: string;
  /** Set when the encoding is something the user should know about. */
  readonly note: string | null;
}

/**
 * Decode by byte-order mark, then by the encoding named in the XML
 * declaration, then as UTF-8 (the encoding camt files are meant to use).
 * Bytes that are not valid UTF-8 are read as Windows-1252 so that the file
 * can still be shown.
 */
export function decodeCamtBytes(bytes: Uint8Array): DecodedCamtText {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'utf-16le', note: null };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes), encoding: 'utf-16be', note: null };
  }
  // The declaration is ASCII in every encoding handled here.
  let head = '';
  for (let i = 0; i < Math.min(bytes.length, 200); i++) head += String.fromCharCode(bytes[i]!);
  const declared = /^(?:ï»¿)?<\?xml[^>]*\sencoding\s*=\s*["']([A-Za-z0-9._-]+)["']/.exec(head)?.[1] ?? null;
  if (declared !== null && !/^utf-?8$/i.test(declared)) {
    try {
      return { text: new TextDecoder(declared).decode(bytes), encoding: declared.toLowerCase(), note: null };
    } catch {
      // Unknown label: fall through to UTF-8.
    }
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), encoding: 'utf-8', note: null };
  } catch {
    return {
      text: new TextDecoder('windows-1252').decode(bytes),
      encoding: 'windows-1252',
      note: 'This file is not valid UTF-8. It was read as Windows-1252 so that it can be shown; accented letters may be wrong.',
    };
  }
}
