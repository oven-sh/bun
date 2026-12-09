"use dough";
import { makeLatin1, withLatin1 } from "dough";
import { decodedText, Digits } from "../../bun/simd/base64.ts";
import { decodeBase64, decodedLength, encodeBase64, LastChunk } from "../builtins/base64.ts";
import { callback, expose } from "../host/system.ts";
import * as E from "../index.ts";
import { realm } from "../index.ts";
import type { JS } from "../index.ts";
import { structuredClone } from "./clone.ts";
import { installDOMException, newDOMException } from "./dom-exception.ts";
import { installEncoding } from "./encoding.ts";

function invalidCharacter(): never {
  throw newDOMException("InvalidCharacterError", "The string contains invalid characters.");
}

function textFor(name: string, args: E.Args): string {
  if (args.length === 0) E.throwType(name + " requires 1 argument (a string)");
  return E.toStr(args.at(0));
}

function bytesOfText(s: string): Uint8Array {
  const out = new Uint8Array(E.byteCount(s.length));
  for (let i = 0; i < out.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 255) invalidCharacter();
    out[i] = c;
  }
  return out;
}

function btoa(text: string): string {
  return withLatin1(text, bytes => encodeBase64(bytes, Digits.Standard, true)) ?? encodeBase64(bytesOfText(text), Digits.Standard, true);
}

function atob(text: string): string {
  const length = decodedLength(text);
  let written: int = -1;
  const rest = (from: int, out: Uint8Array): void => {
    const d = decodeBase64(text.slice(from), Digits.Standard, LastChunk.Loose, out, true);
    if (!d.failed) written = length - out.length + d.written;
  };
  const long = length < 1024 ? null : withLatin1(text, digits => decodedText(digits, length, Digits.Standard, rest));
  const all = long ?? makeLatin1(length, out => rest(0, out));
  return written < 0 ? invalidCharacter() : all.slice(0, written);
}

class Microtask extends E.Reaction {
  settled(f: JS, rejected: boolean): void {
    E.attempt(
      () => void E.call0(f, undefined),
      thrown => E.host.uncaught(thrown),
    );
  }
}

export function installWeb(): void {
  const global = realm.global;
  const microtask = new Microtask();
  installDOMException();
  installEncoding();
  expose(global, "atob", 1, (self, args) => atob(textFor("atob", args)));
  expose(global, "btoa", 1, (self, args) => btoa(textFor("btoa", args)));
  expose(global, "queueMicrotask", 1, (self, args) => void E.enqueue(E.inThisContext(microtask), callback(args.at(0), "callback"), false));
  expose(global, "structuredClone", 2, (self, args) => {
    if (args.length === 0) E.throwType("structuredClone requires 1 argument");
    const value = args.at(0);
    return value instanceof E.JSObject || value instanceof E.JSSymbol || args.length > 1 ? structuredClone(value, args.at(1)) : value;
  });
}
