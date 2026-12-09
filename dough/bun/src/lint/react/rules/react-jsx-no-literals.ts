"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, kept } from "../../../../rust/bytes.ts";
import { lastPositionFrom } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned, reversePart } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { ch, letters } from "dough";
import { isRegexpWordByte, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimUnicodeWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { ImportSpec, KeyKindTag, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  objectBoolOr,
  objectGet,
  objectObject,
  objectOf,
  objectStrings,
  optionsObject as lintOptionsOptionsObject,
} from "../../options.ts";
import { isReactComponentName } from "../../oxlint/ast-util.ts";
import { AttributeValueKind, getPropValue } from "../jsx.ts";
import { nameOfKey } from "../util-ast.ts";
import { Kind, Message, Meta, On, Plugin, newNodeTags, nodeTagsExprs, nodeTagsStmts, nodeTagsUnion } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, DeclarationTag, type SemanticSymbol, newDeclaration, variables } from "../../semantic/index.ts";
import type { Span, SpannedPackedNode, SpannedSpan } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonIsTruthy } from "../../../sema/json.ts";

/** The options that the config and each `elementOverrides` entry have in common. */
class JsxNoLiteralsOptions implements Value {
  constructor(
    readonly noStrings: boolean,
    /** As given. Which surrounding whitespace is trimmed depends on whether it's oxlint or ESLint. */
    readonly allowedStrings: Pinned<Vec<Bytes>>,
    readonly ignoreProps: boolean,
    readonly noAttributeStrings: boolean,
    /** oxlint only. */
    readonly restrictedAttributes: Pinned<Vec<Bytes>>,
  ) {}

  static new(options: Lasting<[Pinned<Buf>, Json][]>): JsxNoLiteralsOptions {
    const noStrings = objectBoolOr(options, "noStrings", false);
    const key = "allowedStrings";
    const allowedStrings = mappedList<string, Bytes>(objectStrings(options, key).all(), item => bytesNear(item));
    const ignoreProps = objectBoolOr(options, "ignoreProps", false);
    const noAttributeStrings = objectBoolOr(options, "noAttributeStrings", false);
    const key2 = "restrictedAttributes";
    return new JsxNoLiteralsOptions(
      noStrings,
      allowedStrings,
      ignoreProps,
      noAttributeStrings,
      /* restrictedAttributes */ mappedList<string, Bytes>(objectStrings(options, key2).all(), item => bytesNear(item)),
    );
  }
}

class ElementOverrideOptions implements Value {
  constructor(
    readonly element: Bytes,
    /** `/^[A-Z][\w.]*$/`: upstream drops entries with any other name. */
    readonly isOverridable: boolean,
    readonly options: JsxNoLiteralsOptions,
    readonly allowElement: boolean,
    readonly applyToNestedElements: boolean,
  ) {}
}

/** Disallow usage of string literals in JSX */
export class JsxNoLiterals implements Value {
  constructor(
    readonly options: JsxNoLiteralsOptions,
    /** If an element is listed twice, the last entry counts. */
    readonly elementOverrides: Pinned<Vec<ElementOverrideOptions>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-literals", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]).withEnter(JSX_AND_DECLARATIONS).withExit(JSX);
  }

  static new(options: Lasting<Json[]>): JsxNoLiterals {
    const options2 = lintOptionsOptionsObject(options, 0);
    const x = JsxNoLiteralsOptions.new(options2);
    const all = objectObject(options2, "elementOverrides");
    const elementOverrides = pinned(new Vec<ElementOverrideOptions>());
    elementOverrides.reserve(all.length);
    for (const item of all) {
      const element = item[0];
      const optionsObject = objectOf(item[1]);
      const bytes = kept(element.bytes());
      const isOverridable =
        element.length >= 1 &&
        element.room[0] >= ch("A") &&
        element.room[0] <= ch("Z") &&
        cut(element.room, 1, element.length).every(x => isRegexpWordByte(x) || x === ch("."));
      const options = JsxNoLiteralsOptions.new(optionsObject);
      const json = objectGet(optionsObject, "allowElement");
      elementOverrides.push(
        new ElementOverrideOptions(
          /* element */ bytes,
          isOverridable,
          options,
          /* allowElement */ json !== null && jsonIsTruthy(json),
          /* applyToNestedElements */ objectBoolOr(optionsObject, "applyToNestedElements", true),
        ),
      );
    }
    return new JsxNoLiterals(x, elementOverrides);
  }

