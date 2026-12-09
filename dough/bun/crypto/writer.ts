"use dough";

export class Writer implements Value {
  private bytes = new Uint8Array(0);
  length: int = 0;

  /** The next `count` bytes. */
  private room(count: int): View<Uint8Array> {
    if (this.length + count > this.bytes.length) {
      const more = new Uint8Array(this.length === 0 && count > 64 ? count : Math.max(2 * (this.length + count), 512));
      more.set(this.bytes.subarray(0, this.length));
      this.bytes = more;
    }
    this.length += count;
    return this.bytes.subarray(this.length - count, this.length);
  }

  private put(at: int, size: int, n: int): void {
    for (let i = 0; i < size; i++) this.bytes[at + i] = n >> (8 * (size - 1 - i));
  }

  number(size: 1 | 2 | 3 | 4, n: int): void {
    this.room(size);
    this.put(this.length - size, size, n);
  }

  add(bytes: Uint8Array): void {
    this.room(bytes.length).set(bytes);
  }

  sized(size: 1 | 2 | 3, bytes: Uint8Array): void {
    this.number(size, bytes.length);
    this.add(bytes);
  }

  /** What begins an element of DER */
  head(tag: u8, length: int): void {
    const size = length < 256 ? 1 : length < 65536 ? 2 : 3;
    this.number(1, tag);
    if (length > 127) this.number(1, 128 + size);
    this.number(size, length);
  }

  element(tag: u8, body: Uint8Array): void {
    this.head(tag, body.length);
    this.add(body);
  }

  /** What `write` adds comes after its length. */
  list(size: 1 | 2 | 3, write: () => void): void {
    this.number(size, 0);
    const start = this.length;
    write();
    this.put(start - size, size, this.length - start);
  }

  from(start: int): View<Uint8Array> {
    return this.bytes.subarray(start, this.length);
  }

  /** Forgets what comes before. */
  drop(count: int): void {
    this.bytes.copyWithin(0, count, this.length);
    this.length -= count;
  }

  /** It gives back its memory if it is empty. */
  shrink(): void {
    if (this.length === 0 && this.bytes.length > 0) this.bytes = new Uint8Array(0);
  }
}
