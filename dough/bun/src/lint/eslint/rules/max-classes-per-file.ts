"use on demand";
"use among threads";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { NodeKind } from "../../../ahead.ts";
import type { Class } from "../../ast/decl.ts";
import { body as astBody } from "../../ast/index.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import {
  objectBoolOr,
  objectUsize as lintOptionsObjectUsize,
  optionsNumber as lintOptionsOptionsNumber,
  optionsObject,
} from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a maximum number of classes per file. */
export class MaxClassesPerFile implements Value {
  constructor(
    readonly ignoresExpressions: boolean,
    readonly max: usize,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("max-classes-per-file", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().classes().finish();
  }

  static new(options: Lasting<Json[]>): MaxClassesPerFile {
    const object = optionsObject(options, 0);
    const ignoresExpressions = objectBoolOr(object, "ignoreExpressions", false);
    const optionsNumber = lintOptionsOptionsNumber(options, 0);
    let x: usize | null;
    if (optionsNumber !== null) {
      x = usizeOfFloat(optionsNumber);
    } else {
      const objectUsize = lintOptionsObjectUsize(object, "max");
      x = objectUsize !== null && objectUsize !== 0 ? objectUsize : null;
    }
    return new MaxClassesPerFile(ignoresExpressions, x ?? 1);
  }

  start(given: File): usize | null {
    return 0;
  }

  onClass(class_: Class, cx: Pinned<Cx<MaxClassesPerFile, usize>>): void {
    "use inline";
    if (!this.ignoresExpressions || class_.owner().kind === NodeKind.Stmt) cx.state++;
  }

  finish(cx: Pinned<Cx<MaxClassesPerFile, usize>>): void {
    const body = astBody(cx.base.file);
    if (cx.state > this.max) {
      const first = body.first(Stmt);
      const last = body.last(Stmt);
      if (first !== null && last !== null) {
        const start = (first.exportSpan() ?? first.span()).start;
        // oxlint reports only the first byte.
        const end = cx.base.file.language.isOxlint ? (start + 1) >>> 0 : last.span().end;
        cx.report(Span.new(start, end), MAXIMUM_EXCEEDED).data<usize>("classCount", cx.state).data<usize>("max", this.max).drop();
      }
    }
  }
}

const MAXIMUM_EXCEEDED: Message = Message.new(
  "maximumExceeded",
  "File has too many classes ({{ classCount }}). Maximum allowed is {{ max }}.",
);
