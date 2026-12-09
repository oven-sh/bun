"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { subarray } from "dough";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import { Stmt } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getStaticPropertyName, isPropertyDescriptor } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { EMPTY_ID_LIST, ExprTag, FnKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow returning values from setters. */
export class NoSetterReturn implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-setter-return", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): NoSetterReturn {
    return new NoSetterReturn();
  }

  onFunc(func: Func, cx: Pinned<Cx<NoSetterReturn>>): void {
    "use inline";
    if (func.hasBody() && (func.kind() === FnKind.Setter || !cx.base.file.language.isOxlint)) NoSetterReturn.check(func, cx);
  }

  static check(func: Func, cx: Pinned<Cx<NoSetterReturn>>): void {
    "use noinline";
    if (!isSetter(func, cx.base.file.language.isOxlint)) return;
    const body = func.body();
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      cx.report(body2, RETURNS_VALUE).drop();
    }
    const { file, id: at } = func;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    for (const id of ids) {
      const statement = Stmt.new(file, id);
      const statementReturn = statement.asReturn();
      if (statementReturn !== undefined && statementReturn !== null) cx.report(statement, RETURNS_VALUE).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const RETURNS_VALUE: Message = Message.new("returnsValue", "Setter cannot return a value.");

/**
 * ESLint's `isSetter`: a setter of an object literal or a class, or the `set` of a property descriptor. oxlint ignores
 * property descriptors.
 */
function isSetter(func: Func, isOxlint: boolean): boolean {
  if (func.kind() === FnKind.Setter) return true;
  if (!isOxlint) {
    const owner = func.owner();
    if (owner.kind === NodeKind.Expr) {
      const e = owner.value;
      const parent = e.parent();
      if (parent.kind === NodeKind.Prop) {
        const prop = parent.value;
        if (prop.value()?.eq2(e) === true && prop.kind() !== PropKind.Spread) {
          const cow = getStaticPropertyName(prop);
          if (cow !== null && isText(cowDeref_U8s(cow), "set")) {
            const parent = prop.parent();
            if (parent.kind === NodeKind.Expr) {
              const object = parent.value;
              return object.tag() === ExprTag.Object && isPropertyDescriptor(object);
            }
          }
        }
      }
    }
  }
  return false;
}
