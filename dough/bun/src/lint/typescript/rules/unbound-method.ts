"use on demand";
"use among threads";
import { type Bytes, isText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Class, type Key, KeyKindTag, Modifier, Prop } from "../../ast/decl.ts";
import { type Call, type Expr, type ExprKind, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { type Node as WalkNode, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind as LintRuleKind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { nameOfTsNode, nameOfTsNode2 } from "../../types/locate.ts";
import { TsNode } from "../../types/node.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { intersectionConstituents, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isBuiltinSymbolLike, isBuiltinSymbolLikeRecurser } from "../../types/utils/builtin-symbol-likes.ts";
import { fnsIncludes_Str, isSymbolFromDefaultLibrary, isSymbolFromDefaultLibrary_OptionTsSymbol } from "../../types/utils/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { numberToString } from "../../utils/text.ts";
import { query } from "../../../model/lint/ast.ts";
import { MODIFIER_FLAGS_STATIC, type NodeRef } from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, FLAGS_ABSTRACT, FLAGS_AMBIENT, FnKind, MemberKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

/** Enforce unbound methods are called with their expected scope. */
export class UnboundMethod implements Value {
  constructor(readonly ignoreStatic: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("unbound-method", LintRuleKind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.Dot, ExprTag.Index, ExprTag.Object])
      .withPats([PatTag.Object])
      .classes()
      .withStmts([StmtTag.Interface]);
  }

  checkIfMethodAndReport(cx: Pinned<Cx<UnboundMethod, State>>, node: Span, symbol: TsSymbol | null): boolean {
    const isOxlint = cx.base.file.language.isOxlint;
    const message = symbol !== null ? messageOf(symbol, this.ignoreStatic, isOxlint) : null;
    if (message === null) return false;
    cx.report(node, message).drop();
    return true;
  }

  /**
   * tsgolint's diagnostic covers the whole `reference`. oxlint prints the location of its first label, which is the
   * name.
   */
  static reportReference(cx: Pinned<Cx<UnboundMethod, State>>, name: Span, reference: Span, message: Message): void {
    const gone = pinned(
      cx
        .report(name, message)
        .commentsApplyAt(reference)
        .labelsWith(labels => {
          labels.first("This reference may be unbound and lose `this` context");
          labels.push(reference, "");
        }),
    );
    gone.drop();
  }

  /**
   * `skipsSpecBound`: tsgolint's `TypeRecurser` over a pattern's type skips a constituent whose `compare` is
   * bound.
   */
  checkUnionConstituentsAndReport(
    cx: Pinned<Cx<UnboundMethod, State>>,
    reportNode: Span,
    propertyName: Bytes,
    ty: Type,
    skipsSpecBound: boolean,
  ): boolean {
    const isOxlint = cx.base.file.language.isOxlint;
    const iterator = pinned(unionConstituents(ty).iter());
    let found: Message | null = null;
    outer: for (let next: Type | null = iterator.next(); next !== null; next = iterator.next()) {
      const iterator2 = pinned(intersectionConstituents(next).intoIter());
      for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
        if (!!(skipsSpecBound && isSpecBoundBuiltinMethod(next, propertyName, isOxlint))) continue;
        const f = (intersectionPart: Type): Message | null => {
          const property = intersectionPart.getProperty(propertyName);
          if (property === null) return null;
          return messageOf(property, this.ignoreStatic, isOxlint);
        };
        const message = f(next);
        if (message !== null) {
          found = message;
          break outer;
        }
      }
    }
    if (found !== null) cx.report(reportNode, found).drop();
    return found !== null;
  }

  checkMemberExpression(node: Expr, cx: Pinned<Cx<UnboundMethod, State>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    // In tsgolint the name in a JSX tag is a `PropertyAccessExpression` like any other.
    if (isSafeUse(node, cx.state.safeUses, isOxlint) || (!isOxlint && node.isJsxTagName()) || node.isInTypeQuery()) return;
    const kind = node.kind();
    switch (kind.kind) {
      case ExprKindTag.Dot: {
        const { obj: object, name } = kind;
        // A `PrivateIdentifier`, which tsgolint checks.
        if (!isOxlint && startsWithText(name.bytes(), "#")) return;
        const property = new PropertyNode(name.bytes(), nameOfTsNode(node));
        if (isNativelyBound(ObjectNode.from(object), property, isOxlint)) return;
        if (isOxlint) {
          const symbol = node.tsSymbol();
          const message = symbol !== null ? messageOf(symbol, this.ignoreStatic, isOxlint) : null;
          if (message !== null) UnboundMethod.reportReference(cx, name.span(), node.span(), message);
          return;
        }
        this.checkUnionConstituentsAndReport(cx, node.span(), name.bytes(), object.ty(), false);
        // tsgolint 7.0 skips `a[b]`.
        return;
      }
      case ExprKindTag.Index: {
        // tsgolint 7.0 uses the member's symbol, which has no declaration if the parts of a union or an
        // intersection declare it in different places, as in `window.print`. It reports the name.
        if (isOxlint) return;
        const { obj: object, index } = kind;
        const ident = index.asIdent();
        const property = new PropertyNode(ident !== null ? ident.bytes() : null, index.tsNode());
        if (isNativelyBound(ObjectNode.from(object), property, isOxlint)) return;
        const iterator = pinned(unionConstituents(index.ty()).intoIter());
        for (let part = iterator.next(); part !== null; part = iterator.next()) {
          const value = part.stringValue();
          if (value !== null) {
            if (this.checkUnionConstituentsAndReport(cx, node.span(), value, object.ty(), false)) break;
          } else {
            const value = part.numberValue();
            if (value !== null) {
              const propertyName = pinned(numberToString(value));
              if (this.checkUnionConstituentsAndReport(cx, node.span(), propertyName.bytes(), object.ty(), false)) break;
            }
          }
        }
        return;
      }
      default:
        return;
    }
  }

  /** `implements a.b`, and an interface's `extends a.b`. That's a `MemberExpression` in ESLint and a type here. */
  checkHeritage(heritage: TypeNode, cx: Pinned<Cx<UnboundMethod, State>>): void {
    const kind = heritage.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name;
    const first = name.first();
    const propertyName = name.last();
    if (!(first !== null && propertyName !== null && name.len() > 1)) return;
    const node = heritage.tsNode();
    const nodeKind = node.kind();
    let access: TsNode | null;
    if (nodeKind === SemaNodeKind.PropertyAccessExpression) {
      access = node;
    } else {
      const children = query(node.file, q => q.nodeChildren(node.raw));
      const children2 = query(node.file, q => q.nodeChildren(node.raw));
      let found: TsNode | null = null;
      for (const item of children2) {
        found = TsNode.new(node.file, node.raw.file, item);
        break;
      }
      access = found !== null && found.kind() === SemaNodeKind.PropertyAccessExpression ? found : null;
    }
    const all: Lasting<TsNode[]> = access !== null ? [access] : [];
    const vec = pinned(new Vec<TsNode>());
    for (const part of all) {
      const children = query(part.file, q => q.nodeChildren(part.raw));
      for (const item of children) vec.push(TsNode.new(part.file, part.raw.file, item));
    }
    let children = vec.all();
    const left = children;
    if (left.length > 0) children = subarray(left, 1);
    const leftObject: TsNode | null = left.length > 0 ? left[0] : null;
    const left2 = children;
    if (left2.length > 0) children = subarray(left2, 1);
    if (!(leftObject !== null && left2.length > 0)) return;
    const property = left2[0];
    const object = new ObjectNode(name.len() === 2 ? first.bytes() : null, leftObject);
    const property2 = new PropertyNode(propertyName.bytes(), property);
    const isOxlint = cx.base.file.language.isOxlint;
    if (isNativelyBound(object, property2, isOxlint)) return;
    // tsgolint uses the symbol of the `PropertyAccessExpression`, which refers to a type here.
    if (isOxlint) {
      const symbol = access !== null ? access.getSymbolAtLocation() : null;
      const message: Message | null = symbol !== null ? messageOf(symbol, this.ignoreStatic, isOxlint) : null;
      if (message !== null) UnboundMethod.reportReference(cx, propertyName.span(), name.span(), message);
      return;
    }
    const objectType = object.node.getTypeAtLocation();
    this.checkUnionConstituentsAndReport(cx, name.span(), propertyName.bytes(), objectType, false);
  }

  checkProperty(
    cx: Pinned<Cx<UnboundMethod, State>>,
    pattern: ObjectPattern,
    key: Span,
    propertyName: Bytes,
    property: PropertyNode,
  ): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const initNode = pattern.initNode;
    if (initNode !== null) {
      if (!isNativelyBound(ObjectNode.from(initNode), property, isOxlint)) {
        if (this.checkIfMethodAndReport(cx, key, initNode.ty().getProperty(propertyName))) {
          // A default isn't the only value that can be destructured:
          // `function ({ nativelyBound }: Foo = NativeObject) {}`
          return;
        }
      } else if (!pattern.isInAssignmentPattern) {
        return;
      }
    }
    const patternType = pattern.node.getTypeAtLocation();
    const skipsSpecBound = isOxlint && property.identifier !== null;
    this.checkUnionConstituentsAndReport(cx, key, propertyName, patternType, skipsSpecBound);
  }

  checkBindingPattern(node: Pat, cx: Pinned<Cx<UnboundMethod, State>>): void {
    const kind = node.kind();
    if (kind.kind !== PatKindTag.Object) return;
    const properties = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    if (
      properties.isEmpty(PatProp) ||
      isNodeInsideTypeDeclaration({ kind: NodeKind.Pat, value: node }, cx.state.typeDeclarations, isOxlint)
    )
      return;
    const parent = node.parent();
    let initNode: Expr | null;
    let isInAssignmentPattern: boolean;
    switch (parent.kind) {
      case NodeKind.VarDecl:
        initNode = parent.value.init();
        isInAssignmentPattern = false;
        break;
      case NodeKind.Param: {
        const it = parent.value;
        initNode = it.default();
        isInAssignmentPattern = it.default() !== null;
        break;
      }
      case NodeKind.PatProp: {
        const it = parent.value;
        initNode = it.default();
        isInAssignmentPattern = it.default() !== null;
        break;
      }
      case NodeKind.PatElem: {
        const it = parent.value;
        initNode = it.default();
        isInAssignmentPattern = it.default() !== null;
        break;
      }
      default:
        initNode = null;
        isInAssignmentPattern = false;
    }
    const pattern = new ObjectPattern(node.tsNode(), initNode, isInAssignmentPattern);
    for (const property of properties.each(PatProp)) {
      const nameNode = (): TsNode | null => {
        const element = property.tsNode();
        return element.propertyName() ?? element.getName();
      };
      const key = property.key();
      if (key !== null) {
        const property = propertyOfKey(key, nameNode, isOxlint, false);
        if (property !== null) {
          const [propertyName, propertyNode] = property;
          const key2 = key.innerSpan(cx.base.file);
          this.checkProperty(cx, pattern, key2, propertyName, propertyNode);
        }
      }
    }
  }

  checkAssignmentTarget(node: Expr, cx: Pinned<Cx<UnboundMethod, State>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Object) return;
    const properties = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    if (
      properties.isEmpty(Prop) ||
      !node.isAssignmentTarget() ||
      isNodeInsideTypeDeclaration({ kind: NodeKind.Expr, value: node }, cx.state.typeDeclarations, isOxlint)
    )
      return;
    const parent = node.parent();
    let initNode: Expr | null;
    let isInAssignmentPattern: boolean;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign && kind.target.eq2(node)) {
        initNode = kind.value;
        isInAssignmentPattern = parent2.isAssignmentTarget();
      } else {
        initNode = null;
        isInAssignmentPattern = false;
      }
    } else {
      initNode = null;
      isInAssignmentPattern = false;
    }
    // tsgolint checks a pattern on the left of an assignment, but not where that assignment is a default in a
    // pattern.
    if (isOxlint && (initNode === null || isInAssignmentPattern)) return;
    const pattern = new ObjectPattern(node.tsNode(), initNode, isInAssignmentPattern);
    for (const property of properties.each(Prop)) {
      const nameNode = (): TsNode | null => nameOfTsNode2(property);
      const key = property.key();
      if (key !== null) {
        const property = propertyOfKey(key, nameNode, isOxlint, true);
        if (property !== null) {
          const [propertyName, propertyNode] = property;
          const key2 = key.innerSpan(cx.base.file);
          this.checkProperty(cx, pattern, key2, propertyName, propertyNode);
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): UnboundMethod {
    "use inline";
    return new UnboundMethod(objectBoolOr(optionsObject(options, 0), "ignoreStatic", false));
  }

  start(given: File): State | null {
    return State.default();
  }

  onExpr(node: Expr, cx: Pinned<Cx<UnboundMethod, State>>): void {
    "use inline";
    const tag = node.tag();
    if (tag === ExprTag.Dot || tag === ExprTag.Index) {
      this.checkMemberExpression(node, cx);
      return;
    }
    if (tag === ExprTag.Object) this.checkAssignmentTarget(node, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<UnboundMethod, State>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      for (const it of interface_.extends().each(TypeNode)) this.checkHeritage(it, cx);
    }
  }

  onPat(node: Pat, cx: Pinned<Cx<UnboundMethod, State>>): void {
    this.checkBindingPattern(node, cx);
  }

  onClass(class_: Class, cx: Pinned<Cx<UnboundMethod, State>>): void {
    for (const it of class_.implements().each(TypeNode)) this.checkHeritage(it, cx);
  }
}

const UNBOUND: Message = Message.new(
  "unbound",
  "A method that is not declared with `this: void` may cause unintentional scoping of `this` when separated from its object.\nConsider using an arrow function or explicitly `.bind()`ing the method to avoid calling the method with an unintended `this` value. ",
);

const UNBOUND_WITHOUT_THIS_ANNOTATION: Message = Message.new(
  "unboundWithoutThisAnnotation",
  "A method that is not declared with `this: void` may cause unintentional scoping of `this` when separated from its object.\nConsider using an arrow function or explicitly `.bind()`ing the method to avoid calling the method with an unintended `this` value. \nIf a function does not access `this`, it can be annotated with `this: void`.",
);

/**
 * `nativelyBoundMembers.has(`${object}.${property}`)`. Upstream computes the set from the globals of the Node.js it
 * runs in: each global's own properties that are functions.
 */
function isNativelyBoundMember(object: Bytes, property: Bytes): boolean {
  let x: Lasting<string[]>;
  if (isText(object, "Number")) {
    x = ["isFinite", "isInteger", "isNaN", "isSafeInteger", "parseFloat", "parseInt"];
  } else if (isText(object, "Object")) {
    x = [
      "assign",
      "getOwnPropertyDescriptor",
      "getOwnPropertyDescriptors",
      "getOwnPropertyNames",
      "getOwnPropertySymbols",
      "hasOwn",
      "is",
      "preventExtensions",
      "seal",
      "create",
      "defineProperties",
      "defineProperty",
      "freeze",
      "getPrototypeOf",
      "setPrototypeOf",
      "isExtensible",
      "isFrozen",
      "isSealed",
      "keys",
      "entries",
      "fromEntries",
      "values",
      "groupBy",
    ];
  } else if (isText(object, "String")) {
    x = ["fromCharCode", "fromCodePoint", "raw"];
  } else if (isText(object, "RegExp")) {
    x = ["escape"];
  } else if (isText(object, "Symbol")) {
    x = ["for", "keyFor"];
  } else if (isText(object, "Array")) {
    x = ["isArray", "from", "fromAsync", "of"];
  } else if (isText(object, "Proxy")) {
    x = ["revocable"];
  } else if (isText(object, "Date")) {
    x = ["now", "parse", "UTC"];
  } else if (isText(object, "Atomics")) {
    x = [
      "load",
      "store",
      "add",
      "sub",
      "and",
      "or",
      "xor",
      "exchange",
      "compareExchange",
      "isLockFree",
      "wait",
      "waitAsync",
      "notify",
      "pause",
    ];
  } else if (isText(object, "Reflect")) {
    x = [
      "defineProperty",
      "deleteProperty",
      "apply",
      "construct",
      "get",
      "getOwnPropertyDescriptor",
      "getPrototypeOf",
      "has",
      "isExtensible",
      "ownKeys",
      "preventExtensions",
      "set",
      "setPrototypeOf",
    ];
  } else if (isText(object, "console")) {
    x = [
      "log",
      "info",
      "debug",
      "warn",
      "error",
      "dir",
      "time",
      "timeEnd",
      "timeLog",
      "trace",
      "assert",
      "clear",
      "count",
      "countReset",
      "group",
      "groupEnd",
      "table",
      "dirxml",
      "groupCollapsed",
      "Console",
      "profile",
      "profileEnd",
      "timeStamp",
      "context",
      "createTask",
    ];
  } else if (isText(object, "Math")) {
    x = [
      "abs",
      "acos",
      "acosh",
      "asin",
      "asinh",
      "atan",
      "atanh",
      "atan2",
      "ceil",
      "cbrt",
      "expm1",
      "clz32",
      "cos",
      "cosh",
      "exp",
      "floor",
      "fround",
      "hypot",
      "imul",
      "log",
      "log1p",
      "log2",
      "log10",
      "max",
      "min",
      "pow",
      "random",
      "round",
      "sign",
      "sin",
      "sinh",
      "sqrt",
      "tan",
      "tanh",
      "trunc",
      "f16round",
    ];
  } else if (isText(object, "JSON")) {
    x = ["parse", "stringify", "rawJSON", "isRawJSON"];
  } else if (isText(object, "Intl")) {
    x = [
      "getCanonicalLocales",
      "supportedValuesOf",
      "DateTimeFormat",
      "NumberFormat",
      "Collator",
      "PluralRules",
      "RelativeTimeFormat",
      "ListFormat",
      "Locale",
      "DisplayNames",
      "Segmenter",
      "DurationFormat",
    ];
  } else {
    return false;
  }
  const members = x;
  return members.some(x => isText(property, x));
}

const SUPPORTED_GLOBAL_TYPES: Lasting<string[]> = [
  "NumberConstructor",
  "ObjectConstructor",
  "StringConstructor",
  "SymbolConstructor",
  "ArrayConstructor",
  "Array",
  "ProxyConstructor",
  "Console",
  "DateConstructor",
  "Atomics",
  "Math",
  "JSON",
];

function isNotImported(symbol: TsSymbol): boolean {
  const valueDeclaration = symbol.valueDeclaration();
  return valueDeclaration !== null && !valueDeclaration.getSourceFile().isLintedFile();
}

/**
 * True if `propertyName` is a member of a built-in class instance that the specification defines as bound to that
 * instance, but that TypeScript's library declares as a plain method. Upstream's `nativelyBoundInstanceMethods` is
 * `Collator.compare`.
 */
function isSpecBoundBuiltinMethod(objectType: Type, propertyName: Bytes, isOxlint: boolean): boolean {
  if (!isText(propertyName, "compare")) return false;
  if (!isOxlint) {
    const objectTypeSymbol = objectType.getSymbol();
    return objectTypeSymbol !== null && isText(objectTypeSymbol.getName(), "Collator") && isSymbolFromDefaultLibrary(objectTypeSymbol);
  }
  // tsgolint's `isSpecBoundBuiltinMethod` checks where the property is declared, which must be the library's
  // `Collator`.
  const symbol = objectType.getProperty(propertyName);
  if (symbol === null) return false;
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  let declarations2 = mappedList<NodeRef, TsNode>(declarations, item => TsNode.of(file, item)).all();
  if (declarations2.length === 0) return false;
  let found: boolean = true;
  for (;;) {
    const left = declarations2;
    if (left.length === 0) break;
    declarations2 = subarray(left, 1);
    const declaration = left[0];
    const holds =
      declaration.getSourceFile().isDefaultLibrary() &&
      isSomeAnd(
        declaration.parent(),
        owner => owner.kind() === SemaNodeKind.InterfaceDeclaration && isSomeAnd(owner.getName(), name => isText(name.text(), "Collator")),
      );
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** tsgolint's `IsAnyBuiltinSymbolLike` */
function isAnyBuiltinSymbolLike(ty: Type): boolean {
  return isBuiltinSymbolLikeRecurser(ty, subType => {
    const symbol = subType.getSymbol();
    if (symbol !== null) return isSymbolFromDefaultLibrary(symbol) || null;
    return false;
  });
}

/** The `object` of a `MemberExpression`, or the destructured value. */
class ObjectNode implements Value {
  constructor(
    /** Its name, if it's an `Identifier`. */
    readonly identifier: Bytes | null,
    readonly node: TsNode,
  ) {}

  static from(object: Expr): ObjectNode {
    const ident = object.asIdent();
    return new ObjectNode(ident !== null ? ident.bytes() : null, object.tsNode());
  }
}

/** The `property` of a `MemberExpression`, or the `key` of a `Property`. */
class PropertyNode implements Value {
  constructor(
    /** Its name, if it's an `Identifier`. */
    readonly identifier: Bytes | null,
    readonly node: TsNode,
  ) {}
}

function isNativelyBound(object: ObjectNode, property: PropertyNode, isOxlint: boolean): boolean {
  // The types aren't enough. Some declarations come from `@types/node` instead of the default library, and an
  // interface's signature doesn't tell whether a method is bound.
  const objectName = object.identifier;
  const propertyName = property.identifier;
  if (objectName !== null && propertyName !== null && isNativelyBoundMember(objectName, propertyName)) {
    const symbolAtLocation = object.node.getSymbolAtLocation();
    if (symbolAtLocation !== null && isNotImported(symbolAtLocation)) return true;
  }
  const objectType = object.node.getTypeAtLocation();
  const identifier = property.identifier;
  if (identifier !== null && isSpecBoundBuiltinMethod(objectType, identifier, isOxlint)) return true;
  if (!isBuiltinSymbolLike(objectType, SUPPORTED_GLOBAL_TYPES, fnsIncludes_Str)) return false;
  const propertyType = property.node.getTypeAtLocation();
  if (isOxlint) return isAnyBuiltinSymbolLike(propertyType);
  return isSymbolFromDefaultLibrary_OptionTsSymbol(propertyType.getSymbol());
}

function isNodeInsideTypeDeclaration(node: WalkNode, known: Pinned<AncestorMemo<true>>, isOxlint: boolean): boolean {
  return (
    known.find(node, (given, parent) => {
      let holds: boolean;
      switch (parent.kind) {
        case NodeKind.Class: {
          const class_ = parent.value;
          holds = class_.owner().kind === NodeKind.Stmt && class_.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_AMBIENT);
          break;
        }
        case NodeKind.Member: {
          const member = parent.value;
          // tsgolint only handles the abstract `MethodDeclaration`.
          const holds2 =
            (member.flags() & FLAGS_ABSTRACT) !== 0 &&
            holdsFor(
              member.kind(),
              kind =>
                kind === MemberKind.Method ||
                ((kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor) && !isOxlint),
            );
          holds = holds2;
          break;
        }
        case NodeKind.Func: {
          const func = parent.value;
          const kind = func.kind();
          if (kind === FnKind.Decl) holds = !func.hasBody();
          else if (kind === FnKind.FunctionType) holds = true;
          else holds = false;
          break;
        }
        case NodeKind.Stmt: {
          const statement = parent.value;
          const tag = statement.tag();
          if (tag === StmtTag.Interface || tag === StmtTag.TypeAlias) holds = true;
          else if (tag === StmtTag.Var) holds = (statement.flags() & FLAGS_AMBIENT) !== 0;
          else holds = false;
          break;
        }
        default:
          holds = false;
      }
      return holds ? true : null;
    }) !== null
  );
}

/** The message to report, if the method is dangerous. */
function checkMethod(valueDeclaration: TsNode, ignoreStatic: boolean): Message | null {
  const children = query(valueDeclaration.file, q => q.nodeChildren(valueDeclaration.raw));
  let firstParam: TsNode | null = null;
  for (const item of children) {
    const item2 = TsNode.new(valueDeclaration.file, valueDeclaration.raw.file, item);
    if (item2.kind() === SemaNodeKind.Parameter) {
      firstParam = item2;
      break;
    }
  }
  const name = firstParam !== null ? firstParam.getName() : null;
  const firstParamIsThis = name !== null && name.kind() === SemaNodeKind.Identifier && isText(name.text(), "this");
  const thisArgIsVoid =
    firstParamIsThis && isSomeAnd(firstParam !== null ? firstParam.typeNode() : null, tsNode => tsNode.kind() === SemaNodeKind.VoidKeyword);
  if (thisArgIsVoid || (ignoreStatic && valueDeclaration.hasModifier(MODIFIER_FLAGS_STATIC))) return null;
  return firstParamIsThis ? UNBOUND : UNBOUND_WITHOUT_THIS_ANNOTATION;
}

function checkIfMethod(symbol: TsSymbol, ignoreStatic: boolean): Message | null {
  const valueDeclaration = symbol.valueDeclaration();
  if (valueDeclaration === null) return null;
  const kind = valueDeclaration.kind();
  if (kind === SemaNodeKind.PropertyAssignment || kind === SemaNodeKind.PropertyDeclaration) {
    const initializer = valueDeclaration.initializer();
    if (initializer === null) return null;
    if (initializer.kind() === SemaNodeKind.FunctionExpression) return checkMethod(initializer, ignoreStatic);
    return null;
  }
  if (kind === SemaNodeKind.MethodDeclaration || kind === SemaNodeKind.MethodSignature) return checkMethod(valueDeclaration, ignoreStatic);
  return null;
}

/** `checkIfMethod`. tsgolint mistakes the first parameter of a function that's a class property's value for `this`. */
function messageOf(symbol: TsSymbol, ignoreStatic: boolean, isOxlint: boolean): Message | null {
  const message = checkIfMethod(symbol, ignoreStatic);
  if (message === null) return null;
  const valueDeclaration = symbol.valueDeclaration();
  const declaration = valueDeclaration !== null && isOxlint ? valueDeclaration : null;
  return declaration !== null && declaration.kind() === SemaNodeKind.PropertyDeclaration ? UNBOUND : message;
}

function isMemberOf(node: Expr, isObject: (a: ExprKind) => boolean): boolean {
  "use inline";
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return isObject(kind.obj.kind());
  return false;
}

/** A `ChainExpression` has the same answer as the expression inside it, so it doesn't matter that it isn't a node here. */
function isSafeUse(node: Expr, known: Pinned<AncestorMemo<boolean>>, isOxlint: boolean): boolean {
  const decide = (node: WalkNode, parent: WalkNode): boolean | null => {
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const tag = parent2.tag();
      return tag === StmtTag.If || tag === StmtTag.For || tag === StmtTag.Switch || tag === StmtTag.While;
    }
    if (!(node.kind === NodeKind.Expr && parent.kind === NodeKind.Expr)) return false;
    const node2 = node.value;
    const parent2 = parent.value;
    const kind = parent2.kind();
    matched: {
      let call: Call;
      switch (kind.kind) {
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
          return true;
        case ExprKindTag.Call:
          call = kind.value;
          break;
        case ExprKindTag.TaggedTemplate:
          call = kind.value;
          break;
        case ExprKindTag.Cond:
          return kind.test.eq2(node2);
        case ExprKindTag.Unary: {
          const op = kind.op;
          return !(op === UnOp.Plus || op === UnOp.Minus || op === UnOp.BitNot);
        }
        case ExprKindTag.Binary: {
          const op = kind.op;
          const left = kind.left;
          switch (op) {
            case BinOp.NotEq:
            case BinOp.NotEqEq:
            case BinOp.EqEq:
            case BinOp.EqEqEq:
            case BinOp.Instanceof:
              // `&&` only returns its left operand if that's falsy.
              return true;
            case BinOp.And:
              if (left.eq2(node2)) return true;
              return null;
            case BinOp.Nullish:
              if (isOxlint) return false;
              return null;
            case BinOp.Or:
              return null;
            default:
              // tsgolint's `IsLogicalBinaryOperator` doesn't include `??`.
              return false;
          }
          break matched;
        }
        case ExprKindTag.Assign: {
          const op = kind.op !== 255 ? (kind.op as BinOp) : null;
          const target = kind.target;
          // A default in a pattern is an `AssignmentPattern`. tsgolint treats it like any other assignment.
          const isAssignment = op === null && (isOxlint || !parent2.isAssignmentTarget());
          // tsgolint doesn't treat a `ParenthesizedExpression` as an access.
          return (
            isAssignment &&
            (target.eq2(node2) ||
              (!(isOxlint && node2.isParenthesized()) &&
                !(isOxlint && target.isParenthesized()) &&
                isMemberOf(node2, object => {
                  if (object.kind === ExprKindTag.Super) return true;
                  return false;
                }) &&
                isMemberOf(target, object => {
                  if (object.kind === ExprKindTag.This) return true;
                  return false;
                })))
          );
        }
        case ExprKindTag.NonNull:
        case ExprKindTag.As:
        case ExprKindTag.AsConst:
          // It's likely to return the method, so it's as safe as its own use.
          return null;
        default:
          return false;
      }
      return call.callee().eq2(node2);
    }
  };
  return known.find({ kind: NodeKind.Expr, value: node }, decide) ?? false;
}

/**
 * Returns the property name a key refers to, and the key. typescript-eslint checks an `Identifier`, which includes the
 * `key` in `[key]`. tsgolint skips keys in brackets, and checks the string or number key of a `PropertyAssignment`.
 */
function propertyOfKey(
  key: Key,
  nameNode: () => TsNode | null,
  isOxlint: boolean,
  isPropertyAssignment: boolean,
): [Bytes, PropertyNode] | null {
  const kind = key.kind;
  let name: Name;
  let isIdentifier: boolean;
  let node: TsNode;
  switch (kind.kind) {
    case KeyKindTag.Ident: {
      const name2 = kind.value;
      const tsNode = nameNode();
      if (tsNode === null) return null;
      name = name2;
      isIdentifier = true;
      node = tsNode;
      break;
    }
    case KeyKindTag.Computed: {
      const expression = kind.value;
      if (!isOxlint) {
        const ident = expression.asIdent();
        if (ident === null) return null;
        name = ident;
        isIdentifier = true;
        node = expression.tsNode();
        break;
      }
      return null;
    }
    case KeyKindTag.String: {
      const name2 = kind.value;
      if (isOxlint && isPropertyAssignment) {
        const tsNode = nameNode();
        if (tsNode === null) return null;
        name = name2;
        isIdentifier = false;
        node = tsNode;
        break;
      }
      return null;
    }
    case KeyKindTag.Number: {
      const name2 = kind.value;
      if (isOxlint && isPropertyAssignment) {
        const tsNode = nameNode();
        if (tsNode === null) return null;
        name = name2;
        isIdentifier = false;
        node = tsNode;
        break;
      }
      return null;
    }
    default:
      return null;
  }
  const name2 = name.bytes();
  const property = new PropertyNode(isIdentifier ? name2 : null, node);
  return [name2, property];
}

export class State implements Value {
  constructor(
    /** `isSafeUse` */
    readonly safeUses: Pinned<AncestorMemo<boolean>>,
    /** `isNodeInsideTypeDeclaration` */
    readonly typeDeclarations: Pinned<AncestorMemo<true>>,
  ) {}

  static default(): State {
    "use inline";
    return new State(AncestorMemo.default(), AncestorMemo.default());
  }
}

/** An `ObjectPattern`. */
class ObjectPattern implements Value {
  constructor(
    readonly node: TsNode,
    /** The destructured value, or its default. */
    readonly initNode: Expr | null,
    readonly isInAssignmentPattern: boolean,
  ) {}
}
