"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Func, Param } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeEq } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asFunction, calleeName, getInnerExpression, isReactComponentName } from "../../oxlint/ast-util.ts";
import { componentWrapperFunctions as reactComponentWrapperFunctions, isHocCall, isJsx } from "../react.ts";
import { nameOfKey } from "../util-ast.ts";
import { Components } from "../util-components.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow usage of referential-type variables as default param in functional component */
export class NoObjectTypeAsDefaultProp implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-object-type-as-default-prop", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): NoObjectTypeAsDefaultProp {
    return new NoObjectTypeAsDefaultProp();
  }

  start(file: File): State | null {
    "use inline";
    // oxlint only checks files that can contain JSX.
    const isCandidate = file.language.isOxlint ? isJsx(file) : Components.mayHaveAny(file);
    return isCandidate ? new State(reactComponentWrapperFunctions(file), Components.new(file)) : null;
  }

  onFunc(func: Func, cx: Pinned<Cx<NoObjectTypeAsDefaultProp, State>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const first = func.params().first(Param);
    if (!(first !== null && !first.isRest())) return;
    // oxlint also accepts an array pattern, and ignores the parameter's own default.
    const tag = first.pat().tag();
    const hasUsedDestructuringSyntax = isOxlint
      ? tag !== PatTag.Ident
      : tag === PatTag.Object && !isOxlint && first.default() === null && !first.isParameterProperty() && func.thisParam() === null;
    if (!hasUsedDestructuringSyntax) return;
    const found = pinned(new Vec<Forbidden>(144));
    const pending = pinned(new Vec<Pat>(64));
    pending.push(first.pat());
    while (pending.length > 0) {
      const pat = pending.pop();
      const kind = pat.kind();
      switch (kind.kind) {
        case PatKindTag.Object: {
          const properties = kind.value;
          for (const it of properties.each(PatProp)) {
            const f = (default_: Expr | null, property: PatProp | null): Forbidden | null => {
              // oxlint looks through parentheses and TypeScript wrappers.
              const right = default_ !== null ? (isOxlint ? getInnerExpression(default_) : default_) : null;
              if (right === null) return null;
              const kind = forbiddenDefaultKind(right, isOxlint);
              if (kind === null) return null;
              return new Forbidden(right, kind, property);
            };
            const forbidden = f(it.default(), it);
            if (forbidden === null) continue;
            found.push(forbidden);
          }
          // oxlint checks every default in the pattern, at any depth.
          if (isOxlint) {
            for (const property of properties.each(PatProp)) pending.push(property.value());
          }
          break;
        }
        case PatKindTag.Array: {
          const elements = kind.value;
          for (const element of elements.each(PatElem)) {
            const f = (default_: Expr | null, property: PatProp | null): Forbidden | null => {
              const right = default_ !== null ? (isOxlint ? getInnerExpression(default_) : default_) : null;
              if (right === null) return null;
              const kind = forbiddenDefaultKind(right, isOxlint);
              if (kind === null) return null;
              return new Forbidden(right, kind, property);
            };
            const forbidden = f(element.default(), null);
            if (forbidden === null) continue;
            found.push(forbidden);
          }
          for (const element of elements.each(PatElem)) {
            const pat = element.pat();
            if (pat === null) continue;
            pending.push(pat);
          }
          break;
        }
        case PatKindTag.Ident:
        case PatKindTag.Missing:
          break;
      }
    }
    if (found.length === 0 || !isFunctionComponent(func, cx)) return;
    for (const item of found.all()) {
      const { right, kind, property } = item;
      if (property !== null && !isOxlint) {
        // The `AssignmentPattern`
        const report = pinned(cx.report(Span.new(property.value().span().start, property.span().end), FORBIDDEN_TYPE_DEFAULT_PARAM));
        const key = property.key();
        const bytes = key !== null ? nameOfKey(key) : null;
        report
          .data("propName", bytes ?? letters("undefined"))
          .data("forbiddenType", kind)
          .atTheEnd()
          .drop();
      } else {
        // oxlint reports the value.
        cx.report(right, NO_OBJECT_TYPE_AS_DEFAULT_PROP).data("kind", kind).drop();
      }
    }
  }
}

