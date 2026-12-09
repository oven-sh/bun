"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { ident } from "../../ast/index.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { getStaticStringValue, isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, type Name } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const ITERATOR_BIT: u32 = bitOfName("__iterator__");

/** Disallow the use of the `__iterator__` property. */
export class NoIterator implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-iterator", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]).withTypes([TypeTag.Ref]);
  }

  static new(given: Lasting<Json[]>): NoIterator {
    return new NoIterator();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Dot, ExprTag.Index]));
    if (file.isJs) return on.copy();
    return on.withTypes([TypeTag.Ref]);
  }

  start(file: File): true | null {
    return mentionsBit(file, ITERATOR_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoIterator>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Dot) {
      const dot = e.asDot();
      if (dot !== null) {
        const [obj, name] = dot;
        if (name.name.is("__iterator__") && isMemberExpression(e)) {
          noIteratorReport(e, obj, cx);
          return;
        }
      }
      return;
    }
    if (tag === ExprTag.Index) {
      const index = e.asIndex();
      if (index !== null) {
        const [obj, index2] = index;
        const tag = index2.tag();
        if (tag === ExprTag.String || tag === ExprTag.Template) {
          const cow = getStaticStringValue(index2);
          if (cow !== null && isText(cowDeref_U8s(cow), "__iterator__")) noIteratorReport(e, obj, cx);
        }
      }
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoIterator>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name;
    let holds: boolean = name.len() < 2;
    if (!holds) {
      const file = name.file;
      const [from, to]: [usize, usize] = name.names.range();
      const names: Lasting<Name[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
      holds = !anyFrom(1, names.length, i => {
        const name = names[i];
        return ident(file, name.text, name.pos()).name.is("__iterator__");
      });
    }
    if (holds) return;
    if (estreeTypeName({ kind: NodeKind.Type, value: ty }) === "TSTypeReference") return;
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<Name[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (let i = 1; i < names.length; i++) {
      const name = names[i];
      const part = ident(file, name.text, name.pos());
      if (!part.name.is("__iterator__")) continue;
      cx.report(Span.new(ty.span().start, part.span().end), NO_ITERATOR).drop();
    }
  }
}

const NO_ITERATOR: Message = Message.new("noIterator", "Reserved name '__iterator__'.");

/** `member` is the `__iterator__` of `object`. oxlint suggests `object[Symbol.iterator]`. */
function noIteratorReport(member: Expr, object: Expr, cx: Pinned<Cx<NoIterator>>): void {
  const report = pinned(cx.report(member, NO_ITERATOR));
  let reportLives = true;
  try {
    if (cx.base.file.language.isOxlint) {
      reportLives = false;
      report.fix(fixer => pinned(fixerReplace(fixer, Span.new(object.outerSpan().end, member.span().end), "[Symbol.iterator]"))).drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
