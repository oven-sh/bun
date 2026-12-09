"use on demand";
import { utf8Of } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiLetter, isText } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { Formatter, formatted, tinted } from "../../rust/formatting.ts";
import { asUtf8, isSameInAnyCase } from "../../rust/highway.ts";
import { ToRef } from "../../rust/pointers.ts";
import { ch, letters } from "dough";
import { escapeControlCharsFmt_BStr, escapeControlCharsFmt_RedactedBStr, forTerminal, writeJsonString_String } from "../bun-core/fmt.ts";
import { enableAnsiColorsStderr } from "../bun-core/output.ts";
import { Encoding, contains, hasPrefix, indexOfAny } from "../bun-core/string/immutable.ts";
import { Header, multiArrayListItemsName, multiArrayListItemsValue } from "../http-types/etag.ts";
import type { Request } from "./index.ts";
import type { Response } from "../http1/response.ts";

/** Starts every line of the trace. The `[fetch]` tag only shows when stderr has colors. */
export function traceLinePrefix(): string {
  "use inline";
  if (enableAnsiColorsStderr()) return "\u001b[0m\u001b[2m[fetch]\u001b[0m ";
  return "";
}

export function headerFormatterFmt(self: Header, f: Formatter): true | null {
  const name = self.name;
  const escapeControlChars2 = forTerminal(self.value);
  const colors = enableAnsiColorsStderr();
  if (colors) {
    f.add(
      `\u001b[0m\u001b[36m${formatted(f => escapeControlCharsFmt_BStr(name, f))}\u001b[0m\u001b[2m: \u001b[0m${formatted(f => escapeControlCharsFmt_RedactedBStr(escapeControlChars2, f))}`,
    );
    return true;
  }
  f.add(
    `${formatted(f => escapeControlCharsFmt_BStr(name, f))}: ${formatted(f => escapeControlCharsFmt_RedactedBStr(escapeControlChars2, f))}`,
  );
  return true;
}

/** Text between the double quotes of a command-line argument. */
const enum QuotedKind {
  Url,
  Text,
  /** With its own quotes and backslashes. */
  Json,
}
type Quoted =
  | { readonly kind: QuotedKind.Url; readonly value: Bytes }
  | { readonly kind: QuotedKind.Text; readonly value: Bytes }
  | { readonly kind: QuotedKind.Json; readonly value: Bytes };

function quotedFmt(self: Quoted, f: Formatter): true | null {
  let rest: Bytes;
  let special: Bytes;
  if (self.kind === QuotedKind.Url || self.kind === QuotedKind.Text) {
    rest = self.value;
    special = letters('"\\$`!');
  } else {
    rest = self.value;
    special = letters("$`!");
  }
  let rest2 = rest;
  for (;;) {
    const i = indexOfAny(rest2, special);
    if (i === null) break;
    if (escapeControlCharsFmt_BStr(rest2.subarray(0, i), f) === null) return null;
    const byte = rest2[i];
    let x: true | null;
    if (self.kind === QuotedKind.Url) {
      const how = Formatter.with(1761607712, 2, null);
      f.add(`%${how.number(byte.toString(16).toUpperCase(), "0x")}`);
      x = true;
    } else if (byte === ch('"') || byte === ch("\\")) {
      f.add(`\\${utf8Of(byte)}`);
      x = true;
    } else {
      f.add(`"\\${utf8Of(byte)}"`);
      x = true;
    }
    if (x === null) return null;
    rest2 = rest2.subarray(i + 1);
  }
  return escapeControlCharsFmt_BStr(rest2, f);
}

export class CurlFormatter implements Value {
  constructor(
    readonly request: Request,
    public url: Bytes,
    readonly ignoreInsecure: boolean,
    readonly body: Bytes,
  ) {}