const FORBIDDEN_TYPE_DEFAULT_PARAM: Message = Message.new(
  "forbiddenTypeDefaultParam",
  "{{propName}} has a/an {{forbiddenType}} as default prop. This could lead to potential infinite render loop in React. Use a variable reference instead of {{forbiddenType}}.",
);

const NO_OBJECT_TYPE_AS_DEFAULT_PROP: Message = Message.new(
  "",
  "Do not use {{kind}} as default prop value. Use a stable reference instead.",
);

export class State implements Value {
  constructor(
    /** `settings.react.componentWrapperFunctions`, for oxlint, which decides by the function's name and its parent. */
    readonly componentWrapperFunctions: Lasting<Json[]>,
    readonly components: Pinned<Components>,
  ) {}
}

/** A default value that's reported if the function is a component. */
class Forbidden implements Value {
  constructor(
    readonly right: Expr,
    readonly kind: string,
    /** `null` if it's in an array pattern. */
    readonly property: PatProp | null,
  ) {}
}

/** upstream's `FORBIDDEN_TYPES_MAP`, plus the two kinds it checks for before that. */
function forbiddenDefaultKind(expr: Expr, isOxlint: boolean): string | null {
  const kind = expr.kind();
  let oxlint: string;
  let upstream: string;
  switch (kind.kind) {
    case ExprKindTag.Object:
      oxlint = "an object literal";
      upstream = "object literal";
      break;
    case ExprKindTag.Array:
      oxlint = "an array literal";
      upstream = "array literal";
      break;
    case ExprKindTag.Fn: {
      const func = kind.value;
      if (func.isArrow()) {
        oxlint = "a function expression";
        upstream = "arrow function";
        break;
      }
      oxlint = "a function expression";
      upstream = "function expression";
      break;
    }
    case ExprKindTag.Class:
      oxlint = "a class expression";
      upstream = "class expression";
      break;
    case ExprKindTag.New:
      oxlint = "a `new` expression";
      upstream = "construction expression";
      break;
    case ExprKindTag.Regex:
      oxlint = "a regular expression literal";
      upstream = "regex literal";
      break;
    case ExprKindTag.Jsx: {
      const jsx = kind.value;
      if (isOxlint || !jsx.isFragment()) {
        // Upstream skips a fragment.
        oxlint = "a JSX element";
        upstream = "JSX element";
        break;
      }
      return null;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      if (!isOxlint && !expr.isChainRoot() && call.callee().isIdent("Symbol")) {
        // oxlint skips it.
        oxlint = "";
        upstream = "Symbol literal";
        break;
      }
      return null;
    }
    default:
      return null;
  }
  return isOxlint ? oxlint : upstream;
}

function isFunctionComponent(func: Func, cx: Pinned<Cx<NoObjectTypeAsDefaultProp, State>>): boolean {
  if (!cx.base.file.language.isOxlint) {
    // Upstream checks everything in `Program:exit`, so the function has to be in `components.list()`.
    const components = cx.state.components;
    components.finish();
    const componentId = components.get({ kind: NodeKind.Func, value: func });
    const component = componentId !== null ? components.component(componentId) : null;
    return component !== null && component.confidence >= 2 && nodeEq(component.node, { kind: NodeKind.Func, value: func });
  }
  if (asFunction({ kind: NodeKind.Func, value: func }) === null) return false;
  const name = func.getName();
  if (name !== null && isReactComponentName(name.bytes())) return true;
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  const parent = owner.value.parent();
  if (parent.kind === NodeKind.VarDecl) {
    const declarator = parent.value;
    const ident = declarator.pat().asIdent();
    return ident !== null && isReactComponentName(ident.bytes());
  }
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const call = parent2.asCall();
    const name = call !== null ? calleeName(call) : null;
    return name !== null && isHocCall(name.bytes(), cx.state.componentWrapperFunctions);
  }
  return false;
}
