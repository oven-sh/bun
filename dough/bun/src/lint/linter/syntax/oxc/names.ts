"use on demand";
"use among threads";
import { Buf, chars, stripSuffix } from "../../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { asUtf8 } from "../../../../../rust/highway.ts";
import { absDiff } from "../../../../../rust/integers.ts";
import { at4, positionFrom, with4 } from "../../../../../rust/lists.ts";
import { Records } from "../../../../../rust/records.ts";
import { Vec, mappedList, pinned, reversePart, vecOf } from "../../../../../rust/vec.ts";
import { latin1, letters, subarray, u64, wrapU64 } from "dough";
import { editDistance } from "../../../../bun-core/string/immutable.ts";
import { sortSliceByKey, sortSliceUnstableByKey } from "../../../../collections/index-sort.ts";
import { charNe, optionUsizeCmp, u32Cmp } from "../../../../common/answers.ts";
import { OfBytes4, OfU32AndNameName } from "../../../../common/manuals.ts";
import { Class, ExportSpec, type Func, KeyKindTag, Member as AstDeclMember, type Module, ModuleNameKind } from "../../../ast/decl.ts";
import { ExprKindTag as ExprExprKindTag } from "../../../ast/expr.ts";
import { body, hasRareSyntax, slice } from "../../../ast/index.ts";
import { type Name, OfNameName } from "../../../ast/name.ts";
import { nodeParent } from "../../../ast/node.ts";
import { type PatKind, PatKindTag } from "../../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../../ast/stmt.ts";
import { NodeKind } from "../../../ast/walk.ts";
import { SourceType } from "../../../language.ts";
import { Stage, SyntaxError } from "../index.ts";
import type { File } from "../../../runner.ts";
import {
  DECLARATION_KINDS_FUNCTION_NAME,
  DECLARATION_KINDS_IMPORT_BINDING,
  DECLARATION_KINDS_PARAMETER,
  DECLARATION_KINDS_TS_MODULE_NAME,
  DECLARATION_KINDS_TYPE,
  DECLARATION_KINDS_VARIABLE,
  type Declaration,
  DeclarationTag,
  Scope,
  ScopeKind,
  SemanticSymbol,
  declarationIsCatchParameter,
  declarationNameSpan,
  declarationNode as lintSemanticDeclarationNode,
  hasHoistedBlockDeclarations,
  newDeclaration,
  nodeDeclaredSymbols,
  scopeAt,
  scopeTree,
  topLevelScope,
  variables as semanticVariables,
} from "../../../semantic/index.ts";
import { hashbrownTableOrder, tableOfOxcHash } from "../../../semantic/table-of-oxc.ts";
import { Variables } from "../../../semantic/variables.ts";
import { Span } from "../../../span.ts";
import { skipTrivia } from "../../../tokens/index.ts";
import { isStrictMode, sourceType } from "../../../utils/oxlint.ts";
import { type Cow, CowKind } from "../../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../../model/core/util.ts";
import "../../../../model/rustc-hash.ts";
import { HashMap } from "../../../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../../sema/bind/index.ts";
import {
  ExprKindTag as HirExprKindTag,
  FLAGS_CONST,
  FLAGS_LITERAL_NAME,
  FLAGS_STATIC,
  FnKind,
  type ImportSpec,
  MAY_REDECLARE,
  type Member as SemaHirMember,
  MemberKind,
  ODD_EXPORT,
  PropKeyKind,
  VarKind,
} from "../../../../sema/hir.ts";

const FLAG_FUNCTION_SCOPED: u32 = 1 << 0;

const FLAG_BLOCK_SCOPED: u32 = 1 << 1;

const FLAG_CLASS: u32 = 1 << 2;

const FLAG_FUNCTION: u32 = 1 << 3;

const FLAG_IMPORT: u32 = 1 << 4;

const TYPE_IMPORT: u32 = 1 << 5;

const FLAG_TYPE_ALIAS: u32 = 1 << 6;

const FLAG_INTERFACE: u32 = 1 << 7;

const FLAG_REGULAR_ENUM: u32 = 1 << 8;

const FLAG_CONST_ENUM: u32 = 1 << 9;

const FLAG_ENUM_MEMBER: u32 = 1 << 10;

const FLAG_TYPE_PARAMETER: u32 = 1 << 11;

const NAMESPACE_MODULE: u32 = 1 << 12;

const FLAG_VALUE_MODULE: u32 = 1 << 13;

const ASYNC_OR_GENERATOR: u32 = 1 << 14;

const ENUM: u32 = FLAG_REGULAR_ENUM | FLAG_CONST_ENUM;

const VARIABLE: u32 = FLAG_FUNCTION_SCOPED | FLAG_BLOCK_SCOPED;

const VALUE: u32 = VARIABLE | FLAG_CLASS | FLAG_FUNCTION | ENUM | FLAG_ENUM_MEMBER | FLAG_VALUE_MODULE;

const TYPE: u32 = FLAG_CLASS | FLAG_INTERFACE | ENUM | FLAG_ENUM_MEMBER | FLAG_TYPE_PARAMETER | FLAG_TYPE_ALIAS;

const EXCLUDES_FUNCTION_SCOPED: u32 = VALUE & ~(FLAG_FUNCTION_SCOPED | FLAG_FUNCTION);

const EXCLUDES_BLOCK_SCOPED: u32 = VALUE;

const EXCLUDES_FUNCTION: u32 = VALUE & ~(FLAG_FUNCTION | FLAG_VALUE_MODULE | FLAG_CLASS);

const EXCLUDES_CLASS: u32 = (VALUE | TYPE) & ~(FLAG_VALUE_MODULE | FLAG_FUNCTION | FLAG_INTERFACE);

