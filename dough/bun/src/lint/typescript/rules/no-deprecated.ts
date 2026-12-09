"use on demand";
"use among threads";
import { Buf, repeated, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric } from "../../../../rust/bytes.ts";
import { numberFract } from "../../../../rust/formatting.ts";
import { u64OfFloat } from "../../../../rust/integers.ts";
import { aimed, defined } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, int, letters, subarray } from "dough";
import { contains, containsChar, indexOf, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import {
  type ExportSpec,
  ImportEqualsTargetKind,
  KeyKindTag,
  type Member,
  type Module,
  ModuleNameKind,
  type Param,
  Prop,
} from "../../ast/decl.ts";
import { type Call, type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, ident } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type EntityName, TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectArray, optionsObject } from "../../options.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { typesTsNode } from "../../types/index.ts";
import { nameOfTsNode, lintTypesLocateNameOfTsNode, nameOfTsNode2, nameOfTsNode3, locationLocate } from "../../types/locate.ts";
import { TsNode } from "../../types/node.ts";
import type { Signature } from "../../types/signature.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import type { Type } from "../../types/ty.ts";
import {
  type TypeOrValueSpecifier,
  parseTypeOrValueSpecifiers,
  typeMatchesSomeSpecifier,
  valueMatchesSomeSpecifier,
} from "../../types/utils/type-or-value-specifier.ts";
import { numberToString } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { query } from "../../../model/lint/ast.ts";
import {
  CHECK_FLAGS_MAPPED,
  CHECK_FLAGS_SYNTHETIC,
  type LiteralValue,
  LiteralValueKind,
  Location,
  type NodeRef,
  RowKind,
  SYMBOL_FLAGS_ALIAS,
} from "../../../sema/check/services/vocabulary.ts";
import { ExprTag, FLAGS_ABSTRACT, FnKind, type Name as SemaHirName, PropKind, nameIdFrom } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

