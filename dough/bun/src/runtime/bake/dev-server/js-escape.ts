"use on demand";
import { Buf, zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { i64, int, wrapI64 } from "dough";
import { hexDigitValueU32 } from "../../../bun-core/fmt.ts";
import { encodeWtf8Rune } from "../../../bun-core/index.ts";
import { Cursor, NewCodePointIterator } from "../../../bun-core/string/immutable.ts";
import { ErrorKind, type RuntimeErrorError, ThrownRuntimeErrorError } from "../../error.ts";

export function decodeJsEscapeSequences(text: Bytes, buf: Pinned<Buf>): void {
  const syntaxError = (): RuntimeErrorError => ({ kind: ErrorKind.SyntaxError });
  const iterator = NewCodePointIterator.init(text);
  let iter = Cursor.default();
  for (;;) {
    const ref = new Ref<Cursor>(iter);
    const result = iterator.next(ref);
    iter = ref.value;
    if (!result) break;
    const c = iter.c;
    if (c === 13) {
      // Convert CRLF and CR into LF.
      const nextI = iter.i + 1;
      if (nextI < text.length && text[nextI] === 10) iter = iter.withI((iter.i + 1) >>> 0);
      buf.push(10);
      continue;
    }
    const iterC = iter.c;
    if (iterC === 92) {
      const ref = new Ref<Cursor>(iter);
      const result = iterator.next(ref);
      iter = ref.value;
      if (!result) return;
      const c22 = iter.c;
      if (c22 === 98) {
        buf.push(8);
        continue;
      }
      if (c22 === 102) {
        buf.push(12);
        continue;
      }
      if (c22 === 110) {
        buf.push(10);
        continue;
      }
      if (c22 === 118) {
        buf.push(11);
        continue;
      }
      if (c22 === 116) {
        buf.push(9);
        continue;
      }
      if (c22 === 114) {
        buf.push(13);
        continue;
      }
      if (c22 >= 48 && c22 <= 55) {
        // Legacy octal literals.
        let value = i64((c22 - 48) | 0);
        let restore = iter;
        const ref = new Ref<Cursor>(iter);
        const result = iterator.next(ref);
        iter = ref.value;
        if (!result) {
          if (value === 0n) {
            buf.push(0);
            return;
          }
          // Line continuations are not valid in this single-line mode.
          throw new ThrownRuntimeErrorError(syntaxError());
        }
        const c = iter.c;
        if (c >= 48 && c <= 55) {
          value = wrapI64(wrapI64(value * 8n) + i64((c - 48) | 0));
          restore = iter;
          const ref = new Ref<Cursor>(iter);
          const result = iterator.next(ref);
          iter = ref.value;
          if (!result) throw new ThrownRuntimeErrorError(syntaxError());
          const iterC = iter.c;
          if (iterC >= 48 && iterC <= 55) {
            const temp = wrapI64(wrapI64(value * 8n) + i64((iterC - 48) | 0));
            if (temp < 0x100n) {
              value = temp;
            } else {
              // An 8 or 9 after octal digits is consumed
              // without contributing (original behavior).
              iter = restore;
            }
          } else if (!(iterC === 56 || iterC === 57)) {
            iter = restore;
          }
        } else if (!(c === 56 || c === 57)) {
          iter = restore;
        }
        iter = iter.withC(int(value));
      } else if (c22 === 56 || c22 === 57) {
        iter = iter.withC(c22);
      } else if (c22 === 120) {
        // 2-digit hexadecimal.
        let value: i32 = 0;
        for (let i = 0; i < 2; i++) {
          const ref = new Ref<Cursor>(iter);
          const result = iterator.next(ref);
          iter = ref.value;
          if (!result) throw new ThrownRuntimeErrorError(syntaxError());
          const d = hexDigitValueU32(iter.c >>> 0);
          if (d !== null) value = Math.imul(value, 16) | 0 | d;
          else throw new ThrownRuntimeErrorError(syntaxError());
        }
        iter = iter.withC(value);
      } else if (c22 === 117) {
        let value: i64 = 0n;
        const ref = new Ref<Cursor>(iter);
        const result = iterator.next(ref);
        iter = ref.value;
        if (!result) throw new ThrownRuntimeErrorError(syntaxError());
        let c: i32 = iter.c;
        if (c === 123) {
          // Variable-length `\u{...}`: validate every digit
          // up to '}' even when out of range (original
          // behavior); the clamp prevents i64 overflow.
          let isFirst: boolean = true;
          let outOfRange: boolean = false;
          for (;;) {
            const ref = new Ref<Cursor>(iter);
            const result = iterator.next(ref);
            iter = ref.value;
            if (!result) throw new ThrownRuntimeErrorError(syntaxError());
            c = iter.c;
            if (c === 125) {
              if (isFirst) throw new ThrownRuntimeErrorError(syntaxError());
              break;
            }
            const d = hexDigitValueU32(c >>> 0);
            if (d !== null) {
              if (value <= 0x10ffffn) value = wrapI64(value * 16n) | i64(d);
              if (value > 0x10ffffn) outOfRange = true;
            } else {
              // Ran out of input before the closing `}`.
              throw new ThrownRuntimeErrorError(syntaxError());
            }
            isFirst = false;
          }
          if (outOfRange) {
            // Out of range: stop decoding, keeping what was
            // decoded so far (original behavior).
            return;
          }
        } else {
          // Fixed-length `\uHHHH`.
          let j: usize = 0;
          while (j < 4) {
            const d = hexDigitValueU32(c >>> 0);
            if (d !== null) value = wrapI64(value * 16n) | i64(d);
            else throw new ThrownRuntimeErrorError(syntaxError());
            if (j < 3) {
              const ref = new Ref<Cursor>(iter);
              const result = iterator.next(ref);
              iter = ref.value;
              if (!result) throw new ThrownRuntimeErrorError(syntaxError());
              c = iter.c;
            }
            j++;
          }
        }
        iter = iter.withC(int(value & 0xffffffffn) | 0);
      } else {
        if (c22 === 13 || c22 === 10 || c22 === 8232 || c22 === 8233) throw new ThrownRuntimeErrorError(syntaxError());
        iter = iter.withC(c22);
      }
    }
    if (iter.c === -1) throw new ThrownRuntimeErrorError(syntaxError());
    if (iter.c >= 0 && iter.c <= 127) {
      buf.push(iter.c);
    } else {
      const part = zeros(4);
      const len = encodeWtf8Rune(part, iter.c >>> 0);
      buf.add(part.subarray(0, len));
    }
  }
}

// From src/runtime/bake/dev_server/js_escape.rs:
// Decodes JavaScript string escape sequences from UTF-8 text into UTF-8
// bytes for the error-report endpoint. Ported from the old TOML lexer's
// `decode_escape_sequences` (single-line mode), preserving its lenient
// semantics exactly.
