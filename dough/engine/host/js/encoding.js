"use strict";

/** How many bytes at the end begin a character that is not complete. */
function incomplete(bytes, encoding) {
  const n = bytes.length;
  if (encoding !== "utf-8") return (n % 2) + (n > 1 && (bytes[n - (n % 2) - (encoding === "utf-16le" ? 1 : 2)] & 0xfc) === 0xd8 ? 2 : 0);
  for (let i = 1; i <= 3 && i <= n; i++) {
    const b = bytes[n - i];
    if (b >= 0xc2) return i < (b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : 2) && b <= 0xf4 ? i : 0;
    if (b < 0x80) break;
  }
  return 0;
}

exports.incomplete = incomplete;
