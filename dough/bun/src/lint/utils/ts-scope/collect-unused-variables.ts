"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray, u64, wrapU64 } from "dough";
import { contains, split } from "../../../bun-core/string/immutable.ts";
import { isJsWhitespace, trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Class, Func, type Key, KeyKindTag, Modifier, Module, ModuleNameKind, Param, Prop } from "../../ast/decl.ts";
import { type Call, Expr, type ExprKind, ExprKindTag, getValueOfExprKind_5 } from "../../ast/expr.ts";
import { type Iter, ident } from "../../ast/index.ts";
import type { Name as AstNameName } from "../../ast/name.ts";
import { nodeAsExpr, nodeAsFunc, nodeAsStmt, nodeEq, nodeParent, nodeSpan } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import { global } from "../../linter/globals/index.ts";
import type { File } from "../../runner.ts";
import {
  DECLARATION_KINDS_CATCH_CLAUSE,
  DECLARATION_KINDS_FUNCTION_NAME,
  DECLARATION_KINDS_IMPORT_BINDING,
  DECLARATION_KINDS_PARAMETER,
  DECLARATION_KINDS_TS_ENUM_MEMBER,
  DECLARATION_KINDS_TYPE,
  DECLARATION_KINDS_VARIABLE,
  type Declaration,
  DeclarationTag,
  REFERENCE_FLAGS_READ,
  REFERENCE_FLAGS_WRITE,
  Reference,
  Scope,
  ScopeKind,
  SemanticSymbol,
  declarationNode as lintSemanticDeclarationNode,
  fileScope,
  newDeclaration,
  nodeScope,
  referenceList,
  scopeTree,
  variables,
} from "../../semantic/index.ts";
import { Variables } from "../../semantic/variables.ts";
import { Span } from "../../span.ts";
import { TokenKind, comments } from "../../tokens/index.ts";
import { AncestorMemo } from "../ancestor-memo.ts";
import { matchDirectivesPattern } from "../directives.ts";
import { isAssignmentTarget } from "../estree-compat.ts";
import { isExpressionStatement } from "./estree.ts";
import { isTypeOnlyReference } from "./is-type-only-reference.ts";
import { isTypeImport } from "../ts-utils/nodes.ts";
import { KNOWN_this } from "../../../sema/atom.ts";
import { type Decl, PatParentKind } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, FnKind, type Name as SemaHirName, PropKind, UnOp } from "../../../sema/hir.ts";

/** A set of one file's symbols, with one bit per symbol. */
export class SymbolSet implements Value {
  constructor(readonly words: Inline<Pinned<Vec<u64>>>) {}

  moved(): SymbolSet {
    return new SymbolSet(this.words.moved());
  }

  become(this: Pinned<SymbolSet>, other: SymbolSet): void {
    this.words.become(other.words);
  }

  static default(): SymbolSet {
    return new SymbolSet(new Vec<u64>());
  }

  insert(this: Pinned<SymbolSet>, symbol: SemanticSymbol): void {
    const at = symbol.index;
    if (this.words.length <= Math.trunc(at / 64)) this.words.resize(Math.trunc(at / 64) + 1, 0n);
    const at2 = Math.trunc(at / 64);
    if (at2 < this.words.length) this.words.room[at2] |= wrapU64(1n << u64(at % 64));
  }

  contains(this: Pinned<SymbolSet>, symbol: SemanticSymbol): boolean {
    "use inline";
    const at = symbol.index;
    const at2 = Math.trunc(at / 64);
    return at2 < this.words.length && (this.words.room[at2] & wrapU64(1n << u64(at % 64))) !== 0n;
  }
}

/** ESLint's `variable.eslintUsed`, for one file's symbols. */
export class UsedMarks implements Value {
  constructor(readonly marked: Inline<Pinned<SymbolSet>>) {}

  moved(): UsedMarks {
    return new UsedMarks(this.marked.moved());
  }

  become(this: Pinned<UsedMarks>, other: UsedMarks): void {
    this.marked.become(other.marked);
  }

  static default(): UsedMarks {
    return new UsedMarks(SymbolSet.default());
  }

  /** `variable.eslintUsed = true`. Other rules see it: `Symbol.isMarkedUsed`. */
  mark(this: Pinned<UsedMarks>, symbol: SemanticSymbol): void {
    "use inline";
    this.marked.insert(symbol);
    symbol.markUsed();
  }

  /** `variable.eslintUsed` */
  contains(this: Pinned<UsedMarks>, symbol: SemanticSymbol): boolean {
    "use inline";
    return this.marked.contains(symbol);
  }

  /**
   * ESLint's `markExportedVariables`: marks the variables listed in a script's `/* exported a, b * /` comments. In a
   * module nothing is in the global scope, so the comments have no effect.
   */
  markExportedVariables(this: Pinned<UsedMarks>, file: File): void {
    const global = fileScope(file);
    const rangeOfScope = variables(global.file).rangeOfScope(global.id);
    const [from2, end]: [usize, usize] = variables(global.file).rangeOfScope(global.id);
    if (end - from2 === 0 || !contains(file.hir.text, letters("exported"))) return;
    const iterator = pinned(comments(file));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.raw.kind !== TokenKind.Block) continue;
      const directive = trimJsWhitespace(withoutJustification(comment.commentValue()));
      if (matchDirectivesPattern(directive) !== "exported") continue;
      const from2 = "exported".length;
      const self_ = from2 <= directive.length ? cut(directive, from2) : NOTHING;
      const iterator2 = split(self_, letters(","));
      for (let item = iterator2.iteratorNext(); item !== null; item = iterator2.iteratorNext()) {
        const name = withoutQuotes(trimJsWhitespace(item));
        const file = global.file;
        const [from2, end]: [usize, usize] = variables(file).rangeOfScope(global.id);
        let symbol2: SemanticSymbol | null = null;
        for (let i = from2; i < end; i++) {
          const item = SemanticSymbol.at(file, i >>> 0);
          if (item.getName().eq4(name)) {
            symbol2 = item;
            break;
          }
        }
        if (symbol2 !== null) this.mark(symbol2);
      }
    }
  }
}

/** The part of a directive comment's value before the first `/\s-{2,}\s/u`. */
function withoutJustification(value: Bytes): Bytes {
  let space: usize | null = null;
  let dashes: i32 = 0;
  let iterator = wtf8Codepoints(value);
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const [at, c] = result;
    if (isJsWhitespace(c)) {
      if (dashes >= 2) {
        if (space !== null) return space <= value.length ? cut(value, 0, space) : NOTHING;
      }
      space = at;
      dashes = 0;
    } else if (c === 45 && space !== null) {
      dashes = (dashes + 1) | 0;
    } else {
      space = null;
      dashes = 0;
    }
  }
  return value;
}

function withoutQuotes(name: Bytes): Bytes {
  if (
    (name.length >= 2 && name[0] === ch('"') && name[name.length - 1] === ch('"')) ||
    (name.length >= 2 && name[0] === ch("'") && name[name.length - 1] === ch("'"))
  ) {
    const inner = cut(name, 1, name.length - 1);
    return inner;
  }
  return name;
}