/** Disallow using code marked as `@deprecated`. */
export class NoDeprecated implements Value {
  constructor(readonly allow: Pinned<Vec<TypeOrValueSpecifier>>) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-deprecated", LintRuleKind.Problem).withPresets(PRESETS_STRICT_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return NO_DEPRECATED_ON;
  }

  /** The part of `checkIdentifier` that runs once it has the reason. */
  report(node: IdentifierLike, reason: Bytes | null, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    if (reason === null) return;
    if (this.allow.length !== 0) {
      const ty = node.node.getTypeAtLocation();
      if (typeMatchesSomeSpecifier(ty, this.allow.all()) || valueMatchesSomeSpecifier(node, this.allow.all(), ty)) return;
    }
    NoDeprecated.reportAt(node.span, { kind: CowKind.Borrowed, value: node.name }, reason, cx);
  }

  static reportAt(at: Span, name: Cow<Bytes, Pinned<Buf>>, reason: Bytes, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const x = isOxlint && contains(reason, letters("{@link"));
    const reason2: Cow<Bytes, Pinned<Buf>> = x
      ? { kind: CowKind.Owned, value: withoutLinkTargets(reason) }
      : { kind: CowKind.Borrowed, value: reason };
    // tsgolint trims it after checking that it isn't empty.
    const trimmed: Bytes = isOxlint ? trimJsWhitespace(cowDeref_U8s(reason2)) : cowDeref_U8s(reason2);
    if (cowDeref_U8s(reason2).length === 0) cx.report(at, DEPRECATED).data("name", name).drop();
    else cx.report(at, DEPRECATED_WITH_REASON).data("name", name).data<Pinned<Buf>>("reason", Buf.of(trimmed)).drop();
  }

  /** For an identifier that needs no special handling. */
  checkPlain(node: IdentifierLike, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    "use inline";
    const reason = cx.state.forIdentifier(node.node);
    this.report(node, reason, cx);
  }

  /** For a bound identifier that upstream doesn't treat as a declaration. `span` includes the type annotation. */
  checkBinding(pat: Pat, span: Span, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const name = pat.asIdent();
    if (name !== null && !name.is("this")) this.checkPlain(IdentifierLike.new(pat.tsNode(), span, name.bytes()), cx);
  }

  checkEntityName(name: EntityName, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    const fromStart = name.names.start;
    const end = (name.names.start + name.names.len) >>> 0;
    const nameFile = name.file;
    const count = Math.min(names.length, end - fromStart);
    for (let i = 0; i < count; i++) {
      const name = names[i];
      const part = ident(file, name.text, name.pos());
      const node = locationLocate(Location.from({ kind: RowKind.Name, value: nameIdFrom(fromStart + i) }), nameFile);
      this.checkPlain(IdentifierLike.new(node, part.span(), part.bytes()), cx);
    }
  }

  checkIdentifier(e: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const self = this;
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Ident) return;
    const name = kind.value;
    const name2 = name.bytes();
    const isOxlint = cx.base.file.language.isOxlint;
    let node = e.tsNode();
    // tsgolint treats any name whose parent is an arrow function or a parameter as a declaration. That covers
    // the function's returned expression and a default value.
    const parent = e.parent();
    let reason: Bytes | null;
    matched: {
      switch (parent.kind) {
        case NodeKind.Func:
        case NodeKind.Param:
          if (isOxlint && !e.isParenthesized()) return;
          break;
        case NodeKind.Expr: {
          const parent2 = parent.value;
          // `checkMemberExpression` handles it. For tsgolint it's an identifier like any other.
          // An element of an `ArrayPattern`, which tsgolint doesn't treat as a declaration.
          // `checkJsx` handles it.
          const kind = parent2.kind();
          switch (kind.kind) {
            case ExprKindTag.Index:
              if (kind.index.eq2(e) && !isOxlint) return;
              break;
            case ExprKindTag.Array:
              if (!isOxlint && parent2.isAssignmentTarget()) return;
              break;
            case ExprKindTag.Assign:
              if (kind.target.eq2(e) && isAssignmentPattern(parent2, isOxlint)) return;
              break;
            case ExprKindTag.Jsx: {
              const jsx = kind.value;
              if (jsx.tag()?.eq2(e) === true || jsx.closeTag()?.eq2(e) === true) return;
              break;
            }
          }
          reason = cx.state.forExpression(node, e);
          break matched;
        }
        case NodeKind.Prop: {
          const prop = parent.value;
          if (prop.kind() !== PropKind.Spread && !prop.isJsxAttribute() && !prop.isImportAttribute()) {
            const parent = prop.parent();
            if (parent.kind !== NodeKind.Expr) return;
            const object = parent.value;
            if (isOxlint && prop.kind() !== PropKind.Shorthand) {
              // For tsgolint a value, even in a pattern, and a computed key are identifiers like any other.
              reason = cx.state.forIdentifier(node);
            } else {
              // Upstream treats the value in a pattern and the key in an object as a declaration, even if the key
              // is computed.
              if ((prop.value()?.eq2(e) === true) === object.isAssignmentTarget()) return;
              if (prop.kind() === PropKind.Shorthand) node = nameOfTsNode2(prop);
              reason = cx.state.forProperty(node, name2, () => object.ty());
            }
            break matched;
          }
          break;
        }
        case NodeKind.PatProp: {
          const prop = parent.value;
          if (isOxlint) {
            // tsgolint looks up an identifier that's a `BindingElement`'s default as a property of the destructured
            // value, by the property name or else by its own name. A computed key is an identifier like any other.
            if (prop.default()?.eq2(e) === true && !e.isParenthesized()) {
              const propertyName = bindingPropertyName(prop, name2);
              if (propertyName === null) return;
              const parent = prop.parent();
              if (parent.kind !== NodeKind.Pat) return;
              const pattern = parent.value;
              reason = cx.state.forProperty(node, propertyName, () => bindingPatternSourceType(pattern));
            } else {
              reason = cx.state.forIdentifier(node);
            }
            break matched;
          }
          const parentProp = parent.value;
          if (parentProp.default()?.eq2(e) !== true) {
            // A computed key.
            const parent = parentProp.parent();
            if (parent.kind !== NodeKind.Pat) return;
            const pattern = parent.value;
            // A computed key. Upstream doesn't handle abstract members. For tsgolint it's an identifier like any other.
            reason = cx.state.forProperty(node, name2, () => pattern.ty());
            break matched;
          }
          break;
        }
        case NodeKind.Member: {
          const member = parent.value;
          if (!isOxlint && (member.flags() & FLAGS_ABSTRACT) === 0) {
            const key = member.key();
            const keyKind = key !== null ? key.kind : null;
            if (keyKind !== null && keyKind.kind === KeyKindTag.Computed && keyKind.value.eq2(e)) return;
          }
          break;
        }
        case NodeKind.EnumMember: {
          const member = parent.value;
          if (member.init()?.eq2(e) !== true) return;
          break;
        }
      }
      reason = cx.state.forIdentifier(node);
    }
    self.report(IdentifierLike.new(node, e.span(), name2), reason, cx);
  }

  /**
   * The `property` of a non-computed `MemberExpression`, the `right` of a `TSQualifiedName` in a `typeof` type, or
   * the `property` of a `JSXMemberExpression`.
   */
  checkProperty(e: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Dot) return;
    const name = kind.name;
    const node = IdentifierLike.new(nameOfTsNode(e), name.span(), name.bytes());
    const reason = cx.state.forExpression(node.node, e);
    this.report(node, reason, cx);
  }

  checkSuper(e: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const node = new IdentifierLike(e.tsNode(), e.span(), /* name */ letters("super"), /* isSuper */ true);
    const reason = cx.state.forExpression(node.node, e);
    this.report(node, reason, cx);
  }

  /** `checkMemberExpression` */
  checkMemberExpression(node: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Index) return;
    const { obj, index } = kind;
    const propertyType = index.ty();
    if (!propertyType.isLiteral()) return;
    const objectType = obj.ty();
    // A `PseudoBigInt` is `[object Object]` as a string.
    let property: TsSymbol | null;
    const value = propertyType.value();
    let value2: LiteralValue;
    if (value !== null && value.kind === LiteralValueKind.String) {
      const name = value.value;
      property = objectType.getProperty(name);
      value2 = value;
    } else if (value !== null && value.kind === LiteralValueKind.Number) {
      const n = value.value;
      property = withNumberAsString(n, name => objectType.getProperty(name));
      value2 = value;
    } else {
      return;
    }
    const reason = cx.state.forSymbol(property);
    if (reason === null) return;
    if (typeMatchesSomeSpecifier(objectType, this.allow.all())) return;
    let propertyName: Cow<Bytes, Pinned<Buf>>;
    switch (value2.kind) {
      case LiteralValueKind.String: {
        const name = value2.value;
        propertyName = { kind: CowKind.Borrowed, value: name };
        break;
      }
      case LiteralValueKind.Number: {
        const n = value2.value;
        propertyName = { kind: CowKind.Owned, value: numberToString(n) };
        break;
      }
    }
    NoDeprecated.reportAt(index.span(), propertyName, reason, cx);
  }

  /** The `JSXIdentifier`s that name an opening element or an attribute. */
  checkJsx(element: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const kind = element.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const tag = jsx.tag();
    if (tag === null) return;
    // `a:b` is a `JSXNamespacedName`.
    const tagKind = tag.kind();
    if (tagKind.kind === ExprKindTag.Ident || tagKind.kind === ExprKindTag.String) {
      const name = tagKind.value;
      if (!containsChar(name.bytes(), ch(":"))) {
        const node = IdentifierLike.new(tag.tsNode(), tag.span(), name.bytes());
        // For tsgolint a `JsxSelfClosingElement`'s tag isn't called, so the symbol decides.
        const reason =
          cx.base.file.language.isOxlint && jsx.isSelfClosing()
            ? cx.state.forIdentifier(node.node)
            : cx.state.forCallLike(node.node, element.tsNode());
        this.report(node, reason, cx);
      }
    }
    let contextualType: Type | null | undefined = undefined;
    for (const attribute of jsx.attrs().each(Prop)) {
      const key = attribute.key();
      if (key === null) continue;
      const kind = key.kind;
      if (kind.kind !== KeyKindTag.Ident) continue;
      const name = kind.value;
      if (!!containsChar(name.bytes(), ch(":"))) continue;
      if (contextualType === undefined) contextualType = jsxAttributesType(element, tag);
      const contextualType2 = defined(contextualType);
      if (contextualType2 === null) return;
      const reason = cx.state.forSymbol(contextualType2.getProperty(name.bytes()));
      if (reason !== null) {
        const node = IdentifierLike.new(nameOfTsNode2(attribute), key.span(cx.base.file), name.bytes());
        this.report(node, reason, cx);
      }
    }
  }

  /** The keys of an `ObjectPattern` in an assignment. */
  checkObject(object: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const kind = object.kind();
    if (kind.kind !== ExprKindTag.Object) return;
    const properties = kind.value;
    if (properties.isEmpty(Prop)) return;
    if (!object.isAssignmentTarget()) {
      if (cx.base.file.language.isOxlint) this.checkObjectLiteralAsTsgolint(object, properties, cx);
      return;
    }
    for (const property of properties.each(Prop)) {
      const key = property.key();
      if (key !== null) {
        const kind = key.kind;
        if (kind.kind === KeyKindTag.Ident) {
          const name = kind.value;
          const node = IdentifierLike.new(nameOfTsNode2(property), key.span(cx.base.file), name.bytes());
          const reason = cx.state.forProperty(node.node, node.name, () => object.ty());
          this.report(node, reason, cx);
        }
      }
    }
  }

  /**
   * tsgolint's `checkObjectLiteralPropertyDeprecation`: reports a property that sets one that's deprecated in the
   * object's contextual type.
   */
  checkObjectLiteralAsTsgolint(object: Expr, properties: List<Prop>, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const expected = object.tsNode().getApparentTypeOfContextualType();
    if (expected === null) return;
    for (const property of properties.each(Prop)) {
      const key = property.key();
      if (key === null) continue;
      // `getObjectLiteralPropertyName`
      const kind = key.kind;
      let name: Bytes;
      switch (kind.kind) {
        case KeyKindTag.Ident:
          name = kind.value.bytes();
          break;
        case KeyKindTag.String:
          name = kind.value.bytes();
          break;
        case KeyKindTag.Number:
          name = kind.value.bytes();
          break;
        case KeyKindTag.Private:
          name = kind.value.bytes();
          break;
        case KeyKindTag.ComputedString:
          name = kind.value.bytes();
          break;
        case KeyKindTag.ComputedNumber:
          name = kind.value.bytes();
          break;
        case KeyKindTag.Computed: {
          const ty = kind.value.ty().value();
          if (ty !== null && ty.kind === LiteralValueKind.String) name = ty.value;
          else continue;
          break;
        }
      }
      const expectedProperty = expected.getProperty(name);
      const symbol = expectedProperty !== null && isDeprecatedSymbol(expectedProperty) ? expectedProperty : null;
      const reason = cx.state.forSymbol(symbol);
      if (reason === null) continue;
      // tsgolint also matches `allow` against the object's contextual type.
      if (typeMatchesSomeSpecifier(expected, this.allow.all())) continue;
      const node = IdentifierLike.new(nameOfTsNode2(property), key.span(cx.base.file), name);
      this.report(node, reason, cx);
    }
  }

  /**
   * The identifiers tsgolint finds under an `ObjectBindingPattern`'s `BindingElement`s: the property name and the
   * bound name, each looked up as the destructured property.
   */
  checkBindingPatternAsTsgolint(pattern: Pat, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const kind = pattern.kind();
    if (kind.kind !== PatKindTag.Object) return;
    const properties = kind.value;
    let sourceType: Type | null = null as Type | null;
    for (const property of properties.each(PatProp)) {
      const value = property.value();
      const ident = value.asIdent();
      const bound = ident !== null ? IdentifierLike.new(value.tsNode(), value.span(), ident.bytes()) : null;
      const propertyName = bindingPropertyName(property, bound !== null ? bound.name : NOTHING);
      if (propertyName === null) continue;
      // The `a` in `{ a: b }`.
      const propertyKey = property.key();
      let key: IdentifierLike | null;
      if (propertyKey !== null && !property.isShorthand()) {
        const kind = propertyKey.kind;
        if (kind.kind === KeyKindTag.Ident) {
          const name = kind.value;
          const propertyName = property.tsNode().propertyName();
          key = propertyName !== null ? IdentifierLike.new(propertyName, propertyKey.span(cx.base.file), name.bytes()) : null;
        } else {
          key = null;
        }
      } else {
        key = null;
      }
      for (const node of [key, bound] as const) {
        if (node === null) continue;
        const reason = cx.state.forProperty(node.node, propertyName, () => {
          if (sourceType === null) sourceType = bindingPatternSourceType(pattern);
          return sourceType!;
        });
        this.report(node, reason, cx);
      }
    }
  }

  static new(options: Lasting<Json[]>): NoDeprecated {
    return new NoDeprecated(parseTypeOrValueSpecifiers(objectArray(optionsObject(options, 0), "allow")));
  }

  start(file: File): Pinned<Deprecations> | null {
    return new Deprecations(file.language.isOxlint, IdMap.default_3(), IdMap.default_3());
  }

  /**
   * For tsgolint the name of a parameter, a `catch` clause, `namespace A.B {}` or an abstract member is a
   * declaration, and so is anything an array pattern binds.
   */
  narrow(file: File): On {
    if (!file.language.isOxlint) return NO_DEPRECATED_ON.copy();
    return On.new()
      .withExprs([ExprTag.Ident, ExprTag.Dot, ExprTag.Index, ExprTag.Super, ExprTag.PrivateIdentifier, ExprTag.Jsx, ExprTag.Object])
      .withPats([PatTag.Object])
      .withTypes([TypeTag.Ref, TypeTag.Import, TypeTag.Predicate])
      .withStmts([StmtTag.ImportEquals])
      .exportSpecs();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    switch (e.tag()) {
      case ExprTag.Ident:
        this.checkIdentifier(e, cx);
        return;
      case ExprTag.Dot:
        this.checkProperty(e, cx);
        return;
      case ExprTag.Index:
        this.checkMemberExpression(e, cx);
        return;
      case ExprTag.Super:
        this.checkSuper(e, cx);
        return;
      case ExprTag.PrivateIdentifier: {
        const kind = e.kind();
        if (kind.kind === ExprKindTag.PrivateIdentifier) {
          const name = kind.value;
          this.checkPlain(IdentifierLike.new(e.tsNode(), e.span(), name.bytes()), cx);
          return;
        }
        return;
      }
      case ExprTag.Jsx:
        this.checkJsx(e, cx);
        return;
      case ExprTag.Object:
        this.checkObject(e, cx);
        return;
      default:
        return;
    }
  }

  /** The keys of a declaring `ObjectPattern`, and the argument of a `RestElement` in a pattern. */
  onPat(pattern: Pat, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    if (cx.base.file.language.isOxlint) {
      this.checkBindingPatternAsTsgolint(pattern, cx);
      return;
    }
    const kind = pattern.kind();
    if (kind.kind === PatKindTag.Object) {
      const properties = kind.value;
      for (const property of properties.each(PatProp)) {
        if (property.isRest()) {
          this.checkBinding(property.value(), property.value().span(), cx);
          continue;
        }
        const key = property.key();
        if (key === null) continue;
        const kind = key.kind;
        if (kind.kind !== KeyKindTag.Ident) continue;
        const name = kind.value;
        const element = property.tsNode();
        const node = element.propertyName() ?? element.getName();
        if (node === null) continue;
        const node2 = IdentifierLike.new(node, key.span(cx.base.file), name.bytes());
        const reason = cx.state.forProperty(node2.node, node2.name, () => pattern.ty());
        this.report(node2, reason, cx);
      }
      return;
    }
    if (kind.kind === PatKindTag.Array) {
      const elements = kind.value;
      for (const element of elements.each(PatElem)) {
        if (element.isRest()) {
          const argument = element.pat();
          if (argument !== null) this.checkBinding(argument, argument.span(), cx);
        }
      }
    }
  }

  /** Upstream treats the parameters of some kinds of functions as declarations, but never a `RestElement`. */
  onParam(param: Param, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    if (param.isRest()) {
      this.checkBinding(param.pat(), param.pat().span(), cx);
      return;
    }
    const func = param.func();
    let isInType: boolean;
    if (func !== null) {
      switch (func.kind()) {
        case FnKind.FunctionType:
        case FnKind.ConstructorType:
        case FnKind.CallSignature:
        case FnKind.ConstructSignature:
        case FnKind.IndexSignature:
          isInType = true;
          break;
        default:
          isInType = false;
      }
    } else {
      isInType = false;
    }
    if (isInType && param.default() === null) this.checkBinding(param.pat(), param.bindingSpan(), cx);
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Import) {
      this.checkEntityName(kind.name, cx);
      return;
    }
    if (kind.kind === TypeKindTag.Predicate) {
      const parameterName = ty.predicateParam();
      if (parameterName !== null && !parameterName.name.is("this")) {
        this.checkPlain(IdentifierLike.fromIdent(parameterName, cx.base.file), cx);
      }
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.Try:
        if (kind.param !== null) {
          const param = kind.param;
          // A `CatchClause`'s parameter.
          this.checkBinding(param.pat(), param.bindingSpan(), cx);
          return;
        }
        break;
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Entity) {
          const name = target.value;
          this.checkEntityName(name, cx);
          return;
        }
        return;
      }
      case StmtKindTag.Module: {
        const module = kind.value;
        if (module.nested() !== null) {
          // The names of `namespace A.B {}` are in a `TSQualifiedName`.
          let at: Module | null = module;
          for (;;) {
            if (at === null) break;
            const name = at.getName();
            if (name.kind === ModuleNameKind.Ident) {
              const name2 = name.value;
              this.checkPlain(IdentifierLike.fromIdent(name2, cx.base.file), cx);
            }
            at = at.nested();
          }
          return;
        }
        break;
      }
    }
  }

  /** Upstream doesn't treat an abstract member's key as a declaration. */
  onMember(member: Member, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    if ((member.flags() & FLAGS_ABSTRACT) !== 0) {
      const key = member.key();
      if (key !== null) {
        const kind = key.kind;
        if (kind.kind === KeyKindTag.Ident) {
          const name = kind.value;
          this.checkPlain(IdentifierLike.new(lintTypesLocateNameOfTsNode(member), key.span(cx.base.file), name.bytes()), cx);
        }
      }
    }
  }

  onExportSpec(specifier: ExportSpec, cx: Pinned<Cx<NoDeprecated, Pinned<Deprecations>>>): void {
    const exported = specifier.exported();
    if (exported.isString()) return;
    const node = IdentifierLike.new(nameOfTsNode3(specifier), exported.span(), exported.bytes());
    const symbol = node.node.getSymbolAtLocation();
    // The alias itself is deprecated.
    if (cx.state.forSymbol(symbol) !== null) return;
    const reason = cx.state.searchInAliasesChain(symbol, true);
    this.report(node, reason, cx);
  }
}

