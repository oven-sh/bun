import { ch } from "dough";
import { Err } from "../rust/core.ts";
import { decode } from "./vlq.ts";
import { Mappings } from "./list.ts";
import { LineColumnOffset, ParseFail } from "./state.ts";
import { Error } from "./errors.ts";

export class Mapping implements Value {
  constructor(
    readonly generated: LineColumnOffset,
    readonly original: LineColumnOffset,
    readonly sourceIndex: i32,
    readonly nameIndex: i32,
  ) {}
}

export class ParseOptions implements Value {
  constructor(
    readonly allowNames: boolean,
    readonly sort: boolean,
  ) {}
}

function failed(at: usize, error: Error): Err<ParseFail> {
  "use cold";
  return new Err<ParseFail>(new ParseFail(Math.min(at, 0x7fffffff), error));
}

export function parse(
  bytes: Uint8Array,
  estimatedMappingCount: usize | null,
  sourcesCount: i32,
  options: ParseOptions,
): Mappings | Err<ParseFail> {
  const mapping: Mappings = new Mappings();
  mapping.reserve(estimatedMappingCount ?? Math.trunc(bytes.length / 5) + 1);
  let generated: LineColumnOffset = new LineColumnOffset(0, 0);
  let original: LineColumnOffset = new LineColumnOffset(0, 0);
  let nameIndex: i32 = 0;
  let sourceIndex: i32 = 0;
  let needsSort: boolean = false;
  let at: usize = 0;
  let hasNames: boolean = false;
  while (at < bytes.length) {
    if (bytes[at] === ch(";")) {
      generated = new LineColumnOffset(generated.lines, 0);
      while (at < bytes.length && bytes[at] === ch(";")) {
        generated = new LineColumnOffset(generated.lines + 1, generated.columns);
        at++;
      }
      if (at >= bytes.length) break;
    }
    const generatedColumnDelta = decode(bytes, at);
    if (generatedColumnDelta.start === at) return failed(at, Error.MissingGeneratedColumnValue);
    needsSort = needsSort || generatedColumnDelta.value < 0;
    const generatedColumn = (generated.columns + generatedColumnDelta.value) | 0;
    if (generatedColumn < 0) return failed(at, Error.InvalidGeneratedColumnValue);
    generated = new LineColumnOffset(generated.lines, generatedColumn);
    at = generatedColumnDelta.start;
    if (at >= bytes.length) break;
    if (bytes[at] === ch(",")) {
      at++;
      continue;
    }
    if (bytes[at] === ch(";")) continue;
    const sourceIndexDelta = decode(bytes, at);
    if (sourceIndexDelta.start === at) return failed(at, Error.InvalidSourceIndexDelta);
    sourceIndex = (sourceIndex + sourceIndexDelta.value) | 0;
    if (sourceIndex < 0 || sourceIndex >= sourcesCount) return failed(at, Error.InvalidSourceIndexValue);
    at = sourceIndexDelta.start;
    const originalLineDelta = decode(bytes, at);
    if (originalLineDelta.start === at) return failed(at, Error.MissingOriginalLine);
    const originalLine = (original.lines + originalLineDelta.value) | 0;
    if (originalLine < 0) return failed(at, Error.InvalidOriginalLineValue);
    original = new LineColumnOffset(originalLine, original.columns);
    at = originalLineDelta.start;
    const originalColumnDelta = decode(bytes, at);
    if (originalColumnDelta.start === at) return failed(at, Error.MissingOriginalColumnValue);
    const originalColumn = (original.columns + originalColumnDelta.value) | 0;
    if (originalColumn < 0) return failed(at, Error.InvalidOriginalColumnValue);
    original = new LineColumnOffset(original.lines, originalColumn);
    at = originalColumnDelta.start;
    if (at < bytes.length) {
      if (bytes[at] === ch(",")) {
        at++;
      } else if (bytes[at] !== ch(";")) {
        const nameIndexDelta = decode(bytes, at);
        if (nameIndexDelta.start === at) return failed(at, Error.InvalidNameIndexDelta);
        at = nameIndexDelta.start;
        if (options.allowNames) {
          nameIndex = (nameIndex + nameIndexDelta.value) | 0;
          hasNames = true;
        }
        if (at < bytes.length) {
          if (bytes[at] === ch(",")) {
            at++;
          } else if (bytes[at] === ch(";")) {
          }
        }
      }
    }
    mapping.append(new Mapping(generated, original, sourceIndex, hasNames ? nameIndex : -1));
  }
  if (needsSort && options.sort) mapping.sort();
  return mapping;
}
