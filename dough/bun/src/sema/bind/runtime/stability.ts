"use on demand";
"use among threads";
import { Vec, filled, pinned, reversePart, vecOf } from "../../../../rust/vec.ts";
import { isGlobalOfScript } from "../../../ahead.ts";
import { u32Cmp } from "../../../common/answers.ts";
import {
  type BoundInGrowable,
  type BoundInInArena,
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  GrowingDeclsKind,
  ParentKind,
  PatParentKind,
  type SymbolId,
  equalsDecl,
  scopeIdIsNone,
  symbolIdIsSome,
} from "../index.ts";
import {
  type BindingInitializer,
  BindingInitializerKind,
  BindingKind,
  BindingStability,
  BindingTag,
  CodeUnitKind,
  type RuntimeInput,
  bindingKindIsImmutable,
  hasMappedArguments,
} from "../runtime.ts";
import { hasBit } from "./bits.ts";
import { patternRoot } from "./declaration-kinds.ts";
import { findEntry, findSymbol } from "./queries.ts";
import { isLoopHead } from "./references.ts";
import {
  type Enum,
  FLAGS_AMBIENT,
  FnKind,
  GlobalCode,
  ImportEqualsTargetKind,
  type PatId,
  PatKindTag,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  type VarDeclId,
  VarKind,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInGlobalCode,
  hasBody,
  stmtIdIsSome,
  stmtIdSome,
} from "../../hir.ts";
import { fileInRuntimeBindingKey } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";

const enum InitializersKind {
  None,
  One,
  Several,
}
type Initializers =
  | { readonly kind: InitializersKind.None }
  | { readonly kind: InitializersKind.One; readonly value: Decl }
  | { readonly kind: InitializersKind.Several };

