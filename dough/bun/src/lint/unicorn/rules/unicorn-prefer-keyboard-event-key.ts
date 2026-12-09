"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { u32OfFloat } from "../../../../rust/formatting.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Func, KeyKindTag, Param } from "../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag, getValueOfExprKind_4 } from "../../ast/expr.ts";
import { nodeAsExpr, nodeParent } from "../../ast/node.ts";
import type { PatProp } from "../../ast/pat.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { getMemberExpr } from "../../oxlint/ast-util.ts";
import { printString } from "../../oxlint/codegen.ts";
import { Fixable, Kind, Message, Meta, NODE_TAGS_PAT_PROP, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const DEPRECATED_PROPERTIES: [string, string, string] = ["keyCode", "charCode", "which"];
const ON_TABLE_18: Lasting<string[]> = [DEPRECATED_PROPERTIES[0], DEPRECATED_PROPERTIES[1], DEPRECATED_PROPERTIES[2]];

/** Prefer `KeyboardEvent#key` over `KeyboardEvent#keyCode`. */
export class PreferKeyboardEventKey implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-keyboard-event-key", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(ON_TABLE_18).withNodes(NODE_TAGS_PAT_PROP);
  }

  static new(given: Lasting<Json[]>): PreferKeyboardEventKey {
    return new PreferKeyboardEventKey();
  }

  start(file: File): Pinned<AncestorMemo<Func>> | null {
    if (findName(file, "addEventListener") !== null) {
      const all: Lasting<string[]> = [DEPRECATED_PROPERTIES[0], DEPRECATED_PROPERTIES[1], DEPRECATED_PROPERTIES[2]];
      if (all.some(x => findName(file, x) !== null)) return AncestorMemo.default();
    }
    return null;
  }

  onExpr(memberExpr: Expr, cx: Pinned<Cx<PreferKeyboardEventKey, Pinned<AncestorMemo<Func>>>>): void {
    checkStaticMemberExpression(this, memberExpr, cx);
  }

  onNode(node: Node, cx: Pinned<Cx<PreferKeyboardEventKey, Pinned<AncestorMemo<Func>>>>): void {
    "use inline";
    if (node.kind === NodeKind.PatProp) {
      const prop = node.value;
      checkBindingProperty(prop, cx);
    }
  }
}

const PREFER_KEYBOARD_EVENT_KEY: Message = Message.new("", "Use `.key` instead of `.{{deprecated_prop}}`");

/** The innermost function at or around `node` that's the second argument of `a.addEventListener(..)`. */
function findAddEventListenerCallback(node: Node, known: Pinned<AncestorMemo<Func>>): Func | null {
  return known.find(node, (child, parent) => {
    const callback = nodeAsExpr(child);
    if (callback === null) return null;
    const expr = nodeAsExpr(parent);
    if (expr === null) return null;
    const call = expr.asCall();
    if (call === null) return null;
    const callee = getMemberExpr(call.callee());
    if (callee === null) return null;
    const args = call.args().get(1, Expr);
    let holds: boolean = args !== null && args.eq2(callback) && !callback.isParenthesized();
    if (holds) {
      const kind = callee.kind();
      holds = kind.kind === ExprKindTag.Dot && kind.name.name.is("addEventListener");
    }
    const func = holds ? callback.asFn() : undefined;
    if (func === undefined) return null;
    return func;
  });
}

/** True if the identifier `expr` is the first parameter of the callback around `node`. */
function isEventParameter(expr: Expr, node: Node, cx: Pinned<Cx<PreferKeyboardEventKey, Pinned<AncestorMemo<Func>>>>): boolean {
  if (!(expr.tag() === ExprTag.Ident && !expr.isParenthesized())) return false;
  const addEventListenerCallback = findAddEventListenerCallback(node, cx.state);
  const firstParam = addEventListenerCallback !== null ? addEventListenerCallback.params().first(Param) : null;
  const param = firstParam !== null && !firstParam.isRest() && firstParam.pat().asIdent() !== null ? firstParam : null;
  const symbol2 = param !== null ? param.pat().symbol() : null;
  return symbol2 !== null && expr.symbol()?.eq(symbol2) === true;
}

