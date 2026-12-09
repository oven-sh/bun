"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, cut, isAsciiUpper, isSame, lower } from "../../../../rust/bytes.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { PatTag } from "../../ast/pat.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { isSpecificMemberAccess } from "../../utils/ast-utils.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Prefer `setItems(previous => ..)` to a new array or object built from the last render's state.
 *
 * See "Updating state based on the previous state" in React's `useState` reference.
 */
export class ReactPreferUpdaterFunction implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "react-prefer-updater-function", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): ReactPreferUpdaterFunction {
    return new ReactPreferUpdaterFunction();
  }

  onExpr(e: Expr, cx: Pinned<Cx<ReactPreferUpdaterFunction>>): void {
    const call = e.asCall();
    if (call !== null && call.args().getLen(Expr) === 1 && call.callee().tag() === ExprTag.Ident) {
      const value = call.args().first(Expr);
      if (value !== null) {
        const kind = value.kind();
        let elements: List<Expr> | null;
        let properties: List<Prop> | null;
        if (kind.kind === ExprKindTag.Array) {
          elements = kind.value;
          properties = null;
        } else if (kind.kind === ExprKindTag.Object) {
          const properties2 = kind.value;
          elements = null;
          properties = properties2;
        } else {
          elements = null;
          properties = null;
        }
        const all: Lasting<List<Expr>[]> = elements !== null ? [elements] : [];
        const lists: Lasting<List<Prop>[]> = properties !== null ? [properties] : [];
        let found: Expr | null = null;
        outer: {
          for (const part of all) {
            for (const it of part.each(Expr)) {
              const kind = it.kind();
              const state: Expr | null = kind.kind === ExprKindTag.Spread ? kind.value : null;
              if (state === null) continue;
              if (state.tag() !== ExprTag.Ident) continue;
              if (isSetterOf(call.callee(), state)) {
                found = state;
                break outer;
              }
            }
          }
          for (const part of lists) {
            for (const prop of part.each(Prop)) {
              if (prop.kind() !== PropKind.Spread) continue;
              const state = prop.value();
              if (state === null) continue;
              if (state.tag() !== ExprTag.Ident) continue;
              if (isSetterOf(call.callee(), state)) {
                found = state;
                break outer;
              }
            }
          }
        }
        if (found !== null) cx.report(found, STALE_STATE).data("state", found.text()).data<Bytes>("setter", call.callee().text()).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const STALE_STATE: Message = Message.new(
  "staleState",
  "`{{state}}` may be out of date when `{{setter}}` is called. Pass a function: `{{setter}}(previous => ..)`.",
);

/** Returns the `const [state, setter] = useState(..)` that declares `e`. */
function useStateDeclaration(e: Expr): VarDecl | null {
  const symbol2 = e.symbol();
  if (symbol2 === null) return null;
  const file = symbol2.file;
  const variable = symbol2.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbol3 = e.symbol();
  if (symbol3 === null) return null;
  const file2 = symbol3.file;
  const variable2 = symbol3.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let semanticDeclaration: Declaration | null = null;
  for (const decl of decls) {
    semanticDeclaration = newDeclaration(file2, decl);
    break;
  }
  if (semanticDeclaration === null) return null;
  const node2 = declarationNode(semanticDeclaration);
  if (node2 === null) return null;
  if (node2.kind !== NodeKind.VarDecl) return null;
  const declaration = node2.value;
  const init = declaration.init();
  if (init === null) return null;
  const callee = init.callee();
  if (callee === null) return null;
  const isHook = callee.isIdent("useState") || isSpecificMemberAccess(callee, null, "useState");
  return isHook && declaration.pat().tag() === PatTag.Array ? declaration : null;
}

/** `setRows` and `rows` */
function namesFormStatePair(setter: Bytes, state: Bytes): boolean {
  const rest = stripPrefix(setter, "set");
  if (rest !== null && rest.length >= 1 && state.length >= 1) {
    const first = rest[0];
    const rest2 = cut(rest, 1);
    const stateFirst = state[0];
    const stateRest = cut(state, 1);
    return isAsciiUpper(first) && lower(first) === stateFirst && isSame(rest2, stateRest);
  }
  return false;
}

/** True if `setter` sets `state`. If neither comes from a `useState()` in this file, compares their names. */
function isSetterOf(setter: Expr, state: Expr): boolean {
  const setterDeclaration = useStateDeclaration(setter);
  const stateDeclaration = useStateDeclaration(state);
  if (setterDeclaration !== null && stateDeclaration !== null) {
    if (!setterDeclaration.eq(stateDeclaration)) return false;
    const setterSymbol = setter.symbol();
    const stateSymbol = state.symbol();
    return !(setterSymbol === null || stateSymbol === null ? setterSymbol === null && stateSymbol === null : setterSymbol.eq(stateSymbol));
  }
  if (setterDeclaration === null && stateDeclaration === null) return namesFormStatePair(setter.text(), state.text());
  return false;
}