  narrow(file: File): On {
    // oxlint walks everything inside an outermost element and reports in that order.
    if (this.elementOverrides.length === 0 && !file.language.isOxlint) return On.new().withExprs([ExprTag.Jsx]);
    // oxlint gets a variable's origin from its symbol, so it doesn't need the declarations.
    return On.new()
      .withEnter(file.language.isOxlint ? JSX : JSX_AND_DECLARATIONS)
      .withExit(JSX);
  }

  start(file: File): Pinned<State> | null {
    return file.hasExprs([ExprTag.Jsx]) ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>): void {
    "use inline";
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      this.check(jsx, null, cx);
    }
  }

  enter(node: Node, cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>): void {
    if (node.kind === NodeKind.Stmt) {
      const declaration = node.value;
      cx.state.addRenamedImports(declaration);
      return;
    }
    const isOxlint = cx.base.file.language.isOxlint;
    if (cx.state.scopes.length === 0) cx.state.outermost = nodeAsExpr(node);
    const x = cx.state.scopes.length > 0 ? cx.state.scopes.room[cx.state.scopes.length - 1] : [null, null];
    const currentElementOpts = x[0];
    const inheritedOpts = x[1];
    const expr = nodeAsExpr(node);
    const exprKind = expr !== null ? expr.kind() : null;
    let scope: [usize | null, usize | null];
    if (exprKind !== null && exprKind.kind === ExprKindTag.Jsx && !exprKind.value.isFragment()) {
      const jsx = exprKind.value;
      const ownOpts = this.getElementOverrideOpts(jsx, cx.state, isOxlint);
      const elementOpts = ownOpts ?? inheritedOpts;
      this.check(jsx, elementOpts, cx);
      scope = [
        elementOpts,
        ownOpts !== null && ownOpts < this.elementOverrides.length && this.elementOverrides.room[ownOpts].applyToNestedElements
          ? ownOpts
          : inheritedOpts,
      ];
    } else if (exprKind !== null && exprKind.kind === ExprKindTag.Jsx) {
      const fragment = exprKind.value;
      // A fragment belongs to its enclosing element.
      this.check(fragment, currentElementOpts, cx);
      scope = [currentElementOpts, inheritedOpts];
    } else {
      scope = [currentElementOpts, inheritedOpts];
    }
    cx.state.scopes.push(scope);
  }

  exit(given: Node, cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>): void {
    "use inline";
    if (cx.state.scopes.length > 0) cx.state.scopes.pop();
  }

  /** `elementOverrideOpts`: the `elementOverrides` entry that applies to the element or fragment. */
  check(jsx: Jsx, elementOverrideOpts: usize | null, cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>): void {
    const elementOverride =
      elementOverrideOpts !== null
        ? elementOverrideOpts < this.elementOverrides.length
          ? this.elementOverrides.room[elementOverrideOpts]
          : null
        : null;
    const config = pinned(
      new ResolvedConfig(
        elementOverride !== null ? elementOverride.options : this.options,
        elementOverride,
        this.options.ignoreProps,
        cx.base.file.language.isOxlint,
      ),
    );
    // oxlint skips such an element entirely.
    if (config.isOxlint && config.shouldAllowElement()) return;
    config.inspectElementLiterals(jsx, cx);
    config.inspectElementAttributes(jsx, cx);
  }

  /** Returns the `elementOverrides` entry for the element. */
  getElementOverrideOpts(jsx: Jsx, state: Pinned<State>, isOxlint: boolean): usize | null {
    const name = jsx.tag();
    if (name === null) return null;
    const kind = name.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const stateName = state.resolveElementName(name, isOxlint);
        let x: usize | null;
        if (isReactComponentName(stateName)) {
          const all = this.elementOverrides.all();
          x = lastPositionFrom(0, all.length, i => {
            const it = all[i];
            return isSame(it.element, stateName) && (isOxlint || it.isOverridable);
          });
        } else {
          x = null;
        }
        return x;
      }
      case ExprKindTag.String: {
        const name = kind.value;
        const name2 = name.bytes();
        let x: usize | null;
        if (isReactComponentName(name2)) {
          const all = this.elementOverrides.all();
          x = lastPositionFrom(0, all.length, i => {
            const it = all[i];
            return isSame(it.element, name2) && (isOxlint || it.isOverridable);
          });
        } else {
          x = null;
        }
        return x;
      }
      case ExprKindTag.Dot: {
        const property = kind.name;
        const names = pinned(new Vec<Bytes>(128));
        let object = name;
        for (;;) {
          const kind = object.kind();
          if (kind.kind !== ExprKindTag.Dot) break;
          const obj = kind.obj;
          names.push(kind.name.bytes());
          object = obj;
        }
        names.push(object.tag() === ExprTag.Ident ? state.resolveElementName(object, isOxlint) : letters("this"));
        reversePart(names.room, 0, names.length);
        const resolved = pinned(new Buf());
        let isFirst = true;
        for (const name of names.all()) {
          if (!isFirst) resolved.push(ch("."));
          isFirst = false;
          resolved.add(name);
        }
        // For oxlint `a.B` isn't a component.
        if (isOxlint && !isReactComponentName(resolved.bytes())) return null;
        // `React.Fragment`, then `Fragment`
        const allName = resolved.bytes();
        const elementOverrideOptionss = this.elementOverrides.all();
        const x = lastPositionFrom(0, elementOverrideOptionss.length, i => {
          const it = elementOverrideOptionss[i];
          return isSame(it.element, allName) && (isOxlint || it.isOverridable);
        });
        let x2: usize | null;
        if (x !== null) {
          x2 = x;
        } else {
          const name = property.bytes();
          const elementOverrideOptionss = this.elementOverrides.all();
          x2 = lastPositionFrom(0, elementOverrideOptionss.length, i => {
            const it = elementOverrideOptionss[i];
            return isSame(it.element, name) && (isOxlint || it.isOverridable);
          });
        }
        return x2;
      }
      default:
        return null;
    }
  }
}

