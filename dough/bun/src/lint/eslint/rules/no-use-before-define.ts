"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { type Class, ImportEqualsTargetKind, Member, Modifier } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { nodeFromPatPat, nodeParent, nodeSpan } from "../../ast/node.ts";
import { StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject, optionsStr } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DECLARATION_KINDS_VARIABLE,
  type Declaration,
  DeclarationKind,
  DeclarationTag,
  Reference,
  type Scope,
  ScopeKind,
  type SemanticSymbol,
  declarationKind_586,
  declarationNameSpan,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { estreeSpan, isAssignmentTarget } from "../../utils/estree-compat.ts";
import { referenceContainsTypeQuery } from "../../utils/ts-scope/reference-contains-type-query.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FLAGS_ABSTRACT, FLAGS_ACCESSOR, FnKind, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of variables before they are defined. */
export class NoUseBeforeDefine implements Value {
  constructor(readonly config: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-use-before-define", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().symbols();
  }

  check(variable: SemanticSymbol, cx: Pinned<Cx<NoUseBeforeDefine, Pinned<Initializers>>>): void {
    const first = firstUse(variable);
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    const variableFile = variable.file;
    const variable3 = variable.variable();
    const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
    let definition: Declaration | null = null;
    for (const decl of decls) {
      definition = newDeclaration(variableFile, decl);
      break;
    }
    if (!(first !== null && definition !== null)) return;
    const end = definition.kind === DeclarationTag.Class ? definition.value.span().end : endOfDefinition(definition);
    if (end === null || first <= end) {
      const isDefined = (it: Reference): boolean => startsAfter(it, end) || it.isInit() || it.isJsxPragma();
      this.checkReferences(variable, definition, isDefined, cx);
    }
  }