const DEPRECATED: Message = Message.new("deprecated", "`{{name}}` is deprecated.");

const DEPRECATED_WITH_REASON: Message = Message.new("deprecatedWithReason", "`{{name}}` is deprecated. {{reason}}");

/** An `Identifier`, a `JSXIdentifier`, a `PrivateIdentifier` or a `Super`. */
class IdentifierLike implements Value {
  constructor(
    /** `services.esTreeNodeToTSNodeMap.get(node)` */
    readonly node: TsNode,
    readonly span: Span,
    /** `getReportedNodeName(node)` */
    readonly name: Bytes,
    readonly isSuper: boolean,
  ) {}

  static new(node: TsNode, span: Span, name: Bytes): IdentifierLike {
    return new IdentifierLike(node, span, name, /* isSuper */ false);
  }

  /** For a name that isn't a node here. */
  static fromIdent(ident: Ident, file: File): IdentifierLike {
    return IdentifierLike.new(typesTsNode(file, ident), ident.span(), ident.bytes());
  }

  getStaticName(): Bytes | null {
    "use inline";
    return !this.isSuper ? (stripPrefix(this.name, "#") ?? this.name) : null;
  }
}

/** Caches `getJsDocDeprecation` per file, because the same few symbols are used over and over. */
export class Deprecations implements Value {
  constructor(
    /**
     * Set for tsgolint, which checks each declaration itself, so a member doesn't inherit the tag of what it
     * implements or overrides.
     */
    readonly ignoresInheritedTags: boolean,
    readonly symbolReasons: Inline<Pinned<IdMap<TsSymbol, Bytes | null>>>,
    readonly signatureReasons: Inline<Pinned<IdMap<Signature, Bytes | null>>>,
  ) {}