class StabilityPass implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: BoundInGrowable,
    readonly initializers: Inline<Pinned<Vec<Initializers>>>,
  ) {}

  add(this: Pinned<StabilityPass>, symbol: SymbolId, decl: Decl): void {
    "use inline";
    if (symbol < this.initializers.length) {
      const initializer = this.initializers.room[symbol];
      this.initializers.room[symbol] =
        initializer.kind === InitializersKind.None ? { kind: InitializersKind.One, value: decl } : { kind: InitializersKind.Several };
    }
  }

  addRepeated(this: Pinned<StabilityPass>, symbol: SymbolId): void {
    "use inline";
    if (symbol < this.initializers.length) this.initializers.room[symbol] = { kind: InitializersKind.Several } as Initializers;
  }

  addContainer(this: Pinned<StabilityPass>, symbol: SymbolId, decl: Decl): void {
    const listed = this.bound.symbols.room[symbol].decls;
    if (symbol < this.initializers.length) {
      const initializer = this.initializers.room[symbol];
      let initializers: Initializers;
      switch (initializer.kind) {
        case InitializersKind.None:
          initializers = { kind: InitializersKind.One, value: decl };
          break;
        case InitializersKind.One: {
          const merged = initializer.value;
          let decls: Lasting<Decl[]>;
          switch (listed.kind) {
            case GrowingDeclsKind.None:
              decls = [];
              break;
            case GrowingDeclsKind.One: {
              const decl = listed.value;
              decls = [decl];
              break;
            }
            case GrowingDeclsKind.Many:
              decls = listed.value.all();
              break;
          }
          if (decls.some(other => equalsDecl(other, merged))) {
            let decls2: Lasting<Decl[]>;
            switch (listed.kind) {
              case GrowingDeclsKind.None:
                decls2 = [];
                break;
              case GrowingDeclsKind.One: {
                const decl = listed.value;
                decls2 = [decl];
                break;
              }
              case GrowingDeclsKind.Many:
                decls2 = listed.value.all();
                break;
            }
            if (decls2.some(other => equalsDecl(other, decl))) {
              initializers = { kind: InitializersKind.One, value: merged };
              break;
            }
          }
          initializers = { kind: InitializersKind.Several };
          break;
        }
        case InitializersKind.Several:
          initializers = { kind: InitializersKind.Several };
          break;
      }
      this.initializers.room[symbol] = initializers as Initializers;
    }
  }

  addDeclared(this: Pinned<StabilityPass>, decl: Decl): void {
    const symbol = this.bound.declaredBindingSymbol(decl);
    if (symbol !== null) this.add(symbol, decl);
  }

  addPatterns(this: Pinned<StabilityPass>): void {
    const { hir, bound } = this;
    const all = hir.pats;
    for (let index = 0; index < all.length; index++) {
      const pattern = all[index];
      if (pattern.kind.kind !== PatKindTag.Ident) continue;
      const name = index >>> 0;
      const root = patternRoot(bound, name);
      switch (root.kind) {
        case PatParentKind.Param:
          this.addDeclared({ kind: DeclKind.Param, value: name });
          break;
        case PatParentKind.Var: {
          const declaration = root.value;
          this.addVariable(name, declaration);
          break;
        }
        case PatParentKind.None:
        case PatParentKind.Prop:
        case PatParentKind.Elem:
          break;
      }
    }
  }

  addVariable(this: Pinned<StabilityPass>, name: PatId, declaration: VarDeclId): void {
    const { hir, bound } = this;
    const statement = stmtIdSome(bound.varStmt.room[declaration]);
    if (statement === null) return;
    const isVar = bound.variableKind(hir, declaration) === VarKind.Var;
    const isHead = isLoopHead(hir, bound.parentOfStmt(statement), statement);
    if (isVar && exprIdIsNone(hir.varDecls[declaration].init) && !isHead) return;
    const initializedPatternBinding = bound.initializedPatternBinding(name);
    if (initializedPatternBinding.kind !== BindingTag.Symbol) return;
    const symbol = initializedPatternBinding.value;
    const decl: Decl = bound.requiredBy(hir, name) !== null ? { kind: DeclKind.Require, value: name } : { kind: DeclKind.Var, value: name };
    this.add(symbol, decl);
    if (isVar && (isHead || isRepeated(hir, bound, statement))) this.addRepeated(symbol);
  }

  addFunctions(this: Pinned<StabilityPass>): void {
    const { hir, bound } = this;
    const all = hir.fns;
    for (let index = 0; index < all.length; index++) {
      const function_ = all[index];
      const kind = function_.kind;
      const createsBinding =
        (kind === FnKind.Decl || kind === FnKind.Expr) &&
        hasBody(function_) &&
        (function_.flags & FLAGS_AMBIENT) === 0 &&
        bound.fns.room[index].owner.kind !== FnOwnerKind.None;
      if (createsBinding) this.addDeclared({ kind: DeclKind.Fn, value: index >>> 0 });
    }
    for (const hoisted of bound.runtime.tables!.declarations.annexBFunctions.all()) {
      this.add(hoisted.varSymbol, { kind: DeclKind.Fn, value: hoisted.function_ });
      const owner = bound.fns.room[hoisted.function_].owner;
      const isEvaluatedOnce = owner.kind === FnOwnerKind.Stmt && !isRepeated(hir, bound, owner.value);
      if (!isEvaluatedOnce) this.addRepeated(hoisted.varSymbol);
    }
    for (const copy_ of bound.runtime.tables!.declarations.parameterVarCopies.all()) {
      const decls = bound.symbols.room[copy_.variable].decls;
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
      if (decls2.length > 0) {
        const decl = decls2[0];
        this.add(copy_.variable, decl);
      }
    }
  }

  addClasses(this: Pinned<StabilityPass>): void {
    const { hir, bound } = this;
    for (let index = 0; index < hir.classes.length; index++) {
      const class_ = hir.classes[index];
      if (scopeIdIsNone(bound.classScope.room[index]) || (class_.flags & FLAGS_AMBIENT) !== 0) continue;
      const id = index >>> 0;
      if (bound.classOwner.room[index].kind === ClassOwnerKind.Stmt) this.addDeclared({ kind: DeclKind.Class, value: id });
      const innerSymbols = bound.runtime.tables!.declarations.innerClassSymbols;
      const inner = findSymbol(innerSymbols.all(), id, u32Cmp);
      if (inner !== null) {
        this.add(inner, { kind: DeclKind.Class, value: id });
        const own = bound.ownBindingOfDecoratedClass(inner);
        if (own !== null) this.add(own, { kind: DeclKind.Class, value: id });
      }
    }
  }

  addContainers(this: Pinned<StabilityPass>): void {
    const { hir, bound } = this;
    const list = hir.enums;
    const all: Lasting<Enum[]> = list !== null ? list.all() : [];
    for (let index = 0; index < all.length; index++) {
      const declaration = all[index];
      const decl: Decl = { kind: DeclKind.Enum, value: index >>> 0 };
      if ((declaration.flags & FLAGS_AMBIENT) === 0) {
        const symbol = bound.declaredBindingSymbol(decl);
        if (symbol !== null) this.addContainer(symbol, decl);
      }
    }
    const modules = hir.modules;
    const end = (modules !== null ? modules.all() : []).length;
    for (let index = 0; index < end; index++) {
      const decl: Decl = { kind: DeclKind.Module, value: index };
      if (bound.makesNamespaceObject(hir, index)) {
        const symbol = bound.declaredBindingSymbol(decl);
        if (symbol !== null) this.addContainer(symbol, decl);
      }
    }
    const boundAll = bound.runtime.tables!.declarations.containerParameters.all();
    for (const [, parameter] of boundAll) {
      const decls = bound.symbols.room[parameter].decls;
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
      if (decls2.length > 0) {
        const decl = decls2[0];
        this.add(parameter, decl);
      }
    }
  }

  addExpressions(this: Pinned<StabilityPass>): void {
    const declarations = this.bound.runtime.tables!.declarations;
    const all = declarations.declaredSymbols.all();
    for (const [decl, symbol] of all) if (decl.kind === DeclKind.ExportExpr) this.add(symbol, decl);
    const declarationsAll = declarations.importEqualsSymbols.all();
    for (let index = 0; index < declarationsAll.length; index++) {
      const symbol = declarationsAll[index];
      this.add(symbol, { kind: DeclKind.ImportEquals, value: index >>> 0 });
    }
  }

  isMappedWrapperParameter(this: Pinned<StabilityPass>, symbol: SymbolId): boolean {
    const runtime = this.bound.runtime;
    const tables = runtime.tables;
    const holds =
      tables!.fileUsesArguments &&
      hasMappedArguments(this.hir, { kind: CodeUnitKind.File }) &&
      findEntry(runtime.tables!.references.redeclaredCommonjsVariables.all(), symbol, u32Cmp) !== null;
    return holds;
  }

  classify(this: Pinned<StabilityPass>, symbol: SymbolId): BindingStability {
    const bound = this.bound;
    const kind = bound.bindingKind(symbol);
    switch (kind) {
      case BindingKind.NoBinding:
        return BindingStability.NoBinding;
      case BindingKind.Import:
        return BindingStability.Linked;
      default:
        break;
    }
    const container = bound.symbols.room[symbol].parent;
    if (symbolIdIsSome(container) && container !== bound.fileSymbol) return BindingStability.ContainerMember;
    const evalVisibleSymbols = bound.runtime.tables!.references.evalVisibleSymbols;
    if (!bindingKindIsImmutable(kind) && hasBit(evalVisibleSymbols.all(), symbol)) return BindingStability.VisibleToEval;
    if ((kind as BindingKind) === BindingKind.Parameter && bound.isMappedArgument(this.hir, symbol, true))
      return BindingStability.MappedArgument;
    if ((kind as BindingKind) === BindingKind.Var && this.isMappedWrapperParameter(symbol)) return BindingStability.MappedArgument;
    const bindingKind = kind as BindingKind;
    const isHoisted = bindingKind === BindingKind.Var || bindingKind === BindingKind.TypeScriptContainer;
    switch (this.initializers.room[symbol].kind) {
      case InitializersKind.One:
        return BindingStability.Stable;
      case InitializersKind.None:
        if (isHoisted) return BindingStability.Stable;
        return BindingStability.NotInitializedOnce;
      case InitializersKind.Several:
        return BindingStability.NotInitializedOnce;
    }
  }
}