  /** `isDefined` is a fast check that returns true if a reference is clearly after the definition. */
  checkReferences(
    variable: SemanticSymbol,
    definition: Declaration,
    isDefined: (a: Reference) => boolean,
    cx: Pinned<Cx<NoUseBeforeDefine, Pinned<Initializers>>>,
  ): void {
    "use noinline";
    const config = this.config;
    const all = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    const kind = declarationKind_586(definition);
    const definitionEnd = definitionNameEnd(definition);
    if (!(kind !== null && definitionEnd !== null)) return;
    if (
      (!config.functions && kind === DeclarationKind.FunctionName) ||
      (!config.enums && kind === DeclarationKind.TsEnumName) ||
      (!config.typedefs && kind === DeclarationKind.Type)
    )
      return;
    const declared = cx.state.declared(definition);
    for (const item of all) {
      const reference = new Reference(variable.file, list[item]);
      // JSX's implicit use of `React` is a reference whose identifier is the declaration.
      if (isDefined(reference)) continue;
      const identifier = reference.span();
      const isBefore = identifier.end < definitionEnd;
      if (!isBefore) {
        const initializers = cx.state;
        if (definition.kind === DeclarationTag.Class) {
          const class_ = definition.value;
          // A class's binding is initialized before its static initializers run.
          const location = reference.span().end;
          if (!(isInRange(class_.estreeSpan(), location) && !isInClassStaticInitializerRange(class_, location))) continue;
        } else {
          if (!(declared !== null && initializers.has(declared, reference))) continue;
        }
      }
      if (config.allowNamedExports && isNamedExport(reference)) continue;
      const isSeparate = isFromSeparateExecutionContext(variable, reference);
      // In the same execution context, the temporal dead zone applies.
      if (
        isSeparate &&
        ((!config.variables && kind === DeclarationKind.Variable) || (!config.classes && kind === DeclarationKind.ClassName))
      )
        continue;
      const isInTypeQuery = referenceContainsTypeQuery(reference);
      const parent = parentOfIdentifier(reference, isInTypeQuery);
      if (config.ignoreTypeReferences && (isInTypeQuery || parent === Parent.TypeReference)) continue;
      if (parent !== Parent.QualifiedName && isClassRefInClassDecorator(definition, identifier)) continue;
      if (isBefore || (!isSeparate && parent !== Parent.TypeReference)) {
        cx.reportReference(reference, USED_BEFORE_DEFINED).data("name", reference.getName()).drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): NoUseBeforeDefine {
    return new NoUseBeforeDefine(Config.new(options));
  }

  start(given: File): Pinned<Initializers> | null {
    return Initializers.default();
  }

  onSymbol(variable: SemanticSymbol, cx: Pinned<Cx<NoUseBeforeDefine, Pinned<Initializers>>>): void {
    this.check(variable, cx);
  }
}

const USED_BEFORE_DEFINED: Message = Message.new("usedBeforeDefined", "'{{name}}' was used before it was defined.");

/** The options. typescript-eslint's rule has the same ones. */
export class Config implements Value {
  constructor(
    readonly functions: boolean,
    readonly classes: boolean,
    readonly variables: boolean,
    readonly allowNamedExports: boolean,
    readonly enums: boolean,
    readonly typedefs: boolean,
    readonly ignoreTypeReferences: boolean,
  ) {}

  /** ESLint's `parseOptions`. */
  static new(options: Lasting<Json[]>): Config {
    const object = optionsObject(options, 0);
    return new Config(
      /* functions */ objectBoolOr(object, "functions", optionsStr(options, 0) !== "nofunc"),
      /* classes */ objectBoolOr(object, "classes", true),
      /* variables */ objectBoolOr(object, "variables", true),
      /* allowNamedExports */ objectBoolOr(object, "allowNamedExports", false),
      /* enums */ objectBoolOr(object, "enums", true),
      /* typedefs */ objectBoolOr(object, "typedefs", true),
      /* ignoreTypeReferences */ objectBoolOr(object, "ignoreTypeReferences", true),
    );
  }
}

/** ESLint's `isInRange`. */
function isInRange(range: Span, location: u32): boolean {
  "use inline";
  return range.start <= location && location <= range.end;
}

/** Returns the end of ESLint's `definition.name`. In typescript-eslint, that includes a type annotation. */
export function definitionNameEnd(definition: Declaration): u32 | null {
  if (definition.kind === DeclarationTag.Var || definition.kind === DeclarationTag.Param) {
    const pat = definition.value;
    return estreeSpan(nodeFromPatPat(pat)).end;
  }
  const span = declarationNameSpan(definition);
  return span !== null ? span.end : null;
}

/**
 * Returns an offset at or past the end of `definition.name` and of every range `Initializers.has` accepts, so a
 * reference that starts after it is neither before the definition nor in its initializer. `null` if finding that
 * offset takes a closer look.
 */
export function endOfDefinition(definition: Declaration): u32 | null {
  switch (definition.kind) {
    case DeclarationTag.Var: {
      const pat = definition.value;
      const patParent = pat.parent();
      if (patParent.kind !== NodeKind.VarDecl) return null;
      const declarator = patParent.value;
      const end = declarator.span().end;
      const node = nodeParent(declarator.parent());
      if (node.kind === NodeKind.Stmt) {
        const parent = node.value;
        const tag = parent.tag();
        if (tag === StmtTag.ForIn || tag === StmtTag.ForOf) {
          const kind = parent.kind();
          if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return Math.max(end, kind.expr.span().end);
          return null;
        }
      }
      return end;
    }
    case DeclarationTag.Param: {
      const pat = definition.value;
      const patParent = pat.parent();
      if (patParent.kind !== NodeKind.Param) return null;
      const param = patParent.value;
      const func = param.func();
      if (func === null) return null;
      return func.hasBody() && func.kind() !== FnKind.StaticBlock ? param.span().end : null;
    }
    case DeclarationTag.Fn: {
      const func = definition.value;
      // A reference that starts after a name's start also starts after its end.
      const name = func.getName();
      return name !== null ? name.start : null;
    }
    case DeclarationTag.Class: {
      const class_ = definition.value;
      const name = class_.getName();
      return name !== null ? name.start : null;
    }
    case DeclarationTag.Interface:
      return definition.value.getName().start;
    case DeclarationTag.TypeAlias:
      return definition.value.getName().start;
    case DeclarationTag.Enum:
      return definition.value.getName().start;
    case DeclarationTag.ImportDefault: {
      const ident = definition.value.default();
      return ident !== null ? ident.start : null;
    }
    case DeclarationTag.ImportNamespace: {
      const namespace = definition.value.namespace();
      return namespace !== null ? namespace.start : null;
    }
    case DeclarationTag.ImportSpec:
      return definition.value.local().start;
    case DeclarationTag.ImportEquals:
      return definition.value.getName().start;
    default:
      return null;
  }
}

/**
 * Returns the start of the first reference to `variable` that needs checking, if any. Also `null` if the references
 * alone prove that none is before the definition or in its initializer: the variable is only declared by `var`, `let`,
 * `const` or `using`, and its first reference comes after its last initializer (which ends the declarator) and after
 * the last expression that one of its `for`-`in` or `for`-`of` loops iterates over.
 */
export function firstUse(variable: SemanticSymbol): u32 | null {
  let first: u32 = 0xffffffff;
  let initialized: u32 = 0;
  const all = referenceList(variable.file).ofVariable(variable.index);
  const list = referenceList(variable.file).all.all();
  for (const item of all) {
    const reference = new Reference(variable.file, list[item]);
    if (reference.isInit()) {
      const writeExpr = reference.writeExpr();
      initialized = Math.max(initialized, writeExpr !== null ? writeExpr.span().end : 0);
    } else if (!reference.isJsxPragma()) {
      const isFirst = first === 0xffffffff;
      first = Math.min(first, reference.ident().start);
      // References are in source order, except for the names in a pattern, which are writes.
      if (isFirst && !reference.isWrite()) break;
    }
  }
  const isSettled =
    first === 0xffffffff || (initialized !== 0 && first > initialized && variable.declarationKinds() === DECLARATION_KINDS_VARIABLE);
  return !isSettled ? first : null;
}

/** True if `end` is given and `reference`'s name starts after it. */
export function startsAfter(reference: Reference, end: u32 | null): boolean {
  "use inline";
  return end !== null && reference.ident().start > end;
}

/** `identifier.parent.type === "ExportSpecifier" && identifier.parent.local === identifier` */
export function isNamedExport(reference: Reference): boolean {
  "use inline";
  if (reference.node().kind === NodeKind.ExportSpec) return true;
  return false;
}

/**
 * Finds the code that's evaluated while a variable is initialized, as defined by the loop in ESLint's
 * `isEvaluatedDuringInitialization` and typescript-eslint's `isInInitializer`: the declaration's initializer, the
 * expression its `for`-`in` or `for`-`of` iterates over, and the defaults of the patterns around the name.
 *
 * That loop walks up from the name, once per reference. This caches where the loop ends, and walks up from the
 * reference to each node whose initializer contains it. If that declarator, element, property, parameter or assignment
 * also contains the name, the loop would have passed through it.
 */
export class Initializers implements Value {
  constructor(
    /** Maps a node to the outermost node the loop visits from it. */
    readonly ends: Inline<Pinned<AncestorMemo<Node>>>,
    /** Maps a node to the nearest node whose initializer contains it. */
    readonly owners: Inline<Pinned<AncestorMemo<Node>>>,
  ) {}

  moved(): Initializers {
    return new Initializers(this.ends.moved(), this.owners.moved());
  }

  static default(): Initializers {
    "use inline";
    return new Initializers(AncestorMemo.default(), AncestorMemo.default());
  }

  /** Returns `null` for a declaration that can't have an initializer. */
  declared(this: Pinned<Initializers>, definition: Declaration): Declared | null {
    let name: Node;
    if (definition.kind === DeclarationTag.Var || definition.kind === DeclarationTag.Param) {
      const pat = definition.value;
      name = { kind: NodeKind.Pat, value: pat };
    } else if (definition.kind === DeclarationTag.TypeParam) {
      const param = definition.value;
      // A type parameter of a function type, a mapped type or an `infer` can be in an initializer.
      name = { kind: NodeKind.TypeParam, value: param };
    } else {
      return null;
    }
    const astNodeNode = this.ends.find(name, (child, parent) => {
      switch (parent.kind) {
        case NodeKind.VarDecl:
          return parent;
        case NodeKind.Func: {
          const func = parent.value;
          if (func.hasBody() && func.kind() !== FnKind.StaticBlock) return child;
          break;
        }
        case NodeKind.Class:
        case NodeKind.Stmt:
          // A signature or a function type doesn't end the search.
          // Only functions, classes, namespaces and the file can enclose a statement.
          return child;
      }
      return null;
    });
    if (astNodeNode === null) return null;
    let iterated: Span | null = null;
    if (astNodeNode.kind === NodeKind.VarDecl) {
      const declarator = astNodeNode.value;
      const parent = declarator.parent();
      if (parent.kind === NodeKind.Stmt) {
        const declaration = parent.value;
        if (declaration.tag() === StmtTag.Var) {
          const parent = declaration.parent();
          if (parent.kind === NodeKind.Stmt) {
            const parent2 = parent.value;
            const kind = parent2.kind();
            if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) iterated = kind.expr.span();
          }
        }
      }
    }
    return new Declared(nodeSpan(name).start, nodeSpan(astNodeNode), iterated);
  }

  /** True if `reference` is in an initializer of the variable. */
  has(this: Pinned<Initializers>, declared: Declared, reference: Reference): boolean {
    const location = reference.span().end;
    const range = declared.iterated;
    if (range !== null && isInRange(range, location)) return true;
    if (!isInRange(declared.within, location)) return false;
    let at = reference.node();
    for (;;) {
      const owner = this.owners.find(at, (child, parent) => (isInitializerOf(child, parent) ? parent : null));
      if (owner === null) break;
      const span = nodeSpan(owner);
      if (!declared.within.contains(span)) return false;
      if (span.containsOffset(declared.name)) return true;
      at = owner;
    }
    return false;
  }
}

/** The facts about a variable's declaration that `Initializers.has` needs. */
export class Declared implements Value {
  constructor(
    /** The name's start offset. */
    readonly name: u32,
    /** The span of the outermost node the loop visits. */
    readonly within: Span,
    /** The expression that the declaration's `for`-`in` or `for`-`of` iterates over. */
    readonly iterated: Span | null,
  ) {}
}

/** True if `child` is the expression that `parent` initializes a variable with. */
function isInitializerOf(child: Node, parent: Node): boolean {
  if (child.kind !== NodeKind.Expr) return false;
  const child2 = child.value;
  switch (parent.kind) {
    case NodeKind.VarDecl: {
      const declarator = parent.value;
      // A `catch` parameter doesn't count.
      if (declarator.init()?.eq2(child2) !== true) return false;
      const declaratorParent = declarator.parent();
      return declaratorParent.kind === NodeKind.Stmt && declaratorParent.value.tag() === StmtTag.Var;
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      return element.default()?.eq2(child2) === true;
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      return prop.default()?.eq2(child2) === true;
    }
    case NodeKind.Param: {
      const param = parent.value;
      return param.default()?.eq2(child2) === true;
    }
    case NodeKind.Expr: {
      const e = parent.value;
      const kind = e.kind();
      return kind.kind === ExprKindTag.Assign && kind.value.eq2(child2) && isAssignmentTarget(e);
    }
    default:
      return false;
  }
}

/** ESLint's `isClassRefInClassDecorator`. */
export function isClassRefInClassDecorator(definition: Declaration, identifier: Span): boolean {
  if (definition.kind === DeclarationTag.Class) {
    const class_ = definition.value;
    if (class_.modifiers().some(Modifier, it => it.decorator() !== null && it.span().contains(identifier))) return true;
  }
  return false;
}

/** ESLint's `isInClassStaticInitializerRange`. */
function isInClassStaticInitializerRange(class_: Class, location: u32): boolean {
  // `location` is the end of a name.
  const member = class_.members().around(Math.max(location - 1, 0), Member);
  if (member === null) return false;
  const kind = member.kind();
  const holds =
    kind === MemberKind.StaticBlock
      ? isInRange(member.span(), location)
      : kind === MemberKind.Property
        ? member.isStatic() &&
          (member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0 &&
          isSomeAnd(member.init(), init => isInRange(init.span(), location))
        : false;
  return holds;
}

/** ESLint's `isClassStaticInitializerScope`. */
function isClassStaticInitializerScope(scope: Scope): boolean {
  const kind = scope.kind();
  if (kind === ScopeKind.ClassStaticBlock) return true;
  if (kind === ScopeKind.ClassFieldInitializer) {
    const node = nodeParent(scope.node());
    if (node.kind === NodeKind.Member) {
      const member = node.value;
      if (member.isStatic()) return true;
    }
    return false;
  }
  return false;
}

/** ESLint's `isFromSeparateExecutionContext`. */
function isFromSeparateExecutionContext(variable: SemanticSymbol, reference: Reference): boolean {
  const context = variable.scope().variableScope();
  let scope = reference.scope().variableScope();
  while (!scope.eq2(context)) {
    if (!isClassStaticInitializerScope(scope)) return true;
    const upper = scope.parent();
    if (upper === null) return true;
    scope = upper.variableScope();
  }
  return false;
}

/** ESLint's `identifier.parent.type`, limited to the types the rule distinguishes. */
const enum Parent {
  TypeReference,
  QualifiedName,
  Other,
}

/**
 * True if `ty` is an element of `implements`, or of an interface's `extends`: a `TSClassImplements` or a
 * `TSInterfaceHeritage`, not a `TSTypeReference`.
 */
function isHeritage(ty: TypeNode): boolean {
  const parent = ty.parent();
  if (parent.kind === NodeKind.Class) {
    const class_ = parent.value;
    const around = class_.implements().around(ty.span().start, TypeNode);
    return around !== null && around.eq(ty);
  }
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const around = kind.value.extends().around(ty.span().start, TypeNode);
      if (around !== null && around.eq(ty)) return true;
    }
    return false;
  }
  return false;
}

function parentOfIdentifier(reference: Reference, isInTypeQuery: boolean): Parent {
  const node = reference.node();
  switch (node.kind) {
    case NodeKind.Type: {
      const ty = node.value;
      const kind = ty.kind();
      if (kind.kind === TypeKindTag.Ref) {
        const name = kind.name;
        if (!isHeritage(ty)) {
          const len = name.len();
          return len === 0 || len === 1 ? Parent.TypeReference : Parent.QualifiedName;
        }
      }
      return Parent.Other;
    }
    case NodeKind.Stmt: {
      const statement = node.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.ImportEquals) {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Entity) {
          const name = target.value;
          const len = name.len();
          return len === 0 || len === 1 ? Parent.Other : Parent.QualifiedName;
        }
        // `typeof a.b`
        return Parent.Other;
      }
      return Parent.Other;
    }
    case NodeKind.Expr: {
      const e = node.value;
      if (isInTypeQuery && e.parent().kind === NodeKind.Expr) return Parent.QualifiedName;
      break;
    }
  }
  return Parent.Other;
}