/**
 * scope-manager's `Variable`, where it differs from a `Symbol`.
 *
 * - A class's name is two variables: one in the scope around a class declaration, and one in the class's own scope,
 *   which is what the name resolves to inside the class. Both have the class's symbol. `Variable.references` only
 *   returns the references to its own variable.
 * - `Variable.defs` skips a declaration that scope-manager has no definition for.
 */
export class VariablesVariable implements Value {
  constructor(
    readonly symbol: SemanticSymbol,
    /** Set for the variable in a class's own scope. */
    readonly class_: Class | null,
  ) {}

  /** `symbol`'s variable in the scope where it's declared. */
  static new(symbol: SemanticSymbol): VariablesVariable {
    return new VariablesVariable(symbol, null);
  }

  getName(): AstNameName {
    return this.symbol.getName();
  }

  /** `variable.scope` */
  scope(): Scope {
    const class_ = this.class_;
    if (class_ !== null) return nodeScope({ kind: NodeKind.Class, value: class_ });
    return this.symbol.scope();
  }

  /** True if a reference to the symbol at offset `start` refers to this variable. */
  hasReferenceAt(start: u32): boolean {
    const class_ = this.class_;
    if (class_ !== null) return isInClassScope(class_, start);
    const self = this.symbol;
    const file = self.file;
    const variable = self.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const found = all.some(item => {
      const it = newDeclaration(file, item);
      return it.kind === DeclarationTag.Class && isInClassScope(it.value, start);
    });
    return !found;
  }
}

/** True if the name at offset `start` is in `class`'s scope, which starts after its name. */
function isInClassScope(class_: Class, start: u32): boolean {
  return classScopeRange(class_).containsOffset(start);
}

/** From the end of `class`'s name to the end of the class. */
function classScopeRange(class_: Class): Span {
  const whole = class_.span();
  const name = class_.getName();
  return Span.new(name !== null ? name.span().end : whole.start, whole.end);
}

/** The `A` or the `B` in `namespace A.B {}`, which don't declare anything in scope-manager. */
function isPartOfQualifiedName(module: Module): boolean {
  "use inline";
  return module.nested() !== null || !module.outermost().eq(module);
}

/** True if scope-manager has a definition for `declaration` in the enclosing scope. */
export function isDefinition(declaration: Declaration): boolean {
  "use inline";
  return (factsForDeclaration(declaration) & FACTS_DEFINED) !== 0;
}

/**
 * True if one of `symbol`'s declarations is a class. The flags don't tell if the class conflicts with an earlier
 * declaration.
 */
export function isClass(symbol: SemanticSymbol): boolean {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  return all.some(x => {
    const it = newDeclaration(file, x);
    return it.kind === DeclarationTag.Class;
  });
}

/** The `VarDecl` that contains `pat`, which is bound by a `var`, `let`, `const`, `using` or `catch`. */
function declaratorOf(pat: Pat): VarDecl | null {
  const { file, id: at } = pat;
  const patParent = at < file.bound.patParent.length ? file.bound.patParent[at] : null;
  if (patParent !== null && patParent.kind === PatParentKind.Var) {
    const declarator = patParent.value;
    return VarDecl.new(file, declarator);
  }
  const node2 = lintSemanticDeclarationNode({ kind: DeclarationTag.Var, value: pat });
  if (node2 === null) return null;
  if (node2.kind === NodeKind.VarDecl) return node2.value;
  return null;
}

/** Facts about a variable, collected in one pass over its declarations. */
type Facts = u16;

/** `Variable.defs` isn't empty. */
const FACTS_DEFINED: u16 = 1 << 0;

/** A declaration is a class, so the references belong to two variables. */
const FACTS_CLASS: u16 = 1 << 1;

/**
 * `UnusedVarsVisitor` marks it because of how it's declared: an enum member, the key of a mapped
 * type, a parameter property, a `this` parameter.
 */
const FACTS_MARKED: u16 = 1 << 2;

/** `selfReferenceRange` may return a range for a definition. */
const FACTS_HAS_RANGES: u16 = 1 << 3;

/** `isTypeImport` is false for a definition. */
const FACTS_NOT_IMPORTED_AS_TYPE: u16 = 1 << 4;

/** `variable.isTypeVariable` */
const FACTS_TYPE: u16 = 1 << 5;

/** `variable.isValueVariable` */
const FACTS_VALUE: u16 = 1 << 6;

/** A definition is of a kind that can start with `export`. */
const FACTS_EXPORTABLE: u16 = 1 << 7;

/**
 * The flags of the variable that a class's name is inside the class. Its only definition is the class, even if
 * that's an expression.
 */
const FACTS_IN_CLASS_SCOPE: u16 = FACTS_DEFINED | FACTS_CLASS | FACTS_NOT_IMPORTED_AS_TYPE | FACTS_TYPE | FACTS_VALUE | FACTS_EXPORTABLE;

/** The flags of a binding of `var`, `let`, `const`, `using` or `catch`. */
const FACTS_FOR_VARIABLE: u16 = FACTS_DEFINED | FACTS_NOT_IMPORTED_AS_TYPE | FACTS_VALUE | FACTS_HAS_RANGES | FACTS_EXPORTABLE;

function factsHas(self: Facts, fact: u16): boolean {
  return (self & fact) !== 0;
}

/** 0 for a declaration that scope-manager has no definition for in the enclosing scope. */
function factsForDeclaration(declaration: Declaration): u16 {
  "use inline";
  if (declaration.kind === DeclarationTag.Var) return FACTS_FOR_VARIABLE;
  return factsForNonVariable(declaration);
}

function factsForNonVariable(declaration: Declaration): u16 {
  const declared = FACTS_DEFINED | FACTS_NOT_IMPORTED_AS_TYPE;
  const both = FACTS_TYPE | FACTS_VALUE;
  switch (declaration.kind) {
    case DeclarationTag.Param: {
      const pat = declaration.value;
      const { file, id: at } = pat;
      const patParent = at < file.bound.patParent.length ? file.bound.patParent[at] : null;
      const param = patParent !== null && patParent.kind === PatParentKind.Param ? Param.new(file, patParent.value) : null;
      const ident = pat.asIdent();
      const isThis = ident !== null && ident.atom === KNOWN_this;
      const func = param !== null ? param.func() : null;
      if (func !== null && func.kind() === FnKind.IndexSignature) return 0;
      if (isThis || (param !== null && param.isParameterProperty())) return declared | FACTS_VALUE | FACTS_MARKED;
      return declared | FACTS_VALUE;
    }
    case DeclarationTag.Fn: {
      const func = declaration.value;
      const x = func.kind() === FnKind.Decl && func.getName() !== null;
      if (x) return declared | FACTS_VALUE | FACTS_HAS_RANGES | FACTS_EXPORTABLE;
      return 0;
    }
    case DeclarationTag.Class: {
      const class_ = declaration.value;
      if (class_.getName() !== null && class_.owner().kind === NodeKind.Stmt) return declared | FACTS_CLASS | both | FACTS_EXPORTABLE;
      return FACTS_CLASS;
    }
    case DeclarationTag.Interface:
    case DeclarationTag.TypeAlias:
      return declared | FACTS_TYPE | FACTS_HAS_RANGES | FACTS_EXPORTABLE;
    case DeclarationTag.Enum:
      return declared | both | FACTS_HAS_RANGES | FACTS_EXPORTABLE;
    case DeclarationTag.Module: {
      const module = declaration.value;
      const name = module.getName();
      if (name.kind === ModuleNameKind.Ident && !isPartOfQualifiedName(module))
        return declared | both | FACTS_HAS_RANGES | FACTS_EXPORTABLE;
      return 0;
    }
    case DeclarationTag.EnumMember:
      return declared | both | FACTS_MARKED;
    case DeclarationTag.TypeParam: {
      const param = declaration.value;
      // Few files have a mapped type, and those that do have few.
      const mapped = param.file.hir.mapped;
      let isOfMappedType: boolean;
      switch (mapped.length) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
        case 8:
          isOfMappedType = mapped.some(x => x.param === param.id);
          break;
        default: {
          const parent = param.parent();
          if (parent.kind === NodeKind.Type && parent.value.tag() === TypeTag.Mapped) isOfMappedType = true;
          else isOfMappedType = false;
        }
      }
      if (isOfMappedType) return declared | FACTS_TYPE | FACTS_MARKED;
      return declared | FACTS_TYPE;
    }
    case DeclarationTag.ImportDefault:
    case DeclarationTag.ImportNamespace:
    case DeclarationTag.ImportSpec:
      if (isTypeImport(declaration)) return FACTS_DEFINED | both;
      return declared | both;
    case DeclarationTag.ImportEquals:
      if (isTypeImport(declaration)) return FACTS_DEFINED | both | FACTS_EXPORTABLE;
      return declared | both | FACTS_EXPORTABLE;
    case DeclarationTag.Var:
    case DeclarationTag.Other:
      return 0;
  }
  unreachable();
}