export function computeStability(input: Pinned<RuntimeInput>): void {
  const pass = pinned(
    new StabilityPass(input.hir, input.bound, vecOf(filled(input.bound.symbols.length, { kind: InitializersKind.None }))),
  );
  pass.addPatterns();
  pass.addFunctions();
  pass.addClasses();
  pass.addContainers();
  pass.addExpressions();
  const end = pass.initializers.length;
  const stabilities = pinned(new Vec<BindingStability>());
  stabilities.reserve(end);
  for (let i = 0; i < end; i++) stabilities.push(pass.classify(i));
  for (const store of pass.bound.runtime.tables!.references.stores.all()) {
    const at = store.symbol;
    if (
      at < stabilities.length &&
      stabilities.room[at] === BindingStability.Stable &&
      !bindingKindIsImmutable(pass.bound.bindingKind(store.symbol))
    )
      stabilities.room[at] = BindingStability.Stored;
  }
  // Any code may store to the globals of a script, and read them.
  const scripts = pinned(fileInGlobalCode(input.hir));
  scripts.retain(it => it[1] === GlobalCode.Script);
  const globalCodes = scripts.all();
  for (const [function_] of globalCodes) {
    const scope = pass.bound.scopes.room[pass.bound.fns.room[function_].scope];
    const table = pass.bound.table(scope.locals);
    for (const [, local] of table) {
      if (isGlobalOfScript(pass.hir, pass.bound, local)) stabilities.room[local] = BindingStability.Stored as BindingStability;
    }
  }
  const initializerss = pass.initializers.all();
  const initializers = pinned(new Vec<Decl | null>());
  initializers.reserve(initializerss.length);
  for (const initializers2 of initializerss) {
    const decl = initializers2.kind === InitializersKind.One ? initializers2.value : null;
    initializers.push(decl);
  }
  const stability = input.bound.runtime.tables!.stability;
  stability.stabilities.become(stabilities);
  stability.initializers.become(initializers);
  const hasMappedArgument = stability.stabilities.all().includes(BindingStability.MappedArgument);
  input.bound.runtime.tables!.dependsOnSloppyMode ||= hasMappedArgument;
}