const EXCLUDES_IMPORT: u32 = FLAG_IMPORT | TYPE_IMPORT;

const EXCLUDES_TYPE_ALIAS: u32 = TYPE;

const EXCLUDES_INTERFACE: u32 = TYPE & ~(FLAG_INTERFACE | FLAG_CLASS);

const EXCLUDES_TYPE_PARAMETER: u32 = TYPE & ~FLAG_TYPE_PARAMETER;

const EXCLUDES_CONST_ENUM: u32 = (TYPE | VALUE) & ~FLAG_CONST_ENUM;

const EXCLUDES_REGULAR_ENUM: u32 = (VALUE | TYPE) & ~(FLAG_REGULAR_ENUM | FLAG_VALUE_MODULE);

const EXCLUDES_ENUM_MEMBER: u32 = FLAG_ENUM_MEMBER;

const EXCLUDES_VALUE_MODULE: u32 = VALUE & ~(FLAG_FUNCTION | FLAG_CLASS | FLAG_REGULAR_ENUM | FLAG_VALUE_MODULE);

/** One declaration of a symbol: its own flags and the span of its name. */
class Declared implements Value {
  constructor(
    readonly flags: u32,
    readonly span: Span,
  ) {}

  withFlags(value: u32): Declared {
    "use inline";
    return new Declared(value, this.span);
  }
}

class Bound implements Value {
  constructor(
    /** The combined flags of all its declarations, and the name span of the first. */
    public all: Declared,
    /** `Scoping.symbol_redeclarations`: empty, or every declaration. */
    readonly declarations: Inline<Pinned<Vec<Declared>>>,
  ) {}

  moved(): Bound {
    return new Bound(this.all, this.declarations.moved());
  }

  become(this: Pinned<Bound>, other: Bound): void {
    this.all = other.all;
    this.declarations.become(other.declarations);
  }
}

class Binder implements Value {
  constructor(
    readonly file: File,
    readonly isTypescript: boolean,
    readonly isModule: boolean,
    /**
     * Even in TypeScript, report an import that isn't `import type` and clashes with a variable, a function or a
     * class. oxc leaves that to the type checker, which can tell whether the import is a type.
     */
    readonly importsAreValues: boolean,
    /** The file's top-level scope. */
    readonly top: u32,
    readonly symbols: Inline<Pinned<Records<Bound>>>,
    readonly bindings: Inline<Pinned<HashMap<[u32, Name], usize, typeof OfU32AndNameName>>>,
    /** `SemanticBuilder::hoisting_variables`: the scopes each `var` was hoisted through on its way to the function. */
    readonly hoisting: Inline<Pinned<HashMap<[u32, Name], usize, typeof OfU32AndNameName>>>,
    readonly errors: Inline<Pinned<Records<SyntaxError>>>,
  ) {}

  /** `noticed` is how far oxc has read when it reports the error, if that isn't `second`. */
  report(this: Pinned<Binder>, name: Name, first: Span, second: Span, noticed: u32 | null): void {
    "use inline";
    const error = pinned(SyntaxError.redeclared("Identifier", name.bytes(), first, second));
    this.errors.push(noticed !== null ? error.noticedAt(noticed) : error);
  }

  id(this: Pinned<Binder>, scope: Scope): u32 {
    return idOf(scope, this.top);
  }

  /** `SemanticBuilder::check_redeclaration` */
  check(this: Pinned<Binder>, key: [u32, Name], span: Span, excludes: u32): usize | null {
    const x = this.bindings.lookUp(key);
    const symbol2: usize | null = x !== undefined ? x : this.hoisting.get(key);
    if (symbol2 === null) return null;
    const all = this.symbols.room[symbol2].all;
    if ((all.flags & excludes) !== 0) this.report(key[1], all.span, span, null);
    return symbol2;
  }

  /** `Scoping.add_symbol_redeclaration` */
  addDeclaration(this: Pinned<Binder>, symbol: usize, declared: Declared): void {
    "use inline";
    const symbol2 = this.symbols.room[symbol];
    if (symbol2.declarations.length === 0) symbol2.declarations.push(symbol2.all);
    symbol2.declarations.push(declared);
  }

  create(this: Pinned<Binder>, key: [u32, Name], declared: Declared): usize {
    "use inline";
    this.symbols.push(new Bound(declared, new Vec<Declared>(64)));
    this.bindings.insert(key, this.symbols.length - 1);
    return this.symbols.length - 1;
  }

  /** `SemanticBuilder::declare_symbol_on_scope` */
  declare(this: Pinned<Binder>, key: [u32, Name], declared: Declared, excludes: u32): usize {
    const symbol = this.check(key, declared.span, excludes);
    if (symbol === null) return this.create(key, declared);
    this.addDeclaration(symbol, declared);
    this.symbols.room[symbol].all = this.symbols.room[symbol].all.withFlags((this.symbols.room[symbol].all.flags | declared.flags) >>> 0);
    return symbol;
  }