function factsOf(variable: VariablesVariable): Facts {
  if (variable.class_ !== null) return FACTS_IN_CLASS_SCOPE;
  const kinds = variable.symbol.declarationKinds();
  if (kinds !== 0 && ((DECLARATION_KINDS_VARIABLE | DECLARATION_KINDS_CATCH_CLAUSE) & kinds) === kinds) return FACTS_FOR_VARIABLE;
  const self = variable.symbol;
  const file = self.file;
  const variable2 = self.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  let sum: u16 = 0;
  for (const item of all) {
    const declaration = newDeclaration(file, item);
    sum |= factsForDeclaration(declaration);
  }
  return sum;
}

/** The head of `for (x in y) return;` or `for (x of y) { return; }`, if `statement` is such a loop. */
function headOfLoopThatOnlyReturns(statement: Stmt): Stmt | null {
  const kind = statement.kind();
  if (!(kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf)) return null;
  const { left, body } = kind;
  const statements = body.asBlock();
  const only = statements !== null && statements.getLen(Stmt) === 1 ? statements.first(Stmt) : statements !== null ? null : body;
  return only !== null && only.tag() === StmtTag.Return ? left : null;
}

/** Upstream's `visitForInForOf`: the first name that such a loop's head declares, or the variable it assigns to. */
function variablesOfLoopsThatOnlyReturn(file: File): SymbolSet {
  const variables = pinned(SymbolSet.default());
  const all = file.stmtsOf(StmtTag.ForIn);
  const stmtsOf = file.stmtsOf(StmtTag.ForOf);
  const count = all.length;
  const count2 = count + stmtsOf.length;
  for (let i = 0; i < count2; i++) {
    const head = headOfLoopThatOnlyReturns(i < count ? Stmt.fromRaw(file, all[i]) : Stmt.fromRaw(file, stmtsOf[i - count]));
    if (head === null) continue;
    const kind = head.kind();
    let symbol: SemanticSymbol | null;
    if (kind.kind === StmtKindTag.Var) {
      const declarators = kind.value;
      let first: Pat | null = null as Pat | null;
      const declarator = declarators.first(VarDecl);
      if (declarator !== null) {
        declarator.pat().forEachBinding(binding => {
          if (first === null) first = binding;
        });
      }
      const pat = first;
      symbol = pat !== null ? pat.symbol() : null;
    } else if (kind.kind === StmtKindTag.Expr) {
      const target = kind.value;
      const reference = target.reference();
      const reference2 = reference !== null && isAssignedByLoopThatOnlyReturns(reference) ? reference : null;
      let symbol2: [SemanticSymbol, u32] | null;
      if (reference2 !== null) {
        const f = (it: Reference): [SemanticSymbol, u32] | null => {
          const symbol2 = it.symbol();
          if (symbol2 === null) return null;
          return [symbol2, it.ident().start];
        };
        symbol2 = f(reference2);
      } else {
        symbol2 = null;
      }
      const symbol3 = symbol2 !== null && VariablesVariable.new(symbol2[0]).hasReferenceAt(symbol2[1]) ? symbol2 : null;
      symbol = symbol3 !== null ? symbol3[0] : null;
    } else {
      symbol = null;
    }
    if (symbol !== null) variables.insert(symbol);
  }
  return variables.moved();
}

/** The `x` in `for (x in y) return;` */
function isAssignedByLoopThatOnlyReturns(reference: Reference): boolean {
  if (!reference.isWrite()) return false;
  const id = reference.expr();
  if (id === null) return false;
  const statement = nodeAsStmt(id.parent());
  const head = statement !== null ? headOfLoopThatOnlyReturns(statement) : null;
  const stmtKind = head !== null ? head.kind() : null;
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
    const target = stmtKind.value;
    if (target.eq2(id)) return true;
  }
  return false;
}

/**
 * `UsedMarks` that are only published to other rules at the end. As long as nothing is marked for them,
 * `Symbol.isMarkedUsed` costs nothing.
 */
class Marker implements Value {
  constructor(
    readonly marks: Inline<Pinned<UsedMarks>>,
    readonly unshared: Inline<Pinned<Vec<SemanticSymbol>>>,
    /** `scopeOfParameters` of the function whose parameters are being visited. */
    public scope: Scope | null,
  ) {}

  contains(this: Pinned<Marker>, symbol: SemanticSymbol): boolean {
    "use inline";
    return this.marks.contains(symbol);
  }

  mark(this: Pinned<Marker>, symbol: SemanticSymbol): void {
    "use inline";
    this.marks.marked.insert(symbol);
    this.unshared.push(symbol);
  }

  markVariableAsUsed(this: Pinned<Marker>, name: string, node: Node): void {
    const symbol = nodeScope(node).resolve(name);
    if (symbol !== null) this.mark(symbol);
  }

  share(this: Pinned<Marker>): UsedMarks {
    "use inline";
    for (const item of this.unshared.all()) item.markUsed();
    return this.marks.moved();
  }
}

/** `declare global {}` marks whatever `global` resolves to around it. */
function markGlobalAugmentations(file: File, marks: Pinned<Marker>): void {
  const end = file.hir.modules.length;
  for (let id = 0; id < end; id++) {
    const module = Module.new(file, id);
    if (module.getName().kind === ModuleNameKind.Global) marks.markVariableAsUsed("global", module.stmt().parent());
  }
}

/**
 * True if it's a function that `visitFunctionTypeSignature` or `visitSetter` handles: a signature, a function type, an
 * overload, an ambient or abstract declaration, or a setter.
 */
function hasMarkedParameters(func: Func): boolean {
  const kind = func.kind();
  if (kind === FnKind.IndexSignature || kind === FnKind.StaticBlock) return false;
  if (kind === FnKind.Setter) return true;
  return !func.hasBody();
}

