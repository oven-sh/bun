"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { hasBom as astHasBom } from "../../../ahead.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow Unicode byte order mark (BOM). */
export class UnicodeBom implements Value {
  constructor(readonly isRequired: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("unicode-bom", Kind.Layout).withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): UnicodeBom {
    "use inline";
    return new UnicodeBom(optionsStr(options, 0) === "always");
  }

  start(file: File): true | null {
    "use inline";
    return astHasBom(file) !== this.isRequired ? true : null;
  }

  finish(cx: Pinned<Cx<UnicodeBom>>): void {
    const hasBom = astHasBom(cx.base.file);
    if (!hasBom && this.isRequired) {
      cx.reportAt(0, EXPECTED)
        .fix(fixer => pinned(fixerInsertBefore(fixer, Span.empty(0), BOM)))
        .drop();
      return;
    }
    if (hasBom && !this.isRequired) {
      cx.reportAt(0, UNEXPECTED)
        .fix(fixer => pinned(fixerRemove(fixer, Span.new(0, BOM.length >>> 0))))
        .drop();
    }
  }
}

const EXPECTED: Message = Message.new("expected", "Expected Unicode BOM (Byte Order Mark).");
const UNEXPECTED: Message = Message.new("unexpected", "Unexpected Unicode BOM (Byte Order Mark).");
const BOM: string = "\xef\xbb\xbf";
