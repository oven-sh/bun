"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { USIZE_MAX } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { KeyKindTag, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { getDeclarationOfVariable, staticName } from "../../oxlint/ast-util.ts";
import { AttributeValueKind, attributeValueAsExpression, attributeValueSpan, getPropValue } from "../jsx.ts";
import { isCreateElementCall, isJsx } from "../react.ts";
import { CREATE_ELEMENT_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { FoundKind, findVariableByName } from "../util-variable.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type SemanticSymbol, declarationNode } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { isLiteral } from "../../utils/ast-utils.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const STYLE_BIT: u32 = bitOfName("style");

/** Enforce style prop value is an object */
export class StylePropObject implements Value {
  constructor(readonly allow: Pinned<Vec<Bytes>>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "style-prop-object", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): StylePropObject {
    return new StylePropObject(mappedList<string, Bytes>(objectStrings(optionsObject(options, 0), "allow").all(), item => bytesNear(item)));
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    // Upstream treats `React.#createElement()` as a `createElement` call.
    if (mentionsBit(file, CREATE_ELEMENT_BIT_2) || (!file.language.isOxlint && mentionsBit(file, CREATE_ELEMENT_BIT)))
      return on.callsNamed(["createElement"]);
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    // oxlint doesn't run the rule on files that can't contain JSX.
    if (!mentionsBit(file, STYLE_BIT) || (file.language.isOxlint && !isJsx(file))) return null;
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<StylePropObject, Pinned<State>>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      this.jsx(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  jsx(e: Expr, cx: Pinned<Cx<StylePropObject, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    for (const it of jsx.attrs().each(Prop)) {
      if (it.key()?.is("style") !== true) continue;
      const value = getPropValue(it);
      if (value === null) continue;
      // oxlint reports at the value.
      const whole = isOxlint ? attributeValueSpan(value) : it.span();
      let reportSpan: Span | null;
      switch (value.kind) {
        case AttributeValueKind.StringLiteral:
          reportSpan = whole;
          break;
        case AttributeValueKind.ExpressionContainer: {
          const it = attributeValueAsExpression(value);
          reportSpan = it !== null ? invalidValueSpan(it, whole, cx) : null;
          break;
        }
        case AttributeValueKind.Element:
        case AttributeValueKind.Fragment:
          // oxlint allows an element.
          reportSpan = !isOxlint ? whole : null;
          break;
      }
      if (reportSpan === null) continue;
      const tag = jsx.tag();
      const exprKind = tag !== null ? tag.kind() : null;
      let name: Bytes | null;
      if (exprKind !== null && (exprKind.kind === ExprKindTag.Ident || exprKind.kind === ExprKindTag.String)) {
        const exprKindName = exprKind.value;
        const self_ = exprKindName.bytes();
        name = !containsChar(self_, ch(":")) ? self_ : null;
      } else if (exprKind !== null && exprKind.kind === ExprKindTag.This && !isOxlint) {
        name = letters("this");
      } else {
        name = null;
      }
      // oxlint doesn't check `<a.b>`, `<a:b>` or `<this>`.
      if (!(name !== null ? this.allows(name) : isOxlint)) cx.report(reportSpan, message(isOxlint)).drop();
    }
  }

  withCall(e: Expr, cx: Pinned<Cx<StylePropObject, Pinned<State>>>): void {
    const call = e.asCall();
    if (call === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint has nodes for parentheses, so it doesn't match a parenthesized argument.
    const arguments_ = call.args();
    const expr = arguments_.get(1, Expr);
    const expr2 = expr !== null && (!isOxlint || !expr.isParenthesized()) ? expr : null;
    const exprKind = expr2 !== null ? expr2.kind() : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) return;
    const properties = exprKind.value;
    const expr3 = arguments_.first(Expr);
    const expr4 = expr3 !== null && (!isOxlint || !expr3.isParenthesized()) ? expr3 : null;
    const exprKind2 = expr4 !== null ? expr4.kind() : null;
    let name: Name | null;
    if (exprKind2 !== null && exprKind2.kind === ExprKindTag.Ident) {
      // Upstream only applies `allow` to an identifier.
      name = exprKind2.value;
    } else {
      if (exprKind2 !== null && exprKind2.kind === ExprKindTag.String && isOxlint) name = exprKind2.value;
      else name = null;
    }
    // oxlint only checks calls whose first argument is an identifier or a string.
    if (name !== null ? this.allows(name.bytes()) : isOxlint) return;
    // oxlint accepts `createElement` on anything but `document`.
    if (isOxlint) {
      if (!isCreateElementCall(call)) return;
    } else {
      cx.state.pragma ??= getFromContext(cx.base.file);
      if (!isCreateElement(e, cx.state.pragma)) return;
    }
    // Upstream only checks the first one.
    const checkLimit = isOxlint ? USIZE_MAX : 1;
    const iterator: Pinned<Iter<Prop>> = properties.iter();
    let count = 0;
    while (count < checkLimit) {
      const it: Prop | null = iterator.next(Prop);
      if (it === null) break;
      const key = it.key();
      if (key !== null) {
        if (isOxlint) {
          // oxlint also matches `"style"` and `["style"]`.
          if (staticName(key)?.is("style") !== true) continue;
        } else {
          const kind = key.kind;
          if (!(kind.kind === KeyKindTag.Ident && kind.value.is("style"))) continue;
        }
      } else {
        continue;
      }
      count++;
      const value = it.value();
      if (value === null) continue;
      const reportSpan = invalidValueSpan(value, value.span(), cx);
      if (reportSpan !== null) cx.report(reportSpan, message(isOxlint)).drop();
    }
  }

  allows(name: Bytes): boolean {
    "use inline";
    return this.allow.all().some(x => isSame(x, name));
  }
}

const STYLE_PROP_NOT_OBJECT: Message = Message.new("stylePropNotObject", "Style prop value must be an object");

const STYLE_PROP_OBJECT: Message = Message.new("", "`style` prop value must be an object.");

export class State implements Value {
  constructor(
    /** For oxlint: true if the variable's declaration shows it isn't an object. */
    readonly invalidVariables: Inline<Pinned<IdMap<SemanticSymbol, boolean>>>,
    /** The pragma. oxlint doesn't use one. */
    public pragma: Bytes | null,
  ) {}

  moved(): State {
    return new State(this.invalidVariables.moved(), this.pragma);
  }

  static default(): State {
    return new State(
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      null,
    );
  }
}

function message(isOxlint: boolean): Message {
  "use inline";
  if (isOxlint) return STYLE_PROP_OBJECT;
  return STYLE_PROP_NOT_OBJECT;
}

function isNonNullaryLiteral(expression: Expr): boolean {
  return isLiteral(expression) && expression.tag() !== ExprTag.Null;
}

/**
 * Returns where to report `value` (an expression in braces or a property value) if it isn't an object. A literal is
 * reported at `whole`.
 */
function invalidValueSpan(value: Expr, whole: Span, cx: Pinned<Cx<StylePropObject, Pinned<State>>>): Span | null {
  if (cx.base.file.language.isOxlint) return isInvalidExpression(value, cx.state) ? whole : null;
  const name = value.asIdent();
  if (name === null) return isNonNullaryLiteral(value) ? whole : null;
  // Upstream's `checkIdentifiers` follows one level of variables, and reports at the use.
  const variableByName = findVariableByName({ kind: NodeKind.Expr, value }, name);
  return variableByName !== null && variableByName.kind === FoundKind.Init && isNonNullaryLiteral(variableByName.value)
    ? value.span()
    : null;
}

function isInvalidType(ty: TypeNode): boolean {
  // Parenthesized types aren't looked into, so an intersection only needs its keywords checked, and a union only its
  // keywords and intersections.
  const kind = ty.kind();
  let holds: boolean =
    kind.kind === TypeKindTag.Keyword &&
    (kind.value === Keyword.Number || kind.value === Keyword.String || kind.value === Keyword.Boolean) &&
    !ty.isParenthesized();
  if (!holds) {
    const kind = ty.kind();
    done: {
      if (kind.kind === TypeKindTag.Intersection) {
        const types = kind.value;
        if (!ty.isParenthesized()) {
          const found = types.some(TypeNode, it => {
            const kind = it.kind();
            return (
              kind.kind === TypeKindTag.Keyword &&
              (kind.value === Keyword.Number || kind.value === Keyword.String || kind.value === Keyword.Boolean) &&
              !it.isParenthesized()
            );
          });
          if (found) {
            holds = true;
            break done;
          }
        }
      }
      holds = false;
    }
  }
  if (holds) return true;
  const tyKind = ty.kind();
  if (tyKind.kind === TypeKindTag.Union) {
    const types = tyKind.value;
    if (!ty.isParenthesized()) {
      let found: boolean = false;
      for (const it of types.each(TypeNode)) {
        const kind = it.kind();
        let holds: boolean =
          kind.kind === TypeKindTag.Keyword &&
          (kind.value === Keyword.Number || kind.value === Keyword.String || kind.value === Keyword.Boolean) &&
          !it.isParenthesized();
        if (!holds) {
          const kind = it.kind();
          done2: {
            if (kind.kind === TypeKindTag.Intersection) {
              const types = kind.value;
              if (!it.isParenthesized()) {
                const found = types.some(TypeNode, ty => {
                  const kind = ty.kind();
                  return (
                    kind.kind === TypeKindTag.Keyword &&
                    (kind.value === Keyword.Number || kind.value === Keyword.String || kind.value === Keyword.Boolean) &&
                    !ty.isParenthesized()
                  );
                });
                if (found) {
                  holds = true;
                  break done2;
                }
              }
            }
            holds = false;
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
      if (found) return true;
    }
  }
  return false;
}

/**
 * For oxlint: true for a string, a boolean, a template, or a variable initialized with one of these or with another
 * such variable.
 */
function isInvalidExpression(expression: Expr, state: Pinned<State>): boolean {
  const passed = pinned(new Vec<SemanticSymbol>(64));
  let at = expression;
  let isInvalid: boolean;
  outer: for (;;) {
    if (at.isParenthesized()) {
      isInvalid = false;
      break;
    }
    switch (at.tag()) {
      case ExprTag.String:
      case ExprTag.True:
      case ExprTag.False:
      case ExprTag.Template:
        isInvalid = true;
        break outer;
      case ExprTag.Ident:
        break;
      default:
        isInvalid = false;
        break outer;
    }
    const symbol = at.symbol();
    if (symbol === null) {
      isInvalid = false;
      break;
    }
    // A variable counts as valid until its result is known, which ends the loop for one that's initialized with
    // itself.
    const known = state.invalidVariables.getBoolean(symbol);
    if (known !== null) {
      isInvalid = known;
      break;
    }
    state.invalidVariables.insert(symbol, false);
    passed.push(symbol);
    const semanticDeclaration = getDeclarationOfVariable(at);
    const node2 = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
    if (!(node2 !== null && node2.kind === NodeKind.VarDecl)) {
      isInvalid = false;
      break;
    }
    const declarator = node2.value;
    const ty = declarator.ty();
    if (ty !== null) {
      isInvalid = isInvalidType(ty);
      break;
    }
    const init = declarator.init();
    if (init !== null) {
      at = init;
    } else {
      isInvalid = false;
      break;
    }
  }
  if (isInvalid) {
    for (const item of passed.all()) state.invalidVariables.insert(item, true);
  }
  return isInvalid;
}