const INVALID_PROP_VALUE: [Message, Message] = [
  Message.new("invalidPropValue", 'Invalid prop value: "{{text}}"'),
  Message.new("invalidPropValueInElement", 'Invalid prop value: "{{text}}" in {{element}}'),
];

const NO_STRINGS_IN_ATTRIBUTES: [Message, Message] = [
  Message.new("noStringsInAttributes", 'Strings not allowed in attributes: "{{text}}"'),
  Message.new("noStringsInAttributesInElement", 'Strings not allowed in attributes: "{{text}}" in {{element}}'),
];

const NO_STRINGS_IN_JSX: [Message, Message] = [
  Message.new("noStringsInJSX", 'Strings not allowed in JSX files: "{{text}}"'),
  Message.new("noStringsInJSXInElement", 'Strings not allowed in JSX files: "{{text}}" in {{element}}'),
];

const LITERAL_NOT_IN_JSX_EXPRESSION: [Message, Message] = [
  Message.new("literalNotInJSXExpression", 'Missing JSX expression container around literal string: "{{text}}"'),
  Message.new("literalNotInJSXExpressionInElement", 'Missing JSX expression container around literal string: "{{text}}" in {{element}}'),
];

const LITERAL_TEXT: Message = Message.new("", "Disallow literal text as JSX children");

const LITERAL_ATTRIBUTE: Message = Message.new("", "Disallow string literals in JSX attributes");

const RESTRICTED_ATTRIBUTE: Message = Message.new("", "Disallow string literals on restricted JSX attributes");

export class State implements Value {
  constructor(
    /**
     * For each enclosing element and fragment: the `elementOverrides` entry that applies to the closest element, and
     * the one that applies to the elements nested in it.
     */
    readonly scopes: Inline<Pinned<Vec<[usize | null, usize | null]>>>,
    /** The outermost of them. */
    public outermost: Expr | null,
    /** oxlint: the name a variable is exported under in its source module, if that differs. */
    readonly exportedNames: Inline<Pinned<IdMap<SemanticSymbol, Bytes | null>>>,
    /**
     * Upstream: the same, keyed only by name, for the declarations seen so far. `null` if it's exported under a
     * string.
     */
    readonly renamedImportMap: Inline<Pinned<HashMap<Bytes, Bytes | null, typeof OfBytes4>>>,
  ) {}

  moved(): State {
    return new State(this.scopes.moved(), this.outermost, this.exportedNames.moved(), this.renamedImportMap.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* scopes */ new Vec<[usize | null, usize | null]>(),
      /* outermost */ null,
      /* exportedNames */ IdMap.default_3(),
      /* renamedImportMap */ HashMap.default2(OfBytes4),
    );
  }