  fmt(this: Pinned<CurlFormatter>, f: Formatter): true | null {
    const request = this.request;
    const colors = enableAnsiColorsStderr();
    if (colors) f.add("\u001b[0m\u001b[2m[fetch] $\u001b[0m ");
    f.add(
      tinted(
        colors,
        c =>
          `${c.b}${c.cyan}curl${c.r} ${c.d}--http1.1${c.r} ${c.b}"${formatted(f => quotedFmt({ kind: QuotedKind.Url, value: this.url }, f))}"${c.r}`,
      ),
    );
    if (true === null) return null;
    // Without this, curl expands `[1-3]` and `{a,b}` in the URL.
    if (indexOfAny(this.url, letters("[]{}")) !== null) f.add(" --globoff");
    if (!request.method.every(x => isAsciiLetter(x))) {
      f.add(` -X "${formatted(f => quotedFmt({ kind: QuotedKind.Text, value: request.method }, f))}"`);
    } else if (!isText(request.method, "GET")) {
      f.add(` -X ${asUtf8(request.method)}`);
    }
    if (this.ignoreInsecure) f.add(" -k");
    let contentType = NOTHING;
    for (const header of request.headers) {
      const { name, value } = header;
      if (contentType.length === 0 && isSameInAnyCase(letters("content-type"), name, true)) contentType = value;
      f.add(` -H "${formatted(f => quotedFmt({ kind: QuotedKind.Text, value: name }, f))}`);
      if (value.length !== 0) {
        f.add(`: ${formatted(f => quotedFmt({ kind: QuotedKind.Text, value }, f))}`);
      }
      f.add('"');
      if (isSameInAnyCase(letters("accept-encoding"), name, true)) f.add(" --compressed");
    }
    if (this.body.length !== 0 && isPrintableBody(contentType)) {
      const json: Gc<Ref<string>> = new Ref<string>("");
      if (writeJsonString_String(this.body, new ToRef<string>(json), Encoding.Utf8) === null) return null;
      f.add(` --data-raw ${formatted(f => quotedFmt({ kind: QuotedKind.Json, value: bytesOf(json.value) }, f))}`);
    }
    return true;
  }
}

function isPrintableBody(contentType: Bytes): boolean {
  return (
    hasPrefix(contentType, letters("text/")) ||
    contains(contentType, letters("json")) ||
    hasPrefix(contentType, letters("application/x-www-form-urlencoded"))
  );
}

type StatusCodeFormatter = u32;

function statusCodeFormatterFmt(self: StatusCodeFormatter, f: Formatter): true | null {
  const colors = enableAnsiColorsStderr();
  if (self === 101 || (self >= 200 && self <= 299)) {
    if (colors) {
      f.add(`\u001b[0m\u001b[32m${self}\u001b[0m`);
      return true;
    }
    f.add(`${self}`);
    return true;
  }
  if (self >= 300 && self <= 399) {
    if (colors) {
      f.add(`\u001b[0m\u001b[33m${self}\u001b[0m`);
      return true;
    }
    f.add(`${self}`);
    return true;
  }
  if (colors) {
    f.add(`\u001b[0m\u001b[31m${self}\u001b[0m`);
    return true;
  }
  f.add(`${self}`);
  return true;
}

export function responseFormatterFmt(self: Pinned<Response>, f: Formatter): true | null {
  const prefix = traceLinePrefix();
  f.add(
    `${prefix}< ${formatted(f => statusCodeFormatterFmt(self.statusCode, f))} ${formatted(f => escapeControlCharsFmt_BStr(self.getStatusText(), f))}\n`,
  );
  const all = multiArrayListItemsName(self.headers.entries);
  const stringPointers = multiArrayListItemsValue(self.headers.entries);
  const count = Math.min(all.length, stringPointers.length);
  for (let i = 0; i < count; i++) {
    const header = Header.new(self.headers.asStr(all[i]), self.headers.asStr(stringPointers[i]));
    f.add(`${prefix}< ${formatted(f => headerFormatterFmt(header, f))}\n`);
  }
  return true;
}