  moved(): Deprecations {
    return new Deprecations(this.ignoresInheritedTags, this.symbolReasons.moved(), this.signatureReasons.moved());
  }

  /** `getJsDocDeprecation(symbol)` */
  forSymbol(this: Pinned<Deprecations>, symbol: TsSymbol | null): Bytes | null {
    if (symbol === null) return null;
    const ignoresInheritedTags = this.ignoresInheritedTags;
    const to = this.symbolReasons.ids.getOrInsertWith_2(symbol.id, () => {
      if (ignoresInheritedTags) {
        const file = symbol.file;
        const declarations = query(file, q => q.declarations(symbol.id));
        let found: Bytes | null = null;
        for (const declaration of declarations) {
          const deprecation = deprecationOfDeclaration(TsNode.of(file, declaration));
          if (deprecation !== null) {
            found = deprecation;
            break;
          }
        }
        return found;
      }
      return symbol.deprecation();
    });
    return aimed<Bytes | null>(to);
  }

  /** `getJsDocDeprecation(signature)` */
  forSignature(this: Pinned<Deprecations>, signature: Signature | null): Bytes | null {
    if (signature === null) return null;
    const ignoresInheritedTags = this.ignoresInheritedTags;
    const to = this.signatureReasons.ids.getOrInsertWith_2(signature.id, () => {
      if (ignoresInheritedTags) {
        const declaration = signature.declaration();
        return declaration !== null ? deprecationOfDeclaration(declaration) : null;
      }
      return signature.deprecation();
    });
    return aimed<Bytes | null>(to);
  }

