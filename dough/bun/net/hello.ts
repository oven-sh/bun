"use dough";

const SERVER_NAME = 0;
const PROTOCOLS = 16;

function u16At(bytes: Uint8Array, at: usize): u16 {
  return at + 1 < bytes.length ? bytes[at] * 256 + bytes[at + 1] : 0;
}

function u8At(bytes: Uint8Array, at: usize): u8 {
  return at < bytes.length ? bytes[at] : 0;
}

/** What a client of TLS asks for in its first message. Whether that is well formed is for `Tls` to find out. */
export class Hello implements Value {
  nameStart: usize = 0;
  nameEnd: usize = 0;
  protocolsStart: usize = 0;
  protocolsEnd: usize = 0;

  /** False if there is more to come. */
  parse(bytes: Uint8Array): boolean {
    "use total";
    "use no alloc";
    if (bytes.length > 0 && bytes[0] !== 22) return true;
    const end = 5 + u16At(bytes, 3);
    if (bytes.length < end) return false;
    const suites = 44 + u8At(bytes, 43);
    const methods = suites + 2 + u16At(bytes, suites);
    let at = methods + 3 + u8At(bytes, methods);
    while (at + 4 <= end) {
      const type = u16At(bytes, at);
      const next = Math.min(at + 4 + u16At(bytes, at + 2), end);
      if (type === SERVER_NAME) {
        this.nameStart = Math.min(at + 9, next);
        this.nameEnd = Math.min(at + 9 + u16At(bytes, at + 7), next);
      } else if (type === PROTOCOLS) {
        this.protocolsStart = Math.min(at + 6, next);
        this.protocolsEnd = next;
      }
      at = next;
    }
    return true;
  }
}