function markIdentifier(name: AstNameName, holder: Node, marks: Pinned<Marker>): void {
  // Inside a class, its name is the other variable, which counts as used anyway.
  const symbol = (marks.scope ?? nodeScope(holder)).resolveName(name);
  if (symbol !== null && !marks.contains(symbol) && VariablesVariable.new(symbol).hasReferenceAt(nodeSpan(holder).start)) {
    marks.mark(symbol);
  }
}

function markKey(key: Key | null, holder: Node, marks: Pinned<Marker>): void {
  "use inline";
  const keyKind = key !== null ? key.kind : null;
  if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
    const name = keyKind.value;
    markIdentifier(name, holder, marks);
  }
}

/**
 * For every ESTree `Identifier` in `node`, marks what its name resolves to at that position, whether or not it's a
 * reference: the `b` in `a.b`, a key, a label.
 */
function markIdentifiers(node: Node, marks: Pinned<Marker>): void {
  const pending = pinned(new Vec<Node>(256));
  pending.push(node);
  // A stack instead of recursion, because `T[][][]..` is as deep as it's long.
  while (pending.length > 0) {
    const node = pending.pop();
    markIdentifiersOf(node, marks, pending);
  }
}

/** Pushes the children of `node` that still need visiting onto `pending`. */
function markIdentifiersOf(node: Node, marks: Pinned<Marker>, pending: Pinned<Vec<Node>>): void {
  switch (node.kind) {
    case NodeKind.Expr: {
      const kind = node.value.kind();
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          markIdentifier(name, node, marks);
          break;
        }
        case ExprKindTag.Dot: {
          const name = kind.name;
          if (!startsWithText(name.bytes(), "#")) {
            markIdentifier(name.name, node, marks);
            break;
          }
          break;
        }
        case ExprKindTag.ImportMeta:
          marks.markVariableAsUsed("meta", node);
          break;
        case ExprKindTag.NewTarget:
          marks.markVariableAsUsed("target", node);
          break;
        case ExprKindTag.Jsx: {
          const jsx = kind.value;
          // Tag names are `JSXIdentifier`s.
          for (const typeArg of jsx.typeArgs().each(TypeNode)) pending.push({ kind: NodeKind.Type, value: typeArg });
          for (const attr of jsx.attrs().each(Prop)) pending.push({ kind: NodeKind.Prop, value: attr });
          for (const expr of jsx.children().each(Expr)) pending.push({ kind: NodeKind.Expr, value: expr });
          return;
        }
      }
      break;
    }
    case NodeKind.Pat: {
      const pat = node.value;
      const name = pat.asIdent();
      if (name !== null) markIdentifier(name, node, marks);
      break;
    }
    case NodeKind.PatProp: {
      const prop = node.value;
      markKey(prop.key(), node, marks);
      break;
    }
    case NodeKind.Prop: {
      const prop = node.value;
      if (!prop.isJsxAttribute()) {
        markKey(prop.key(), node, marks);
        break;
      }
      break;
    }
    case NodeKind.Member: {
      const member = node.value;
      markKey(member.key(), node, marks);
      break;
    }
    case NodeKind.EnumMember: {
      const member = node.value;
      markKey(member.key(), node, marks);
      break;
    }
    case NodeKind.TypeParam: {
      const param = node.value;
      markIdentifier(param.getName().name, node, marks);
      break;
    }
    case NodeKind.TupleElem: {
      const element = node.value;
      const name = element.getName();
      if (name !== null) markIdentifier(name.name, node, marks);
      break;
    }
    case NodeKind.Func: {
      const func = node.value;
      const name = func.getName();
      if (name !== null) markIdentifier(name.name, node, marks);
      // Its parameters are visited separately.
      if (hasMarkedParameters(func)) {
        nodeForEachChild(node, child => {
          if (child.kind !== NodeKind.Param) {
            pending.push(child);
            return;
          }
        });
        return;
      }
      break;
    }
    case NodeKind.Type: {
      const kind = node.value.kind();
      if (kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Import) {
        const name = kind.name;
        const file = name.file;
        const [from, to]: [usize, usize] = name.names.range();
        const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
        for (const name of names) {
          const part = ident(file, name.text, name.pos());
          markIdentifier(part.name, node, marks);
        }
      } else if (kind.kind === TypeKindTag.Predicate) {
        const param = kind.param;
        if (!param.is("this")) markIdentifier(param, node, marks);
      }
      break;
    }
    case NodeKind.Stmt: {
      const statement = node.value;
      const kind = statement.kind();
      let name: AstNameName | null;
      switch (kind.kind) {
        case StmtKindTag.Labeled:
          name = kind.label;
          break;
        case StmtKindTag.Break: {
          const label = kind.value;
          name = label;
          break;
        }
        case StmtKindTag.Continue: {
          const label = kind.value;
          name = label;
          break;
        }
        case StmtKindTag.Interface:
          name = kind.value.getName().name;
          break;
        case StmtKindTag.TypeAlias:
          name = kind.value.getName().name;
          break;
        case StmtKindTag.Enum:
          name = kind.value.getName().name;
          break;
        default:
          name = null;
      }
      if (name !== null) markIdentifier(name, node, marks);
      break;
    }
  }
  nodeForEachChild(node, child => {
    pending.push(child);
  });
}

/**
 * The scope that `Node.scope` returns for everything in `func`'s parameters, in the simple case: `func`'s scope, if
 * no nested scope starts before the parameters end. The decorators of a method's parameters are in the class's scope.
 */
function scopeOfParameters(func: Func): Scope | null {
  const scope = func.scope();
  if (scope === null) return null;
  const thisParam = func.params().last(Param) ?? func.thisParam();
  if (thisParam === null) return null;
  const end = thisParam.span().end;
  const { file, id } = scope;
  const scopes = scopeTree(file).scopes;
  const next = (id + 1) >>> 0;
  const last = scope.data().last;
  let next2 = next;
  const next3 = (): Scope | null => {
    while (next2 <= last) {
      const child = next2;
      if (child >= scopes.length) return null;
      const data = scopes.room[child];
      next2 = (data.last + 1) >>> 0;
      if (data.parent === id) return Scope.new(file, child);
    }
    return null;
  };
  const { file: file2, id: id2 } = scope;
  const scopes2 = scopeTree(file2).scopes;
  const next4 = (id2 + 1) >>> 0;
  const scopeLast = scope.data().last;
  let next5: u32 = next4;
  const next6 = (): Scope | null => {
    while (next5 <= scopeLast) {
      const child = next5;
      if (child >= scopes2.length) return null;
      const data = scopes2.room[child];
      next5 = (data.last + 1) >>> 0;
      if (data.parent === id2) return Scope.new(file2, child);
    }
    return null;
  };
  let found: Scope | null = null;
  for (let item = next6(); item !== null; item = next6()) {
    found = item;
    break;
  }
  const isPlain2 =
    (found === null || found.span().start >= end) &&
    (!func.hasBody() || func.params().every(Param, param => param.modifiers().isEmpty(Modifier)));
  return isPlain2 ? scope : null;
}

/**
 * Upstream's `visitFunctionTypeSignature` and `visitSetter`. They're meant to mark the parameters, but they visit each
 * with a `PatternVisitor` that also descends into type annotations and default values, because the enclosing visitor
 * sets `visitChildrenEvenIfSelectorExists`.
 */