  /**
   * `searchForDeprecationInAliasesChain`: an alias on the way from an import to its final target can be deprecated,
   * as in `export { /** @deprecated * / foo }`.
   */
  searchInAliasesChain(this: Pinned<Deprecations>, symbol: TsSymbol | null, checkDeprecationsOfAliasedSymbol: boolean): Bytes | null {
    if (symbol === null) return null;
    let symbol2 = symbol;
    if (!symbol2.hasFlags(SYMBOL_FLAGS_ALIAS)) {
      if (checkDeprecationsOfAliasedSymbol) return this.forSymbol(symbol2);
      return null;
    }
    const targetSymbol = symbol2.getAliasedSymbol();
    const seen = pinned(IdSet.new<TsSymbol>());
    while (symbol2.hasFlags(SYMBOL_FLAGS_ALIAS) && seen.insert(symbol2)) {
      const reason = this.forSymbol(symbol2);
      if (reason !== null) return reason;
      const self = symbol2;
      const file = self.file;
      const declarations = query(file, q => q.declarations(self.id));
      const self2 = symbol2;
      const file2 = self2.file;
      const declarations2 = query(file2, q => q.declarations(self2.id));
      if (0 >= declarations2.length) return null;
      const immediateAliasedSymbol = symbol2.getImmediateAliasedSymbol();
      if (immediateAliasedSymbol === null) return null;
      symbol2 = immediateAliasedSymbol;
      if (checkDeprecationsOfAliasedSymbol && symbol2.eq(targetSymbol)) return this.forSymbol(symbol2);
    }
    return null;
  }

