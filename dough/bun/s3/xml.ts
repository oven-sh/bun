"use dough";
"use on demand";
// As much of XML as responses have. What is not well-formed is refused.

import { withUtf8 } from "dough";
import { stopIn } from "../simd/scan.ts";

const DEEPEST = 256;
const NAMED = new Map<string, string>([
  ["lt", "<"],
  ["gt", ">"],
  ["amp", "&"],
  ["quot", '"'],
  ["apos", "'"],
]);

export class Element {
  readonly children: Element[] = [];
  private words = "";

  constructor(readonly name: string) {}

  add(text: string): void {
    this.words += text;
  }

  /** Null if there is more to it */
  get text(): string | null {
    return this.children.length === 0 ? this.words : null;
  }

  all(name: string): Element[] {
    return this.children.filter(each => each.name === name);
  }

  textOf(name: string): string | null {
    return this.children.find(each => each.name === name)?.text ?? null;
  }
}

function isBlank(c: int): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

function isAllowed(code: number): boolean {
  return code >= 32 ? code < 0xd800 || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff) : code === 9 || code === 10 || code === 13;
}

function beginsName(c: int): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 58 || c >= 0xc0;
}

function isInName(c: int): boolean {
  return beginsName(c) || (c >= 48 && c <= 57) || c === 45 || c === 46 || c === 0xb7;
}

function referredTo(name: string): string | null {
  if (!name.startsWith("#")) return NAMED.get(name) ?? null;
  const isHex = name.startsWith("#x"), digits = name.slice(isHex ? 2 : 1);
  if (digits === "" || ![...digits].every(c => (isHex ? "0123456789abcdefABCDEF" : "0123456789").includes(c))) return null;
  const code = parseInt(digits, isHex ? 16 : 10);
  return isAllowed(code) ? String.fromCodePoint(code >>> 0) : null;
}

function resolved(text: string): string | null {
  let out = "", at = 0;
  for (let start = text.indexOf("&"); start >= 0; start = text.indexOf("&", at)) {
    const end = text.indexOf(";", start), found = end < 0 ? null : referredTo(text.slice(start + 1, end));
    if (found === null) return null;
    out += text.slice(at, start) + found;
    at = end + 1;
  }
  return at === 0 ? text : out + text.slice(at);
}

class Reader {
  private at: int = 0;
  private readonly open: Element[] = [];
  root: Element | null = null;

  constructor(private readonly text: string) {}

  /** -1 at the end */
  private get next(): int {
    return this.at < this.text.length ? this.text.charCodeAt(this.at) : -1;
  }

  /** Whether there were any */
  private skipBlanks(): boolean {
    const start = this.at;
    while (isBlank(this.next)) this.at++;
    return this.at > start;
  }

  private name(): string {
    const start = this.at;
    if (beginsName(this.next)) while (isInName(this.next)) this.at++;
    return this.text.slice(start, this.at);
  }

  private skip(expected: string): boolean {
    if (!this.text.startsWith(expected, this.at)) return false;
    this.at += expected.length;
    return true;
  }

  private skipOne(expected: int): boolean {
    if (this.next !== expected) return false;
    this.at++;
    return true;
  }

  private upTo(end: string): string | null {
    const start = this.at, found = this.text.indexOf(end, start);
    if (found < 0) return null;
    this.at = found + end.length;
    return this.text.slice(start, found);
  }

  private attribute(seen: Set<string>): boolean {
    const name = this.name();
    if (name === "" || seen.has(name)) return false;
    seen.add(name);
    this.skipBlanks();
    if (!this.skip("=")) return false;
    this.skipBlanks();
    const value = this.skip('"') ? this.upTo('"') : this.skip("'") ? this.upTo("'") : null;
    return value !== null && !value.includes("<") && resolved(value) !== null;
  }

  private begin(): boolean {
    const made = new Element(this.name()), above = this.open.at(-1);
    if (made.name === "" || (above === undefined && this.root !== null) || this.open.length >= DEEPEST) return false;
    above?.children.push(made);
    this.root ??= made;
    if (this.skipOne(62)) return this.open.push(made) > 0;
    for (const seen = new Set<string>(); ; ) {
      const isApart = this.skipBlanks();
      if (this.skip("/>")) return true;
      if (this.skip(">")) return this.open.push(made) > 0;
      if (!isApart || !this.attribute(seen)) return false;
    }
  }

  private end(): boolean {
    const name = this.open.pop()?.name;
    if (name === undefined || !this.skip(name)) return false;
    this.skipBlanks();
    return this.skipOne(62);
  }

  private characters(into: Element | undefined): boolean {
    if (into === undefined) return this.skipBlanks();
    const isVerbatim = this.next === 60 && this.skip("<![CDATA[");
    const raw = this.upTo(isVerbatim ? "]]>" : "<");
    if (raw === null || raw.includes("]]>")) return false;
    if (!isVerbatim) this.at--;
    const text = isVerbatim ? raw : resolved(raw);
    if (text !== null) into.add(text);
    return text !== null;
  }

  private step(): boolean {
    if (!this.skipOne(60)) return this.characters(this.open.at(-1));
    if (this.skipOne(47)) return this.end();
    if (this.skipOne(63)) return this.name() !== "" && this.upTo("?>") !== null;
    if (this.next !== 33) return this.begin();
    if (this.skip("!--")) return this.upTo("--") !== null && this.skipOne(62);
    if (this.root === null && this.skip("!DOCTYPE")) return this.upTo(">")?.includes("[") === false;
    this.at--;
    return this.text.startsWith("<![CDATA[", this.at) && this.characters(this.open.at(-1));
  }

  read(): boolean {
    while (this.at < this.text.length) if (!this.step()) return false;
    return this.open.length === 0;
  }
}

function hasControls(bytes: Uint8Array): boolean {
  for (let at = stopIn(bytes, 1, 0, bytes.length, 0, 0, 32); at < bytes.length; at = stopIn(bytes, 1, at + 1, bytes.length, 0, 0, 32)) {
    if (!isBlank(bytes[at])) return true;
  }
  return false;
}

export function parseXml(text: string): Element | null {
  if (text.includes("\ufffe") || text.includes("\uffff") || withUtf8(text, hasControls)) return null;
  const reader = new Reader(text.replaceAll("\r\n", "\n").replaceAll("\r", "\n"));
  return reader.read() ? reader.root : null;
}