  /**
   * Returns the exported name of what `idRef` refers to, if it's imported under a different name: `import { a as b
   * }`, `const { a: b } = require(..)`.
   */
  resolveElementName(this: Pinned<State>, idRef: Expr, isOxlint: boolean): Bytes {
    let exported: Bytes | null;
    if (isOxlint) {
      const names = this.exportedNames;
      const idRefSymbol = idRef.symbol();
      if (idRefSymbol !== null) {
        const to = names.ids.getOrInsertWith_2(idRefSymbol.index, () => exportedName(idRefSymbol));
        exported = aimed(to);
      } else {
        exported = null;
      }
    } else {
      const k = idRef.text();
      exported = this.renamedImportMap.get(k);
    }
    return exported ?? idRef.text();
  }

  /** Upstream's listeners for `ImportDeclaration` and `VariableDeclaration`. */
  addRenamedImports(this: Pinned<State>, declaration: Stmt): void {
    const kind = declaration.kind();
    if (kind.kind === StmtKindTag.Import) {
      const import_ = kind.value;
      for (const specifier of import_.named().each(ImportSpec)) {
        const imported = specifier.imported();
        const exported = !imported.isString() ? imported.bytes() : null;
        this.renamedImportMap.insert_2(specifier.local().bytes(), exported);
      }
      return;
    }
    if (kind.kind === StmtKindTag.Var) {
      const declarators = kind.value;
      for (const declarator of declarators.each(VarDecl)) {
        const kind = declarator.pat().kind();
        if (kind.kind !== PatKindTag.Object) continue;
        const properties = kind.value;
        const expr = declarator.init();
        if (!(expr !== null && isRequireStatement(expr))) continue;
        for (const property of properties.each(PatProp)) {
          if (property.default() === null) {
            const kind = property.value().kind();
            if (kind.kind === PatKindTag.Ident) {
              const local = kind.value;
              const propertyKey = property.key();
              const key = propertyKey !== null ? nameOfKey(propertyKey) : null;
              if (key !== null) this.renamedImportMap.insert_2(local.bytes(), key);
            }
          }
        }
      }
    }
  }
}

const JSX: Wide = nodeTagsExprs(newNodeTags(), [ExprTag.Jsx]);

const JSX_AND_DECLARATIONS: Wide = nodeTagsUnion(JSX, nodeTagsStmts(newNodeTags(), [StmtTag.Import, StmtTag.Var]));

/** oxlint runs its rule on the outermost element. */
function reportAsOxlint<U extends SpannedSpan & SpannedPackedNode>(
  at: U,
  message: Message,
  cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>,
): void {
  const outermost = cx.state.outermost;
  if (outermost !== null) {
    cx.report(at, message).calledWith(outermost).drop();
    return;
  }
  cx.report(at, message).drop();
}

/** `require(..)`, `require(..).a[b]` */
function isRequireStatement(expr: Expr): boolean {
  let at = expr;
  while (!at.isChainRoot()) {
    const object = at.object();
    if (object === null) break;
    at = object;
  }
  return !at.isChainRoot() && at.asCall()?.callee().isIdent("require") === true;
}

function exportedName(symbol: SemanticSymbol): Bytes | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(symbolFile, decl);
    break;
  }
  if (found === null) return null;
  if (found.kind === DeclarationTag.ImportSpec) {
    const specifier = found.value;
    if (!specifier.imported().isString()) return specifier.imported().bytes();
  }
  if (found.kind === DeclarationTag.Var) {
    const local = found.value;
    const parent = local.parent();
    if (parent.kind === NodeKind.PatProp) {
      const property = parent.value;
      if (property.default() === null) {
        const key = property.key();
        const keyKind = key !== null ? key.kind : null;
        if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
          const key = keyKind.value;
          const parent = property.parent();
          if (parent.kind === NodeKind.Pat) {
            const object = parent.value;
            const objectParent = object.parent();
            if (objectParent.kind === NodeKind.VarDecl) {
              const declarator = objectParent.value;
              const expr = declarator.init();
              if (expr !== null && isRequireStatement(expr)) return key.bytes();
            }
          }
        }
      }
    }
    return null;
  }
  return null;
}

/** The position of the braces around an expression. */
const enum ContainerKind {
  ChildOfElement,
  ChildOfFragment,
  Attribute,
}
type Container =
  | { readonly kind: ContainerKind.ChildOfElement }
  | { readonly kind: ContainerKind.ChildOfFragment }
  | { readonly kind: ContainerKind.Attribute; readonly value: Prop };

