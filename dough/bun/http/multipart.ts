"use dough";
"use on demand";
// multipart/form-data, from runtime/webcore/FormData.rs and Blob.rs
import { findStopByte, latin1, withUtf8 } from "dough";
import { before, lowered } from "../net/ascii.ts";
import type { Queue } from "../net/queue.ts";
import { indexOf, lastIndexOf } from "../simd/scan.ts";
import { byExtension, OTHER, sniff } from "./mime.ts";

const encoder = new TextEncoder();
const EMPTY_LINE = encoder.encode("\r\n\r\n");

export const enum Text {
  Name,
  FileName,
  Value,
}

/** By what the text is: what stands for a carriage return, a line feed and a quote */
const ESCAPES = ["%0D%0A", "%0D%0A", "%22", "%0D", "%0A", "%22", "\r\n", "\r\n", '"'];

export function addEscaped(to: Queue, text: string, what: Text): void {
  withUtf8(text, bytes => {
    let from = 0;
    const quote = what === Text.Value ? 13 : 34;
    for (let i = findStopByte(bytes, 0, quote, quote, 14); i < bytes.length; i = findStopByte(bytes, i + 1, quote, quote, 14)) {
      const c = bytes[i];
      if (c !== 13 && c !== 10 && c !== 34) continue;
      to.add(bytes.subarray(from, i));
      to.addLatin1(ESCAPES[3 * what + (c === 13 ? 0 : c === 10 ? 1 : 2)]);
      if (c === 13 && what !== Text.FileName && i + 1 < bytes.length && bytes[i + 1] === 10) i++;
      from = i + 1;
    }
    to.add(bytes.subarray(from));
  });
}

function trimmed(text: string, alsoSemicolons: boolean): string {
  const isBlank = (i: int): boolean => text[i] === " " || text[i] === "\t" || (alsoSemicolons && text[i] === ";");
  let from = 0,
    to = text.length;
  while (from < to && isBlank(from)) from++;
  while (to > from && isBlank(to - 1)) to--;
  return text.slice(from, to);
}

/** The texts have a character for each byte. */
export class Part {
  name = "";
  fileName: string | null = null;
  type = "";
  start: int = 0;
  end: int = 0;

  private get isNamed(): boolean {
    return this.name !== "" && this.fileName !== null;
  }

  private readDisposition(given: string): void {
    let value = trimmed(given, false);
    if (lowered(value.slice(0, 10)) === "form-data;") value = trimmed(value.slice(10), false);
    for (let equals = value.indexOf("="); equals >= 0; equals = value.indexOf("=")) {
      const key = lowered(trimmed(value.slice(0, equals), true));
      value = value.slice(value.startsWith('"', equals + 1) ? equals + 2 : equals + 1);
      let end = value.indexOf('"');
      while (end > 0 && value[end - 1] === "\\") end = value.indexOf('"', end + 1);
      if (end < 0) end = value.length;
      if (key === "name") this.name = value.slice(0, end);
      if (key === "filename") this.fileName = value.slice(0, end);
      value = value.slice(end + 1);
      if (this.isNamed || !value.includes(";")) return;
      value = value.slice(value.indexOf(";") + 1);
    }
  }

  /** What is wrong, if anything */
  read(bytes: Uint8Array, from: int, to: int): string {
    const end = indexOf(bytes.subarray(0, to), EMPTY_LINE, from);
    if (end < 0) return "is missing header end";
    for (const line of latin1(bytes.subarray(from, end)).split("\r\n")) {
      const colon = line.indexOf(":");
      if (colon < 0) return "is missing header colon separator";
      const key = lowered(line.slice(0, colon)),
        value = line.slice(colon + 1);
      if (key === "content-disposition") this.readDisposition(value);
      else if (key === "content-type" && this.type === "" && isPrintable(value)) this.type = trimmed(value, true);
    }
    this.start = end + 4;
    this.end = bytes[to - 2] === 13 && bytes[to - 1] === 10 ? Math.max(to - 2, end + 4) : to;
    return "";
  }
}

function isPrintable(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 126 || (text.charCodeAt(i) < 32 && text.charCodeAt(i) !== 9)) return false;
  return true;
}

/** Those that have a name, or what is wrong */
export function partsOf(bytes: Uint8Array, boundary: string): Part[] | string {
  if (boundary.length > 72) return "boundary is too long";
  const last = lastIndexOf(bytes, encoder.encode("--" + boundary + "--"), bytes.length);
  if (last < 0) return "missing final boundary";
  const line = encoder.encode("--" + boundary + "\r\n");
  const all = bytes.subarray(0, last);
  const parts: Part[] = [];
  for (let at = indexOf(all, line, 0); at >= 0;) {
    const next = indexOf(all, line, at + line.length);
    const part = new Part();
    const problem = part.read(all, at + line.length, next < 0 ? last : next);
    if (problem !== "") return problem;
    if (part.name !== "") parts.push(part);
    at = next;
  }
  return parts;
}

const essence = (type: string): string => trimmed(before(type, ";"), false);

export function isUtf8JavaScript(declared: string): boolean {
  const type = essence(declared);
  const isKnown = ["javascript", "x-javascript", "ecmascript", "x-ecmascript"].some(s => type === "text/" + s || type === "application/" + s);
  return isKnown && ["", "charset=utf-8", 'charset="utf-8"'].includes(trimmed(declared.slice(type.length), true));
}

const EXECUTABLE = "html htm shtml xhtml xht svg svgz xml xsl xslt js mjs cjs".split(" ");

/** What a browser takes a file of that name for, if it would run it */
function executableType(fileName: string): string | null {
  let end: int = fileName.length;
  while (end > 0 && ". /\\".includes(fileName[end - 1])) end--;
  const dot = end === 0 ? -1 : fileName.lastIndexOf(".", end - 1);
  if (dot < 0) return null;
  const rest = lowered(fileName.slice(dot + 1, end));
  let length = 0;
  while (length < rest.length && "abcdefghijklmnopqrstuvwxyz0123456789_-~".includes(rest[length])) length++;
  return EXECUTABLE.includes(rest.slice(0, length)) ? byExtension("a." + rest.slice(0, length)) : null;
}

/** Null if the type that has been declared stands */
export function typeOverDeclared(fileName: string, declared: string, bytes: Uint8Array): string | null {
  const said = essence(declared);
  if (said === "" || said === OTHER) return byExtension(fileName) ?? executableType(fileName) ?? sniff(bytes);
  const named = executableType(fileName);
  if (named === null || essence(named) === said) return null;
  if (essence(named) !== "application/xml") return named;
  return said === "text/xml" || said === "image/svg+xml" || (said.startsWith("application/") && said.endsWith("xml")) ? null : named;
}