  /** The scopes from `scope` up to and including the one that holds its `var`s. */
  upToFunction(this: Pinned<Binder>, scope: Scope): Vec<u32> {
    const ids = pinned(new Vec<u32>(64));
    const iterator = pinned(scope.chain());
    for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
      const id = this.id(it);
      if (!(ids.length > 0 && ids.room[ids.length - 1] === id)) ids.push(id);
      if (isVarScope(it)) break;
    }
    return ids.moved();
  }

  /** `VariableDeclarator.bind` for a name declared with `var` in `scope`. */
  declareVar(this: Pinned<Binder>, scope: Scope, name: Name, span: Span): usize {
    const declared = new Declared(FLAG_FUNCTION_SCOPED, span);
    const ids = pinned(this.upToFunction(scope));
    const x: [u32, Lasting<u32[]>] = ids.length > 0 ? [ids.room[ids.length - 1], subarray(ids.room, 0, ids.length - 1)] : [this.top, []];
    const [target, passed] = x;
    let found: usize | null = null;
    for (const id of passed) {
      const symbol = this.check([id, name], span, EXCLUDES_FUNCTION_SCOPED);
      if (symbol !== null) {
        this.addDeclaration(symbol, declared);
        if (!this.bindings.has([target, name])) {
          const x = this.bindings.find([id, name]);
          if (x !== null) this.bindings.rows.removeVec(x);
          this.bindings.insert([target, name], symbol);
        }
        found = symbol as usize | null;
        break;
      }
    }
    const symbol = found ?? this.declare([target, name], declared, EXCLUDES_FUNCTION_SCOPED);
    for (const id of passed) this.hoisting.insert([id, name], symbol);
    return symbol;
  }

  /** The second-to-last declaration. */
  previous(this: Pinned<Binder>, symbol: usize): Declared | null {
    const all = this.symbols.room[symbol].declarations.all();
    let found: Declared | null = null;
    let count = 0;
    for (let i = all.length - 1; i >= 0; i--) {
      if (!(count++ >= 1)) continue;
      found = all[i];
      break;
    }
    return found;
  }

  /** `check_variable_declarator_redeclaration`, for one name. `declarator` is the span of `a = 1` in `var a = 1`. */
  checkVar(this: Pinned<Binder>, scope: Scope, name: Name, symbol: usize, declarator: Span): void {
    const isTop = this.id(scope) === this.top;
    if ((isTop || scope.kind() === ScopeKind.Function) && !(this.isModule && isTop)) return;
    const previous = this.previous(symbol);
    if (previous !== null && (previous.flags & FLAG_FUNCTION) !== 0) this.report(name, previous.span, declarator, declarator.end);
  }

  /** `Function.bind` and `check_function_redeclaration`, for a declaration in `scope`. */
  declareFunction(this: Pinned<Binder>, scope: Scope, name: Name, span: Span, func: Func): void {
    const isPlain2 = !func.isAsync() && !func.isGenerator();
    const isStrict = isStrictMode(scope, this.file);
    let isBodyOfIf = !isStrict;
    if (isBodyOfIf) {
      const node = nodeParent(nodeParent({ kind: NodeKind.Func, value: func }));
      isBodyOfIf = node.kind === NodeKind.Stmt && node.value.kind().kind === StmtKindTag.If;
    }
    const declared = new Declared(isPlain2 ? FLAG_FUNCTION : FLAG_FUNCTION | ASYNC_OR_GENERATOR, span);
    const here = this.id(scope);
    const symbol = this.declare(
      [here, name],
      declared,
      (this.isTypescript as boolean)
        ? EXCLUDES_FUNCTION
        : !(this.isTypescript as boolean) && isBodyOfIf
          ? 0
          : EXCLUDES_FUNCTION & ~FLAG_FUNCTION_SCOPED,
    );
    if (this.isTypescript) return;
    // Annex B.3.2.1: in sloppy mode, a plain function in a block is also a variable of the enclosing function.
    if (isPlain2 && !isVarScope(scope) && !isStrict) {
      const list = pinned(this.upToFunction(scope));
      const target = list.length > 0 ? list.room[list.length - 1] : this.top;
      if (!this.bindings.has([target, name])) {
        const x = this.bindings.find([here, name]);
        const moved = x !== null ? this.bindings.rows.removeVec(x) : null;
        if (moved !== null) this.bindings.insert([target, name], moved);
        this.hoisting.insert([here, name], symbol);
      }
    }
    const previous = this.previous(symbol);
    if (!(previous !== null && !isBodyOfIf)) return;
    if ((previous.flags & FLAG_BLOCK_SCOPED) !== 0) return;
    const kind = scope.kind();
    const isLenientScope = kind === ScopeKind.Function || kind === ScopeKind.ClassStaticBlock || (!this.isModule && here === this.top);
    if ((previous.flags & (FLAG_FUNCTION_SCOPED | FLAG_FUNCTION)) !== 0 && isLenientScope) return;
    let culprit = previous;
    if (!isStrict && isPlain2 && (previous.flags & FLAG_FUNCTION) !== 0) {
      // Annex B.3.3 allows plain functions to share a name in a block.
      const before = this.symbols.room[symbol].declarations;
      const to = before.length - 1;
      const before2: Lasting<Declared[]> = to <= before.length ? subarray(before.room, 0, to) : [];
      const it: Declared | null = before2.find(item => (item.flags & ASYNC_OR_GENERATOR) !== 0) ?? null;
      if (it !== null) culprit = it;
      else return;
    }
    this.report(name, culprit.span, span, func.span().end);
  }

  withBind(this: Pinned<Binder>, declaration: Declaration, declaredIn: Scope, name: Name, span: Span): void {
    const here = this.id(declaredIn);
    let flags: u32;
    let excludes: u32;
    switch (declaration.kind) {
      case DeclarationTag.Var: {
        const pat = declaration.value;
        if (declarationIsCatchParameter(declaration)) {
          // `declare_shadow_symbol`
          if (pat.parent().kind === NodeKind.VarDecl) {
            const flags = FLAG_FUNCTION_SCOPED;
            this.create([here, name], new Declared(flags, span));
            return;
          }
          flags = FLAG_BLOCK_SCOPED;
          excludes = EXCLUDES_BLOCK_SCOPED;
          break;
        }
        const declarationPat = declaration.value;
        const declarationNode = lintSemanticDeclarationNode(declaration);
        if (!(declarationNode !== null && declarationNode.kind === NodeKind.VarDecl)) return;
        const declarator = declarationNode.value;
        if (declarator.varKind() !== VarKind.Var) {
          flags = FLAG_BLOCK_SCOPED;
          excludes = EXCLUDES_BLOCK_SCOPED;
        } else {
          const scope = scopeAt(this.file, declarationPat.span().start);
          const symbol = this.declareVar(scope, name, span);
          if (!this.isTypescript) this.checkVar(scope, name, symbol, declarator.span());
          // `duplicateParameters` handles two parameters with the same name.
          return;
        }
        break;
      }
      case DeclarationTag.Param:
        if (name.is("this")) return;
        flags = FLAG_FUNCTION_SCOPED;
        excludes = EXCLUDES_FUNCTION_SCOPED;
        break;
      case DeclarationTag.Fn: {
        const func = declaration.value;
        if (func.kind() !== FnKind.Decl) return;
        const declarationFunc = declaration.value;
        const scope = scopeAt(this.file, span.start);
        this.declareFunction(scope, name, span, declarationFunc);
        // A declaration with the same name as a function expression shadows it.
        return;
      }
      case DeclarationTag.Class: {
        const class_ = declaration.value;
        const declared = new Declared(FLAG_CLASS, span);
        const symbol = this.declare([here, name], declared, EXCLUDES_CLASS);
        // `check_class_redeclaration`
        if (!this.isTypescript) {
          const previous = this.previous(symbol);
          if (previous !== null && (previous.flags & FLAG_FUNCTION) !== 0) this.report(name, previous.span, span, class_.span().end);
        }
        return;
      }
      case DeclarationTag.Interface:
        flags = FLAG_INTERFACE;
        excludes = EXCLUDES_INTERFACE;
        break;
      case DeclarationTag.TypeAlias:
        flags = FLAG_TYPE_ALIAS;
        excludes = EXCLUDES_TYPE_ALIAS;
        break;
      case DeclarationTag.Enum:
        if ((declaration.value.flags() & FLAGS_CONST) !== 0) {
          flags = FLAG_CONST_ENUM;
          excludes = EXCLUDES_CONST_ENUM;
          break;
        }
        flags = FLAG_REGULAR_ENUM;
        excludes = EXCLUDES_REGULAR_ENUM;
        break;
      case DeclarationTag.EnumMember:
        flags = FLAG_ENUM_MEMBER;
        excludes = EXCLUDES_ENUM_MEMBER;
        break;
      case DeclarationTag.Module:
        if (declaration.value.getName().kind !== ModuleNameKind.Ident) return;
        if (isInstantiated(declaration.value)) {
          flags = FLAG_VALUE_MODULE;
          excludes = EXCLUDES_VALUE_MODULE;
          break;
        }
        flags = NAMESPACE_MODULE;
        excludes = 0;
        break;
      case DeclarationTag.TypeParam:
        flags = FLAG_TYPE_PARAMETER;
        excludes = EXCLUDES_TYPE_PARAMETER;
        break;
      case DeclarationTag.ImportDefault:
        flags = importFlag(declaration.value.isTypeOnly());
        excludes = EXCLUDES_IMPORT;
        break;
      case DeclarationTag.ImportNamespace:
        flags = importFlag(declaration.value.isTypeOnly());
        excludes = EXCLUDES_IMPORT;
        break;
      case DeclarationTag.ImportSpec: {
        const it = declaration.value;
        flags = importFlag(it.isTypeOnly() || it.import().isTypeOnly());
        excludes = EXCLUDES_IMPORT;
        break;
      }
      case DeclarationTag.ImportEquals:
        flags = FLAG_IMPORT;
        excludes = EXCLUDES_IMPORT;
        break;
      case DeclarationTag.Other:
        return;
    }
    this.declare([here, name], new Declared(flags, span), excludes);
  }

  /** `check_import_value_redeclarations`, which oxc runs after it has finished the file. */
  checkImports(this: Pinned<Binder>): void {
    if (!this.importsAreValues && (this.isTypescript || !this.isModule)) return;
    const top = this.top;
    const iterator = pinned(this.bindings.iter<usize, usize>());
    const clashing = pinned(new Vec<[Name, Span, Span]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const key = next[0];
      if (key[0] !== top) continue;
      const f = ([key, symbol]: [[u32, Name], usize]): [Name, Span, Span] | null => {
        const symbol2 = this.symbols.room[symbol];
        const values = VARIABLE | FLAG_CLASS | FLAG_FUNCTION;
        const isBoth = (symbol2.all.flags & FLAG_IMPORT) !== 0 && (symbol2.all.flags & values) !== 0;
        if (symbol2.declarations.length === 0) return null;
        if (symbol2.declarations.length === 0) return null;
        const first = symbol2.declarations.room[0];
        const last = symbol2.declarations.room[symbol2.declarations.length - 1];
        return isBoth ? [key[1], first.span, last.span] : null;
      };
      const name = f(next);
      if (name === null) continue;
      clashing.push(name);
    }
    if (clashing.length > 1) {
      const order = pinned(topLevelNamesInOxcOrder(this.file));
      sortSliceUnstableByKey<[Name, Span, Span], usize | null>(
        clashing.all(),
        it => {
          const names = order.all();
          return positionFrom(0, names.length, i => names[i].eq2(it[0]));
        },
        optionUsizeCmp,
      );
    }
    const names = clashing.all();
    for (const [name, first, last] of names) this.report(name, first, last, 0xffffffff);
  }
}