function checkStaticMemberExpression(
  given: PreferKeyboardEventKey,
  memberExpr: Expr,
  cx: Pinned<Cx<PreferKeyboardEventKey, Pinned<AncestorMemo<Func>>>>,
): void {
  const kind = memberExpr.kind();
  if (kind.kind !== ExprKindTag.Dot) return;
  const { obj, name: property } = kind;
  if (!property.name.isAny(ON_TABLE_18) || !isEventParameter(obj, { kind: NodeKind.Expr, value: memberExpr }, cx)) return;
  const report = pinned(cx.report(property, PREFER_KEYBOARD_EVENT_KEY).data("deprecated_prop", property.bytes()));
  let reportLives = true;
  try {
    // `event.keyCode === 27`
    const parent = memberExpr.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      if (!memberExpr.isParenthesized() && !memberExpr.isChainRoot()) {
        const kind = parent2.kind();
        if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.EqEq || kind.op === BinOp.EqEqEq)) {
          const { left, right } = kind;
          let found: [Expr, ExprKind] | null = null;
          for (const item of [right, left] as const) {
            const kind = item.kind();
            if (item.tag() === ExprTag.Number && !item.isParenthesized()) {
              found = [item, kind];
              break;
            }
          }
          if (found !== null && found[1].kind === ExprKindTag.Number) {
            const number = found[0];
            const code = getValueOfExprKind_4(found[1]);
            const keyName = getKeyFromCode(code);
            if (keyName !== null) {
              // For a key that types a character, `key` depends on the layout and on Shift: `keyCode` 65 is both `a` and `A`.
              const isSafe = (): boolean => keyName.length > 1 && property.name.isAny(["keyCode", "which"]);
              reportLives = false;
              const gone = pinned(
                report.fixWhereSafe(isSafe, (fixer): [Pinned<Fix>, Pinned<Fix>] => {
                  const keyStr = pinned(new Buf());
                  printString(keyStr, bytesNear(keyName), ch("'"));
                  return [pinned(fixerReplace2(fixer, property, "key")), fixerReplace<Expr, Pinned<Buf>>(fixer, number, keyStr)];
                }),
              );
              gone.drop();
              return;
            }
          }
        }
      }
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

function checkBindingProperty(prop: PatProp, cx: Pinned<Cx<PreferKeyboardEventKey, Pinned<AncestorMemo<Func>>>>): void {
  const key = prop.key();
  const keyKind = key !== null ? key.kind : null;
  const valueName = prop.value().asIdent();
  const expr = prop.default();
  if (!(keyKind !== null && keyKind.kind === KeyKindTag.Ident && valueName !== null && expr === null)) return;
  // `{ keyCode: a }` is fine. `{ a: keyCode }` is not.
  if (!valueName.isAny(ON_TABLE_18)) return;
  // The node that owns the outermost enclosing pattern.
  let owner = prop.parent();
  while (owner.kind === NodeKind.Pat || owner.kind === NodeKind.PatProp || owner.kind === NodeKind.PatElem) owner = nodeParent(owner);
  const node = owner as Node;
  let isEventPattern: boolean;
  if (node.kind === NodeKind.VarDecl) {
    const declarator = node.value;
    const init = declarator.init();
    isEventPattern = init !== null && isEventParameter(init, owner, cx);
  } else if (node.kind === NodeKind.Param) {
    const param = node.value;
    isEventPattern = findAddEventListenerCallback(nodeParent({ kind: NodeKind.Param, value: param }), cx.state) !== null;
  } else {
    isEventPattern = false;
  }
  if (isEventPattern) cx.report(prop.value(), PREFER_KEYBOARD_EVENT_KEY).data("deprecated_prop", valueName.bytes()).drop();
}

/** The `key` for a `keyCode`. */
function getKeyFromCode(code: number): string | null {
  const code2 = u32OfFloat(code);
  switch (code2) {
    case 8:
      return "Backspace";
    case 9:
      return "Tab";
    case 12:
      return "Clear";
    case 13:
      return "Enter";
    case 16:
      return "Shift";
    case 17:
      return "Control";
    case 18:
      return "Alt";
    case 19:
      return "Pause";
    case 20:
      return "CapsLock";
    case 27:
      return "Escape";
    case 32:
      return " ";
    case 33:
      return "PageUp";
    case 34:
      return "PageDown";
    case 35:
      return "End";
    case 36:
      return "Home";
    case 37:
      return "ArrowLeft";
    case 38:
      return "ArrowUp";
    case 39:
      return "ArrowRight";
    case 40:
      return "ArrowDown";
    case 45:
      return "Insert";
    case 46:
      return "Delete";
    case 112:
    case 113:
    case 114:
    case 115:
    case 116:
    case 117:
    case 118:
    case 119:
    case 120:
    case 121:
    case 122:
    case 123:
      return `F${(code2 - 111) >>> 0}`;
    case 144:
      return "NumLock";
    case 145:
      return "ScrollLock";
    case 186:
      return ";";
    case 187:
      return "=";
    case 188:
      return ",";
    case 189:
      return "-";
    case 190:
      return ".";
    case 191:
      return "/";
    case 219:
      return "[";
    case 220:
      return "\\";
    case 221:
      return "]";
    case 222:
      return "'";
    case 224:
      return "Meta";
    default: {
      const fromU322 = fromU32(code2);
      return fromU322 !== null ? utf8Of(fromU322) : null;
    }
  }
}
