export class Interner implements Value {
  slots = new Uint32Array(1 << 18);
  spans: { readonly start: u32; readonly length: u32 }[] = [];

  intern(src: Uint8Array, start: u32, end: u32, hash: i32): u32 {
    for (let i = hash & 0x3ffff; ; i = (i + 1) & 0x3ffff) {
      const v = this.slots[i];
      if (v === 0) {
        this.spans.push({ start, length: end - start });
        this.slots[i] = this.spans.length;
        return this.spans.length - 1;
      }
      const span = this.spans[v - 1];
      if (span.length !== end - start) continue;
      let k = 0;
      while (k < span.length && src[span.start + k] === src[start + k]) k++;
      if (k === span.length) return v - 1;
    }
  }
}

export function isId(c: u8): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95;
}

export const SOURCE = "/tmp/dough-bench-source.c";
