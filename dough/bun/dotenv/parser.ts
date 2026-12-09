import { ch, int, latin1 } from "dough";
import { Vec8, bytesOf, isText, startsWithText, trimmed } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfAny } from "../rust/search.ts";

const BYTES_WHITESPACE_CHARS = bytesOf("\t\x0b\x0c \n\r");

export class Parser implements Value {
  constructor(
    public pos: usize,
    readonly src: Bytes,
    readonly valueBuffer: View<Vec8>,
  ) {}

  skipLine(): void {
    const i = indexOfAny(this.src.subarray(this.pos), "\n\r");
    if (i >= 0) {
      this.pos += i + 1;
      return;
    }
    this.pos = this.src.length;
  }

  skipWhitespaces(): void {
    let i: usize = this.pos;
    while (i < this.src.length) {
      if (BYTES_WHITESPACE_CHARS.indexOf(this.src[i]) < 0) break;
      i++;
    }
    this.pos = i;
  }

  parseKey<CHECK_EXPORT extends Exact<boolean>>(checkExport: CHECK_EXPORT): Bytes | null {
    if (checkExport) this.skipWhitespaces();
    const start = this.pos;
    let end: usize = start;
    while (end < this.src.length) {
      if (
        (this.src[end] >= ch("a") && this.src[end] <= ch("z")) ||
        (this.src[end] >= ch("A") && this.src[end] <= ch("Z")) ||
        (this.src[end] >= ch("0") && this.src[end] <= ch("9")) ||
        this.src[end] === ch("_") ||
        this.src[end] === ch("-") ||
        this.src[end] === ch(".")
      ) {
        end++;
        continue;
      }
      break;
    }
    if (end < this.src.length && start < end) {
      this.pos = end;
      this.skipWhitespaces();
      if (this.pos < this.src.length) {
        if (checkExport) {
          if (end < this.pos && isText(this.src.subarray(start, end), "export")) {
            const key = this.parseKey(false);
            if (key !== null) return key;
          }
        }
        if (this.src[this.pos] === ch("=")) {
          this.pos++;
          return this.src.subarray(start, end);
        }
        if (this.src[this.pos] === ch(":")) {
          const next = this.pos + 1;
          let found: int;
          if (next < this.src.length && ((found = BYTES_WHITESPACE_CHARS.indexOf(this.src[next])), found >= 0)) {
            this.pos += 2;
            return this.src.subarray(start, end);
          }
        }
      }
    }
    this.pos = start;
    return null;
  }

  parseQuoted<QUOTE extends Exact<usize>>(quote: QUOTE): View<Uint8Array> | null {
    const start = this.pos;
    this.valueBuffer.truncate(0);
    let end: usize = start + 1;
    while (end < this.src.length) {
      if (this.src[end] === ch("\\")) {
        end++;
      } else {
        const q = this.src[end];
        if (q === quote) {
          end++;
          // The first unescaped closing quote always terminates the value.
          // Any trailing content on the same line is discarded (node/dotenv).
          this.pos = end;
          this.skipLine();
          let i: usize = start;
          while (i < end) {
            if (this.src[i] === ch("\\")) {
              if (quote === ch('"')) {
                const it = this.src[i + 1];
                if (it === ch("n")) {
                  this.valueBuffer.push(ch("\n"));
                  i += 2;
                } else if (it === ch("r")) {
                  this.valueBuffer.push(ch("\r"));
                  i += 2;
                } else {
                  this.valueBuffer.add(this.src.subarray(i, i + 2));
                  i += 2;
                }
              } else {
                this.valueBuffer.push(ch("\\"));
                i++;
              }
            } else if (this.src[i] === ch("\r")) {
              i++;
              if (i >= end || this.src[i] !== ch("\n")) this.valueBuffer.push(ch("\n"));
            } else {
              const c = this.src[i];
              this.valueBuffer.push(c);
              i++;
            }
          }
          return this.valueBuffer.view();
        }
      }
      end++;
    }
    return null;
  }

  parseValue<IS_PROCESS extends Exact<boolean>>(isProcess: IS_PROCESS): View<Uint8Array> {
    const start = this.pos;
    this.skipWhitespaces();
    let end: usize = this.pos;
    if (end >= this.src.length) return this.src.subarray(this.src.length);
    let quotedLen: usize | null;
    switch (this.src[end]) {
      case ch("`"): {
        const it = this.parseQuoted(96);
        quotedLen = it !== null ? it.length : null;
        break;
      }
      case ch('"'): {
        const it = this.parseQuoted(34);
        quotedLen = it !== null ? it.length : null;
        break;
      }
      case ch("'"): {
        const it = this.parseQuoted(39);
        quotedLen = it !== null ? it.length : null;
        break;
      }
      default:
        quotedLen = null;
    }
    if (quotedLen !== null) {
      const value = this.valueBuffer.view().subarray(0, quotedLen);
      if (isProcess) return value;
      return value.subarray(1, value.length - 1);
    }
    end = start;
    while (end < this.src.length) {
      if (this.src[end] === ch("#") || this.src[end] === ch("\r") || this.src[end] === ch("\n")) break;
      end++;
    }
    this.pos = end;
    return trimmed(this.src.subarray(start, end), WHITESPACE_CHARS);
  }