function markIdentifiersInParameters(file: File, marks: Pinned<Marker>): void {
  const end = file.hir.fns.length;
  for (let id = 0; id < end; id++) {
    const func = Func.new(file, id);
    if (hasMarkedParameters(func) && func.owner().kind !== NodeKind.File && !func.isSynthetic()) {
      marks.scope = scopeOfParameters(func);
      const thisParam = func.thisParam();
      const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
      const iterator: Pinned<Iter<Param>> = func.params().intoIter();
      for (const param of all) {
        if (file.language.isOxlint) {
          param.pat().forEachBinding(pat => {
            const name = pat.asIdent();
            if (name !== null) {
              markIdentifier(name, { kind: NodeKind.Pat, value: pat }, marks);
              return;
            }
          });
          continue;
        }
        markIdentifiers({ kind: NodeKind.Param, value: param }, marks);
      }
      for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
        // oxlint never reports these parameters, but it doesn't mark variables that merely share a name with a
        // key or a label in the parameters' types.
        if (file.language.isOxlint) {
          param.pat().forEachBinding(pat => {
            const name = pat.asIdent();
            if (name !== null) {
              markIdentifier(name, { kind: NodeKind.Pat, value: pat }, marks);
              return;
            }
          });
          continue;
        }
        markIdentifiers({ kind: NodeKind.Param, value: param }, marks);
      }
      marks.scope = null;
    }
  }
}

/**
 * The statement of `declaration`, if ESTree has an `ExportNamedDeclaration` or an
 * `ExportDefaultDeclaration` around it.
 */
function exportedStatement(declaration: Declaration): Stmt | null {
  let statement: Node;
  switch (declaration.kind) {
    case DeclarationTag.Var: {
      const pat = declaration.value;
      const declarator = declaratorOf(pat);
      if (declarator === null) return null;
      const at = declarator.id;
      if (at >= pat.file.bound.varStmt.length) return null;
      const patStatement = pat.file.bound.varStmt[at];
      const some = Stmt.some(pat.file, patStatement);
      if (some === null) return null;
      statement = { kind: NodeKind.Stmt, value: some };
      break;
    }
    case DeclarationTag.Fn:
      statement = declaration.value.owner();
      break;
    case DeclarationTag.Class:
      statement = declaration.value.owner();
      break;
    case DeclarationTag.Interface:
    case DeclarationTag.TypeAlias:
    case DeclarationTag.Enum:
    case DeclarationTag.Module:
    case DeclarationTag.ImportEquals: {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode === null) return null;
      statement = declarationNode;
      break;
    }
    default:
      return null;
  }
  const stmt = nodeAsStmt(statement);
  return stmt !== null && stmt.isExported() ? stmt : null;
}

/** typescript-eslint's `isMergedTypeDeclaration`: an interface or a type alias whose name is also a value's name. */
function isMergedTypeDeclaration(facts: Facts, declaration: Declaration): boolean {
  "use inline";
  return (
    (declaration.kind === DeclarationTag.Interface || declaration.kind === DeclarationTag.TypeAlias) &&
    factsHas(facts, FACTS_TYPE) &&
    factsHas(facts, FACTS_VALUE)
  );
}

/**
 * typescript-eslint's `isExported` of `collectUnusedVariables`: one of the declarations starts
 * with `export`. `export { a }` is a reference instead.
 */
function isExportedWith(variable: VariablesVariable, facts: Facts): boolean {
  if (!factsHas(facts, FACTS_EXPORTABLE)) return false;
  const class_ = variable.class_;
  if (class_ !== null) return exportedStatement({ kind: DeclarationTag.Class, value: class_ }) !== null;
  const self = variable.symbol;
  const file = self.file;
  const variable2 = self.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  return all.some(x => {
    const it = newDeclaration(file, x);
    return exportedStatement(it) !== null && isDefinition(it) && !isMergedTypeDeclaration(facts, it);
  });
}

/**
 * ESLint's and typescript-eslint's `isUnusedExpression`: `e`'s value is unused. `e` is an expression statement, or
 * it's an operand of a comma operator that either isn't the last operand or whose own value is unused.
 */
function isUnusedExpression(e: Expr): boolean {
  for (;;) {
    const parent = e.parent();
    if (parent.kind === NodeKind.Stmt) {
      const statement = parent.value;
      return isExpressionStatement(statement);
    }
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma && kind.right.eq2(e)) {
        e = parent2;
      } else {
        if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) return true;
        return false;
      }
    } else {
      return false;
    }
  }
}

/** ESTree's `ArrowFunctionExpression`, `FunctionExpression` and `FunctionDeclaration`. A static block isn't one. */
function asEstreeFunction(node: Node): Func | null {
  const func = nodeAsFunc(node);
  return func !== null && func.hasBody() && func.kind() !== FnKind.StaticBlock ? func : null;
}

/**
 * Caches for the walks up from a variable's references, for those that start deep down: the operands of
 * `a = a + a + ..` or `a = 1, a = 2, ..`.
 */
export class Walks implements Value {
  constructor(
    /** The enclosing function of a node. */
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
    /** `isInLoop` */
    readonly loops: Inline<Pinned<AncestorMemo<boolean>>>,
    /** `isStorableFunction`, for the functions inside this `rhsNode`. */
    public storable: [Expr | null, Pinned<AncestorMemo<boolean>>],
  ) {}

  static default(): Walks {
    "use inline";
    return new Walks(AncestorMemo.default(), AncestorMemo.default(), [null, AncestorMemo.default()]);
  }
}

/** ESLint's `isInLoop`: `node` is in a loop within its function. */
function isInLoop(node: Node, walks: Pinned<Walks>): boolean {
  const found = walks.loops.find(node, (given, ancestor) => {
    if (ancestor.kind === NodeKind.Stmt) {
      const statement = ancestor.value;
      if (statement.isLoop()) return true;
    }
    return asEstreeFunction(ancestor) !== null ? false : null;
  });
  return found === true;
}

/**
 * ESLint's and typescript-eslint's `getRhsNode`. Returns the right side if `reference` is the left side of an
 * assignment whose value is unused, in the function that declares the variable and not in a loop. Returns
 * `prevRhsNode` if `reference` is inside it.
 */
export function getRhsNode(reference: Reference, prevRhsNode: Expr | null, walks: Pinned<Walks>): Expr | null {
  if (prevRhsNode !== null && prevRhsNode.span().containsOffset(reference.ident().start)) return prevRhsNode;
  const id = reference.expr();
  if (id === null) return null;
  const parent = nodeAsExpr(id.parent());
  if (parent === null) return null;
  const kind = parent.kind();
  if (kind.kind !== ExprKindTag.Assign) return null;
  const { target, value } = kind;
  if (!target.eq2(id) || !isUnusedExpression(parent)) return null;
  const scope = reference.scope().variableScope();
  const symbol = reference.symbol();
  const isInScopeOfVariable = symbol !== null ? symbol.scope().variableScope().eq2(scope) : scope.kind() === ScopeKind.Global;
  return isInScopeOfVariable && !isInLoop({ kind: NodeKind.Expr, value: id }, walks) ? value : null;
}

/**
 * ESLint's and typescript-eslint's `isStorableFunction`: the function `funcNode`, which is inside `rhsNode`, can be
 * called later. It's assigned, passed to a call, or in a statement.
 */
