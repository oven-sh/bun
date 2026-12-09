"use dough";
"use on demand";
import { before, lowered } from "../net/ascii.ts";
import { startsWith } from "./bytes.ts";
import table from "./mime-types.txt" with { type: "text" };

export const TEXT = "text/plain;charset=utf-8";
export const HTML = "text/html;charset=utf-8";
export const JSON_TYPE = "application/json;charset=utf-8";
export const OTHER = "application/octet-stream";
export const URL_ENCODED = "application/x-www-form-urlencoded;charset=UTF-8";
const CSS = "text/css;charset=utf-8";
const JAVASCRIPT = "text/javascript;charset=utf-8";
const WASM = "application/wasm";

const LONG_FORMS = new Map<string, string>([
  ["application/webassembly", WASM],
  ["application/javascript", JAVASCRIPT],
  ["text/javascript", JAVASCRIPT],
  ["text/jsx", JAVASCRIPT],
  ["application/json", JSON_TYPE],
  ["application/x-www-form-urlencoded", URL_ENCODED],
  ["text/css", CSS],
  ["text/html", HTML],
  ["text/plain", TEXT],
]);

/** What is sent for the type that a script has given. */
export function longForm(given: string): string {
  return LONG_FORMS.get(given) ?? given;
}

let byName: Map<string, string> | null = null;

function readTable(): Map<string, string> {
  const all = new Map<string, string>();
  for (const line of table.split("\n")) {
    const words = line.split(" ");
    for (const extension of words.slice(1)) all.set(extension, longForm(words[0]));
  }
  return all;
}

export function isCommon(type: string): boolean {
  return LONG_FORMS.has(type) || type === TEXT || type === HTML || type === JSON_TYPE || type === OTHER;
}

export function isRegistered(type: string): boolean {
  return type.includes("/") && !type.includes("\n") && (table.includes("\n" + type + " ") || table.includes("\n" + type + "\n"));
}

export function byExtension(path: string): string | null {
  const dot = path.lastIndexOf(".");
  return dot <= path.lastIndexOf("/") + 1 ? null : ((byName ??= readTable()).get(lowered(path.slice(dot + 1))) ?? null);
}

/** The common types lose their parameters. */
export function usualForm(type: string): string {
  const slash = type.indexOf("/");
  if (slash < 0) return type;
  if (slash === 0 || type.startsWith("*") || slash + 1 === type.length) return OTHER;
  const essence = before(type, ";");
  if (essence === "application/geo+json") return JSON_TYPE;
  if (essence === OTHER || essence === WASM) return essence;
  return essence === "application/json" || (essence.startsWith("text/") && essence !== "text/jsx") ? (LONG_FORMS.get(essence) ?? type) : type;
}

/** A browser does not show it, so it should be told what to call the file. `type` is in the usual form. */
export function isDownloaded(type: string): boolean {
  return type !== JSON_TYPE && type !== WASM && !["font/", "text/", "image/", "audio/", "video/"].some(kind => type.startsWith(kind));
}

const SIGNED = ["image/bmp", "image/jpeg", "image/tiff", "image/tiff", "image/gif", "image/png"];
const SIGNATURES = [
  [0x42, 0x4d],
  [0xff, 0xd8, 0xff],
  [0x49, 0x49, 0x2a, 0],
  [0x4d, 0x4d, 0, 0x2a],
  [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
].map(bytes => new Uint8Array(bytes));

export function sniff(bytes: Uint8Array): string | null {
  for (let i = 0; i < SIGNATURES.length; i++) if (startsWith(bytes, 0, SIGNATURES[i])) return SIGNED[i];
  return null;
}

/** The boundary of a form, which is empty if it is encoded like a query. Null if it is no form. */
export function boundaryOf(type: string): string | null {
  const lower = lowered(type);
  if (lower.includes("application/x-www-form-urlencoded")) return "";
  if (!lower.includes("multipart/form-data")) return null;
  let isQuoted = false;
  for (let i = 0; i < type.length; i++) {
    if (type[i] === '"') isQuoted = !isQuoted;
    else if (type[i] === "\\" && isQuoted) i++;
    if (type[i] !== ";" || isQuoted) continue;
    const rest = type.slice(i + 1).trimStart();
    if (!lowered(rest.slice(0, 9)).startsWith("boundary=")) continue;
    const value = before(rest.slice(9), ";");
    if (rest.length === 9) return null;
    return !value.startsWith('"') ? value : value.length > 1 && value.endsWith('"') ? value.slice(1, -1) : null;
  }
  return null;
}