  expandValue(map: Variables, value: Uint8Array): View<Uint8Array> | null {
    if (value.length < 2) return null;
    this.valueBuffer.truncate(0);
    if (!Parser.expandInto(map, value, this.valueBuffer, 0)) return null;
    return this.valueBuffer.view();
  }

  /**
   * Left-to-right expansion of `$NAME` / `${NAME}` / `${NAME:-default}`.
   * `${...}` locates its matching `}` by depth (`${` opens, `}` closes,
   * `\x` skipped); malformed forms fall through as literal text. The `:-`
   * default clause is expanded recursively.
   */
  static expandInto(map: Variables, value: Uint8Array, out: Vec8, depth: u8): boolean {
    let pos: usize = 0;
    let changed: boolean = false;
    while (pos < value.length) {
      const b = value[pos];
      if (b === ch("\\") && pos + 1 < value.length && value[pos + 1] === ch("$")) {
        out.push(ch("$"));
        pos += 2;
        changed = true;
        continue;
      }
      if (b !== ch("$") || pos + 1 >= value.length) {
        out.push(b);
        pos++;
        continue;
      }
      const next = value[pos + 1];
      if (next === ch("{")) {
        const innerStart = pos + 2;
        let close: usize | null;
        let i: usize = innerStart;
        let nest: usize = 1;
        for (;;) {
          if (i >= value.length) {
            close = null;
            break;
          }
          if (value[i] === ch("\\") && i + 1 < value.length) {
            i += 2;
          } else if (value[i] === ch("$") && i + 1 < value.length && value[i + 1] === ch("{")) {
            nest++;
            i += 2;
          } else if (value[i] === ch("}")) {
            nest--;
            if (nest === 0) {
              close = i;
              break;
            }
            i++;
          } else {
            i++;
          }
        }
        if (close === null) {
          out.add(value.subarray(pos));
          pos = value.length;
          continue;
        }
        changed = true;
        const inner = value.subarray(innerStart, close);
        const it = inner.findIndex(cOf => !isIdent(cOf));
        const keyEnd = it >= 0 ? it : inner.length;
        const key = inner.subarray(0, keyEnd);
        const rest = inner.subarray(keyEnd);
        let default_: View<Uint8Array>;
        if (rest.length === 0) {
          const v = valueOf(map, key);
          if (v !== null) out.add(v);
        } else if (startsWithText(rest, ":-")) {
          default_ = rest.subarray(2);
          const v = valueOf(map, key);
          if (v !== null) {
            out.add(v);
          } else if (depth < 200) {
            Parser.expandInto(map, default_, out, depth + 1);
          } else {
            out.add(default_);
          }
        } else {
          out.add(value.subarray(pos, close + 1));
        }
        pos = close + 1;
        continue;
      }
      if (isIdent(next)) {
        changed = true;
        const keyStart = pos + 1;
        let k: usize = keyStart;
        while (k < value.length && isIdent(value[k])) k++;
        const v = valueOf(map, value.subarray(keyStart, k));
        if (v !== null) out.add(v);
        pos = k;
        continue;
      }
      out.push(ch("$"));
      pos++;
    }
    return changed;
  }
}

const WHITESPACE_CHARS = "\t\x0b\x0c \n\r";

function isIdent(b: u8): boolean {
  if ((b >= ch("a") && b <= ch("z")) || (b >= ch("A") && b <= ch("Z")) || (b >= ch("0") && b <= ch("9")) || b === ch("_")) return true;
  return false;
}

/** Each code unit stands for a byte. */
export type Variables = Map<string, string>;

function valueOf(map: Variables, name: Uint8Array): Bytes | null {
  const value = map.get(latin1(name));
  return value === undefined ? null : bytesOf(value);
}

export function parseDotEnv(src: Bytes, map: Variables, overrides: boolean, expands: boolean): void {
  const parser = new Parser(0, startsWithText(src, "\xef\xbb\xbf") ? src.subarray(3) : src, new Vec8());
  const added = new Set<string>();
  while (parser.pos < parser.src.length) {
    const key = parser.parseKey(true);
    if (key === null) {
      parser.skipLine();
      continue;
    }
    const name = latin1(key);
    const value = latin1(parser.parseValue(false));
    if (!map.has(name)) added.add(name);
    if (overrides || added.has(name)) map.set(name, value);
  }
  if (!expands) return;
  for (const name of added) {
    const expanded = parser.expandValue(map, bytesOf(map.get(name)!));
    if (expanded !== null) map.set(name, latin1(expanded));
  }
}