function isRepeated(hir: Pinned<FileInInArena>, bound: BoundInGrowable, statement: StmtId): boolean {
  let child: StmtId = statement;
  for (;;) {
    const parentOfStmt = bound.parentOfStmt(child);
    if (!(parentOfStmt.kind === ParentKind.Stmt && stmtIdIsSome(parentOfStmt.value))) {
      if (parentOfStmt.kind === ParentKind.FnBody || parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module)
        return false;
      return true;
    }
    const parent = parentOfStmt.value;
    const kind = hir.stmts[parent].kind;
    switch (kind.kind) {
      case StmtKindTag.For:
        if (kind.init !== child) return true;
        break;
      case StmtKindTag.Empty:
      case StmtKindTag.Debugger:
      case StmtKindTag.Expr:
      case StmtKindTag.Var:
      case StmtKindTag.Fn:
      case StmtKindTag.Class:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Enum:
      case StmtKindTag.Module:
      case StmtKindTag.Return:
      case StmtKindTag.If:
      case StmtKindTag.Block:
      case StmtKindTag.Switch:
      case StmtKindTag.Try:
      case StmtKindTag.Throw:
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
      case StmtKindTag.Labeled:
      case StmtKindTag.Import:
      case StmtKindTag.ImportEquals:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportDefault:
      case StmtKindTag.ExportAssign:
      case StmtKindTag.ExportAsNamespace:
      case StmtKindTag.With:
      case StmtKindTag.Directive:
        break;
      default:
        return true;
    }
    child = parent;
  }
}