function isStorableFunction(funcNode: Func, rhsNode: Expr, walks: Pinned<Walks>): boolean {
  const within = rhsNode.span();
  const expr = walks.storable[0];
  if (!(expr !== null && expr.eq2(rhsNode))) walks.storable = [rhsNode, AncestorMemo.default()];
  const found = walks.storable[1].find(funcNode.owner(), (node, parent) => {
    if (parent.kind === NodeKind.File || !within.contains(nodeSpan(parent))) return false;
    switch (parent.kind) {
      case NodeKind.Stmt:
        // ESTree has the `BlockStatement` of the body between the two.
        return true;
      case NodeKind.Func: {
        const bodyOf2 = parent.value;
        if (node.kind === NodeKind.Stmt) return bodyOf2.kind() !== FnKind.StaticBlock ? true : null;
        return null;
      }
      case NodeKind.Expr: {
        const e = parent.value;
        const kind = e.kind();
        let call: Call;
        switch (kind.kind) {
          case ExprKindTag.Binary:
            if (kind.op === BinOp.Comma) {
              if (!nodeEq({ kind: NodeKind.Expr, value: kind.right }, node)) return false;
            }
            return null;
          case ExprKindTag.Call:
            call = kind.value;
            break;
          case ExprKindTag.New:
            call = kind.value;
            break;
          case ExprKindTag.Assign:
            if (!isAssignmentTarget(e)) return true;
            return null;
          case ExprKindTag.TaggedTemplate:
          case ExprKindTag.Yield:
            return true;
          default:
            return null;
        }
        return !nodeEq({ kind: NodeKind.Expr, value: call.callee() }, node);
        break;
      }
      default:
        return null;
    }
  });
  return found === true;
}

/**
 * ESLint's and typescript-eslint's `isInsideOfStorableFunction`: `id` is in a function inside
 * `rhsNode` that can be called later.
 */
function isInsideOfStorableFunction(id: Node, rhsNode: Expr, walks: Pinned<Walks>): boolean {
  const function_ = walks.functions.find(id, (given, ancestor) => asEstreeFunction(ancestor));
  return function_ !== null && rhsNode.span().contains(nodeSpan(function_.owner())) && isStorableFunction(function_, rhsNode, walks);
}

/**
 * ESLint's and typescript-eslint's `isReadForItself`: the variable is only read to compute its own next value. That's
 * `a += 1` and `a++` whose value is unused, and the `a` on the right of `a = a + 1`, where `rhsNode` is what
 * `getRhsNode` returned for the previous reference.
 */
export function isReadForItself(reference: Reference, rhsNode: Expr | null, walks: Pinned<Walks>): boolean {
  if (!reference.isRead()) return false;
  const expr = reference.expr();
  let parent: [Expr, Expr] | null;
  if (expr !== null) {
    const f = (id: Expr): [Expr, Expr] | null => {
      const expr = nodeAsExpr(id.parent());
      if (expr === null) return null;
      return [id, expr];
    };
    parent = f(expr);
  } else {
    parent = null;
  }
  let isSelfUpdate: boolean;
  if (parent !== null) {
    const [id, parent2] = parent;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Assign) {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      isSelfUpdate =
        kind.target.eq2(id) &&
        !(op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) &&
        isUnusedExpression(parent2);
    } else if (kind.kind === ExprKindTag.Unary) {
      const op = kind.op;
      isSelfUpdate =
        (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) && isUnusedExpression(parent2);
    } else {
      isSelfUpdate = false;
    }
  } else {
    isSelfUpdate = false;
  }
  return (
    isSelfUpdate ||
    (rhsNode !== null &&
      rhsNode.span().containsOffset(reference.ident().start) &&
      !isInsideOfStorableFunction(reference.node(), rhsNode, walks))
  );
}

/**
 * True if one of `references`, which are one variable's references in source order, is a read that isn't for the
 * variable itself and that `counts` accepts.
 */
function hasUse(references: Lasting<Reference[]>, counts: (a: Reference) => boolean, walks: Pinned<Walks>): boolean {
  let rhsNode: Expr | null = null;
  for (const reference of references) {
    const flags = reference.flags();
    // Only a write reference can be the left side of an assignment or the operand of an update, and without an
    // earlier assignment there's no right side to be in. The name in a declaration isn't either of those.
    if (rhsNode !== null || ((flags & REFERENCE_FLAGS_WRITE) === REFERENCE_FLAGS_WRITE && reference.expr() !== null)) {
      const isForItself = isReadForItself(reference, rhsNode, walks);
      rhsNode = getRhsNode(reference, rhsNode, walks);
      if (isForItself) continue;
    }
    if ((flags & REFERENCE_FLAGS_READ) === REFERENCE_FLAGS_READ && counts(reference)) return true;
  }
  return false;
}

/**
 * typescript-eslint's `isSelfReference` and `isInsideOneOf`, for the arguments `isUsedVariable` passes them. Returns
 * the range in which a reference to `definition`'s variable comes from its own declaration: a function declaration,
 * the function that initializes a variable, an interface, a type alias, a namespace or an enum.
 */
function selfReferenceRange(definition: Declaration): Span | null {
  switch (definition.kind) {
    case DeclarationTag.Fn:
      return definition.value.span();
    case DeclarationTag.Var: {
      const pat = definition.value;
      // A `catch` parameter has no initializer.
      const declarator = declaratorOf(pat);
      if (declarator === null) return null;
      const init = declarator.init();
      if (init === null) return null;
      return init.asFn() !== null ? init.span() : null;
    }
    case DeclarationTag.Interface:
    case DeclarationTag.TypeAlias:
    case DeclarationTag.Module:
    case DeclarationTag.Enum: {
      const astNodeNode = lintSemanticDeclarationNode(definition);
      return astNodeNode !== null ? nodeSpan(astNodeNode) : null;
    }
    default:
      return null;
  }
}

/**
 * typescript-eslint's `isUsedVariable`: something reads the variable, other than to update it, from outside its own
 * declaration, and for more than its type unless it's a type.
 */
function isUsedVariableWith(variable: VariablesVariable, facts: Facts, walks: Pinned<Walks>): boolean {
  if (!variable.symbol.hasReads()) return false;
  // oxc has no reference to `React` for a JSX element.
  const isOxlint = variable.symbol.file.language.isOxlint;
  const isSplit = factsHas(facts, FACTS_CLASS);
  const all = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
  const list = referenceList(variable.symbol.file).all.all();
  const counts = (reference: Reference): boolean => {
    // typescript-eslint uses the declaration's own name as this reference's identifier, but the reference is in
    // the enclosing scope, so it's never a self-reference.
    let holds: boolean = !factsHas(facts, FACTS_NOT_IMPORTED_AS_TYPE) || !isTypeOnlyReference(variable.symbol, reference);
    if (holds) {
      let has2 = !factsHas(facts, FACTS_HAS_RANGES);
      if (!has2) {
        const start = reference.ident().start;
        const self = variable.symbol;
        const file = self.file;
        const variable2 = self.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
        has2 = !decls.some(x => {
          const it = newDeclaration(file, x);
          return selfReferenceRange(it)?.containsOffset(start) === true && isDefinition(it);
        });
      }
      holds = has2;
    }
    return holds || reference.isJsxPragma();
  };
  const vec = pinned(new Vec<Reference>(640));
  for (const item of all) {
    const reference = new Reference(variable.symbol.file, list[item]);
    if (!!(isOxlint && reference.isJsxPragma())) continue;
    if (!(!isSplit || variable.hasReferenceAt(reference.ident().start))) continue;
    vec.push(reference);
  }
  return hasUse(vec.all(), counts, walks);
}

