"use dough";
// Bun.JSONL
import { utf8Length } from "dough";
import { Lines, parseLines } from "../builtins/json-quick.ts";
import * as E from "../index.ts";
import { Args, JSObject, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { newError } from "./system.ts";

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const FAILED = "Failed to parse JSONL";

function given(args: Args, name: string): E.TypedArray | string {
  const v = args.at(0);
  if (v == null) E.throwType("JSONL." + name + " requires a string argument");
  if (!(v instanceof E.TypedArray)) return E.toStr(v);
  if (v.block.isDetached) E.throwType("ArrayBuffer is detached");
  return v;
}

function markLength(bytes: Uint8Array): int {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
}

function decoded(bytes: Uint8Array): string {
  if (bytes.length > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  return decoder.decode(bytes);
}

function offset(v: JS, length: int, otherwise: int): int {
  return typeof v === "number" && v >= 0 ? (v < length ? 0 + (Math.trunc(v) as int) : length) : otherwise;
}

function parse(args: Args): JS {
  const input = given(args, "parse");
  const text = typeof input === "string" ? input : decoded(input.bytes().subarray(markLength(input.bytes())));
  const lines = parseLines(text, typeof input !== "string");
  if (lines.isWrong && lines.values.length === 0) E.throwSyntax(FAILED);
  return E.newArray(lines.values.splice(0));
}

function resultOf(lines: Lines, read: int): JSObject {
  const shape = realm.objectShape.with("values", P.All).with("read", P.All).with("done", P.All).with("error", P.All);
  const o = new E.PlainObject(shape, 4);
  o.setSlot(0, E.newArray(lines.values.splice(0)));
  o.setSlot(1, read);
  o.setSlot(2, lines.isDone);
  o.setSlot(3, lines.isWrong ? newError(FAILED, realm.syntaxErrorProto) : null);
  return o;
}

function parseChunk(args: Args): JS {
  const input = given(args, "parseChunk");
  const length = typeof input === "string" ? input.length : input.bytes().length;
  const end = offset(args.at(2), length, length);
  const start = Math.min(offset(args.at(1), length, 0), end);
  if (typeof input === "string") {
    const lines = parseLines(input.slice(start, end), false);
    return resultOf(lines, start + lines.read);
  }
  const from = start === 0 ? markLength(input.bytes().subarray(0, end)) : start;
  const text = decoded(input.bytes().subarray(from, end));
  const lines = parseLines(text, true);
  return resultOf(lines, from + utf8Length(text.slice(0, lines.read)));
}

export function newJsonLines(): JSObject {
  const o = E.newObject();
  o.append("parse", E.newNative("parse", 1, (self, args) => parse(args)), P.Writable | P.Enumerable);
  o.append("parseChunk", E.newNative("parseChunk", 1, (self, args) => parseChunk(args)), P.Writable | P.Enumerable);
  E.tag(o, "JSONL");
  return o;
}
