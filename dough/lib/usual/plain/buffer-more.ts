"use dough";
export const kMaxLength = 4294967296, kStringMaxLength = 2147483647, INSPECT_MAX_BYTES = 50;
export const constants = { MAX_LENGTH: kMaxLength, MAX_STRING_LENGTH: kStringMaxLength };

function bytesOf(input) {
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", "First argument must be an ArrayBufferView");
}

export function isUtf8(input) {
  const bytes = bytesOf(input);
  return Buffer.from(bytes.toString()).equals(bytes);
}

export function isAscii(input) {
  return bytesOf(input).every(byte => byte < 128);
}