/**
 * Fast path: true if the first read of `symbol` already shows that `isUsedVariableWith` is true for it (provided
 * it has a definition), and its declarations show that `Facts.MARKED` isn't set. That covers nearly every variable.
 *
 * `properties` is `parameter_properties`.
 */
function isPlainlyUsed(symbol: SemanticSymbol, properties: Pinned<SymbolSet>): boolean {
  const kinds = symbol.declarationKinds();
  const plain =
    DECLARATION_KINDS_VARIABLE |
    DECLARATION_KINDS_CATCH_CLAUSE |
    DECLARATION_KINDS_PARAMETER |
    DECLARATION_KINDS_FUNCTION_NAME |
    DECLARATION_KINDS_IMPORT_BINDING;
  // A symbol that's never modified is never the left side of an assignment, and never read for itself.
  if (symbol.hasModifyingReferences()) return false;
  if (kinds === DECLARATION_KINDS_TYPE) return isPlainlyUsedType(symbol);
  if (kinds === 0 || (plain & kinds) !== kinds) return false;
  if (
    (kinds & DECLARATION_KINDS_PARAMETER) === DECLARATION_KINDS_PARAMETER &&
    (symbol.getName().atom === KNOWN_this || properties.contains(symbol))
  )
    return false;
  const isOxlint = symbol.file.language.isOxlint;
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  let read: Reference | null = null;
  for (const item of all) {
    const it = new Reference(symbol.file, list[item]);
    if (it.isRead() && !(isOxlint && it.isJsxPragma())) {
      read = it;
      break;
    }
  }
  if (read === null) return false;
  // Here the ranges of `selfReferenceRange` are always functions.
  const hasRanges = (kinds & (DECLARATION_KINDS_VARIABLE | DECLARATION_KINDS_FUNCTION_NAME)) !== 0;
  return (
    !isTypeOnlyReference(symbol, read) &&
    (!hasRanges || read.scope().eq2(symbol.scope()) || read.scope().variableScope().eq2(symbol.scope().variableScope()))
  );
}

/** `isPlainlyUsed` for a symbol declared only by interfaces, type aliases and type parameters. */
function isPlainlyUsedType(symbol: SemanticSymbol): boolean {
  if (symbol.declarationCount() !== 1) return false;
  // `selfReferenceRange`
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
  let range: Span | null;
  if (found !== null && found.kind === DeclarationTag.TypeParam && found.value.file.hir.mapped.length === 0) range = null;
  else if (found !== null && found.kind === DeclarationTag.Interface) range = found.value.stmt().span();
  else if (found !== null && found.kind === DeclarationTag.TypeAlias) range = found.value.stmt().span();
  else return false;
  const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  let reference: Reference | null = null;
  for (const item of ofVariable) {
    const reference2 = new Reference(symbol.file, list[item]);
    if (reference2.isRead()) {
      reference = reference2;
      break;
    }
  }
  return (
    reference !== null && !isTypeOnlyReference(symbol, reference) && (range === null || !range.containsOffset(reference.ident().start))
  );
}

/** True if the kinds of `symbol`'s declarations already show that `Facts.MARKED` is set. */
function isPlainlyMarked(symbol: SemanticSymbol, properties: Pinned<SymbolSet>): boolean {
  const kinds = symbol.declarationKinds();
  return kinds === DECLARATION_KINDS_TS_ENUM_MEMBER || (kinds === DECLARATION_KINDS_PARAMETER && properties.contains(symbol));
}

/** The symbols that the file's parameter properties declare. */
function parameterProperties(file: File): SymbolSet {
  const properties = pinned(SymbolSet.default());
  const end = file.hir.params.length;
  for (let id = 0; id < end; id++) {
    const param = Param.new(file, id);
    if (param.isParameterProperty()) {
      const func = param.func();
      if (!(func !== null && func.kind() === FnKind.IndexSignature)) {
        const symbol = param.pat().symbol();
        if (symbol !== null) properties.insert(symbol);
      }
    }
  }
  return properties.moved();
}

/**
 * typescript-eslint's `isUsedVariable` for a global-scope variable that the file doesn't declare, so it isn't a
 * [`Symbol`]: one defined by a `/* global name * /` comment or the configuration.
 */
export function isUsedGlobalVariable(file: File, name: Bytes): boolean {
  const all = referenceList(file).unresolvedNamed(file.atoms.intern(name));
  const list = referenceList(file).all.all();
  if (all.some(x => isAssignedByLoopThatOnlyReturns(new Reference(file, list[x])))) return true;
  const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(name));
  const rawReferences = referenceList(file).all.all();
  const room = pinned(Walks.default());
  const unresolvedNamedMappedList = mappedList<u32, Reference>(unresolvedNamed, item => new Reference(file, rawReferences[item]));
  return hasUse(unresolvedNamedMappedList.all(), given => true, room);
}

/** typescript-eslint's `VariableAnalysis`. */
export class VariableAnalysis implements Value {
  constructor(
    readonly unusedVariables: Inline<Pinned<Vec<VariablesVariable>>>,
    readonly usedVariables: Inline<Pinned<Vec<VariablesVariable>>>,
    readonly unused: Inline<Pinned<SymbolSet>>,
    readonly eslintUsed: Inline<Pinned<UsedMarks>>,
  ) {}

  moved(): VariableAnalysis {
    return new VariableAnalysis(this.unusedVariables.moved(), this.usedVariables.moved(), this.unused.moved(), this.eslintUsed.moved());
  }

  static default(): VariableAnalysis {
    "use inline";
    return new VariableAnalysis(
      new Vec<VariablesVariable>(),
      new Vec<VariablesVariable>(),
      SymbolSet.default(),
      /* eslintUsed */ UsedMarks.default(),
    );
  }

  /** `unusedVariables` */
  getUnusedVariables(this: Pinned<VariableAnalysis>): Lasting<VariablesVariable[]> {
    return this.unusedVariables.all();
  }

  /**
   * `usedVariables`. The variable that a class's name is inside the class is always here, even if the class is
   * unused. Empty after `collectUnusedVariables`.
   */
  getUsedVariables(this: Pinned<VariableAnalysis>): Lasting<VariablesVariable[]> {
    return this.usedVariables.all();
  }

  /** `unusedVariables.has(variable)`, for `symbol`'s variable in the scope where it's declared. */
  isUnused(this: Pinned<VariableAnalysis>, symbol: SemanticSymbol): boolean {
    "use inline";
    return this.unused.contains(symbol);
  }

  /** `variable.eslintUsed` after the analysis. */
  isEslintUsed(this: Pinned<VariableAnalysis>, variable: VariablesVariable): boolean {
    "use inline";
    return variable.class_ !== null || this.eslintUsed.contains(variable.symbol);
  }
}