  /** `getCallLikeDeprecation(node)`, where `call` is `node.parent`. */
  forCallLike(this: Pinned<Deprecations>, node: TsNode, call: TsNode): Bytes | null {
    if (this.ignoresInheritedTags) return this.tsgolintForCallLike(node, call);
    const symbol = node.getSymbolAtLocation();
    const aliasedSymbol = symbol !== null ? symbol.skipAlias() : null;
    let tsNode: TsNode | null;
    if (aliasedSymbol !== null) {
      const file = aliasedSymbol.file;
      const declarations = query(file, q => q.declarations(aliasedSymbol.id));
      const aliasedSymbolFile = aliasedSymbol.file;
      const declarations2 = query(aliasedSymbolFile, q => q.declarations(aliasedSymbol.id));
      tsNode = 0 < declarations2.length ? TsNode.of(aliasedSymbolFile, declarations2[0]) : null;
    } else {
      tsNode = null;
    }
    const symbolDeclarationKind = tsNode !== null ? tsNode.kind() : null;
    const hasOverloads =
      symbolDeclarationKind !== null &&
      (symbolDeclarationKind === SemaNodeKind.MethodDeclaration ||
        symbolDeclarationKind === SemaNodeKind.FunctionDeclaration ||
        symbolDeclarationKind === SemaNodeKind.MethodSignature);
    // A function or method has one declaration per overload, and a symbol's tags come from all of its declarations,
    // so the signature decides. A property with a function type has the tag on its symbol.
    const reason = this.searchInAliasesChain(symbol, !hasOverloads);
    if (reason !== null) return reason;
    const reason2 = this.forSignature(call.getResolvedSignature());
    if (reason2 !== null) return reason2;
    if (hasOverloads) return null;
    return this.forSymbol(aliasedSymbol);
  }

  /** tsgolint's `getCallLikeDeprecation`: the signature's declaration is checked before the symbol. */
  tsgolintForCallLike(this: Pinned<Deprecations>, node: TsNode, call: TsNode): Bytes | null {
    const signature = call.getResolvedSignature();
    const reason = this.forSignature(signature);
    if (reason !== null) return reason;
    const nodeSymbol = node.getSymbolAtLocation();
    if (nodeSymbol === null) return null;
    const aliasedSymbol = nodeSymbol.skipAlias();
    const file = aliasedSymbol.file;
    const declarations = query(file, q => q.declarations(aliasedSymbol.id));
    const aliasedSymbolFile = aliasedSymbol.file;
    const declarations2 = query(aliasedSymbolFile, q => q.declarations(aliasedSymbol.id));
    const kind: SemaNodeKind | null = 0 < declarations2.length ? TsNode.of(aliasedSymbolFile, declarations2[0]).kind() : null;
    const hasOverloads =
      kind !== null &&
      (kind === SemaNodeKind.MethodDeclaration || kind === SemaNodeKind.FunctionDeclaration || kind === SemaNodeKind.MethodSignature);
    const reason2 = this.searchInAliasesChain(nodeSymbol, !hasOverloads);
    if (reason2 !== null) return reason2;
    // If the signature has no declaration, any deprecated overload counts.
    if (hasOverloads && (signature !== null ? signature.declaration() : null) === null) return this.forSymbol(aliasedSymbol);
    return null;
  }

  /**
   * `getDeprecationReason(node)` for a `node` whose parent is a `Property`. `objectType` returns the type of the
   * `ObjectExpression` or `ObjectPattern`.
   */
  forProperty(this: Pinned<Deprecations>, node: TsNode, name: Bytes, objectType: () => Type): Bytes | null {
    const propertySymbol = node.getSymbolAtLocation();
    const reason = this.searchInAliasesChain(propertySymbol, true);
    if (reason !== null) return reason;
    const reason2 = this.forSymbol(objectType().getProperty(name));
    if (reason2 !== null) return reason2;
    const reason3 = this.forSymbol(propertySymbol);
    if (reason3 !== null) return reason3;
    if (propertySymbol === null) return null;
    const valueDeclaration = propertySymbol.valueDeclaration();
    if (valueDeclaration === null) return null;
    const valueSymbol = valueDeclaration.getShorthandAssignmentValueSymbol();
    return this.searchInAliasesChain(valueSymbol, true);
  }

  /** `getDeprecationReason(node)` for any other `node`. */
  forIdentifier(this: Pinned<Deprecations>, node: TsNode): Bytes | null {
    return this.searchInAliasesChain(node.getSymbolAtLocation(), true);
  }

  /**
   * `getDeprecationReason(node)` for an identifier that's `callee`, or the property of the `MemberExpression`
   * `callee`.
   */
  forExpression(this: Pinned<Deprecations>, node: TsNode, callee: Expr): Bytes | null {
    "use inline";
    const callLikeNode = getCallLikeNode(callee);
    if (callLikeNode !== null) {
      const [callee, call] = callLikeNode;
      return this.forCallLike(callee.tsNode(), call.tsNode());
    }
    return this.forIdentifier(node);
  }
}

/**
 * `getCallLikeNode`: returns the callee and the call, if the callee is `callee` or a `MemberExpression` whose property
 * is `callee`.
 */
