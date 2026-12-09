"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { computeEcmaLineStarts } from "../../check/spans.ts";
import { Counted, Diagnostic, lineAndCharacter, locatedAfter } from "../index.ts";
import type { FileId, Files } from "../../program.ts";

export class Locator implements Value {
  constructor(
    readonly files: Files,
    readonly file: FileId,
    readonly text: Bytes,
    readonly starts: Inline<Pinned<Vec<u32>>>,
    readonly counted: Inline<Pinned<Counted>>,
  ) {}

  static new(files: Files, file: FileId): Locator {
    const text = cowDeref_U8s(files.hir(file).text);
    return new Locator(files, file, text, computeEcmaLineStarts(text), Counted.default());
  }

  locate(this: Pinned<Locator>, start: u32, end: u32, reported: Pinned<Diagnostic>): Diagnostic {
    const path = this.files.module(this.file).path.pretty;
    const { text, starts, file } = this;
    const base = pinned(locatedAfter(this.counted, path, text, starts.all(), start, end, reported));
    return new Diagnostic(
      base.path.moved(),
      base.start,
      base.end,
      base.hasUndefinedRange,
      base.line,
      base.column,
      base.endLine,
      base.endColumn,
      base.code,
      base.category,
      base.text.moved(),
      base.args,
      base.messageChain.moved(),
      base.source.moved(),
      base.sourceLine,
      base.related.moved(),
      base.project,
      base.class_,
      base.subject,
      file,
    );
  }
}

export class TextLocator implements Value {
  constructor(
    readonly path: Bytes,
    readonly text: Bytes,
    readonly starts: Pinned<Vec<u32>>,
    readonly counted: Pinned<Counted>,
  ) {}

  static new(path: Bytes, text: Bytes): TextLocator {
    "use inline";
    return new TextLocator(path, text, computeEcmaLineStarts(text), Counted.default());
  }

  locate(start: u32, end: u32, reported: Pinned<Diagnostic>): Diagnostic {
    const { path, text, starts } = this;
    const base = pinned(locatedAfter(this.counted, path, text, starts.all(), start, end, reported));
    return new Diagnostic(
      base.path.moved(),
      base.start,
      base.end,
      base.hasUndefinedRange,
      base.line,
      base.column,
      base.endLine,
      base.endColumn,
      base.code,
      base.category,
      base.text.moved(),
      base.args,
      base.messageChain.moved(),
      base.source.moved(),
      base.sourceLine,
      base.related.moved(),
      base.project,
      base.class_,
      base.subject,
      /* file */ null,
    );
  }

  lineAndColumn(offset: u32): [u32, u32] {
    "use inline";
    const [line, character]: [u32, u32] = lineAndCharacter(this.text, this.starts.all(), offset, this.counted);
    return [(line + 1) >>> 0, (character + 1) >>> 0];
  }
}