/**
 * typescript-eslint's `collectVariables`: classifies every variable of the file as used or unused.
 *
 * `variable.eslintUsed` starts out set for the symbols in `eslintUsed` and for those where `Symbol.isMarkedUsed`
 * is true. `/* exported * /` comments are applied here.
 *
 * As upstream, the variables don't include the names of function expressions, or a script's top-level declarations
 * whose name a TypeScript library defines. They also don't include globals that the file doesn't declare, which aren't
 * `Symbol`s: see `isUsedGlobalVariable`.
 */
export function collectVariables(file: File, eslintUsed: Pinned<UsedMarks>): VariableAnalysis {
  return collect(file, eslintUsed, true);
}

/** `collectVariables` for a caller that doesn't need `VariableAnalysis.usedVariables`. */
export function collectUnusedVariables(file: File, eslintUsed: Pinned<UsedMarks>): VariableAnalysis {
  return collect(file, eslintUsed, false);
}

function collect(file: File, eslintUsed: Pinned<UsedMarks>, keepsUsed: boolean): VariableAnalysis {
  const analysis = pinned(VariableAnalysis.default());
  if (keepsUsed) {
    variables(file).list.all();
    analysis.usedVariables.reserve(0);
  }
  const marks = pinned(new Marker(eslintUsed.moved(), new Vec<SemanticSymbol>(), null));
  marks.marks.markExportedVariables(file);
  markGlobalAugmentations(file, marks);
  markIdentifiersInParameters(file, marks);
  const markedByLoops = pinned(variablesOfLoopsThatOnlyReturn(file));
  const self = fileScope(file);
  const rangeOfScope = variables(self.file).rangeOfScope(self.id);
  const self2 = fileScope(file);
  const [from2, end]: [usize, usize] = variables(self2.file).rangeOfScope(self2.id);
  const declaresGlobals = end - from2 !== 0;
  const walks = pinned(Walks.default());
  const properties = pinned(parameterProperties(file));
  const all = variables(file).list.all();
  for (let symbol = 0; symbol < all.length; symbol++) {
    if (Variables.isImplicit(all[symbol])) continue;
    const symbol2 = SemanticSymbol.at(file, symbol >>> 0);
    if (!keepsUsed && !declaresGlobals) {
      // A marked symbol is used, if it has a definition.
      if (marks.contains(symbol2) || (isPlainlyUsed(symbol2, properties) && !markedByLoops.contains(symbol2) && !symbol2.isMarkedUsed()))
        continue;
      if (isPlainlyMarked(symbol2, properties)) {
        marks.mark(symbol2);
        continue;
      }
    }
    const variable = VariablesVariable.new(symbol2);
    const facts = factsOf(variable);
    if (keepsUsed && factsHas(facts, FACTS_CLASS)) {
      const file = symbol2.file;
      const variable = symbol2.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      for (const decl of decls) {
        const it = newDeclaration(file, decl);
        const variable = it.kind === DeclarationTag.Class && it.value.getName() !== null ? new VariablesVariable(symbol2, it.value) : null;
        if (variable === null) continue;
        analysis.usedVariables.push(variable);
      }
    }
    if (!factsHas(facts, FACTS_DEFINED)) continue;
    // In a script, `var Array` is one more definition of an `ImplicitLibVariable`.
    if (declaresGlobals && symbol2.scope().kind() === ScopeKind.Global) {
      const globalVariable = global(file, symbol2.getName().bytes());
      if (globalVariable !== null && globalVariable.isInLib) continue;
    }
    let isMarked = marks.contains(symbol2);
    if (!isMarked && (factsHas(facts, FACTS_MARKED) || markedByLoops.contains(symbol2) || symbol2.isMarkedUsed())) {
      marks.mark(symbol2);
      isMarked = true;
    }
    if (isMarked || isUsedVariableWith(variable, facts, walks) || isExportedWith(variable, facts)) {
      if (keepsUsed) analysis.usedVariables.push(variable);
    } else {
      analysis.unusedVariables.push(variable);
      analysis.unused.insert(symbol2);
    }
  }
  analysis.eslintUsed.become(marks.share());
  return analysis.moved();
}

/** True if the identifier `pat`'s parent is an `ArrayPattern`. */
function isArrayPatternElement(pat: Pat): boolean {
  const parent = pat.parent();
  if (parent.kind === NodeKind.PatElem) {
    const it = parent.value;
    if (!it.isRest() && it.default() === null) return true;
  }
  return false;
}

/** `no-unused-vars`' `def.name.parent.type === "ArrayPattern"`. */
export function isDefinedInArrayPattern(def: Declaration): boolean {
  "use inline";
  if (def.kind === DeclarationTag.Var || def.kind === DeclarationTag.Param) {
    const pat = def.value;
    return isArrayPatternElement(pat);
  }
  return false;
}

/** `no-unused-vars`' `ref.identifier.parent.type === "ArrayPattern"`. */
export function isReferencedInArrayPattern(reference: Reference): boolean {
  const node = reference.node();
  if (node.kind === NodeKind.Pat) {
    const pat = node.value;
    return isArrayPatternElement(pat);
  }
  if (node.kind === NodeKind.Expr) {
    const parent = node.value.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      if (parent2.tag() === ExprTag.Array && parent2.isAssignmentTarget()) return true;
    }
    return false;
  }
  return false;
}

/** True if the object pattern that contains `property` ends with a rest element. */
function isFollowedByRest(property: PatProp): boolean {
  const parent = property.parent();
  if (parent.kind === NodeKind.Pat) {
    const object = parent.value;
    const kind = object.kind();
    if (kind.kind === PatKindTag.Object && kind.value.last(PatProp)?.isRest() === true) return true;
  }
  return false;
}

/**
 * `no-unused-vars`' `hasRestSibling(id.parent)`, for the identifier of a definition (a `Node.Pat`) or of a reference
 * (`reference.node()`): it's a property of an object pattern that ends with a rest element.
 */
export function hasRestSibling(id: Node): boolean {
  const node = nodeParent(id);
  if (id.kind === NodeKind.Pat && node.kind === NodeKind.PatProp) {
    const property = node.value;
    return !property.isRest() && property.default() === null && isFollowedByRest(property);
  }
  if (id.kind === NodeKind.Expr && node.kind === NodeKind.PatProp) {
    const key = id.value;
    const property = node.value;
    // A computed key.
    return property.default()?.eq2(key) !== true && isFollowedByRest(property);
  }
  if (id.kind === NodeKind.Expr && node.kind === NodeKind.Prop) {
    const property = node.value;
    if (property.kind() !== PropKind.Spread) {
      const object2 = nodeAsExpr(property.parent());
      const expr: [Expr, ExprKind] | null = object2 !== null ? [object2, object2.kind()] : null;
      if (expr !== null && expr[1].kind === ExprKindTag.Object) {
        const object = expr[0];
        const properties = getValueOfExprKind_5(expr[1]);
        const prop = properties.last(Prop);
        return prop !== null && prop.kind() === PropKind.Spread && object.isAssignmentTarget();
      }
      return false;
    }
  }
  return false;
}

// From src/lint/utils/ts_scope/collect_unused_variables.rs:
// Upstream walks the tree once to set `variable.eslintUsed` on everything that must never be reported, and then checks
// whether each variable of each scope is exported or used. Here only the parameters of signatures and setters are
// walked. Everything else the visitor marks can be derived from a symbol's declarations and references.
