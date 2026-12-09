"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isAsciiDigit, isAsciiHexDigit, startsWith } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";

export function isTakenByJsonParse(text: Bytes): boolean {
  const reader = pinned(new Reader(text, 0));
  const open = pinned(new Buf());
  for (;;) {
    reader.skipBlanks();
    const first = reader.take();
    let isRead: boolean;
    if (first !== null && first === ch("{") && reader.skipBlanksAndTake(ch("}"))) {
      isRead = true;
    } else if (first !== null && first === ch("{")) {
      open.push(ch("}"));
      if (reader.readKey()) continue;
      isRead = false;
    } else if (first !== null && first === ch("[") && reader.skipBlanksAndTake(ch("]"))) {
      isRead = true;
    } else {
      if (first !== null && first === ch("[")) {
        open.push(ch("]"));
        continue;
      }
      if (first !== null && first === ch('"')) {
        isRead = reader.readRestOfString();
      } else if (first !== null && first === ch("-")) {
        const readerFirst = reader.take();
        if (readerFirst !== null && readerFirst >= ch("0") && readerFirst <= ch("9")) isRead = reader.readRestOfNumber(readerFirst);
        else isRead = false;
      } else if (first !== null && first >= ch("0") && first <= ch("9")) {
        isRead = reader.readRestOfNumber(first);
      } else if (first !== null && first === ch("t")) {
        isRead = reader.takeAll(letters("rue"));
      } else if (first !== null && first === ch("f")) {
        isRead = reader.takeAll(letters("alse"));
      } else if (first !== null && first === ch("n")) {
        isRead = reader.takeAll(letters("ull"));
      } else {
        isRead = false;
      }
    }
    if (!isRead) return false;
    for (;;) {
      reader.skipBlanks();
      if (open.length === 0) return reader.at === text.length;
      const end = open.room[open.length - 1];
      const byte = reader.take();
      if (byte !== null && byte === end) {
        if (open.length > 0) open.pop();
      } else {
        if (byte !== null && byte === ch(",") && end === ch("]")) break;
        if (byte !== null && byte === ch(",") && reader.readKey()) break;
        return false;
      }
    }
  }
}

class Reader implements Value {
  constructor(
    public text: Bytes,
    public at: usize,
  ) {}

  peek(this: Pinned<Reader>): u8 | null {
    "use inline";
    const at = this.at;
    return at < this.text.length ? this.text[at] : null;
  }

  take(this: Pinned<Reader>): u8 | null {
    "use inline";
    const byte = this.peek();
    if (byte === null) return null;
    this.at++;
    return byte;
  }

  takeIf(this: Pinned<Reader>, isWanted: (a: u8) => boolean): boolean {
    "use inline";
    const peek = this.peek();
    const isThere = peek !== null && isWanted(peek);
    this.at += bitOf(isThere);
    return isThere;
  }

  takeAll(this: Pinned<Reader>, bytes: Bytes): boolean {
    "use inline";
    const isThere = startsWith(this.text.subarray(this.at), bytes);
    this.at += isThere ? bytes.length : 0;
    return isThere;
  }

  takeDigits(this: Pinned<Reader>): boolean {
    const start = this.at;
    while (this.takeIf(byte => isAsciiDigit(byte))) {}
    return this.at > start;
  }

  skipBlanks(this: Pinned<Reader>): void {
    while (
      this.takeIf(byte => {
        if (byte === 32 || byte === 9 || byte === 10 || byte === 13) return true;
        return false;
      })
    ) {}
  }

  skipBlanksAndTake(this: Pinned<Reader>, byte: u8): boolean {
    this.skipBlanks();
    return this.takeIf(it => it === byte);
  }

  readKey(this: Pinned<Reader>): boolean {
    "use inline";
    return this.skipBlanksAndTake(ch('"')) && this.readRestOfString() && this.skipBlanksAndTake(ch(":"));
  }

  readRestOfString(this: Pinned<Reader>): boolean {
    for (;;) {
      const x = this.take();
      if (x !== null && x === ch('"')) return true;
      if (x !== null && x === ch("\\")) {
        const x2 = this.take();
        if (!(
          x2 !== null &&
          (x2 === ch('"') ||
            x2 === ch("\\") ||
            x2 === ch("/") ||
            x2 === ch("b") ||
            x2 === ch("f") ||
            x2 === ch("n") ||
            x2 === ch("r") ||
            x2 === ch("t"))
        )) {
          if (x2 !== null && x2 === ch("u")) {
            for (let i = 0; i < 4; i++) if (!this.takeIf(byte => isAsciiHexDigit(byte))) return false;
          } else {
            return false;
          }
        }
      } else if (!(x !== null && x >= ch(" "))) {
        return false;
      }
    }
  }

  readRestOfNumber(this: Pinned<Reader>, first: u8): boolean {
    if (first !== ch("0")) this.takeDigits();
    if (this.takeIf(byte => byte === ch(".")) && !this.takeDigits()) return false;
    if (
      this.takeIf(byte => {
        if (byte === 101 || byte === 69) return true;
        return false;
      })
    ) {
      this.takeIf(byte => {
        if (byte === 43 || byte === 45) return true;
        return false;
      });
      return this.takeDigits();
    }
    return true;
  }
}