function getCallLikeNode(callee: Expr): [Expr, Expr] | null {
  const isOxlint = callee.file.language.isOxlint;
  for (;;) {
    // Its parent is a `ChainExpression`, or for tsgolint a `ParenthesizedExpression`.
    if (callee.isChainRoot() || (isOxlint && callee.isParenthesized())) return null;
    const calleeParent = callee.parent();
    if (calleeParent.kind !== NodeKind.Expr) return null;
    const parent = calleeParent.value;
    const kind = parent.kind();
    let call: Call;
    switch (kind.kind) {
      case ExprKindTag.Index:
        if (kind.index.eq2(callee) && !isOxlint) {
          // tsgolint only goes up from a `PropertyAccessExpression`'s name.
          callee = parent;
          continue;
        }
        return null;
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.TaggedTemplate:
        call = kind.value;
        break;
      case ExprKindTag.Jsx: {
        const jsx = kind.value;
        if (isOxlint && jsx.tag()?.eq2(callee) === true && !jsx.isSelfClosing()) return [callee, parent];
        return null;
      }
      default:
        return null;
    }
    // tsgolint: a `JsxOpeningElement`'s tag, even if it's a `PropertyAccessExpression`. A
    // `JsxSelfClosingElement`'s tag doesn't count as called.
    return call.callee().eq2(callee) ? [callee, parent] : null;
  }
}

/**
 * The `a = 1` in `[a = 1] = b`, `({ a = 1 } = b)` and `({ a = 1 })`. For tsgolint only the one in a shorthand
 * property, whose name `checkObject` reports. The others are ordinary assignments.
 */
function isAssignmentPattern(assignment: Expr, isOxlint: boolean): boolean {
  if (!isOxlint && assignment.isAssignmentTarget()) return true;
  const parent = assignment.parent();
  return parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Shorthand;
}

/**
 * Returns what tsgolint's `IsDeprecatedDeclaration` and `getJsDocDeprecationFromNode` find for a declaration: the tag
 * in its own comment, and for a variable the tag on its statement, which gives no reason. `TsNode.deprecation` is
 * `getJSDocTags`, which also looks at other nodes' comments.
 */
function deprecationOfDeclaration(declaration: TsNode): Bytes | null {
  // `getRootDeclaration`
  let root = declaration;
  while (root.kind() === SemaNodeKind.BindingElement) {
    const parent = root.parent();
    if (parent === null) return null;
    const parent2 = parent.parent();
    if (parent2 === null) return null;
    root = parent2;
  }
  // `getCombinedNodeFlags`: applies to every variable of the statement.
  if (root.kind() === SemaNodeKind.VariableDeclaration) {
    const iterator = pinned(root.ancestors());
    let found: TsNode | null = null;
    let count = 0;
    while (count < 2) {
      const next = iterator.iteratorNext();
      if (next === null) break;
      count++;
      if (next.kind() === SemaNodeKind.VariableStatement) {
        found = next;
        break;
      }
    }
    if (found !== null && found.deprecation() !== null) return NOTHING;
  }
  const reason = root.deprecation();
  if (reason === null) return null;
  // The other places `getJSDocTags` takes the tag from: a variable's initializer, the thing a function or type is the
  // value of, and the `namespace A` of `namespace A.B`.
  const kind = root.kind();
  const parent = root.parent();
  let otherSource: TsNode | null;
  if (kind === SemaNodeKind.VariableDeclaration) {
    otherSource = root.initializer();
  } else if (parent !== null) {
    const parentKind = parent.kind();
    switch (parentKind) {
      case SemaNodeKind.PropertyAssignment:
      case SemaNodeKind.PropertyDeclaration:
      case SemaNodeKind.ReturnStatement:
      case SemaNodeKind.ExportAssignment:
        otherSource = parent;
        break;
      case SemaNodeKind.ModuleDeclaration:
        if ((kind as SemaNodeKind) === SemaNodeKind.ModuleDeclaration) {
          otherSource = parent;
          break;
        }
        otherSource = null;
        break;
      case SemaNodeKind.VariableDeclaration: {
        const iterator = pinned(parent.ancestors());
        let found: TsNode | null = null;
        let count = 0;
        while (count < 2) {
          const next = iterator.iteratorNext();
          if (next === null) break;
          count++;
          if (next.kind() === SemaNodeKind.VariableStatement) {
            found = next;
            break;
          }
        }
        otherSource = found;
        break;
      }
      default:
        otherSource = null;
    }
  } else {
    otherSource = null;
  }
  if (otherSource !== null && otherSource.deprecation() !== null) return null;
  return root.eq(declaration) ? reason : NOTHING;
}

