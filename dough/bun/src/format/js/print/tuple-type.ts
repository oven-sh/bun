"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { group, inGroup, inSoftBlockIndent, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { AstNodesKind } from "../ast-nodes.ts";
import { FormatSeparatedIter, FormatSeparatedOptions } from "../builders.ts";
import { identifier, tupleElemFmt } from "../format.ts";
import { flowNeedsParentheses, isInexactTuple, writeTupleElement, writeTupleOfUnknownElements } from "./flow.ts";
import { danglingComments, formatDanglingCommentsFmt, formatDanglingCommentsWithSoftBlockIndent } from "../trivia.ts";
import { FormatTrailingCommas, TrailingSeparator, formatTrailingCommasTrailingSeparator } from "../../options.ts";
import type { List } from "../../../lint/ast/index.ts";
import { TupleElem, type TypeNode } from "../../../lint/ast/ty.ts";
import type { Span } from "../../../lint/span.ts";

/** `[A, B]` */
export function writeTsTupleType(ty: TypeNode, elements: List<TupleElem>, f: Pinned<IrFormatterFormatter>): void {
  if (f.file().isFlow && writeTupleOfUnknownElements(ty, elements, f)) return;
  const needsParentheses = f.file().isFlow && flowNeedsParentheses(ty);
  write(f, needsParentheses ? "(" : null, "[");
  if (elements.isEmpty(TupleElem)) {
    formatDanglingCommentsFmt(
      formatDanglingCommentsWithSoftBlockIndent(danglingComments({ kind: AstNodesKind.TSTupleType, value: ty })),
      f,
    );
  } else {
    const elementTypes = (f2: Pinned<IrFormatterFormatter>): void => {
      const trailingSeparator =
        f2.file().isFlow && isInexactTuple(elements)
          ? TrailingSeparator.Disallowed
          : formatTrailingCommasTrailingSeparator(FormatTrailingCommas.ES5, f2.options());
      const room = pinned(f2.joinNodesWithSoftLine());
      const all = pinned(new Vec<FormatTupleElement>());
      for (const element of elements.each(TupleElem)) all.push(new FormatTupleElement(element));
      const entries = pinned(
        new FormatSeparatedIter<Lasting<FormatTupleElement[]>, FormatTupleElement>(
          /* next */ null,
          /* inner */ all.all(),
          /* separator */ ",",
          FormatSeparatedOptions.default(),
        ).withTrailingSeparator(trailingSeparator),
      );
      for (let content = entries.iteratorNext(); content !== null; content = entries.iteratorNext()) room.entry(content.span(), content);
    };
    inGroup(f, () => {
      inSoftBlockIndent(f, elementTypes);
    });
  }
  write(f, "]", needsParentheses ? ")" : null);
}

/**
 * An element and the comments around it form a group, as in Prettier's `printArrayElements`: a comment that ends its
 * line in the source stays before the element if both fit on one line.
 */
class FormatTupleElement implements Value {
  constructor(readonly value: TupleElem) {}

  span(): Span {
    return this.value.span();
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    if (f.isQuiet()) {
      tupleElemFmt(this.value, f);
      return;
    }
    group(this.value).fmt(f);
  }
}

/** `a: T`, `a?: T`, `T?`, `...T`, `...a: T` */
export function writeTsTupleElement(element: TupleElem, f: Pinned<IrFormatterFormatter>): void {
  if (f.file().isFlow) {
    writeTupleElement(element, f);
    return;
  }
  write(f, element.isRest() ? "..." : null);
  const label = element.getName();
  if (label !== null) {
    write(f, identifier(label), element.isOptional() ? "?" : null, ":", space(), element.ty());
    return;
  }
  write(f, element.ty(), element.isOptional() ? "?" : null);
}
