"use on demand";
"use among threads";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { FnBodyKind } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeEnclosingFunction } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { CURRENT_BIT } from "../tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const USE_REF_BIT: u32 = bitOfName("useRef");

/**
 * Disallow assigning to a ref on every render, either in a component's body or in an effect that does nothing else.
 *
 * See "Do not write or read `ref.current` during rendering" in React's `useRef` reference, and `useEffectEvent`.
 */
export class ReactNoLatestValueRef implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "react-no-latest-value-ref", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign, ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): ReactNoLatestValueRef {
    return new ReactNoLatestValueRef();
  }

  start(file: File): true | null {
    if (!mentionsBit(file, USE_REF_BIT) || !mentionsBit(file, CURRENT_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ReactNoLatestValueRef>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Assign) {
      // Only a top-level statement of the function that declares the ref, so not one inside a condition.
      const parent = e.parent();
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        if (statement.tag() === StmtTag.Expr) {
          const parent = statement.parent();
          if (parent.kind === NodeKind.Func) {
            const func = parent.value;
            const ref = assignedRef(e);
            if (ref !== null) {
              const [name, declaration] = ref;
              if (nodeEnclosingFunction({ kind: NodeKind.VarDecl, value: declaration })?.eq(func) === true) {
                cx.report(e, DURING_RENDER).data("name", name.text()).drop();
                return;
              }
            }
          }
        }
      }
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  withCall(e: Expr, cx: Pinned<Cx<ReactNoLatestValueRef>>): void {
    if (!isCallOf(e, ["useEffect", "useLayoutEffect", "useInsertionEffect"])) return;
    const call2 = e.asCall();
    const expr = call2 !== null ? call2.args().first(Expr) : null;
    const effect = expr !== null ? expr.asFn() : null;
    if (effect === null) return;
    const body = effect.body();
    let assignments: Pinned<Vec<[Expr, Expr]>> | null;
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      const ref = assignedRef(body2);
      assignments = ref !== null ? vecOf([[body2, ref[0]]]) : null;
    } else if (body.kind === FnBodyKind.Block && !body.value.isEmpty(Stmt)) {
      const statements = body.value;
      const all = pinned(new Vec<[Expr, Expr]>());
      let found: boolean = true;
      for (const statement of statements.each(Stmt)) {
        const it = expressionOf(statement);
        let expr: [Expr, Expr] | null;
        if (it !== null) {
          const f = (e: Expr): [Expr, Expr] | null => {
            const ref = assignedRef(e);
            if (ref === null) return null;
            return [e, ref[0]];
          };
          expr = f(it);
        } else {
          expr = null;
        }
        if (expr !== null) all.push(expr);
        if (expr === null) {
          found = false;
          break;
        }
      }
      assignments = found ? all : null;
    } else {
      assignments = null;
    }
    const all: Lasting<Pinned<Vec<[Expr, Expr]>>[]> = assignments !== null ? [assignments] : [];
    for (const part of all) {
      const exprs = part.all();
      for (const [assignment, name] of exprs) cx.report(assignment, IN_EFFECT).data("name", name.text()).drop();
    }
  }
}

const DURING_RENDER: Message = Message.new(
  "duringRender",
  "`{{name}}.current` is set during render. React may render more than once, or throw the result away.",
);

const IN_EFFECT: Message = Message.new(
  "inEffect",
  "This effect only copies a value into `{{name}}.current`. Use `useEffectEvent()` to read the latest values without a ref.",
);

/** `name()`, `React.name()` */
function isCallOf(e: Expr, names: Lasting<string[]>): boolean {
  const call = e.asCall();
  if (call === null) return false;
  const kind = call.callee().kind();
  const holds =
    kind.kind === ExprKindTag.Ident ? kind.value.isAny(names) : kind.kind === ExprKindTag.Dot ? kind.name.name.isAny(names) : false;
  return holds;
}

/** Returns the `a` in `a.current = value`, and the `const a = useRef(..)` that declares it. */
function assignedRef(e: Expr): [Expr, VarDecl] | null {
  const kind = e.kind();
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
  const kind2 = kind.target.kind();
  if (kind2.kind !== ExprKindTag.Dot) return null;
  const { obj, name } = kind2;
  const objSymbol = obj.symbol();
  if (!(objSymbol !== null && name.name.is("current"))) return null;
  const file = objSymbol.file;
  const variable = objSymbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbol2 = obj.symbol();
  if (!(symbol2 !== null && name.name.is("current"))) return null;
  const file2 = symbol2.file;
  const variable2 = symbol2.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let declared: Declaration | null = null;
  for (const decl of decls) {
    declared = newDeclaration(file2, decl);
    break;
  }
  if (declared === null) return null;
  const declaredNode = declarationNode(declared);
  if (declaredNode === null) return null;
  if (declaredNode.kind === NodeKind.VarDecl) {
    const declaration = declaredNode.value;
    const init = declaration.init();
    if (init !== null && isCallOf(init, ["useRef"])) return [obj, declaration];
  }
  return null;
}

/** Returns the expression of an expression statement. */
function expressionOf(statement: Stmt): Expr | null {
  "use inline";
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Expr) return kind.value;
  return null;
}