/** The options that apply to an element or fragment: upstream's `ResolvedConfig`. */
class ResolvedConfig implements Value {
  constructor(
    readonly options: JsxNoLiteralsOptions,
    /** The `elementOverrides` entry that `options` comes from. */
    readonly elementOverride: ElementOverrideOptions | null,
    /** The top-level `ignoreProps`, which is what upstream checks for a string in an attribute. */
    public topLevelIgnoreProps: boolean,
    readonly isOxlint: boolean,
  ) {}

  trim(this: Pinned<ResolvedConfig>, bytes: Bytes): Bytes {
    // oxlint uses Unicode's `White_Space`.
    if (this.isOxlint) return trimUnicodeWhitespace(bytes);
    return trimJsWhitespace(bytes);
  }

  /** `allowedStrings.has(trimmed)` */
  hasAllowedString(this: Pinned<ResolvedConfig>, trimmed: Bytes): boolean {
    "use inline";
    return this.options.allowedStrings.all().some(x => isSame(this.trim(x), trimmed));
  }

  isAllowedString(this: Pinned<ResolvedConfig>, strLiteral: Bytes): boolean {
    "use inline";
    return this.options.allowedStrings.length !== 0 && this.hasAllowedString(this.trim(strLiteral));
  }

  /** The part of upstream's `isViableTextNode` that's about the node itself. */
  isViableText(this: Pinned<ResolvedConfig>, raw: Bytes, value: Bytes): boolean {
    return !this.isAllowedString(raw) && !this.isAllowedString(value) && (value.length === 0 || this.trim(value).length !== 0);
  }

  shouldAllowElement(this: Pinned<ResolvedConfig>): boolean {
    "use inline";
    const elementOverride = this.elementOverride;
    return elementOverride !== null && elementOverride.allowElement;
  }

  /** Upstream's `defaultMessageId` */
  defaultMessageId(this: Pinned<ResolvedConfig>, ancestorIsJsxElement: boolean): [Message, Message] {
    "use inline";
    if (this.options.noAttributeStrings && !ancestorIsJsxElement) return NO_STRINGS_IN_ATTRIBUTES;
    if (this.options.noStrings) return NO_STRINGS_IN_JSX;
    return LITERAL_NOT_IN_JSX_EXPRESSION;
  }

  /** Upstream's `reportLiteralNode` */
  reportLiteralNode(
    this: Pinned<ResolvedConfig>,
    at: Span,
    messages: [Message, Message],
    cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>,
  ): void {
    const [message, messageInElement] = messages;
    const trimmed = trimJsWhitespace(slice(cx.base.file, at));
    const it = this.elementOverride;
    if (it !== null) cx.report(at, messageInElement).data("text", trimmed).data<Pinned<Buf>>("element", Buf.of(it.element)).drop();
    else cx.report(at, message).data("text", trimmed).drop();
  }

  inspectElementLiterals(this: Pinned<ResolvedConfig>, jsx: Jsx, cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>): void {
    // Upstream treats a fragment as an element only in some places.
    const isFragment = !this.isOxlint && jsx.isFragment();
    for (const child of jsx.children().each(Expr)) {
      if (!child.isJsxText()) {
        if (this.options.noStrings && child.jsxContainerSpan() !== null) {
          const container: Container = isFragment ? { kind: ContainerKind.ChildOfFragment } : { kind: ContainerKind.ChildOfElement };
          this.inspectJsxExpression(child, container, cx);
        }
        continue;
      }
      const raw = child.text();
      // oxlint keeps `&nbsp;` as written.
      const cow = this.isOxlint ? null : child.jsxTextValue();
      if (!this.isViableText(raw, cow !== null ? cowDeref_U8s(cow) : raw)) continue;
      if (this.isOxlint) {
        reportAsOxlint(child, LITERAL_TEXT, cx);
      } else if (!this.shouldAllowElement() && !(isFragment && this.options.noAttributeStrings)) {
        this.reportLiteralNode(child.span(), this.defaultMessageId(true), cx);
      }
    }
  }