/** `checker.isDeprecatedSymbol`: with several declarations, all have to be deprecated, except for an interface member. */
function isDeprecatedSymbol(symbol: TsSymbol): boolean {
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  let declarations2 = mappedList<NodeRef, TsNode>(declarations, item => TsNode.of(file, item)).all();
  // `getParentOfSymbol`: a property of a union, an intersection or a mapped type has none.
  const hasParent = (symbol.checkFlags() & (CHECK_FLAGS_SYNTHETIC | CHECK_FLAGS_MAPPED)) === 0;
  let holds: boolean = hasParent && declarations2.length > 1;
  if (holds) {
    const file = symbol.file;
    const declarations = query(file, q => q.declarations(symbol.id));
    holds = declarations.some(x => {
      const declaration = TsNode.of(file, x);
      const parent = declaration.parent();
      return parent !== null && parent.kind() === SemaNodeKind.InterfaceDeclaration;
    });
  }
  if (holds) {
    let found: boolean = false;
    for (;;) {
      const left = declarations2;
      if (left.length === 0) break;
      declarations2 = subarray(left, 1);
      if (deprecationOfDeclaration(left[0]) !== null) {
        found = true;
        break;
      }
    }
    return found;
  }
  let found: boolean = true;
  for (;;) {
    const left = declarations2;
    if (left.length === 0) break;
    declarations2 = subarray(left, 1);
    if (deprecationOfDeclaration(left[0]) === null) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * tsgolint's `getBindingPatternSourceType`: the type of the value a pattern destructures, derived from the variable's
 * initializer or from the parameter, property by property. `null` where it gives up.
 */
function getBindingPatternSourceType(bindingPattern: TsNode): Type | null {
  // The `BindingElement`s and `ArrayBindingPattern`s on the way up. Each one takes a property of its parent's type.
  const steps = pinned(new Vec<TsNode>(64));
  let current = bindingPattern;
  let type2: Type;
  outer: for (;;) {
    switch (current.kind()) {
      case SemaNodeKind.VariableDeclaration: {
        const initializer = current.initializer();
        if (initializer === null) return null;
        type2 = initializer.getTypeAtLocation();
        break outer;
      }
      case SemaNodeKind.Parameter:
        type2 = current.getTypeAtLocation();
        break outer;
      case SemaNodeKind.BindingElement:
      case SemaNodeKind.ArrayBindingPattern:
        steps.push(current);
        break;
    }
    const parent = current.parent();
    if (parent === null) return null;
    current = parent;
  }
  let sourceType = type2;
  const all = steps.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const step = all[i];
    const kind = step.kind();
    let type2: Type;
    if (kind === SemaNodeKind.ArrayBindingPattern) {
      const property = sourceType.getProperty(letters("0"));
      if (property !== null) type2 = property.getTypeAtLocationTsNode(step);
      else type2 = sourceType;
    } else {
      const propertyName = step.propertyName();
      if (propertyName !== null && propertyName.kind() === SemaNodeKind.ComputedPropertyName) return null;
      let name: Bytes;
      if (propertyName !== null) {
        name = propertyName.text();
      } else {
        // Empty for a pattern.
        const stepName = step.getName();
        if (stepName === null) return null;
        name = stepName.text();
      }
      if (name.length === 0) return null;
      const property = sourceType.getProperty(name);
      if (property === null) return null;
      type2 = property.getTypeAtLocationTsNode(step);
    }
    sourceType = type2;
  }
  return sourceType;
}

/** Returns the type in which tsgolint looks up whatever is under a `BindingElement` of `pattern`. */
function bindingPatternSourceType(pattern: Pat): Type {
  "use inline";
  return getBindingPatternSourceType(pattern.tsNode()) ?? pattern.ty();
}

/**
 * Returns the name tsgolint looks up for an identifier under a `BindingElement`: `bindingElem.PropertyName.Text()`, or
 * `own`, the identifier's own text. `null` for a computed property name, where it doesn't look anything up.
 */
function bindingPropertyName(property: PatProp, own: Bytes): Bytes | null {
  if (property.isRest() || property.isShorthand()) return own;
  const key = property.key();
  if (key === null) return null;
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.Number) return kind.value.bytes();
  return null;
}

/** `services.getContextualType(openingElement.name)` */
function jsxAttributesType(element: Expr, tag: Expr): Type | null {
  const contextualType = tag.contextualType();
  if (contextualType !== null) return contextualType;
  const f = (): Type | null => {
    const resolvedSignature = element.resolvedSignature();
    if (resolvedSignature === null) return null;
    const parameters = resolvedSignature.parameters().first();
    if (parameters === null) return null;
    return parameters.getType();
  };
  return f();
}

/** Calls `then` with `String(n)`. */
function withNumberAsString(n: number, then: (a: Bytes) => TsSymbol | null): TsSymbol | null {
  if (numberFract(+n) !== 0 || !(n >= 0 && n < 1000000000000000)) return then(numberToString(n).bytes());
  const digits = repeated(ch("0"), 16);
  const rest = u64OfFloat(n);
  let at: usize = 16;
  let rest2 = rest;
  for (let i = 16 - 1; i >= 0; i--) {
    digits[i] = ch("0") + int(rest2 % 10n);
    at -= 1;
    rest2 /= 10n;
    if (rest2 === 0n) break;
  }
  return then(at <= 16 ? cut(digits, at, 16) : NOTHING);
}

/** tsgolint's version of a reason: `{@link a.b text}` is reduced to `text`. */
function withoutLinkTargets(reason: Bytes): Buf {
  const out = pinned(new Buf(reason.length));
  let rest = reason;
  for (;;) {
    const at = indexOf(rest, letters("{@link"));
    if (at === null) break;
    const from = at + 6;
    const after = from <= rest.length ? cut(rest, from) : NOTHING;
    const after2 = stripPrefix(after, "code") ?? stripPrefix(after, "plain") ?? after;
    const end = indexOfCharUsize(after2, ch("}"));
    if (end === null) break;
    const inside = trimJsWhitespaceStart(end <= after2.length ? cut(after2, 0, end) : NOTHING);
    let count = 0;
    for (const item of inside) {
      if (!(isAsciiAlphanumeric(item) || item === 95 || item === 36 || item === 46)) break;
      count++;
    }
    out.add(at <= rest.length ? cut(rest, 0, at) : NOTHING);
    out.add(trimJsWhitespaceStart(count <= inside.length ? cut(inside, count) : NOTHING));
    const from2 = end + 1;
    rest = from2 <= after2.length ? cut(after2, from2) : NOTHING;
  }
  out.add(rest);
  return out.moved();
}

const NO_DEPRECATED_ON: Pinned<On> = On.new()
  .withExprs([ExprTag.Ident, ExprTag.Dot, ExprTag.Index, ExprTag.Super, ExprTag.PrivateIdentifier, ExprTag.Jsx, ExprTag.Object])
  .withPats([PatTag.Object, PatTag.Array])
  .params()
  .withTypes([TypeTag.Ref, TypeTag.Import, TypeTag.Predicate])
  .withStmts([StmtTag.Try, StmtTag.ImportEquals, StmtTag.Module])
  .getMembers()
  .exportSpecs();
