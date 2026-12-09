"use on demand";
"use among threads";
import { asUtf8 } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Class } from "../../ast/decl.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow reassigning class members. */
export class NoClassAssign implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-class-assign", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  static new(given: Lasting<Json[]>): NoClassAssign {
    return new NoClassAssign();
  }

  onClass(class_: Class, cx: Pinned<Cx<NoClassAssign>>): void {
    const symbol2 = class_.symbol();
    if (!(symbol2 !== null && symbol2.hasModifyingReferences())) return;
    // oxlint reports at the declaration.
    const name = class_.getName();
    const declared = name !== null && cx.base.file.language.isOxlint ? name.span() : null;
    const all = referenceList(symbol2.file).ofVariable(symbol2.index);
    const list = referenceList(symbol2.file).all.all();
    let previous: Span | null = null;
    for (const item of all) {
      const reference = new Reference(symbol2.file, list[item]);
      const span = reference.spannedSpan();
      const old = previous;
      previous = span;
      const isOtherIdentifier = !(old !== null && old.equals(span));
      if (!(!reference.isInit() && reference.isWrite() && isOtherIdentifier)) continue;
      const report = pinned(cx.report(declared ?? reference.span(), CLASS).data("name", reference.getName()));
      const report2 = pinned(
        report.hintWith(() => {
          const name = class_.getName();
          if (name === null) return null;
          const line = lineOf(cx.base.file, name.span().start);
          return `Replaces the class declared on line ${line}.`;
        }),
      );
      const gone = pinned(
        report2.labelsWith(labels => {
          const name = reference.getName().bytes();
          labels.push_2(reference.span(), `${asUtf8(name)} is re-assigned here`);
        }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const CLASS: Message = Message.new("class", "'{{name}}' is a class.");
