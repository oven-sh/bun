// What is between the quotes of a string, and numbers
import { ch } from "dough";
import { Vec8, display, storeWtf8, wtf8SequenceLength } from "../../rust/bytes.ts";
import { indexOfNeedsEscape } from "../../rust/search.ts";
import { addBmpEscape, addPairEscape, decodeOr, hexDigit } from "./text.ts";

function needsNoEscape(c: i32, isAsciiOnly: boolean): boolean {
  if (c <= 0x7e) return c >= 0x20 && c !== ch("\\") && c !== ch('"') && c !== ch("'") && c !== ch("`") && c !== ch("$");
  return !isAsciiOnly && c !== 0xfeff && c !== 0x2028 && c !== 0x2029 && (c < 0xd800 || c > 0xdfff);
}

function addEscaped(out: Vec8, c: i32, next: i32, quote: u8, isJson: boolean): void {
  switch (c) {
    case 0x07:
      return out.addText(isJson ? "\\u0007" : "\\x07");
    case 0x08:
      return out.addText("\\b");
    case 0x0c:
      return out.addText("\\f");
    case 0x0a:
      return out.addText(quote === ch("`") ? "\n" : "\\n");
    case 0x0d:
      return out.addText("\\r");
    case 0x0b:
      return out.addText(isJson ? "\\u000B" : "\\v");
    case ch("\\"):
      return out.addText("\\\\");
    case ch('"'):
    case ch("'"):
    case ch("`"):
      if (quote === c) out.push(ch("\\"));
      return out.push(c);
    case ch("$"):
      return out.addText(quote === ch("`") && next === ch("{") ? "\\$" : "$");
    case 0x09:
      return out.addText(quote === ch("`") ? "\t" : "\\t");
  }
  if (c <= 0xff && !isJson) {
    out.addText("\\x");
    out.push(hexDigit((c >> 4) & 15));
    out.push(hexDigit(c & 15));
  } else if (c <= 0xffff) addBmpEscape(out, c >>> 0);
  else addPairEscape(out, c >>> 0);
}

export function writePreQuoted(out: Vec8, text: Uint8Array, quote: u8, isAsciiOnly: boolean, isJson: boolean): void {
  for (let i = 0; i < text.length;) {
    const width = wtf8SequenceLength(text[i]);
    const after = Math.min(i + width, text.length);
    const c = width === 1 ? text[i] : decodeOr(text.subarray(i, after), width, 0);
    if (needsNoEscape(c, isAsciiOnly)) {
      const more = indexOfNeedsEscape(text.subarray(after), quote);
      if (more < 0) return out.add(text.subarray(i));
      out.add(text.subarray(i, after + more));
      i = after + more;
    } else {
      addEscaped(out, c, after < text.length ? text[after] : -1, quote, isJson);
      i = after;
    }
  }
}

export function quoted(text: Uint8Array): string {
  if (text.every(c => c >= 0x20 && c <= 127 && c !== ch('"'))) return `"${display(text)}"`;
  const out = new Vec8();
  writePreQuoted(out, text, ch('"'), false, true);
  return `"${display(out.view())}"`;
}

export function writePreQuoted16(out: Vec8, text: Uint16Array, quote: u8, isAsciiOnly: boolean): void {
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (needsNoEscape(c, isAsciiOnly)) out.commit(storeWtf8(out.spare(4), c));
    else addEscaped(out, c, i + 1 < text.length ? text[i + 1] : -1, quote, false);
  }
}

/** Of two that are as near, Rust prints the upper one and JavaScript the even one. */
function shortest(x: number): string {
  const text = String(x);
  const digits = x.toExponential().replace(".", "").split("e")[0];
  if (digits.length < 16 || x.toExponential(40).replace(".", "").split("e")[0] !== (digits + "5").padEnd(41, "0")) return text;
  const end = text.includes("e") ? text.indexOf("e") : text.length;
  return text.slice(0, end - 1) + String.fromCharCode(text.charCodeAt(end - 1) + 1) + text.slice(end);
}

/** The shortest digits that identify it, without an exponent */
function withoutExponent(x: number): string {
  const text = shortest(x);
  const e = text.indexOf("e");
  if (e < 0) return x === Infinity ? "inf" : text;
  const digits = text.slice(0, e).replace(".", "");
  const exponent = Number(text.slice(e + 1)) | 0;
  return exponent < 0 ? "0." + "0".repeat(-exponent - 1) + digits : digits.padEnd(exponent + 1, "0");
}

export function printNonNegative(out: Vec8, x: number): void {
  let n = x >>> 0;
  if (n !== x) return out.addText(withoutExponent(x));
  if (n < 10) return out.push(ch("0") + n);
  let count = 1;
  let power = 10;
  for (; power <= n; power *= 10) count++;
  if (n * 10 === power && count >= 5 && count <= 10) return out.addText("1e" + (count - 1));
  const room = out.spare(count);
  for (let i = count - 1; i >= 0; i--, n = (n / 10) >>> 0) room[i] = ch("0") + (n % 10);
  out.commit(count);
}
