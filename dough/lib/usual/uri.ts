const MARKS = "-_.!~*'()", RESERVED = ";/?:@&=+$,#";

function encode(s: string, kept: string): string {
  if (!s.isWellFormed()) throw new URIError("String contained an illegal UTF-16 sequence.");
  const out = new TextBuilder();
  for (const c of new TextEncoder().encode(s)) {
    if (c < 128 && ((c ^ 48) < 10 || ((c | 32) >= 97 && (c | 32) <= 122) || kept.includes($single(c)))) out.addCode(c);
    else out.add((c < 16 ? "%0" : "%") + c.toString(16).toUpperCase());
  }
  return out.finish();
}

function byteAt(s: string, i: int): u8 {
  const digit = (at: int): int => (at < s.length ? "0123456789abcdef".indexOf($single(s.charCodeAt(at) < 65 ? s.charCodeAt(at) : s.charCodeAt(at) | 32)) : -1);
  const high = digit(i + 1), low = digit(i + 2);
  if (i >= s.length || s.charCodeAt(i) !== 37 || high < 0 || low < 0) throw new URIError("URI error");
  return (high * 16 + low) & 255;
}

function decode(s: string, kept: string): string {
  const out = new TextBuilder();
  let done = 0;
  for (let i = s.indexOf("%"); i >= 0; i = s.indexOf("%", done)) {
    out.addPart(s, done, i);
    const first = byteAt(s, i), bytes = new Uint8Array(first < 0xc0 ? 1 : first < 0xe0 ? 2 : first < 0xf0 ? 3 : 4);
    for (let k = 0; k < bytes.length; k++) bytes[k] = byteAt(s, i + 3 * k);
    const text = validUtf8(bytes);
    if (text === null) throw new URIError("URI error");
    done = i + 3 * bytes.length;
    out.add(kept.includes(text) ? s.slice(i, done) : text);
  }
  out.addPart(s, done, s.length);
  return out.finish();
}

export function encodeURIComponent<T>(x: T): string {
  return encode($textOf(x), MARKS);
}

export function encodeURI<T>(x: T): string {
  return encode($textOf(x), MARKS + RESERVED);
}

export function decodeURIComponent<T>(x: T): string {
  return decode($textOf(x), "");
}

export function decodeURI<T>(x: T): string {
  return decode($textOf(x), RESERVED);
}

export function escape<T>(x: T): string {
  const s = $textOf(x), out = new TextBuilder();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 128 && ((c ^ 48) < 10 || ((c | 32) >= 97 && (c | 32) <= 122) || "@*_+-./".includes(s[i]))) out.addCode(c);
    else out.add((c < 256 ? "%" : "%u") + c.toString(16).toUpperCase().padStart(c < 256 ? 2 : 4, "0"));
  }
  return out.finish();
}

export function unescape<T>(x: T): string {
  const s = $textOf(x), out = new TextBuilder();
  for (let i = 0; i < s.length; i++) {
    const from = s.startsWith("%u", i) ? i + 2 : i + 1, end = from + (from - i) * 2, hex = s[i] === "%" && end <= s.length ? s.slice(from, end) : "";
    if (hex === "" || ![...hex].every(c => "0123456789abcdefABCDEF".includes(c))) out.add(s[i]);
    else out.addCode(parseInt(hex, 16) & 0xffff), (i = end - 1);
  }
  return out.finish();
}