function findPatternInitializer(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: PatId): BindingInitializer {
  "use noinline";
  const path = pinned(new Vec<u32>(64));
  let pattern: PatId = name;
  let declaration: VarDeclId;
  outer: for (;;) {
    const item = bound.patParent[pattern];
    switch (item.kind) {
      case PatParentKind.Var:
        declaration = item.value;
        break outer;
      case PatParentKind.Prop: {
        const { first: parent, second: property } = item;
        const bindingKey = fileInRuntimeBindingKey(hir, property);
        if (bindingKey.kind !== PropKeyKind.Name) return { kind: BindingInitializerKind.Opaque };
        const key = bindingKey.value;
        const property2 = hir.patProps[property];
        if (property2.isRest || exprIdIsSome(property2.default_)) return { kind: BindingInitializerKind.Opaque };
        path.push(key);
        pattern = parent;
        break;
      }
      case PatParentKind.Elem:
      case PatParentKind.Param:
      case PatParentKind.None:
        return { kind: BindingInitializerKind.Opaque };
    }
  }
  const source = exprIdSome(hir.varDecls[declaration].init);
  if (source === null) return { kind: BindingInitializerKind.Opaque };
  if (path.length === 0) return { kind: BindingInitializerKind.Expression, value: source };
  reversePart(path.room, 0, path.length);
  return { kind: BindingInitializerKind.PatternProperty, source, path };
}

export function findBindingInitializer(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, symbol: SymbolId): BindingInitializer {
  if (bound.bindingKind(symbol) === BindingKind.Import) return { kind: BindingInitializerKind.Import };
  const decl = bound.initializingDeclaration(symbol);
  if (decl === null) return { kind: BindingInitializerKind.Opaque };
  let name: PatId;
  switch (decl.kind) {
    case DeclKind.Class: {
      const class_ = decl.value;
      return { kind: BindingInitializerKind.Class, value: class_ };
    }
    case DeclKind.Fn: {
      const function_ = decl.value;
      return { kind: BindingInitializerKind.Function, value: function_ };
    }
    case DeclKind.Module: {
      const module = decl.value;
      return { kind: BindingInitializerKind.Namespace, value: module };
    }
    case DeclKind.Enum:
      return { kind: BindingInitializerKind.Enum, value: decl.value };
    case DeclKind.Var:
      name = decl.value;
      break;
    case DeclKind.Require:
      name = decl.value;
      break;
    case DeclKind.ExportExpr: {
      const statement = decl.value;
      const kind = hir.stmts[statement].kind;
      if (!(kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign)) {
        return { kind: BindingInitializerKind.Opaque };
      }
      return { kind: BindingInitializerKind.Expression, value: kind.value };
    }
    case DeclKind.ImportEquals: {
      const import_ = decl.value;
      const list = hir.importEquals;
      const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
      if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity) return { kind: BindingInitializerKind.EntityName, value: import_ };
      return { kind: BindingInitializerKind.Import };
    }
    default:
      return { kind: BindingInitializerKind.Opaque };
  }
  const item = bound.patParent[name];
  if (item.kind === PatParentKind.Var) {
    const declaration = item.value;
    const source = exprIdSome(hir.varDecls[declaration].init);
    if (source !== null) return { kind: BindingInitializerKind.Expression, value: source };
    return { kind: BindingInitializerKind.Opaque };
  }
  return findPatternInitializer(hir, bound, name);
}