/** oxc has one scope where we have two: for the file, and for a `catch` clause and its block. */
function idOf(scope: Scope, top: u32): u32 {
  const kind = scope.kind();
  if (kind === ScopeKind.Global || kind === ScopeKind.Module) return top;
  if (kind === ScopeKind.Catch) {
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
    return (found ?? scope).id;
  }
  return scope.id;
}

/** `ScopeFlags::isVar` */
function isVarScope(scope: Scope): boolean {
  switch (scope.kind()) {
    case ScopeKind.Global:
    case ScopeKind.Module:
    case ScopeKind.Function:
    case ScopeKind.ClassStaticBlock:
    case ScopeKind.TsModule:
      return true;
    default:
      return false;
  }
}

/** `get_module_instance_state(..).isInstantiated()`: true if the namespace contains more than types. */
function isInstantiated(module: Module): boolean {
  if (!module.hasBody() || !isSafeToRecurse(init())) return true;
  const body = module.body();
  let found: boolean = false;
  for (const it of body.each(Stmt)) {
    const kind = it.kind();
    let holds: boolean;
    if (kind.kind === StmtKindTag.ExportNamed && !kind.value.hasFrom()) {
      const export_ = kind.value;
      // Each exported name is looked up among the namespace's own statements.
      let holds2: boolean = false;
      for (const item of export_.items().each(ExportSpec)) {
        const stmt = body.find(Stmt, it => {
          const name = item.local().name;
          const symbols = pinned(nodeDeclaredSymbols({ kind: NodeKind.Stmt, value: it }));
          return symbols.all().some(x => x.getName().eq2(name));
        });
        let holds: boolean;
        if (stmt !== null) {
          const kind = stmt.kind();
          switch (kind.kind) {
            case StmtKindTag.Interface:
            case StmtKindTag.TypeAlias:
              holds = false;
              break;
            case StmtKindTag.ImportEquals:
              holds = stmt.isExported();
              break;
            case StmtKindTag.Module: {
              const inner = kind.value;
              holds = isInstantiated(inner);
              break;
            }
            default:
              holds = true;
          }
        } else {
          holds = true;
        }
        if (holds) {
          holds2 = true;
          break;
        }
      }
      holds = holds2;
    } else {
      const kind = it.kind();
      switch (kind.kind) {
        case StmtKindTag.Interface:
        case StmtKindTag.TypeAlias:
          holds = false;
          break;
        case StmtKindTag.ImportEquals:
          holds = it.isExported();
          break;
        case StmtKindTag.Module: {
          const inner = kind.value;
          holds = isInstantiated(inner);
          break;
        }
        default:
          holds = true;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** A module's top-level names, in the order oxc iterates over them. */
function topLevelNamesInOxcOrder(file: File): Vec<Name> {
  const self = topLevelScope(file);
  const file2 = self.file;
  const [from, end]: [usize, usize] = semanticVariables(file2).rangeOfScope(self.id);
  const declared = pinned(new Vec<Name>());
  declared.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) declared.push(SemanticSymbol.at(file2, i >>> 0).getName());
  const hashes = mappedList<Name, u32>(declared.all(), item => tableOfOxcHash(item.bytes()));
  const order = pinned(hashbrownTableOrder(hashes.all(), 0));
  const all = order.all();
  const vec = pinned(new Vec<Name>());
  for (const item of all) {
    if (item >= declared.length) continue;
    vec.push(declared.room[item]);
  }
  return vec.moved();
}

function importFlag(isTypeOnly: boolean): u32 {
  "use inline";
  if (isTypeOnly) return TYPE_IMPORT;
  return FLAG_IMPORT;
}

/**
 * True if `symbol`'s declarations (it has several) can clash. Filters out the harmless cases that many files have:
 * overloads, merged namespaces, a type and a value with the same name, a `var` that's declared again or shares a
 * parameter's name.
 */
function mayClash(symbol: SemanticSymbol, isTypescript: boolean): boolean {
  const kinds = symbol.declarationKinds();
  if (isTypescript) {
    const notTypes =
      DECLARATION_KINDS_VARIABLE | DECLARATION_KINDS_PARAMETER | DECLARATION_KINDS_FUNCTION_NAME | DECLARATION_KINDS_IMPORT_BINDING;
    if (kinds === DECLARATION_KINDS_FUNCTION_NAME || kinds === DECLARATION_KINDS_TS_MODULE_NAME) return false;
    const holds =
      symbol.declarationCount() === 2 &&
      (kinds & DECLARATION_KINDS_TYPE) !== 0 &&
      kinds !== DECLARATION_KINDS_TYPE &&
      holdsFor(kinds & (~DECLARATION_KINDS_TYPE & 0xffff), other => (notTypes & other) === other);
    if (holds) return false;
  }
  if (((DECLARATION_KINDS_VARIABLE | DECLARATION_KINDS_PARAMETER) & kinds) !== kinds) return true;
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
  const found = all.some(item => {
    const it = newDeclaration(file, item);
    const node2 = lintSemanticDeclarationNode(it);
    const holds =
      it.kind === DeclarationTag.Var && node2 !== null && node2.kind === NodeKind.VarDecl
        ? node2.value.varKind() !== VarKind.Var
        : it.kind === DeclarationTag.Param
          ? false
          : true;
    return holds;
  });
  return found;
}

/**
 * The names that may have more than one declaration in one of oxc's scopes. Names are bound independently, so no other
 * name has to be replayed.
 */
function candidates(file: File): HashSet<Name, typeof OfNameName> {
  const names = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  const isTypescript = !file.isJs;
  for (const item of semanticVariables(file).several.all()) {
    const item2 = SemanticSymbol.at(file, item);
    if (!mayClash(item2, isTypescript)) continue;
    const value = item2.getName();
    names.insert(value);
  }
  // A block's declaration can clash with a name hoisted through the block on its way up to the function: a `var`, or
  // in sloppy JavaScript a function.
  const functionsAreHoisted = file.isJs && sourceType(file) !== SourceType.Module;
  const hasHoistedNames = hasHoistedBlockDeclarations(file);
  if (!hasHoistedNames && !functionsAreHoisted && !file.hasStmts([StmtTag.Try])) return names.moved();
  const onlyCatchParams = !hasHoistedNames && !functionsAreHoisted;
  const scopes = scopeTree(file).scopes;
  const variables = semanticVariables(file);
  const scopeDatas = scopes.all();
  const count = scopeDatas.length;
  for (let i = 0; i < count; i++) {
    const it = scopeDatas[i];
    if (!(it.variableScope !== i && (!onlyCatchParams || it.kind === ScopeKind.Catch))) continue;
    const scope = Scope.new(file, i);
    const [from, end]: [usize, usize] = variables.rangeOfScope(i);
    for (let i2 = from; i2 < end; i2++) {
      if (!(i2 < variables.list.length && variables.sharesName(variables.list.room[i2]))) continue;
      const symbol = SemanticSymbol.at(file, i2 >>> 0);
      const name = symbol.getName();
      const holds =
        hasHoistedNames ||
        (functionsAreHoisted && holdsFor(symbol.declarationKinds(), kinds => (kinds & DECLARATION_KINDS_FUNCTION_NAME) !== 0));
      let holds2: boolean = holds && scope.variableScope().getName(name) !== null;
      if (!holds2) {
        let kind = scope.kind() === ScopeKind.Catch;
        if (kind) {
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
          kind = found !== null && found.getName(name) !== null;
        }
        holds2 = kind;
      }
      if (holds2) names.insert(name);
    }
  }
  return names.moved();
}

/** "Identifier `a` has already been declared" */
export function redeclarations(file: File): Records<SyntaxError> {
  "use inline";
  // If no rule needs every file's scopes, the parser tracks whether any name may be declared twice.
  if (file.language.parserTracksNames && !hasRareSyntax(file, MAY_REDECLARE)) return new Records<SyntaxError>();
  return replay(file, false);
}

/** Returns the number of redeclarations, regardless of the config. See `Binder.importsAreValues`. */
export function countOfRedeclarations(file: File): usize {
  return pinned(replay(file, true)).length;
}

function replay(file: File, importsAreValues: boolean): Records<SyntaxError> {
  const all = pinned(new Vec<[Span, Name, Declaration, Scope]>());
  const self = pinned(candidates(file));
  reversePart(self.all.room, 0, self.all.length);
  const iterator: Pinned<IntoIter<Name>> = new IntoIter<Name>(self.all.moved());
  while (iterator.reversed.length > 0) {
    const name = iterator.reversed.pop();
    const variables = semanticVariables(file);
    for (const symbol of variables.named(name.atom)) {
      if (!(symbol < variables.list.length && !Variables.isImplicit(variables.list.room[symbol]))) continue;
      const symbol2 = SemanticSymbol.at(file, symbol);
      const scope = symbol2.scope();
      const file2 = symbol2.file;
      const variable = symbol2.variable();
      const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file2).declarationsOf(variable) : [];
      for (const decl of decls) {
        const f = (it: Declaration): [Span, Name, Declaration, Scope] | null => {
          const span = declarationNameSpan(it);
          if (span === null) return null;
          return [span, name, it, scope];
        };
        const span = f(newDeclaration(file2, decl));
        if (span === null) continue;
        all.push(span);
      }
    }
  }
  if (all.length === 0) return new Records<SyntaxError>();
  sortSliceUnstableByKey<[Span, Name, Declaration, Scope], u32>(all.all(), it => it[0].start, u32Cmp);
  const binder = pinned(
    new Binder(
      file,
      /* isTypescript */ !file.isJs,
      sourceType(file) === SourceType.Module,
      importsAreValues,
      topLevelScope(file).id,
      /* symbols */ new Records<Bound>(),
      /* bindings */ HashMap.default2(OfU32AndNameName),
      /* hoisting */ HashMap.default2(OfU32AndNameName),
      /* errors */ new Records<SyntaxError>(),
    ),
  );
  const spans = all.all();
  for (const [span, name, declaration, scope] of spans) binder.withBind(declaration, scope, name, span);
  binder.checkImports();
  return binder.errors.moved();
}

/**
 * `check_duplicate_class_elements` for non-private names. Reports each member of `class` together with the previous
 * member of the same name.
 */
function repeatedMembers(class_: Class, errors: Pinned<Vec<[u32, Pinned<SyntaxError>]>>): void {
  const file = class_.file;
  const last = pinned(HashMap.default2<Bytes, [AstDeclMember, Span], typeof OfBytes4>(OfBytes4));
  for (const member of class_.members().each(AstDeclMember)) {
    const kind = member.kind();
    let isElement: boolean;
    switch (kind) {
      case MemberKind.Property:
        isElement = true;
        break;
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter:
        // oxc treats a member without a body as type-only.
        isElement = member.func()?.hasBody() === true;
        break;
      case MemberKind.Constructor:
        // `static constructor() {}` is a method.
        isElement = (member.flags() & FLAGS_STATIC) !== 0 && member.func()?.hasBody() === true;
        break;
      default:
        isElement = false;
    }
    const f = (it: AstDeclMember): [Bytes, Span] | null => {
      // `PropertyKey.name`, and the key's span without brackets.
      const key = it.key();
      if (key === null) {
        const keyword = it.constructorKeyword();
        if (keyword === null) return null;
        return [keyword.bytes(), keyword.span()];
      }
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
        case KeyKindTag.ComputedString:
          name = kind.value.bytes();
          break;
        case KeyKindTag.ComputedNumber:
          name = kind.value.bytes();
          break;
        case KeyKindTag.Computed: {
          const e = kind.value;
          if (!e.isParenthesized()) {
            const kind = e.kind();
            switch (kind.kind) {
              case ExprExprKindTag.Null:
                name = letters("null");
                break;
              case ExprExprKindTag.BigInt: {
                const it = kind.value;
                name = stripSuffix(it.bytes(), "n") ?? it.bytes();
                break;
              }
              case ExprExprKindTag.Regex:
                name = e.text();
                break;
              default:
                return null;
            }
            break;
          }
          return null;
        }
        default:
          return null;
      }
      return [name, key.innerSpan(file)];
    };
    const memberF = f(member);
    if (!(memberF !== null && isElement)) continue;
    const [name, second] = memberF;
    const insert = last.insert(name, [member, second]);
    if (insert === null) continue;
    const [before, first] = insert;
    const beforeKind = before.kind();
    const holds =
      (beforeKind === MemberKind.Getter || beforeKind === MemberKind.Setter) &&
      holdsFor(member.kind(), kind => kind === MemberKind.Getter || kind === MemberKind.Setter);
    const isPair = holds && before.kind() !== member.kind();
    if (!isPair && ((before.flags() & FLAGS_STATIC) !== 0) === ((member.flags() & FLAGS_STATIC) !== 0)) {
      const error = pinned(SyntaxError.redeclared("Identifier", slice(file, first), first, second));
      errors.push([class_.span().start, error.noticedAt(0xffffffff)]);
    }
  }
}

/** Two class members with the same name, in TypeScript. oxc checks this class by class after it has finished the file. */
export function classMembers(file: File): Records<SyntaxError> {
  const hir = file.hir;
  const errors = pinned(new Vec<[u32, Pinned<SyntaxError>]>());
  if (file.isJs) return new Records<SyntaxError>();
  for (let i = 0; i < hir.classes.length; i++) {
    const raw = hir.classes[i];
    // A 256-bit filter keyed by the low bits of each name's atom. Two members that hit the same bit may have the
    // same name, or be a getter and its setter.
    let seen: [u64, u64, u64, u64] = [0n, 0n, 0n, 0n];
    let mayRepeat: boolean = false;
    const [from, to]: [usize, usize] = raw.members.range();
    const all: Lasting<SemaHirMember[]> = from <= to && to <= hir.members.length ? subarray(hir.members, from, to) : [];
    for (const it of all) {
      const key = it.key;
      switch (key.kind) {
        case PropKeyKind.Name: {
          const name = key.value;
          const word = (name >>> 6) & 3;
          const bit = wrapU64(1n << u64(name & 63));
          mayRepeat ||= (at4(seen, word) & bit) !== 0n;
          seen = with4(seen, word, at4(seen, word) | bit);
          break;
        }
        case PropKeyKind.None:
          // `1n`, which has the same name as `1`.
          mayRepeat ||= (it.flags & FLAGS_LITERAL_NAME) !== 0;
          break;
        case PropKeyKind.Computed: {
          const e = key.value;
          // `[null]`, `[1n]` and `[/a/]` are names to oxc.
          const exprKind = e < hir.exprs.length ? hir.exprs[e].kind : null;
          mayRepeat ||=
            exprKind !== null &&
            (exprKind.kind === HirExprKindTag.Null || exprKind.kind === HirExprKindTag.BigInt || exprKind.kind === HirExprKindTag.Regex);
          break;
        }
        case PropKeyKind.Private:
          break;
      }
    }
    const class_ = Class.fromRaw(file, i >>> 0);
    if (mayRepeat && class_.isInTree()) repeatedMembers(class_, errors);
  }
  sortSliceByKey<[u32, Pinned<SyntaxError>], u32>(errors.all(), it => it[0], u32Cmp);
  const all = errors.all();
  const records = pinned(new Records<SyntaxError>());
  records.reserve(all.length);
  for (const item of all) records.push(item[1]);
  return records.moved();
}

export const THRESHOLD: usize = 2;

/** oxc's errors for the exports of a JavaScript module. */
export function exports(file: File): Records<SyntaxError> {
  "use inline";
  if (!hasRareSyntax(file, ODD_EXPORT)) return new Records<SyntaxError>();
  const errors = pinned(undeclaredExports(file));
  errors.add(duplicateExports(file).all());
  return errors.moved();
}

/** `export { a }` where nothing declares `a`. The semantic pass reports this. */
function undeclaredExports(file: File): Records<SyntaxError> {
  const errors = pinned(new Records<SyntaxError>());
  if (!file.isJs || sourceType(file) !== SourceType.Module) return errors.moved();
  const top = topLevelScope(file);
  let namesInOrder: Pinned<Vec<Name>> | null = null;
  for (const it of body(file).each(Stmt)) {
    const kind = it.kind();
    if (kind.kind !== StmtKindTag.ExportNamed) continue;
    const list = kind.value;
    for (const item of list.items().each(ExportSpec)) {
      const local = item.local();
      if (list.hasFrom() || local.isString() || top.getName(local.name) !== null) continue;
      const name = local.bytes();
      const message = pinned(Buf.ofText(`Export '${asUtf8(name)}' is not defined`));
      if (namesInOrder === null) namesInOrder = topLevelNamesInOxcOrder(file);
      const all = namesInOrder.all();
      const needle = local.bytes();
      const needleCharacters = pinned(vecOf(chars(latin1(needle))));
      let best: [Bytes, usize] | null = null;
      for (const item of all) {
        const candidate = item.bytes();
        if (absDiff(candidate.length, needle.length) > THRESHOLD) continue;
        const list = pinned(vecOf(vecOf(chars(latin1(candidate))).all()));
        const distance = editDistance(list.all(), needleCharacters.all(), charNe);
        if (distance <= THRESHOLD) {
          if (best === null || distance < best[1]) best = [candidate, distance];
        }
      }
      const help: Cow<string, string> =
        best !== null ? { kind: CowKind.Owned, value: `Did you mean '${asUtf8(best[0])}'?` } : { kind: CowKind.Borrowed, value: "" };
      const error = pinned(SyntaxError.oxcErrorBuf(local.span(), message).help(help));
      errors.push(error.noticedAt(0xffffffff));
    }
  }
  return errors.moved();
}

/**
 * A name that a JavaScript module exports twice, and a second `default`. oxc's parser reports these at the end of the
 * file, even if it gave up on the file. This doesn't use the scopes, and the tree may have holes.
 */
export function duplicateExports(file: File): Records<SyntaxError> {
  const errors = pinned(new Records<SyntaxError>());
  if (!file.isJs || sourceType(file) !== SourceType.Module) return errors.moved();
  const hir = file.hir;
  // `ModuleRecord.exportedBindings`, and for each repeated name the span that a later export overwrote.
  const last = pinned(HashMap.default2<Bytes, Span, typeof OfBytes4>(OfBytes4));
  const replaced = pinned(new Vec<[Bytes, Span]>());
  // The `default` exports of the module's own bindings, and the ones it re-exports from other modules.
  const ownDefaults = pinned(new Vec<Span>());
  const otherDefaults = pinned(new Vec<Span>());
  for (const it of body(file).each(Stmt)) {
    const kind = it.kind();
    switch (kind.kind) {
      case StmtKindTag.ExportDefault: {
        const export_ = it.span().start;
        const start = skipTrivia(file.hir.text, (export_ + ("export".length >>> 0)) >>> 0);
        ownDefaults.push(Span.new(start, (start + ("default".length >>> 0)) >>> 0));
        continue;
      }
      case StmtKindTag.ExportStar:
        if (kind.alias !== null) {
          const alias = kind.alias;
          const name = alias.bytes();
          const span = alias.span();
          const before = last.insert(name, span);
          if (before !== null) replaced.push([name, before]);
          if (isText(alias.bytes(), "default")) otherDefaults.push(alias.span());
          continue;
        }
        break;
      case StmtKindTag.ExportNamed: {
        const list = kind.value;
        for (const item of list.items().each(ExportSpec)) {
          const local = item.local();
          const exported = item.exported();
          const name = exported.bytes();
          const span = exported.span();
          const before = last.insert(name, span);
          if (before !== null) replaced.push([name, before]);
          if (isText(exported.bytes(), "default")) {
            let hasFrom: boolean = list.hasFrom();
            if (!hasFrom) {
              const name = local.name;
              hasFrom = hir.imports.some(x => {
                // True if a default or named import binds `name`.
                const [from, to]: [usize, usize] = x.named.range();
                const named: Lasting<ImportSpec[]> = from <= to && to <= hir.importSpecs.length ? subarray(hir.importSpecs, from, to) : [];
                return x.default_ === name.atom || named.some(x => x.local === name.atom);
              });
            }
            if (hasFrom) otherDefaults.push(exported.span());
            else ownDefaults.push(exported.span());
          }
        }
        continue;
      }
    }
    if (!it.isExported()) continue;
    if (it.isDefaultExport()) {
      const exportSpan: Span | null = it.exportSpan();
      if (exportSpan !== null) {
        const start = skipTrivia(file.hir.text, (exportSpan.start + ("export".length >>> 0)) >>> 0);
        const span: Span | null = Span.new(start, (start + ("default".length >>> 0)) >>> 0);
        if (span !== null) ownDefaults.push(span);
      }
      continue;
    }
    switch (kind.kind) {
      case StmtKindTag.Var:
        for (const declaration of kind.value.each(VarDecl)) {
          declaration.pat().forEachBinding(it => {
            const kind: PatKind = it.kind();
            if (kind.kind === PatKindTag.Ident) {
              const name = kind.value;
              const name2 = name.bytes();
              const span = it.span();
              const before: Span | null = last.insert(name2, span);
              if (before !== null) replaced.push([name2, before]);
              return;
            }
          });
        }
        continue;
      case StmtKindTag.Fn: {
        const func = kind.value;
        const name = func.getName();
        if (name !== null) {
          const name2 = name.bytes();
          const span = name.span();
          const before = last.insert(name2, span);
          if (before !== null) replaced.push([name2, before]);
        }
        continue;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        const name = class_.getName();
        if (name !== null) {
          const name2 = name.bytes();
          const span = name.span();
          const before = last.insert(name2, span);
          if (before !== null) replaced.push([name2, before]);
        }
        continue;
      }
    }
  }
  const all = replaced.all();
  for (const [name, before] of all) {
    const after = last.lookUp(name);
    if (after === undefined) continue;
    const message = pinned(Buf.ofText(`Duplicated export '${asUtf8(name)}'`));
    const error = pinned(
      SyntaxError.oxcErrorBuf(before, message)
        .labelText({ kind: CowKind.Borrowed, value: "Export has already been declared here" })
        .and(after, { kind: CowKind.Borrowed, value: "It cannot be redeclared here" }),
    );
    errors.push(error.stage(Stage.Parser).noticedAt(0xffffffff));
  }
  ownDefaults.add(otherDefaults.all());
  otherDefaults.length = 0;
  if (ownDefaults.length >= 1) {
    const first = ownDefaults.room[0];
    const others = subarray(ownDefaults.room, 1, ownDefaults.length);
    if (others.length !== 0) {
      const message = pinned(Buf.ofText("A module cannot have multiple default exports."));
      let error: Pinned<SyntaxError> = SyntaxError.oxcErrorBuf(first, message).code(2528);
      for (const other of others) error = error.and(other, { kind: CowKind.Borrowed, value: "" });
      errors.push(error.stage(Stage.Parser).noticedAt(0xffffffff));
    }
  }
  return errors.moved();
}