  /** With `noStrings`, reports each string in `"a" + b + "c"` separately. */
  inspectJsxExpression(this: Pinned<ResolvedConfig>, expr: Expr, container: Container, cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>): void {
    const { options, isOxlint } = this;
    const isInAttribute = container.kind === ContainerKind.Attribute;
    const isChildOfElement = container.kind === ContainerKind.ChildOfElement;
    const ignoreProps = isOxlint ? options.ignoreProps : this.topLevelIgnoreProps;
    const pending = pinned(new Vec<Expr>(96));
    pending.push(expr);
    while (pending.length > 0) {
      const expr = pending.pop();
      // oxlint's AST has a node for parentheses.
      if (isOxlint && expr.isParenthesized()) continue;
      const kind = expr.kind();
      let isLiteral: boolean;
      switch (kind.kind) {
        case ExprKindTag.String: {
          if (isInAttribute && ignoreProps) {
            isLiteral = false;
            break;
          }
          const value = kind.value;
          if (isOxlint) {
            isLiteral = !this.isAllowedString(value.bytes());
            break;
          }
          const value2 = kind.value;
          isLiteral =
            !options.noAttributeStrings && this.isViableText(expr.text(), value2.bytes()) && (isInAttribute || !this.shouldAllowElement());
          break;
        }
        case ExprKindTag.Template:
          isLiteral = isChildOfElement || !options.ignoreProps;
          break;
        case ExprKindTag.Binary: {
          const { op, left, right } = kind;
          if ((isInAttribute || !isOxlint) && !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma)) {
            // oxlint only looks inside an attribute's value.
            pending.pushAll(left, right);
            isLiteral = false;
            break;
          }
          isLiteral = false;
          break;
        }
        default:
          isLiteral = false;
      }
      if (!isLiteral) continue;
      if (!isOxlint) {
        this.reportLiteralNode(expr.span(), this.defaultMessageId(isChildOfElement), cx);
      } else if (container.kind === ContainerKind.Attribute) {
        const attr = container.value;
        // oxlint reports the attribute.
        reportAsOxlint(attr, LITERAL_ATTRIBUTE, cx);
      } else {
        reportAsOxlint(expr, LITERAL_TEXT, cx);
      }
    }
  }

  inspectElementAttributes(this: Pinned<ResolvedConfig>, jsx: Jsx, cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>): void {
    const { options, isOxlint } = this;
    const restrictedAttributes: Lasting<Bytes[]> = isOxlint ? options.restrictedAttributes.all() : [];
    const ignoreProps = options.ignoreProps && (isOxlint || this.topLevelIgnoreProps);
    const looksAtStrings = restrictedAttributes.length !== 0 || (!ignoreProps && (options.noAttributeStrings || options.noStrings));
    if (!looksAtStrings) return;
    for (const attr of jsx.attrs().each(Prop)) {
      const propValue = getPropValue(attr);
      if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral && !isOxlint) {
        const strLiteral = propValue.value;
        this.inspectStringAttribute(attr, strLiteral.span, cx);
      } else if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
        const strLiteral = propValue.value;
        if (this.isAllowedString(strLiteral.value)) continue;
        // For `a:b` it's `b`.
        const key = attr.key();
        const name2 = key !== null ? key.getName() : null;
        const bytes = name2 !== null ? name2.bytes() : null;
        const name = bytes ?? NOTHING;
        const parts = splitOnceChar(name, ch(":"));
        const attrName: Bytes = parts !== null ? parts[1] : name;
        if (restrictedAttributes.some(x => isSame(x, attrName))) reportAsOxlint(attr, RESTRICTED_ATTRIBUTE, cx);
        else if (!options.ignoreProps && (options.noAttributeStrings || options.noStrings)) reportAsOxlint(attr, LITERAL_ATTRIBUTE, cx);
      } else if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer) {
        const expr = propValue.value;
        if (options.noStrings) this.inspectJsxExpression(expr, { kind: ContainerKind.Attribute, value: attr }, cx);
      }
    }
  }

  /** Reports what upstream's `JSXAttribute` and `Literal` listeners report for `a="b"`. */
  inspectStringAttribute(this: Pinned<ResolvedConfig>, attr: Prop, literal: Span, cx: Pinned<Cx<JsxNoLiterals, Pinned<State>>>): void {
    const options = this.options;
    const expr = attr.value();
    const name = expr !== null ? expr.asString() : null;
    const value = name !== null ? name.bytes() : null;
    if (value === null) return;
    if (options.noStrings && !options.ignoreProps && !this.hasAllowedString(value))
      this.reportLiteralNode(attr.span(), INVALID_PROP_VALUE, cx);
    const isLookedAt = options.noAttributeStrings && !this.topLevelIgnoreProps;
    if (isLookedAt && this.isViableText(slice(cx.base.file, literal), value)) {
      this.reportLiteralNode(literal, this.defaultMessageId(false), cx);
    }
  }
}
