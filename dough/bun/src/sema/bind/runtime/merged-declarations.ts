"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { Vec, filled, partitionPoint, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { subarray, u64 } from "dough";
import { COMMONJS_VARIABLES } from "../../../ahead.ts";
import { u32Cmp } from "../../../common/answers.ts";
import "../../../model/rustc-hash.ts";
import type { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { HashSet } from "../../../model/std/collections/hash/set.ts";
import { KNOWN_arguments, KNOWN_default, type SemaAtom, atomIsNone, atomIsSome, export_equals } from "../../atom.ts";
import {
  type BoundInGrowable,
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  type GrowingDecls,
  GrowingDeclsKind,
  type OfSymbolId,
  SCOPE_ID_NONE,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_PARAMETER,
  SYM_FLAGS_VALUE,
  type ScopeId,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  equalsDecl,
  equalsScopeKind,
  growingDeclsPush,
  scopeIdIsNone,
  scopeIdIsSome,
  scopeIdSome,
  symbolIdCmp,
  symbolIdIsNone,
  symbolIdIsSome,
  symbolIdSome,
} from "../index.ts";
import {
  AnnexBFunction,
  BindingKind,
  type CodeUnit,
  CodeUnitKind,
  type CommonJsVariable,
  EarlyRedeclaration,
  FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS,
  FUNCTION_FLAGS_HAS_REST_PATTERN_OR_DEFAULT,
  ParameterVarCopy,
  bindingKindCmp,
  commonJsVariableName,
  hasSimpleParameterList,
} from "../runtime.ts";
import { declarationBindingKind, recordBindingKind, recordDeclaredBindingKinds, variableBindingKind } from "./binding-kinds.ts";
import { hasBit, insertBit } from "./bits.ts";
import { isBlockFunctionDeclaration } from "./block-functions.ts";
import {
  DeclarationKind,
  DeclarationKindsDeclaration,
  FunctionPosition,
  createsBinding,
  declarationKind,
  declarationKindBindsInTableScope,
  declarationSymbol,
  functionPosition,
  hasParameterExpressions,
  isBlockLevel,
  needsUniqueParameters,
  patternScope,
} from "./declaration-kinds.ts";
import {
  type RuntimeScopes,
  type StatementEntry,
  StatementEntryKind,
  appendSymbol,
  findImportEqualsSymbols,
  hasLocalValue as declarationsHasLocalValue,
  isVarScope,
  scopeBoundary,
} from "./declarations.ts";
import { findDuplicateNames } from "./duplicate-names.ts";
import { isBlockBinding } from "./namespace-exports.ts";
import {
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FnBodyKind,
  type FnId,
  ModifierKindTag,
  ModuleNameKind,
  type PatId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  caseIdFrom,
  fileInIdAt,
  fileInIsInKnownEvaluation,
  importSpecIdFrom,
  modifierIdFrom,
  paramIdSome,
  varDeclIdIsNone,
} from "../../hir.ts";
import { fileInHasTypescriptSemantics } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";
import { sharedSortByKey, sharedSortByKey2 } from "../../util.ts";

const enum Conflict {
  No,
  Always,
  OnlyInModule,
}

class NameDeclarations implements Value {
  constructor(
    readonly scope: ScopeId,
    readonly name: SemaAtom,
    public binding: SymbolId | null,
    readonly firstByKind: Inline<Pinned<Vec<DeclarationKindsDeclaration>>>,
    public taker: DeclarationKindsDeclaration | null,
  ) {}

  add(this: Pinned<NameDeclarations>, binding: SymbolId, declaration: DeclarationKindsDeclaration): void {
    "use inline";
    if (this.binding === null) this.binding = binding;
    this.noteKind(declaration);
  }

  noteKind(this: Pinned<NameDeclarations>, declaration: DeclarationKindsDeclaration): void {
    "use inline";
    if (!this.firstByKind.all().some(x => x.kind === declaration.kind)) this.firstByKind.push(declaration);
  }
}

export class Declarations implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: BoundInGrowable,
    readonly scopes: Inline<Pinned<RuntimeScopes>>,
    readonly bodyVariableSymbols: Inline<Pinned<HashMap<SymbolId, SymbolId, typeof OfSymbolId>>>,
    readonly parametersWithBodyFunction: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly redeclarations: Inline<Pinned<Vec<EarlyRedeclaration>>>,
    readonly moduleOnlyRedeclarations: Inline<Pinned<Vec<EarlyRedeclaration>>>,
  ) {}

  createContainerParameters(this: Pinned<Declarations>): void {
    const hir = this.hir;
    const list = hir.modules;
    if ((list !== null ? list.all() : []).length === 0 && (hir.enums !== null ? hir.enums.all() : []).length === 0) return;
    const end = this.bound.scopes.length;
    for (let index = 0; index < end; index++) {
      const kind = this.bound.scopes.room[index].kind;
      let decl: Decl;
      let name: u32;
      if (kind.kind === ScopeKindTag.Module) {
        const it = kind.value;
        const list = hir.modules;
        const moduleName = (list !== null ? list.all() : [])[it].name;
        if (moduleName.kind === ModuleNameKind.Ident) {
          const moduleNameName = moduleName.value;
          decl = { kind: DeclKind.Module, value: it };
          name = moduleNameName;
        } else {
          continue;
        }
      } else if (kind.kind === ScopeKindTag.Enum) {
        const it = kind.value;
        const list = hir.enums;
        decl = { kind: DeclKind.Enum, value: it };
        name = (list !== null ? list.all() : [])[it].name;
      } else {
        continue;
      }
      if (!this.bound.makesContainerObject(hir, decl)) continue;
      const flags = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE;
      const parameter = appendSymbol(this.bound, name, flags, BindingKind.Parameter, decl, index);
      const declarations = this.bound.runtime.tables!.declarations;
      declarations.containerParameters.push([index, parameter]);
    }
  }

  hoistBlockFunctions(this: Pinned<Declarations>): void {
    const end = this.hir.fns.length;
    for (let index = 0; index < end; index++) {
      const functionDeclarationPosition = this.functionDeclarationPosition(index);
      if (functionDeclarationPosition === null) continue;
      const [scope, position] = functionDeclarationPosition;
      let blockSymbol: u32;
      let start: u32;
      switch (position) {
        case FunctionPosition.TopLevel:
          continue;
        case FunctionPosition.Block:
          blockSymbol = this.bound.fnSymbol.room[index];
          start = this.bound.scopes.room[scope].parent;
          break;
        default:
          blockSymbol = this.createImplicitBlockSymbol(index);
          start = scope;
          break;
      }
      const isPlain2 = (this.hir.fns[index].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
      if (isPlain2 && this.isSloppy(scope)) {
        const varSymbol = this.findAnnexBVar(index, start);
        if (varSymbol !== null) {
          recordBindingKind(this.bound, varSymbol, BindingKind.Var);
          insertBit(this.bound.runtime.tables!.variablesStoredByFunctionsOfBlocks, varSymbol);
          const hoisted: AnnexBFunction = new AnnexBFunction(index, blockSymbol, varSymbol);
          this.bound.runtime.tables!.declarations.annexBFunctions.push(hoisted);
        }
      }
    }
  }

  mergeDeclarations(this: Pinned<Declarations>): void {
    const end = this.bound.redeclarations.length;
    const rejected = pinned(new Vec<usize>());
    rejected.reserve(end);
    for (let item = 0; item < end; item++) rejected.push(item);
    sharedSortByKey2(rejected.all(), given => this.bound.redeclarations.room[given].symbol, u32Cmp);
    const end2 = this.bound.scopes.length;
    for (let index = 0; index < end2; index++) {
      const table = this.bound.scopes.room[index].locals;
      const end = this.bound.table(table).length;
      for (let position = 0; position < end; position++) {
        const symbol = this.bound.table(table)[position][1];
        const redeclarations = this.bound.redeclarations;
        const start = partitionPoint(
          rejected.room,
          0,
          rejected.length,
          given => symbolIdCmp(redeclarations.room[given].symbol, symbol) < 0,
        );
        const end2 = partitionPoint(
          rejected.room,
          0,
          rejected.length,
          given => symbolIdCmp(redeclarations.room[given].symbol, symbol) <= 0,
        );
        const decls2 = this.bound.symbols.room[symbol].decls;
        let decls: Lasting<Decl[]>;
        switch (decls2.kind) {
          case GrowingDeclsKind.None:
            decls = [];
            break;
          case GrowingDeclsKind.One: {
            const decl = decls2.value;
            decls = [decl];
            break;
          }
          case GrowingDeclsKind.Many:
            decls = decls2.value.all();
            break;
        }
        let holds: boolean = start !== end2 || decls.length > 1;
        if (!holds) {
          const item = decls.length === 1 ? decls[0] : null;
          holds = decls.length === 1 && item !== null && item.kind === DeclKind.Require;
        }
        if (holds) this.mergeSymbolDeclarations(index, symbol, subarray(rejected.room, start, end2));
      }
    }
  }

  mergeSymbolDeclarations(this: Pinned<Declarations>, scope: ScopeId, symbol: SymbolId, rejected: Lasting<usize[]>): void {
    const tableSymbol = this.bound.symbols.room[symbol];
    const { name, decls: x } = tableSymbol;
    let decls: Lasting<Decl[]>;
    switch (x.kind) {
      case GrowingDeclsKind.None:
        decls = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = x.value;
        decls = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls = x.value.all();
        break;
    }
    const accepted = pinned(vecOf(decls.slice()));
    const names = pinned(
      new NameDeclarations(scope, name, /* binding */ null, /* firstByKind */ new Vec<DeclarationKindsDeclaration>(64), /* taker */ null),
    );
    const x2 = this.scopes.appendedBindings.find([scope, name]);
    if (x2 !== null) {
      const appended = this.scopes.appendedBindings.rows.values.room[x2][0];
      const first = this.scopes.appendedBindings.rows.values.room[x2][1];
      names.add(appended, first);
    }
    let hasInnerDeclaration: boolean = false;
    for (const decl of accepted.all()) {
      const declaration = DeclarationKindsDeclaration.new(this.hir, this.bound, decl);
      if (declarationKindBindsInTableScope(declaration.kind)) {
        this.recordHoistedRequire(declaration);
        this.recordFirstConflict(names, declaration);
        names.add(symbol, declaration);
      } else {
        this.declareBlockScopedRequire(name, declaration);
        hasInnerDeclaration ||= declaration.kind !== DeclarationKind.NoBinding;
      }
    }
    if (hasInnerDeclaration && names.binding !== symbol) insertBit(this.scopes.hiddenSymbols, symbol);
    for (const index of rejected) this.mergeRejected(names, index);
    const taker = names.taker;
    if (taker !== null) this.giveNameOfImports(scope, symbol, taker);
    this.mergeExportsUnderTwoNames(scope, symbol);
  }

  functionDeclarationPosition(this: Pinned<Declarations>, f: FnId): [ScopeId, FunctionPosition] | null {
    if (!isBlockFunctionDeclaration(this.hir, f)) return null;
    const owner = this.bound.fns.room[f].owner;
    if (owner.kind !== FnOwnerKind.Stmt) return null;
    const statement = owner.value;
    const scope = scopeIdSome(this.bound.scopeOfStmt(statement));
    if (scope === null) return null;
    return [scope, functionPosition(this.hir, this.bound, f)];
  }

  createImplicitBlockSymbol(this: Pinned<Declarations>, f: FnId): SymbolId {
    const name = this.hir.fns[f].name;
    const scope = this.implicitBlockScope(f);
    const decl: Decl = { kind: DeclKind.Fn, value: f };
    const declaration = new DeclarationKindsDeclaration(decl, DeclarationKind.BlockFunction);
    const flags = SYM_FLAGS_FUNCTION;
    const blockSymbol = this.appendBinding(scope, name, flags, BindingKind.Function, declaration);
    this.bound.runtime.tables!.declarations.declaredSymbols.push([decl, blockSymbol]);
    const declared = this.bound.fnSymbol.room[f];
    const decls = this.bound.symbols.room[declared].decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    if (decls2.length === 1) insertBit(this.scopes.hiddenSymbols, declared);
    return blockSymbol;
  }

  mergeExportsUnderTwoNames(this: Pinned<Declarations>, scope: ScopeId, local: SymbolId): void {
    const { hir, bound } = this;
    const variable = bound.exportedValue(local);
    if (variable === local || bound.scopes.room[scope].kind.kind !== ScopeKindTag.File) return;
    const values = pinned(new Vec<[Decl, u32]>(64));
    const decls = bound.symbols.room[local].decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    for (const decl of decls2) {
      const own = declarationSymbol(bound, decl);
      if (declarationKindBindsInTableScope(declarationKind(hir, bound, decl)) && symbolIdIsSome(own)) values.push([decl, own]);
    }
    if (!values.all().some(x => x[1] === variable)) return;
    const declarations = this.bound.runtime.tables!.declarations;
    const valuesDecls = values.all();
    for (const [decl, own] of valuesDecls) {
      const key: Decl = decl.kind === DeclKind.Var || decl.kind === DeclKind.Require ? { kind: DeclKind.Var, value: decl.value } : decl;
      if (own !== variable && own !== local) declarations.declaredSymbols.push([key, variable]);
    }
  }

  blocksAnnexBVar(this: Pinned<Declarations>, symbol: SymbolId): boolean {
    const { hir, bound } = this;
    const existing = bound.symbols.room[symbol];
    let holds: boolean = (existing.flags & SYM_FLAGS_PARAMETER) !== 0;
    if (!holds) {
      const decls = existing.decls;
      let decls2: Lasting<Decl[]>;
      switch (decls.kind) {
        case GrowingDeclsKind.None:
          decls2 = [];
          break;
        case GrowingDeclsKind.One: {
          const decl = decls.value;
          decls2 = [decl];
          break;
        }
        case GrowingDeclsKind.Many:
          decls2 = decls.value.all();
          break;
      }
      holds = decls2.some(x => {
        const kind = declarationKind(hir, bound, x);
        return kind === DeclarationKind.Lexical || kind === DeclarationKind.Import || kind === DeclarationKind.ImportEquals;
      });
    }
    return holds;
  }

  takesNameOfImports(this: Pinned<Declarations>, names: Pinned<NameDeclarations>, later: DeclarationKindsDeclaration): boolean {
    const holder = names.taker ?? (names.firstByKind.length > 0 ? names.firstByKind.room[0] : null);
    const decl = holder !== null ? holder.decl : null;
    const laterDecl = later.decl;
    const isBehindItsDefault =
      decl !== null &&
      decl.kind === DeclKind.ImportDefault &&
      laterDecl.kind === DeclKind.ImportNamespace &&
      decl.value === laterDecl.value;
    const holds = !this.hir.isJs && (later.kind === DeclarationKind.Import || later.kind === DeclarationKind.ImportEquals);
    return holds && names.firstByKind.all().every(x => x.kind === DeclarationKind.Import) && !isBehindItsDefault;
  }

  holdsArgumentsObject(this: Pinned<Declarations>, scope: ScopeId, declared: SymbolId | null): boolean {
    const { hir, bound } = this;
    const kind = bound.scopes.room[scope].kind;
    const hasArguments =
      kind.kind === ScopeKindTag.File ? true : kind.kind === ScopeKindTag.Fn ? bound.hasArguments(hir, kind.value) : false;
    let holds = hasArguments;
    if (holds) {
      if (declared !== null) {
        const decls = bound.symbols.room[declared].decls;
        let decls2: Lasting<Decl[]>;
        switch (decls.kind) {
          case GrowingDeclsKind.None:
            decls2 = [];
            break;
          case GrowingDeclsKind.One: {
            const decl = decls.value;
            decls2 = [decl];
            break;
          }
          case GrowingDeclsKind.Many:
            decls2 = decls.value.all();
            break;
        }
        holds = decls2.every(x => declarationKind(hir, bound, x) === DeclarationKind.Var);
      } else {
        holds = true;
      }
    }
    return holds;
  }

  findAnnexBVar(this: Pinned<Declarations>, f: FnId, start: ScopeId): SymbolId | null {
    const name = this.hir.fns[f].name;
    let scope: ScopeId = start;
    for (;;) {
      if (scope >= this.bound.scopes.length) return null;
      if (isVarScope(this.bound.scopes.room[scope].kind)) break;
      const visibleBinding = this.visibleBinding(scope, name);
      if (visibleBinding !== null) {
        const binding = visibleBinding[1];
        if (binding.kind !== DeclarationKind.SimpleCatchParameter) return null;
      }
      scope = this.bound.scopes.room[scope].parent;
    }
    const all: Lasting<CommonJsVariable[]> = [
      COMMONJS_VARIABLES[0],
      COMMONJS_VARIABLES[1],
      COMMONJS_VARIABLES[2],
      COMMONJS_VARIABLES[3],
      COMMONJS_VARIABLES[4],
    ];
    const isWrapperParameter =
      this.bound.scopes.room[scope].kind.kind === ScopeKindTag.File && all.some(x => commonJsVariableName(x) === name);
    const declared = this.visibleBinding(scope, name);
    const symbol: SymbolId | null = declared !== null ? declared[0] : null;
    if (name === KNOWN_arguments && this.holdsArgumentsObject(scope, symbol)) return null;
    if (symbol !== null) return !isWrapperParameter && !this.blocksAnnexBVar(symbol) ? this.bound.exportedValue(symbol) : null;
    const decl: Decl = { kind: DeclKind.Fn, value: f };
    const flags = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE;
    const declaration = new DeclarationKindsDeclaration(decl, DeclarationKind.Var);
    const variable = this.appendBinding(scope, name, flags, BindingKind.Var, declaration);
    return !isWrapperParameter ? variable : null;
  }

  computeScopeTables(this: Pinned<Declarations>): void {
    const hir = this.hir;
    const units = pinned(roomy<CodeUnit>(this.bound.scopes.length));
    const strictScopes = pinned(new Vec<u64>());
    const fieldInitializerScopes = pinned(new Vec<[u32, u32]>());
    const all = this.bound.scopes.all();
    for (let index = 0; index < all.length; index++) {
      const scope = all[index];
      const [unit, isStrict] = scopeBoundary(hir, scope.kind);
      if (unit !== null && unit.kind === CodeUnitKind.FieldInitializer) {
        const member = unit.value;
        fieldInitializerScopes.push([member, index >>> 0]);
      }
      const parent = scope.kind.kind === ScopeKindTag.ClassDecorators ? this.bound.runtimeParentScope(hir, index >>> 0) : scope.parent;
      const parent2 = scopeIdSome(parent);
      const inherited: CodeUnit = parent2 !== null ? units.room[parent2] : { kind: CodeUnitKind.File };
      units.push(unit ?? inherited);
      const isStrict2 = isStrict ?? (parent2 !== null && hasBit(strictScopes.all(), parent2));
      if (isStrict2) insertBit(strictScopes, index);
    }
    this.bound.runtime.tables!.declarations.scopeUnits.become(units);
    this.bound.runtime.tables!.fieldInitializerScopes.become(fieldInitializerScopes);
    this.scopes.strictScopes.become(strictScopes);
  }

  giveNameOfImports(this: Pinned<Declarations>, scope: ScopeId, holder: SymbolId, taker: DeclarationKindsDeclaration): void {
    const name = this.bound.symbols.room[holder].name;
    const decls = this.bound.symbols.room[holder].decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    const end = decls2.length;
    for (let index = 0; index < end; index++) {
      const decls = this.bound.symbols.room[holder].decls;
      let decls2: Lasting<Decl[]>;
      switch (decls.kind) {
        case GrowingDeclsKind.None:
          decls2 = [];
          break;
        case GrowingDeclsKind.One: {
          const decl = decls.value;
          decls2 = [decl];
          break;
        }
        case GrowingDeclsKind.Many:
          decls2 = decls.value.all();
          break;
      }
      const dropped = decls2[index];
      this.setImportSymbol(dropped, SYMBOL_ID_NONE);
    }
    insertBit(this.scopes.hiddenSymbols, holder);
    const own = symbolIdSome(declarationSymbol(this.bound, taker.decl));
    let binding: SymbolId;
    if (own !== null) {
      this.scopes.appendedBindings.insert([scope, name], [own, taker]);
      binding = own;
    } else {
      binding = this.appendImport(scope, name, taker);
    }
    const declarations = this.bound.runtime.tables!.declarations;
    declarations.namesTakenFromImports.push([holder, binding]);
  }

  mergeRejected(this: Pinned<Declarations>, names: Pinned<NameDeclarations>, index: usize): void {
    const decl = this.bound.redeclarations.room[index].decl;
    const declaration = DeclarationKindsDeclaration.new(this.hir, this.bound, decl);
    if (!declarationKindBindsInTableScope(declaration.kind)) {
      this.declareBlockScopedRequire(names.name, declaration);
      return;
    }
    this.recordHoistedRequire(declaration);
    if (this.recordFirstConflict(names, declaration) === Conflict.Always) {
      const earlyErrors = this.bound.runtime.tables!.earlyErrorRedeclarations;
      earlyErrors.push(index >>> 0);
      return;
    }
    if (this.takesNameOfImports(names, declaration)) {
      names.taker = declaration;
      names.noteKind(declaration);
      return;
    }
    const binding = names.binding;
    if (binding === null) {
      const own = symbolIdSome(declarationSymbol(this.bound, decl));
      if (own !== null) {
        const { scope: key, name: key2 } = names;
        this.scopes.appendedBindings.insert([key, key2], [own, declaration]);
        names.add(own, declaration);
      } else if (declaration.kind === DeclarationKind.Import) {
        const own = this.appendImport(names.scope, names.name, declaration);
        names.add(own, declaration);
      }
      return;
    }
    names.add(binding, declaration);
    switch (declaration.kind) {
      case DeclarationKind.Var:
      case DeclarationKind.Parameter:
      case DeclarationKind.TopLevelFunction:
        this.recordSameBinding(names.scope, binding, declaration);
        return;
      case DeclarationKind.Enum:
      case DeclarationKind.Namespace:
      case DeclarationKind.Lexical:
        if (!names.firstByKind.all().some(x => x.isImport())) {
          this.recordSameContainer(names.scope, binding, decl);
          return;
        }
        break;
    }
  }

  createClassBindings(this: Pinned<Declarations>): void {
    const hir = this.hir;
    for (let index = 0; index < hir.classes.length; index++) {
      const class_ = hir.classes[index];
      const scope = this.bound.classScope.room[index];
      if (scopeIdIsNone(scope) || atomIsNone(class_.name) || (class_.flags & FLAGS_AMBIENT) !== 0) continue;
      const id = index >>> 0;
      const item = this.bound.classOwner.room[index];
      let inner: SymbolId;
      if (item.kind === ClassOwnerKind.Stmt) {
        const decl: Decl = { kind: DeclKind.Class, value: id };
        const declaration = new DeclarationKindsDeclaration(decl, DeclarationKind.Lexical);
        const flags = SYM_FLAGS_CLASS;
        inner = this.appendBinding(scope, class_.name, flags, BindingKind.ClassInnerName, declaration);
      } else {
        const inner2 = this.bound.classSymbol.room[index];
        recordBindingKind(this.bound, inner2, BindingKind.ClassInnerName);
        inner = inner2;
      }
      const declarations = this.bound.runtime.tables!.declarations;
      declarations.innerClassSymbols.push([id, inner]);
      const hasLegacyDecorators = fileInHasTypescriptSemantics(hir) && hir.legacyDecorators;
      let holds = hasLegacyDecorators;
      if (!holds) {
        const from = class_.modifiers.start;
        const end = (class_.modifiers.start + class_.modifiers.len) >>> 0;
        holds = !anyFrom(from, end, i => {
          const modifier = modifierIdFrom(i);
          return hir.modifiers[modifier].kind.kind === ModifierKindTag.Decorator;
        });
      }
      if (holds) continue;
      const declarationsScope = declarations.symbolScopes.room[inner];
      const flags = SYM_FLAGS_CLASS;
      const own = appendSymbol(
        this.bound,
        class_.name,
        flags,
        BindingKind.ClassInnerName,
        { kind: DeclKind.Class, value: id },
        declarationsScope,
      );
      const declarations2 = this.bound.runtime.tables!.declarations;
      declarations2.ownBindingsOfDecoratedClasses.push([inner, own]);
    }
  }

  isSloppy(this: Pinned<Declarations>, scope: ScopeId): boolean {
    const isSloppy = !hasBit(this.scopes.strictScopes.all(), scope);
    this.bound.runtime.tables!.dependsOnSloppyMode ||= isSloppy;
    return isSloppy;
  }

  computeSymbolTables(this: Pinned<Declarations>): void {
    const hir = this.hir;
    const importEquals = pinned(findImportEqualsSymbols(hir, this.bound));
    this.bound.runtime.tables!.declarations.importEqualsSymbols.become(importEquals);
    const bound = this.bound;
    const boundWithoutExport = pinned(new Vec<u64>());
    const all = bound.symbols.all();
    for (let index = 0; index < all.length; index++) {
      const symbol = all[index];
      if ((symbol.flags & SYM_FLAGS_EXPORT_VALUE) === 0) continue;
      const binding = bound.fileBinding(index >>> 0);
      const exported = bound.symbols.room[binding];
      if (binding !== index && (exported.flags & SYM_FLAGS_VALUE) !== 0) {
        const decls = exported.decls;
        let decls2: Lasting<Decl[]>;
        switch (decls.kind) {
          case GrowingDeclsKind.None:
            decls2 = [];
            break;
          case GrowingDeclsKind.One: {
            const decl = decls.value;
            decls2 = [decl];
            break;
          }
          case GrowingDeclsKind.Many:
            decls2 = decls.value.all();
            break;
        }
        if (!decls2.some(x => createsBinding(hir, bound, x))) {
          const decls = symbol.decls;
          let decls3: Lasting<Decl[]>;
          switch (decls.kind) {
            case GrowingDeclsKind.None:
              decls3 = [];
              break;
            case GrowingDeclsKind.One: {
              const decl = decls.value;
              decls3 = [decl];
              break;
            }
            case GrowingDeclsKind.Many:
              decls3 = decls.value.all();
              break;
          }
          if (decls3.some(x => createsBinding(hir, bound, x) && (bound.modifierFlags(hir, x) & FLAGS_EXPORT) === 0))
            insertBit(boundWithoutExport, binding);
        }
      }
    }
    const valuelessSymbols = pinned(new Vec<u64>());
    const growingSymbols = bound.symbols.all();
    for (let index = 0; index < growingSymbols.length; index++) {
      const symbol = growingSymbols[index];
      const decls = symbol.decls;
      let decls2: Lasting<Decl[]>;
      switch (decls.kind) {
        case GrowingDeclsKind.None:
          decls2 = [];
          break;
        case GrowingDeclsKind.One: {
          const decl = decls.value;
          decls2 = [decl];
          break;
        }
        case GrowingDeclsKind.Many:
          decls2 = decls.value.all();
          break;
      }
      if (decls2.length !== 0) {
        const decls = symbol.decls;
        let decls3: Lasting<Decl[]>;
        switch (decls.kind) {
          case GrowingDeclsKind.None:
            decls3 = [];
            break;
          case GrowingDeclsKind.One: {
            const decl = decls.value;
            decls3 = [decl];
            break;
          }
          case GrowingDeclsKind.Many:
            decls3 = decls.value.all();
            break;
        }
        if (!decls3.some(x => createsBinding(hir, bound, x)) && !hasBit(boundWithoutExport.all(), index))
          insertBit(valuelessSymbols, index);
      }
    }
    for (const thisParam of hir.fns) {
      const thisParam2 = paramIdSome(thisParam.thisParam);
      if (thisParam2 === null) continue;
      const symbol = symbolIdSome(bound.patSymbol.room[hir.params[thisParam2].pat]);
      if (symbol !== null) insertBit(valuelessSymbols, symbol);
    }
    const symbolScopes = pinned(vecOf(filled<u32>(bound.symbols.length, SCOPE_ID_NONE)));
    const mergedExports = pinned(new Vec<[usize, u32]>());
    const scopes = bound.scopes.all();
    for (let index = 0; index < scopes.length; index++) {
      const scope = scopes[index];
      const table = bound.table(scope.locals);
      for (const [, symbol] of table) {
        const listed = bound.symbols.room[symbol];
        if ((listed.flags & SYM_FLAGS_EXPORT_VALUE) !== 0) {
          const decls = listed.decls;
          let decls2: Lasting<Decl[]>;
          switch (decls.kind) {
            case GrowingDeclsKind.None:
              decls2 = [];
              break;
            case GrowingDeclsKind.One: {
              const decl = decls.value;
              decls2 = [decl];
              break;
            }
            case GrowingDeclsKind.Many:
              decls2 = decls.value.all();
              break;
          }
          if (decls2.length >= 2) mergedExports.push([index, symbol]);
        }
        const all: Lasting<u32[]> = [symbol, listed.exportSymbol];
        for (const owner of all) {
          if (owner < symbolScopes.length && scopeIdIsNone(symbolScopes.room[owner])) symbolScopes.room[owner] = index >>> 0;
        }
      }
    }
    const exportedValues = pinned(new Vec<[u32, u32]>());
    const mergedExportsAll = mergedExports.all();
    for (const [index, local] of mergedExportsAll) {
      const listed = bound.symbols.room[local];
      let value: SymbolId | null = null;
      let hasLocalValue: boolean = false;
      const decls = listed.decls;
      let decls2: Lasting<Decl[]>;
      switch (decls.kind) {
        case GrowingDeclsKind.None:
          decls2 = [];
          break;
        case GrowingDeclsKind.One: {
          const decl = decls.value;
          decls2 = [decl];
          break;
        }
        case GrowingDeclsKind.Many:
          decls2 = decls.value.all();
          break;
      }
      for (const decl of decls2) {
        const own = declarationSymbol(bound, decl);
        if (symbolIdIsNone(own) || own === local) {
          const more = own === local && createsBinding(hir, bound, decl);
          hasLocalValue ||= more;
          continue;
        }
        if (scopeIdIsNone(symbolScopes.room[own])) symbolScopes.room[own] = index >>> 0;
        if (value === null && createsBinding(hir, bound, decl)) value = own;
      }
      const isInNamespace = bound.scopes.room[index].kind.kind === ScopeKindTag.Module;
      // A value beside an export that is only declared stays the namespace's own.
      const ownValue = hasLocalValue && isInNamespace ? local : null;
      const value2 = value ?? ownValue;
      if (value2 !== null && hasBit(valuelessSymbols.all(), listed.exportSymbol)) exportedValues.push([local, value2]);
    }
    sharedSortByKey(exportedValues.all(), entry => entry[0], u32Cmp);
    for (const redeclaration of bound.redeclarations.all()) {
      const rejected = declarationSymbol(bound, redeclaration.decl);
      if (symbolIdIsSome(rejected) && scopeIdIsNone(symbolScopes.room[rejected]))
        symbolScopes.room[rejected] = symbolScopes.room[redeclaration.symbol];
    }
    const bindingKinds = pinned(vecOf(filled(bound.symbols.length, BindingKind.NoBinding)));
    const declarations = this.bound.runtime.tables!.declarations;
    declarations.valuelessSymbols.become(valuelessSymbols);
    declarations.boundWithoutExport.become(boundWithoutExport);
    declarations.exportedValues.become(exportedValues);
    declarations.symbolScopes.become(symbolScopes);
    declarations.bindingKinds.become(bindingKinds);
  }

  /** A type of the name has refused the declaration its place in the table: the binding holds its object all the same. */
  recordSameContainer(this: Pinned<Declarations>, scope: ScopeId, binding: SymbolId, decl: Decl): void {
    if (!(decl.kind === DeclKind.Class || decl.kind === DeclKind.Enum || decl.kind === DeclKind.Module)) return;
    const bound = this.bound;
    const target = isBlockBinding(bound, bound.scopes.room[scope].kind, binding) ? binding : bound.exportedValue(binding);
    const kind = declarationBindingKind(this.hir, bound, decl);
    const own = declarationSymbol(bound, decl);
    const container = bound.scopes.room[scope].symbol;
    const holds = target !== own && bound.scopes.room[scope].kind.kind === ScopeKindTag.Module;
    const isExportedMember =
      holds &&
      symbolIdIsSome(own) &&
      bound.symbols.room[own].parent === container &&
      bound.symbols.room[target].parent !== container &&
      bound.exportedValue(target) === target;
    recordBindingKind(this.bound, target, kind);
    const declarations = this.bound.runtime.tables!.declarations;
    declarations.declaredSymbols.push([decl, target]);
    if (isExportedMember) {
      const other = declarations.bindingKinds.room[own];
      declarations.bindingKinds.room[own] = bindingKindCmp(kind, other) < 0 ? other : kind;
      const values = declarations.exportedValues;
      values.insert(
        partitionPoint(values.room, 0, values.length, value => symbolIdCmp(value[0], target) < 0),
        [target, own],
      );
    }
  }

  appendImport(this: Pinned<Declarations>, scope: ScopeId, name: SemaAtom, declaration: DeclarationKindsDeclaration): SymbolId {
    const flags = SYM_FLAGS_ALIAS;
    const symbol = this.appendBinding(scope, name, flags, BindingKind.Import, declaration);
    this.setImportSymbol(declaration.decl, symbol);
    return symbol;
  }

  setImportSymbol(this: Pinned<Declarations>, import_: Decl, symbol: SymbolId): void {
    const declarations = this.bound.runtime.tables!.declarations;
    switch (import_.kind) {
      case DeclKind.ImportDefault: {
        const import2 = import_.value;
        declarations.importDefaultSymbols.room[import2] = symbol;
        return;
      }
      case DeclKind.ImportNamespace: {
        const import2 = import_.value;
        declarations.importNamespaceSymbols.room[import2] = symbol;
        return;
      }
      case DeclKind.ImportSpec: {
        const spec = import_.value;
        declarations.importSpecSymbols.room[spec] = symbol;
        return;
      }
      default:
        return;
    }
  }

  recordFirstConflict(this: Pinned<Declarations>, names: Pinned<NameDeclarations>, later: DeclarationKindsDeclaration): Conflict {
    for (const earlier of names.firstByKind.all()) {
      const conflict = this.conflict(names.scope, earlier, later);
      const earlyRedeclaration: EarlyRedeclaration = new EarlyRedeclaration(earlier.decl, later.decl);
      switch (conflict) {
        case Conflict.No:
          continue;
        case Conflict.Always:
          this.redeclarations.push(earlyRedeclaration);
          break;
        default:
          this.moduleOnlyRedeclarations.push(earlyRedeclaration);
          break;
      }
      return conflict;
    }
    return Conflict.No;
  }

  declareBlockScopedRequire(this: Pinned<Declarations>, name: SemaAtom, declaration: DeclarationKindsDeclaration): void {
    const { kind: x, decl: x2 } = declaration;
    if (!(x === DeclarationKind.BlockScopedRequire && x2.kind === DeclKind.Require)) return;
    const pat = x2.value;
    const decl = declaration.decl;
    const scope = patternScope(this.bound, pat);
    const visibleBinding = this.visibleBinding(scope, name);
    if (visibleBinding !== null) {
      const earlier = visibleBinding[1];
      const earlier2 = earlier.decl;
      this.redeclarations.push(new EarlyRedeclaration(earlier2, decl));
      return;
    }
    const flags = SYM_FLAGS_BLOCK_SCOPED_VARIABLE;
    const bindingKind = variableBindingKind(this.hir, this.bound, pat);
    const declaration2 = new DeclarationKindsDeclaration(decl, DeclarationKind.Lexical);
    const symbol = this.appendBinding(scope, name, flags, bindingKind, declaration2);
    this.bound.runtime.tables!.declarations.declaredSymbols.push([{ kind: DeclKind.Var, value: pat }, symbol]);
  }

  implicitBlockScope(this: Pinned<Declarations>, function_: FnId): ScopeId {
    const scopes = this.bound.scopes;
    const at = this.bound.fns.room[function_].scope;
    const top = at < scopes.length ? scopes.room[at] : null;
    const around = top !== null ? top.parent : SCOPE_ID_NONE;
    const kind = around < scopes.length ? scopes.room[around].kind : null;
    if (kind !== null && equalsScopeKind(kind, { kind: ScopeKindTag.ImplicitBlock, value: function_ })) return around;
    return SCOPE_ID_NONE;
  }

  statementEntry(this: Pinned<Declarations>, statement: StmtId): StatementEntry {
    const hir = this.hir;
    const kind = hir.stmts[statement].kind;
    let body: StmtId;
    switch (kind.kind) {
      case StmtKindTag.Fn: {
        const function_ = kind.value;
        return { kind: StatementEntryKind.OwnScope, value: this.implicitBlockScope(function_) };
      }
      case StmtKindTag.Block: {
        if (kind.value.isEmpty()) return { kind: StatementEntryKind.None };
        const list = kind.value;
        return { kind: StatementEntryKind.OwnScope, value: this.bound.scopeOfStmt(fileInIdAt(hir, list, 0)) };
      }
      case StmtKindTag.For:
        body = kind.body;
        break;
      case StmtKindTag.ForIn:
        body = kind.body;
        break;
      case StmtKindTag.ForOf:
        body = kind.body;
        break;
      case StmtKindTag.With:
        body = kind.body;
        break;
      case StmtKindTag.Try: {
        const handler = kind.handler;
        return { kind: StatementEntryKind.OwnScope, value: this.bound.scopeOfStmt(handler) };
      }
      case StmtKindTag.Switch: {
        const cases = kind.cases;
        const from = cases.start;
        const end = (cases.start + cases.len) >>> 0;
        let clause: u32 | null = null;
        for (let i = from; i < end; i++) {
          const item = caseIdFrom(i);
          if (!hir.cases[item].body.isEmpty()) {
            clause = item;
            break;
          }
        }
        return clause !== null
          ? { kind: StatementEntryKind.OwnScope, value: this.bound.scopeOfStmt(fileInIdAt(hir, hir.cases[clause].body, 0)) }
          : { kind: StatementEntryKind.None };
      }
      case StmtKindTag.ExportDefault:
        return { kind: StatementEntryKind.ExportExpression, value: KNOWN_default };
      case StmtKindTag.ExportAssign:
        return { kind: StatementEntryKind.ExportExpression, value: export_equals };
      default:
        return { kind: StatementEntryKind.None };
    }
    return { kind: StatementEntryKind.OwnScope, value: this.bound.scopeOfStmt(body) };
  }

  recordHoistedRequire(this: Pinned<Declarations>, declaration: DeclarationKindsDeclaration): void {
    const decl = declaration.decl;
    if (decl.kind !== DeclKind.Require) return;
    const pat = decl.value;
    const scope = patternScope(this.bound, pat);
    if (declaration.kind === DeclarationKind.Var && isBlockLevel(this.bound, scope)) this.scopes.hoistedRequires.push([pat, scope]);
  }

  recordSameBinding(this: Pinned<Declarations>, scope: ScopeId, binding: SymbolId, later: DeclarationKindsDeclaration): void {
    const flags = this.bound.symbols.room[binding].flags;
    const isBodyDeclaration = later.kind !== DeclarationKind.Parameter && (flags & SYM_FLAGS_PARAMETER) !== 0;
    let target: SymbolId;
    if (isBodyDeclaration && this.hasBodyVariables(scope)) {
      if (later.decl.kind === DeclKind.Fn) this.parametersWithBodyFunction.insert(binding);
      target = this.bodyVariable(scope, binding, later.decl);
    } else {
      if (isBodyDeclaration) {
        const declarations = this.bound.runtime.tables!.declarations;
        insertBit(declarations.parametersWithFunctionOfBody, binding);
      }
      target = this.bound.exportedValue(binding);
    }
    const decl = later.decl;
    let key: Decl;
    if (decl.kind === DeclKind.Var || decl.kind === DeclKind.Param || decl.kind === DeclKind.Require) {
      const pat = decl.value;
      key = { kind: DeclKind.Var, value: pat };
    } else if (decl.kind === DeclKind.Fn) {
      key = later.decl;
    } else {
      return;
    }
    const declarations = this.bound.runtime.tables!.declarations;
    declarations.declaredSymbols.push([key, target]);
  }

  containerExport(this: Pinned<Declarations>, scope: ScopeId, name: SemaAtom): SymbolId | null {
    const bound = this.bound;
    const container = symbolIdSome(bound.scopes.room[bound.containerScope(scope)].symbol);
    if (container === null) return null;
    return bound.findInTable(bound.symbols.room[container].exports, name);
  }

  computeStatementTables(this: Pinned<Declarations>): void {
    const ownScopes = pinned(new Vec<[u32, u32]>());
    const declaredSymbols = pinned(new Vec<[Decl, u32]>());
    const all = this.bound.stmtScope.all();
    for (let index = 0; index < all.length; index++) {
      const scope = all[index];
      if (scopeIdIsNone(scope)) continue;
      const statement = index >>> 0;
      const statementEntry = this.statementEntry(statement);
      switch (statementEntry.kind) {
        case StatementEntryKind.OwnScope: {
          const created = statementEntry.value;
          if (scopeIdIsSome(created)) {
            ownScopes.push([statement, created]);
            break;
          }
          break;
        }
        case StatementEntryKind.ExportExpression: {
          const name = statementEntry.value;
          const decl: Decl = { kind: DeclKind.ExportExpr, value: statement };
          const symbol = createsBinding(this.hir, this.bound, decl) ? this.containerExport(scope, name) : SYMBOL_ID_NONE;
          if (symbol !== null) declaredSymbols.push([decl, symbol]);
          break;
        }
        case StatementEntryKind.None:
          break;
      }
    }
    const declarations = this.bound.runtime.tables!.declarations;
    declarations.ownScopes.become(ownScopes);
    declarations.declaredSymbols.become(declaredSymbols);
  }

  hasBodyVariables(this: Pinned<Declarations>, scope: ScopeId): boolean {
    const kind = this.bound.scopes.room[scope].kind;
    if (kind.kind === ScopeKindTag.Fn) {
      const f = kind.value;
      if (
        (this.bound.runtime.tables!.functionFlags.room[f] & FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS) !== 0 &&
        this.hir.fns[f].body.kind === FnBodyKind.Block
      )
        return true;
    }
    return false;
  }

  varDeclarations(this: Pinned<Declarations>, symbol: SymbolId): Vec<[Decl, PatId]> {
    const { hir, bound } = this;
    const decls = bound.symbols.room[symbol].decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    const all = pinned(new Vec<[Decl, u32]>(64));
    for (const item of decls2) {
      let decl: [Decl, PatId] | null;
      switch (item.kind) {
        case DeclKind.Var: {
          const pat = item.value;
          if (declarationKind(hir, bound, item) === DeclarationKind.Var) {
            decl = [item, pat];
            break;
          }
          decl = null;
          break;
        }
        case DeclKind.Param: {
          const pat = item.value;
          if (declarationKind(hir, bound, item) === DeclarationKind.Var) {
            decl = [item, pat];
            break;
          }
          decl = null;
          break;
        }
        case DeclKind.Require: {
          const pat = item.value;
          if (declarationKind(hir, bound, item) === DeclarationKind.Var) {
            decl = [item, pat];
            break;
          }
          decl = null;
          break;
        }
        default:
          decl = null;
      }
      if (decl === null) continue;
      all.push(decl);
    }
    return all.moved();
  }

  computeImportSymbols(this: Pinned<Declarations>): void {
    const { hir, bound } = this;
    const defaults = pinned(vecOf(filled<u32>(hir.imports.length, SYMBOL_ID_NONE)));
    const namespaces = pinned(vecOf(filled<u32>(hir.imports.length, SYMBOL_ID_NONE)));
    const specifiers = pinned(vecOf(filled<u32>(hir.importSpecs.length, SYMBOL_ID_NONE)));
    const all = bound.importScope.all();
    for (let index = 0; index < all.length; index++) {
      const scope = all[index];
      if (scopeIdIsNone(scope)) continue;
      const id = index >>> 0;
      const import_ = hir.imports[id];
      const locals = bound.scopes.room[bound.containerScope(scope)].locals;
      const name = import_.default_;
      const decl: Decl = { kind: DeclKind.ImportDefault, value: id };
      const symbolId = atomIsSome(name) ? bound.findInTable(locals, name) : undefined;
      const symbol = symbolId !== undefined ? symbolId : null;
      let symbol2: SymbolId | null;
      if (symbol !== null) {
        let isJs = hir.isJs as boolean;
        if (!isJs) {
          const decls = bound.symbols.room[symbol].decls as GrowingDecls;
          let decls2: Lasting<Decl[]>;
          switch (decls.kind) {
            case GrowingDeclsKind.None:
              decls2 = [];
              break;
            case GrowingDeclsKind.One: {
              const decl = decls.value;
              decls2 = [decl];
              break;
            }
            case GrowingDeclsKind.Many:
              decls2 = decls.value.all();
              break;
          }
          isJs = decls2.some(other => equalsDecl(other, decl)) && !declarationsHasLocalValue(hir, bound, symbol);
        }
        symbol2 = isJs ? symbol : null;
      } else {
        symbol2 = null;
      }
      defaults.room[index] = symbol2 ?? SYMBOL_ID_NONE;
      const name2 = import_.namespace;
      const decl2: Decl = { kind: DeclKind.ImportNamespace, value: id };
      const symbolId2 = atomIsSome(name2) ? bound.findInTable(locals, name2) : undefined;
      const symbol3 = symbolId2 !== undefined ? symbolId2 : null;
      let symbol4: SymbolId | null;
      if (symbol3 !== null) {
        let isJs = hir.isJs;
        if (!isJs) {
          const decls = bound.symbols.room[symbol3].decls;
          let decls2: Lasting<Decl[]>;
          switch (decls.kind) {
            case GrowingDeclsKind.None:
              decls2 = [];
              break;
            case GrowingDeclsKind.One: {
              const decl = decls.value;
              decls2 = [decl];
              break;
            }
            case GrowingDeclsKind.Many:
              decls2 = decls.value.all();
              break;
          }
          isJs = decls2.some(other => equalsDecl(other, decl2)) && !declarationsHasLocalValue(hir, bound, symbol3);
        }
        symbol4 = isJs ? symbol3 : null;
      } else {
        symbol4 = null;
      }
      namespaces.room[index] = symbol4 ?? SYMBOL_ID_NONE;
      const from = import_.named.start;
      const end = (import_.named.start + import_.named.len) >>> 0;
      for (let i = from; i < end; i++) {
        const specifier = importSpecIdFrom(i);
        const name = hir.importSpecs[specifier].local;
        const decl: Decl = { kind: DeclKind.ImportSpec, value: specifier };
        const symbolId = atomIsSome(name) ? bound.findInTable(locals, name) : undefined;
        const symbol2 = symbolId !== undefined ? symbolId : null;
        let symbol3: SymbolId | null;
        if (symbol2 !== null) {
          let isJs = hir.isJs as boolean;
          if (!isJs) {
            const decls = bound.symbols.room[symbol2].decls as GrowingDecls;
            let decls2: Lasting<Decl[]>;
            switch (decls.kind) {
              case GrowingDeclsKind.None:
                decls2 = [];
                break;
              case GrowingDeclsKind.One: {
                const decl = decls.value;
                decls2 = [decl];
                break;
              }
              case GrowingDeclsKind.Many:
                decls2 = decls.value.all();
                break;
            }
            isJs = decls2.some(other => equalsDecl(other, decl)) && !declarationsHasLocalValue(hir, bound, symbol2);
          }
          symbol3 = isJs ? symbol2 : null;
        } else {
          symbol3 = null;
        }
        specifiers.room[specifier] = symbol3 ?? SYMBOL_ID_NONE;
      }
    }
    const declarations = this.bound.runtime.tables!.declarations;
    declarations.importDefaultSymbols.become(defaults);
    declarations.importNamespaceSymbols.become(namespaces);
    declarations.importSpecSymbols.become(specifiers);
  }

  bodyVariable(this: Pinned<Declarations>, scope: ScopeId, parameter: SymbolId, decl: Decl): SymbolId {
    const finish = this.bodyVariableSymbols.lookUp(parameter);
    if (finish !== undefined) {
      const variable = finish;
      return variable;
    }
    const name = this.bound.symbols.room[parameter].name;
    const list = pinned(this.varDeclarations(parameter));
    const firstVar = list.length > 0 ? list.room[0][0] : null;
    const decl2 = firstVar ?? decl;
    const flags = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE;
    const variable = appendSymbol(this.bound, name, flags, BindingKind.Var, decl2, scope);
    this.bodyVariableSymbols.insert(parameter, variable);
    return variable;
  }

  conflict(this: Pinned<Declarations>, scope: ScopeId, earlier: DeclarationKindsDeclaration, later: DeclarationKindsDeclaration): Conflict {
    const kind = earlier.kind;
    const laterKind = later.kind;
    switch (kind) {
      case DeclarationKind.NoBinding:
      case DeclarationKind.ImplicitBlockFunction:
      case DeclarationKind.BlockScopedRequire:
        return Conflict.No;
    }
    if (
      laterKind === DeclarationKind.NoBinding ||
      laterKind === DeclarationKind.ImplicitBlockFunction ||
      laterKind === DeclarationKind.BlockScopedRequire
    )
      return Conflict.No;
    switch (kind) {
      case DeclarationKind.Import:
        if (!this.hir.isJs) return Conflict.No;
        break;
    }
    if (laterKind === DeclarationKind.Import && !this.hir.isJs) return Conflict.No;
    switch (kind) {
      case DeclarationKind.Enum:
      case DeclarationKind.Namespace:
        if (laterKind === DeclarationKind.Enum || laterKind === DeclarationKind.Namespace) return Conflict.No;
        break;
    }
    if (laterKind === DeclarationKind.Namespace && this.isWrittenAboveNamespace(earlier.decl, later.decl)) return Conflict.No;
    switch (kind) {
      case DeclarationKind.Namespace:
        if (this.isWrittenAboveNamespace(later.decl, earlier.decl)) return Conflict.No;
        return Conflict.Always;
      case DeclarationKind.Enum:
      case DeclarationKind.ImportEquals:
        return Conflict.Always;
    }
    if (laterKind === DeclarationKind.Enum || laterKind === DeclarationKind.Namespace || laterKind === DeclarationKind.ImportEquals)
      return Conflict.Always;
    switch (kind) {
      case DeclarationKind.Parameter:
        if (laterKind === DeclarationKind.Parameter) return this.parameterConflict(scope);
        if (laterKind === DeclarationKind.Var || laterKind === DeclarationKind.TopLevelFunction) return Conflict.No;
        break;
      case DeclarationKind.TopLevelFunction:
        if (laterKind === DeclarationKind.Var && this.bound.scopes.room[scope].kind.kind === ScopeKindTag.File)
          return Conflict.OnlyInModule;
        if (laterKind === DeclarationKind.Var || laterKind === DeclarationKind.Parameter || laterKind === DeclarationKind.TopLevelFunction)
          return Conflict.No;
        break;
      case DeclarationKind.Var:
        if (laterKind === DeclarationKind.TopLevelFunction && this.bound.scopes.room[scope].kind.kind === ScopeKindTag.File)
          return Conflict.OnlyInModule;
        if (laterKind === DeclarationKind.Var || laterKind === DeclarationKind.Parameter || laterKind === DeclarationKind.TopLevelFunction)
          return Conflict.No;
        break;
      case DeclarationKind.BlockFunction:
        if (laterKind === DeclarationKind.BlockFunction) {
          const decl = later.decl;
          if (decl.kind === DeclKind.Fn) {
            const f = decl.value;
            if (fileInIsInKnownEvaluation(this.hir, this.hir.fns[f].start) && this.hir.fns[f].isStrict) return Conflict.Always;
          }
          return Conflict.No;
        }
        // The rest of the file is printed anew, without its directives.
        return Conflict.Always;
      case DeclarationKind.Lexical:
      case DeclarationKind.Import:
      case DeclarationKind.SimpleCatchParameter:
        return Conflict.Always;
    }
    if (
      laterKind === DeclarationKind.BlockFunction ||
      laterKind === DeclarationKind.Lexical ||
      laterKind === DeclarationKind.Import ||
      laterKind === DeclarationKind.SimpleCatchParameter
    )
      return Conflict.Always;
    unreachable();
  }

  computeParameterExpressions(this: Pinned<Declarations>): void {
    const hir = this.hir;
    const pending = pinned(new Vec<u32>());
    const flags = pinned(vecOf(filled<u16>(hir.fns.length, 0)));
    const all = hir.fns;
    for (let index = 0; index < all.length; index++) {
      const func = all[index];
      if (func.body.kind === FnBodyKind.None || func.params.isEmpty()) continue;
      if (hasParameterExpressions(hir, func, pending)) flags.room[index] = flags.room[index] | FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS;
      if (!hasSimpleParameterList(hir, index >>> 0)) flags.room[index] = flags.room[index] | FUNCTION_FLAGS_HAS_REST_PATTERN_OR_DEFAULT;
    }
    this.bound.runtime.tables!.functionFlags.become(flags);
  }

  visibleSymbol(this: Pinned<Declarations>, scope: ScopeId, name: SemaAtom): SymbolId | null {
    "use inline";
    const bound = this.bound;
    const boundSymbol = bound.findInTable(bound.scopes.room[scope].locals, name);
    if (boundSymbol === null) return null;
    return this.scopes.isScopeBinding(bound, boundSymbol) ? boundSymbol : null;
  }

  firstTableScopeBinding(this: Pinned<Declarations>, symbol: SymbolId): DeclarationKindsDeclaration | null {
    const { hir, bound } = this;
    const decls = bound.symbols.room[symbol].decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    let left = decls2;
    let found: DeclarationKindsDeclaration | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = DeclarationKindsDeclaration.new(hir, bound, left2[0]);
      if (declarationKindBindsInTableScope(item.kind)) {
        found = item;
        break;
      }
    }
    return found;
  }

  isWrittenAboveNamespace(this: Pinned<Declarations>, decl: Decl, namespace: Decl): boolean {
    const hir = this.hir;
    let start: u32;
    if (decl.kind === DeclKind.Class) {
      const class_ = decl.value;
      start = hir.classes[class_].start;
    } else if (decl.kind === DeclKind.Fn) {
      const function_ = decl.value;
      start = hir.fns[function_].start;
    } else {
      return false;
    }
    if (namespace.kind === DeclKind.Module) {
      const module = namespace.value;
      const list = hir.modules;
      const id = (list !== null ? list.all() : [])[module].stmt;
      if (start < hir.stmts[id].start) return true;
    }
    return false;
  }

  visibleBinding(this: Pinned<Declarations>, scope: ScopeId, name: SemaAtom): [SymbolId, DeclarationKindsDeclaration] | null {
    const symbol = this.visibleSymbol(scope, name);
    if (symbol !== null) {
      const first = this.firstTableScopeBinding(symbol);
      if (first !== null) return [symbol, first];
    }
    return this.scopes.appendedBindings.get([scope, name]);
  }

  parameterConflict(this: Pinned<Declarations>, scope: ScopeId): Conflict {
    const kind = this.bound.scopes.room[scope].kind;
    if (kind.kind !== ScopeKindTag.Fn) return Conflict.No;
    const f = kind.value;
    if (needsUniqueParameters(this.hir, f) || !this.isSloppy(scope)) return Conflict.Always;
    return Conflict.No;
  }

  appendBinding(
    this: Pinned<Declarations>,
    scope: ScopeId,
    name: SemaAtom,
    flags: SymFlags,
    kind: BindingKind,
    declaration: DeclarationKindsDeclaration,
  ): SymbolId {
    "use inline";
    const symbol = appendSymbol(this.bound, name, flags, kind, declaration.decl, scope);
    this.scopes.appendedBindings.insert([scope, name], [symbol, declaration]);
    return symbol;
  }

  checkHoistedVars(this: Pinned<Declarations>): void {
    const end = this.bound.hoistedVars.length;
    for (let index = 0; index < end; index++) {
      const [pat, scope] = this.bound.hoistedVars.room[index];
      this.checkHoistedVar({ kind: DeclKind.Var, value: pat }, pat, scope);
    }
    const end2 = this.scopes.hoistedRequires.length;
    for (let index = 0; index < end2; index++) {
      const [pat, scope] = this.scopes.hoistedRequires.room[index];
      this.checkHoistedVar({ kind: DeclKind.Require, value: pat }, pat, scope);
    }
  }

  checkDuplicateNames(this: Pinned<Declarations>): void {
    "use inline";
    const list = pinned(findDuplicateNames(this.hir, this.bound));
    this.redeclarations.add(list.all());
  }

  checkHoistedVar(this: Pinned<Declarations>, later: Decl, pat: PatId, start: ScopeId): void {
    const kind = this.hir.pats[pat].kind;
    if (kind.kind !== PatKindTag.Ident) return;
    const name = kind.value;
    let scope: ScopeId = start;
    while (scopeIdIsSome(scope) && !isVarScope(this.bound.scopes.room[scope].kind)) {
      const visibleBinding = this.visibleBinding(scope, name);
      if (visibleBinding !== null) {
        const earlier = visibleBinding[1];
        if (earlier.kind !== DeclarationKind.SimpleCatchParameter) {
          const earlier2 = earlier.decl;
          this.redeclarations.push(new EarlyRedeclaration(earlier2, later));
          return;
        }
      }
      scope = this.bound.scopes.room[scope].parent;
    }
  }

  finish(this: Pinned<Declarations>): RuntimeScopes {
    sharedSortByKey(this.scopes.bodyVariables.all(), entry => entry[0], u32Cmp);
    const declarations = this.bound.runtime.tables!.declarations;
    declarations.goalIndependentRedeclarationCount = this.redeclarations.length;
    this.redeclarations.add(this.moduleOnlyRedeclarations.all());
    this.moduleOnlyRedeclarations.length = 0;
    declarations.earlyRedeclarations.become(this.redeclarations.moved());
    this.bound.runtime.tables!.sort();
    recordDeclaredBindingKinds(this.hir, this.bound);
    this.scopes.listAppendedNames();
    return this.scopes.moved();
  }

  checkCatchParameters(this: Pinned<Declarations>): void {
    const hir = this.hir;
    const end = hir.stmts.length;
    for (let index = 0; index < end; index++) {
      const kind = hir.stmts[index].kind;
      if (kind.kind !== StmtKindTag.Try) continue;
      const { param, handler } = kind;
      const catchScope = this.bound.scopeOfStmt(handler);
      if (varDeclIdIsNone(param) || scopeIdIsNone(catchScope)) continue;
      const handlerScope = this.bound.runtime.tables!.declarations.createdScope(handler);
      if (scopeIdIsNone(handlerScope)) continue;
      const table = this.bound.scopes.room[catchScope].locals;
      const end2 = this.bound.table(table).length;
      for (let position = 0; position < end2; position++) {
        const [name, parameter] = this.bound.table(table)[position];
        const earlier = this.firstTableScopeBinding(parameter);
        if (earlier !== null) {
          const visibleBinding = this.visibleBinding(handlerScope, name);
          if (visibleBinding !== null) {
            const later = visibleBinding[1];
            const earlier2 = earlier.decl;
            const later2 = later.decl;
            this.redeclarations.push(new EarlyRedeclaration(earlier2, later2));
          }
        }
      }
    }
  }

  createBodyVariables(this: Pinned<Declarations>): void {
    const end = this.hir.fns.length;
    for (let index = 0; index < end; index++) {
      const scope = this.bound.fns.room[index].scope;
      if (scopeIdIsNone(scope) || !this.hasBodyVariables(scope)) continue;
      const table = this.bound.scopes.room[scope].locals;
      const end2 = this.bound.table(table).length;
      for (let position = 0; position < end2; position++) {
        const symbol = this.bound.table(table)[position][1];
        if ((this.bound.symbols.room[symbol].flags & SYM_FLAGS_PARAMETER) !== 0) this.createBodyVariable(index, scope, symbol);
      }
    }
  }

  createBodyVariable(this: Pinned<Declarations>, function_: FnId, scope: ScopeId, parameter: SymbolId): void {
    const vars = pinned(this.varDeclarations(parameter));
    const hasFunction = this.parametersWithBodyFunction.has(parameter);
    let variable: SymbolId;
    if (vars.length > 0) {
      const first = vars.room[0][0];
      variable = this.bodyVariable(scope, parameter, first);
    } else if (vars.length === 0 && hasFunction) {
      variable = this.bodyVariableSymbols.rows.values.room[this.bodyVariableSymbols.find(parameter)!];
    } else {
      return;
    }
    const all = vars.all();
    for (const [decl] of all) {
      const decls = this.bound.symbols.room[variable].decls;
      let decls2: Lasting<Decl[]>;
      switch (decls.kind) {
        case GrowingDeclsKind.None:
          decls2 = [];
          break;
        case GrowingDeclsKind.One: {
          const decl = decls.value;
          decls2 = [decl];
          break;
        }
        case GrowingDeclsKind.Many:
          decls2 = decls.value.all();
          break;
      }
      if (!decls2.some(other => equalsDecl(other, decl))) {
        const ref = new Ref<GrowingDecls>(this.bound.symbols.room[variable].decls);
        growingDeclsPush(ref, decl);
        this.bound.symbols.room[variable] = this.bound.symbols.room[variable].withDecls(ref.value);
      }
    }
    const declarations = this.bound.runtime.tables!.declarations;
    const decls = vars.all();
    for (const [, pat] of decls) declarations.declaredSymbols.push([{ kind: DeclKind.Var, value: pat }, variable]);
    this.scopes.bodyVariables.push([parameter, variable]);
    if (!hasFunction) declarations.parameterVarCopies.push(new ParameterVarCopy(function_, parameter, variable));
  }
}
