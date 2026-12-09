import { Buffer } from "./bytes.ts";

class $CodedUriError extends URIError {
  code = "ERR_INVALID_URI";

  $isNameless(): void {}

  toString(): string {
    return this.name + " [" + this.code + "]: " + this.message;
  }
}

export type ParsedUrlQuery = $Record<string | Gc<string[]> | undefined>;

function digit(c: int): int {
  return c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1;
}

export function unescapeBuffer(s: string, hasSpaces: boolean = false): Buffer {
  const bytes: u8[] = [];
  for (let i = 0; i < s.length; i++) {
    const high = s.charCodeAt(i) === 37 && i + 2 < s.length ? digit(s.charCodeAt(i + 1)) : -1, low = high < 0 ? -1 : digit(s.charCodeAt(i + 2));
    bytes.push((low >= 0 ? high * 16 + low : hasSpaces && s[i] === "+" ? 32 : s.charCodeAt(i)) & 255);
    if (low >= 0) i += 2;
  }
  return Buffer.from(bytes);
}

export function unescape(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return unescapeBuffer(s).toString();
  }
}

export function escape<T>(x: T): string {
  const s = $textOf(x);
  if (!s.isWellFormed()) throw new $CodedUriError("URI malformed");
  return encodeURIComponent(s);
}

function hasEscape(s: string): boolean {
  for (let at = s.indexOf("%"); at >= 0 && at + 2 < s.length; at = s.indexOf("%", at + 1)) if (digit(s.charCodeAt(at + 1)) >= 0 && digit(s.charCodeAt(at + 2)) >= 0) return true;
  return false;
}

function decoded(s: string, options): string {
  if (options != null && "decodeURIComponent" in options && typeof options.decodeURIComponent === "function") return s === "" ? s : $textOf(options.decodeURIComponent(s.$$replaceAll("+", "%20")));
  const spaced = s.$$replaceAll("+", " ");
  return hasEscape(spaced) ? unescape(spaced) : spaced;
}

function mark(given, otherwise: string): string {
  return given ? $textOf(given) : otherwise;
}

export function parse(given, separator?, equals?, options?): ParsedUrlQuery {
  const all = new $Record<string | Gc<string[]> | undefined>(), between = mark(equals, "="), text: string = typeof given === "string" ? given : "";
  let left: number = options !== undefined && "maxKeys" in options ? (options.maxKeys ?? 1000) : 1000;
  all.$makeBare();
  for (const pair of text.split(mark(separator, "&"))) {
    if (pair !== "") {
      const at = pair.indexOf(between), key = decoded(at < 0 ? pair : pair.slice(0, at), options), value = at < 0 ? "" : decoded(pair.slice(at + between.length), options), old = all.$own(key);
      if (old === undefined) all.$set(key, value);
      else if (typeof old === "string") all.$set(key, [old, value]);
      else old.push(value);
    }
    if (--left === 0) break;
  }
  return all;
}

function plain<T>(x: T): string {
  return $asMade(x, (it): string => (typeof it === "string" || typeof it === "boolean" || typeof it === "bigint" || (typeof it === "number" && isFinite(it)) ? $textOf(it) : ""));
}

export function stringify<T>(from: T, separator?, equals?, options?): string {
  if (typeof from !== "object" || from === null) return "";
  const all: string[] = [], encoded = (s: string): string => (options != null && "encodeURIComponent" in options && typeof options.encodeURIComponent === "function" ? $textOf(options.encodeURIComponent(s)) : escape(s));
  $eachProperty(from, (key, value) => {
    const head = encoded(key) + mark(equals, "=");
    $asMade(value, it => {
      if ($kindOf(it) === $Kind.List) for (const item of it) all.push(head + encoded(plain(item)));
      else all.push(head + encoded(plain(it)));
    });
  });
  return all.join(mark(separator, "&"));
}

export { parse as decode, stringify as encode };
