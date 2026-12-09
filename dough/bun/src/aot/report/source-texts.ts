"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { defined } from "../../../rust/pointers.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, partitionPoint } from "../../../rust/vec.ts";
import { catchUp, subarray, u64 } from "dough";
import { Position } from "../engine/records.ts";
import { type ModuleId, moduleIdIndex } from "../ir/ids.ts";
import { stringTableHashOf } from "../ir/strings.ts";
import { readFileBytes } from "../load/index.ts";
import type { AppendedText } from "../lower/fragment.ts";
import { TextLocator } from "../../sema/driver/compile/locator.ts";
import type { Diagnostic } from "../../sema/driver/index.ts";

function getReadAgainOfTextsText(text: TextsText): Bytes | null | undefined {
  switch (text.kind) {
    case TextsTextKind.OnDisk:
      return text.readAgain;
    default:
      unreachable();
  }
}

function withReadAgainOfTextsText(text: TextsText, value: Bytes | null | undefined): TextsText {
  switch (text.kind) {
    case TextsTextKind.OnDisk:
      return { kind: TextsTextKind.OnDisk, pathOnDisk: text.pathOnDisk, len: text.len, hash: text.hash, readAgain: value };
    default:
      unreachable();
  }
}

const enum TextsTextKind {
  Kept,
  OnDisk,
}
type TextsText =
  | { readonly kind: TextsTextKind.Kept; readonly value: Bytes }
  | {
      readonly kind: TextsTextKind.OnDisk;
      readonly pathOnDisk: Bytes;
      readonly len: usize;
      readonly hash: u64;
      readonly readAgain: Bytes | null | undefined;
    };

class ModuleSource implements Value {
  constructor(
    readonly path: Bytes,
    public text: TextsText,
    readonly appendedTexts: Inline<Pinned<Vec<AppendedText>>>,
  ) {}

  getText(this: Pinned<ModuleSource>): Bytes | null {
    const text2 = this.text;
    if (text2.kind === TextsTextKind.Kept) return text2.value;
    const { pathOnDisk, len, hash } = text2;
    const isAsCompiled = (text: Pinned<Buf>): boolean => text.length === len && stringTableHashOf(text.bytes()) === hash;
    const read = (): Bytes | null => {
      const fileBytes = readFileBytes(pathOnDisk);
      if (!(fileBytes !== null && isAsCompiled(fileBytes))) return null;
      return fileBytes.bytes();
    };
    if (getReadAgainOfTextsText(this.text) === undefined) {
      const turn = beginOnce(3863535432n);
      try {
        if (getReadAgainOfTextsText(this.text) === undefined) {
          this.text = withReadAgainOfTextsText(this.text, undefined);
          this.text = withReadAgainOfTextsText(this.text, read());
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return defined(getReadAgainOfTextsText(this.text));
  }
}

export class SourceTexts implements Value {
  constructor(readonly modules: Inline<Pinned<Vec<Pinned<ModuleSource> | null>>>) {}

  static default(): Pinned<SourceTexts> {
    return new SourceTexts(new Vec<Pinned<ModuleSource> | null>());
  }

  /** Where the file has what the compiler has read at `position`. */
  writtenPosition(this: Pinned<SourceTexts>, position: Position): Position {
    const source = this.get(position.module);
    const texts: Lasting<AppendedText[]> = source !== null ? source.appendedTexts.all() : [];
    const offset = position.offset;
    let texts2: Lasting<AppendedText[]> = texts;
    let offset2: u32 = offset;
    for (;;) {
      const to = partitionPoint(texts2, 0, texts2.length, it => it.start <= offset2);
      if (to < 1) break;
      const text = texts2[to - 1];
      const before = subarray(texts2, 0, to - 1);
      texts2 = before;
      offset2 = text.callAt;
    }
    return new Position(position.module, offset2);
  }

  get(this: Pinned<SourceTexts>, module: ModuleId): Pinned<ModuleSource> | null {
    "use inline";
    const at = moduleIdIndex(module);
    if (at >= this.modules.length) return null;
    return this.modules.room[at];
  }
}

export class ModuleLocator implements Value {
  constructor(
    readonly texts: Pinned<SourceTexts>,
    readonly locators: Inline<Pinned<Vec<TextLocator | null>>>,
    readonly keepsToWrittenText: boolean,
  ) {}

  static new(texts: Pinned<SourceTexts>): Pinned<ModuleLocator> {
    return new ModuleLocator(texts, new Vec<TextLocator | null>(), true);
  }

  shown(this: Pinned<ModuleLocator>, position: Position): Position {
    "use inline";
    if (this.keepsToWrittenText) return this.texts.writtenPosition(position);
    return position;
  }

  locate(this: Pinned<ModuleLocator>, position: Position, reported: Pinned<Diagnostic>): Pinned<Diagnostic> {
    const shown = this.shown(position);
    const { module, offset } = shown;
    const locator = this.locatorOf(module);
    if (locator !== null) return locator.locate(offset, offset, reported);
    return reported;
  }

  locatorOf(this: Pinned<ModuleLocator>, module: ModuleId): TextLocator | null {
    const source = this.texts.get(module);
    if (source === null) return null;
    const text = source.getText();
    if (text === null) return null;
    const index = moduleIdIndex(module);
    if (this.locators.length <= index) {
      const x = index + 1;
      const x2 = (): TextLocator | null => null;
      this.locators.resizeWith(x, x2);
    }
    if (this.locators.room[index] === null) this.locators.room[index] = TextLocator.new(source.path, text);
    return this.locators.room[index]!;
  }
}
