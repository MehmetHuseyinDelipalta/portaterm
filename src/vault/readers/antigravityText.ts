// src/vault/readers/antigravityText.ts — the human prompt inside an Antigravity USER_INPUT.
// Pure (no node:*) so the webview bundle can share it via messageText.ts.

function stripXmlEnvelopeBlock(text: string, openTag: string, closeTag: string): string {
  if (!text.includes(openTag)) {
    return text;
  }
  let out = "";
  let cursor = 0;
  for (;;) {
    const start = text.indexOf(openTag, cursor);
    if (start < 0) {
      break;
    }
    const end = text.indexOf(closeTag, start + openTag.length);
    if (end < 0) {
      break;
    }
    out += text.slice(cursor, start);
    cursor = end + closeTag.length;
  }
  return `${out}${text.slice(cursor)}`;
}

/**
 * Extract the human-authored prompt from an Antigravity `USER_INPUT` payload.
 * Antigravity wraps explicit prompts in `<USER_REQUEST>…</USER_REQUEST>` and appends
 * `<ADDITIONAL_METADATA>…</ADDITIONAL_METADATA>` and `<USER_SETTINGS_CHANGE>…</USER_SETTINGS_CHANGE>`.
 */
export function cleanAntigravityUserText(raw: string): string | undefined {
  const openTag = "<USER_REQUEST>";
  const closeTag = "</USER_REQUEST>";
  const openIdx = raw.indexOf(openTag);
  if (openIdx >= 0) {
    const bodyStart = openIdx + openTag.length;
    const closeIdx = raw.indexOf(closeTag, bodyStart);
    const extracted = (closeIdx >= 0 ? raw.slice(bodyStart, closeIdx) : raw.slice(bodyStart)).trim();
    return extracted || undefined;
  }
  let cleaned = stripXmlEnvelopeBlock(raw, "<ADDITIONAL_METADATA>", "</ADDITIONAL_METADATA>");
  cleaned = stripXmlEnvelopeBlock(cleaned, "<USER_SETTINGS_CHANGE>", "</USER_SETTINGS_CHANGE>");
  cleaned = stripXmlEnvelopeBlock(cleaned, "<SYSTEM_MESSAGE>", "</SYSTEM_MESSAGE>").trim();
  return cleaned || undefined;
}
