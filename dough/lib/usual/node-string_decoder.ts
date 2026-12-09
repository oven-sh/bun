import { $inSmallLetters, $joinedBytes, $textIn } from "./bytes.ts";

/** It may be clear already that it comes to nothing. */
function unfinishedUtf8(bytes: Uint8Array): int {
  for (let back = 1; back <= 3 && back <= bytes.length; back++) {
    const c = bytes[bytes.length - back];
    if ((c & 0xc0) !== 0x80) return c >= 0xc0 && c < 0xf8 && back < (c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4) ? back : 0;
  }
  return 0;
}

export class StringDecoder {
  readonly encoding: string;
  private left = new Uint8Array(0);

  constructor(encoding: string = "utf8") {
    const name = $inSmallLetters(encoding);
    this.encoding = name === "utf-8" ? "utf8" : name === "binary" ? "latin1" : name.startsWith("ucs") || name === "utf-16le" ? "utf16le" : name;
  }

  private unfinished(bytes: Uint8Array): int {
    if (this.encoding === "utf8") return unfinishedUtf8(bytes);
    if (this.encoding !== "utf16le") return this.encoding.startsWith("base64") ? bytes.length % 3 : 0;
    return (bytes.length & 1) === 0 && bytes.length > 1 && (bytes[bytes.length - 1] & 0xfc) === 0xd8 ? 2 : bytes.length & 1;
  }

  private next(more: Uint8Array): string {
    const all = $joinedBytes(this.left, more), begun = this.encoding !== "utf16le" ? 0 : this.left.length > 1 ? 4 : this.left.length * 2;
    const end = all.length < begun ? 0 : all.length - this.unfinished(all.subarray(begun));
    this.left = all.slice(end);
    return $textIn(all.subarray(0, end), this.encoding);
  }

  write<T>(chunk: T): string {
    return $asMade(chunk, (it): string => (typeof it === "string" ? it : this.next(it)));
  }

  end<T>(chunk?: T): string {
    if (typeof chunk === "string") throw new TypeError("Expected Uint8Array");
    const text = (chunk === undefined ? "" : this.write(chunk)) + $textIn(this.left, this.encoding);
    this.left = new Uint8Array(0);
    return text;
  }

  private $hasMore(): void {}
}
