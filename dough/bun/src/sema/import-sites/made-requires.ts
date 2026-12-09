"use on demand";
"use among threads";
import { USIZE_MAX, holdsFor, isSomeAnd, orderOf } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { defined } from "../../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, filled, isSameList, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, int, subarray } from "dough";
import { u32AndExprIdCmpOrd2, u32Cmp } from "../../common/answers.ts";
import { OfSymbolIdAndMaybeAtomAtom, OfU32AndBooleanAndBooleanAndUsizeAndUsize } from "../../common/manuals.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { LocalKey } from "../../model/std/thread/local.ts";
import {
  KNOWN_default,
  KNOWN_undefined,
  Module,
  OfU32,
  type SemaAtom,
  URL,
  atomIsNone,
  atomIsSome,
  call as atomCall,
  createRequire,
  fileURLToPath,
  file_scheme,
  file_scheme_and_slashes,
  href,
  join,
  meta_dir,
  meta_dirname,
  meta_filename,
  module,
  node_module,
  node_path,
  node_url,
  path,
  pathToFileURL,
  require,
  resolve,
  url,
} from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  FnOwnerKind,
  ParentKind,
  PatParentKind,
  type SymbolId,
  symbolIdCmp,
} from "../bind/index.ts";
import {
  type Binding,
  BindingInitializerKind,
  BindingKind,
  BindingStability,
  BindingTag,
  CodeUnitKind,
  CommonJsVariable,
  StoreKindTag,
  type SymbolStore,
  equalsBinding,
  hasMappedArguments,
} from "../bind/runtime.ts";
import type { Decisions } from "../fold.ts";
import { outermostCast } from "../fold/known-sets.ts";
import {
  BinOp,
  type Call,
  Chain,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FLAGS_TYPE_ONLY,
  FnBodyKind,
  type FnId,
  FnKind,
  IdList,
  type ImportId,
  ImportedRequire,
  OtherValues,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  equalsPropKey,
  exprIdFrom,
  exprIdHash2,
  exprIdIsNone,
  exprIdSome,
  fileInBranches,
  fileInIdAt,
  importEqualsTargetSpec,
  otherValuesCmp,
  paramIdFrom,
  propIdFrom,
  stmtIdFrom,
} from "../hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { exprKind, findModulePrintedAsRequire, findRequestOfExports, isFreeCommonJs, isFreeName } from "./call-sites.ts";
import { findParameterKeyPath, findValuesPassedForPattern } from "./parameters.ts";
import { isOnlyTested } from "./touched-exports.ts";
import { namesRedeclaredRequire } from "./wrapper-variables.ts";
import { type FileInInArena, NodeDataKind } from "../node.ts";
import { sharedSortUnstable2, sharedSortUnstableByKey } from "../util.ts";

const AT_FIRST: boolean = false;

let IS_ASKING_WHOLE_FILE_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;

function IS_ASKING_WHOLE_FILE(): Pinned<LocalKey<boolean>> {
  return (IS_ASKING_WHOLE_FILE_HERE ??= pinned(new LocalKey<boolean>(AT_FIRST)));
}

function equalsOwnRequire(ownRequire: OwnRequire, ownRequire2: OwnRequire): boolean {
  switch (ownRequire.kind) {
    case OwnRequireKind.OfFile:
      return ownRequire2.kind === OwnRequireKind.OfFile;
    case OwnRequireKind.Made:
      return ownRequire2.kind === OwnRequireKind.Made;
    case OwnRequireKind.MadeForPath:
      return ownRequire2.kind === OwnRequireKind.MadeForPath && ownRequire.value === ownRequire2.value;
    case OwnRequireKind.MadeForChoice:
      return ownRequire2.kind === OwnRequireKind.MadeForChoice;
    case OwnRequireKind.OfOtherFile:
      return ownRequire2.kind === OwnRequireKind.OfOtherFile && ownRequire.value === ownRequire2.value;
    case OwnRequireKind.MadeInOtherFile:
      return ownRequire2.kind === OwnRequireKind.MadeInOtherFile && ownRequire.value === ownRequire2.value;
  }
}

function isNodeModule(specifier: SemaAtom): boolean {
  "use inline";
  return specifier === module || specifier === node_module;
}

export function settledSymbol(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): SymbolId | null {
  const kind = exprKind(hir, e);
  if (!(kind !== null && kind.kind === ExprKindTag.Ident)) return null;
  const binding = bound.binding(e);
  if (binding.kind !== BindingTag.Symbol) return null;
  const symbol = binding.value;
  if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: e }) !== null) return null;
  const bindingStability = bound.bindingStability(symbol);
  if (bindingStability === BindingStability.Stable || bindingStability === BindingStability.Linked) return symbol;
  return null;
}

export function findImportedExport(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  symbol: SymbolId,
): [SemaAtom, SemaAtom | null] | null {
  const all = bound.symbol(symbol).decls;
  let imported: [u32, u32 | null] | null = null;
  for (const item of all) {
    let atom: [SemaAtom, SemaAtom | null] | null;
    matched: {
      let import_: ImportId;
      switch (item.kind) {
        case DeclKind.ImportDefault:
          import_ = item.value;
          break;
        case DeclKind.ImportNamespace:
          import_ = item.value;
          break;
        case DeclKind.ImportSpec: {
          const spec = item.value;
          const spec2 = hir.importSpecs[spec];
          const import2 = hir.imports[spec2.import_];
          const export_ = spec2.imported !== KNOWN_default ? spec2.imported : null;
          atom = !spec2.typeOnly && !import2.typeOnly ? [import2.spec, export_] : null;
          break matched;
        }
        case DeclKind.ImportEquals: {
          const import2 = item.value;
          const list = hir.importEquals;
          const import3 = (list !== null ? list.all() : [])[import2];
          atom = (import3.flags & FLAGS_TYPE_ONLY) === 0 ? [importEqualsTargetSpec(import3.target), null] : null;
          break matched;
        }
        default:
          atom = null;
          break matched;
      }
      atom = !hir.imports[import_].typeOnly ? [hir.imports[import_].spec, null] : null;
    }
    if (atom !== null) {
      imported = atom;
      break;
    }
  }
  const atom = imported !== null ? (!atomIsNone(imported[0]) ? imported : null) : null;
  return atom;
}

function isImportMetaRequire(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const key = fileInMemberKey(hir, e);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name === require) {
      const kind = exprKind(hir, fileInSkipTypeAssertions(hir, object));
      if (kind !== null && kind.kind === ExprKindTag.ImportMeta) return true;
    }
  }
  return false;
}

export class StepsLeft implements Value {
  constructor(
    readonly parameters: usize,
    readonly requests: usize,
    readonly bindings: usize,
    readonly passesGetBuiltinModule: boolean,
    readonly passesChoices: boolean,
    readonly passesAnd: boolean,
    readonly passesLate: boolean,
  ) {}

  proofsAlone(): StepsLeft {
    "use inline";
    return new StepsLeft(
      this.parameters,
      this.requests,
      this.bindings,
      this.passesGetBuiltinModule,
      /* passesChoices */ false,
      /* passesAnd */ false,
      this.passesLate,
    );
  }

  isProofsAlone(): boolean {
    return !this.passesChoices && !this.passesAnd;
  }

  mostOtherValues(): OtherValues {
    "use inline";
    if (this.passesChoices) return OtherValues.Any;
    if (!(this.passesChoices as boolean) && (this.passesAnd as boolean)) return OtherValues.Falsy;
    return OtherValues.None;
  }

  withoutLate(): StepsLeft {
    "use inline";
    return new StepsLeft(
      this.parameters,
      this.requests,
      this.bindings,
      this.passesGetBuiltinModule,
      this.passesChoices,
      this.passesAnd,
      /* passesLate */ false,
    );
  }

  withoutChoices(): StepsLeft {
    "use inline";
    return new StepsLeft(
      this.parameters,
      this.requests,
      this.bindings,
      this.passesGetBuiltinModule,
      /* passesChoices */ false,
      this.passesAnd,
      this.passesLate,
    );
  }
}

const LONGEST_CHAIN_OF_PARAMETERS: usize = 3;

const LONGEST_CHAIN_OF_REQUESTS: usize = 3;

const LONGEST_CHAIN_OF_BINDINGS: usize = 8;

export const STEPS_LEFT_ALL: StepsLeft = new StepsLeft(
  LONGEST_CHAIN_OF_PARAMETERS,
  LONGEST_CHAIN_OF_REQUESTS,
  LONGEST_CHAIN_OF_BINDINGS,
  /* passesGetBuiltinModule */ true,
  /* passesChoices */ true,
  /* passesAnd */ true,
  /* passesLate */ true,
);

const enum ModuleFace {
  Namespace,
  Exports,
}

export class Text implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions> | null,
    readonly urlsHanded: Pinned<UrlsHanded> | null,
  ) {}

  static of(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, decisions: Pinned<Decisions> | null): Text {
    return new Text(hir, bound, decisions, /* urlsHanded */ null);
  }

  withUrlsHanded(urlsHanded: Pinned<UrlsHanded>): Text {
    "use inline";
    return new Text(this.hir, this.bound, this.decisions, urlsHanded);
  }

  findRequestedModule(e: ExprId, left: StepsLeft): [SemaAtom, ModuleFace] | null {
    const hir = this.hir;
    const kind = exprKind(hir, e);
    if (kind === null) return null;
    let argument: u32 | null;
    let face: ModuleFace;
    if (kind.kind === ExprKindTag.Await) {
      const promise = kind.value;
      const exprKind2 = exprKind(hir, fileInSkipTypeAssertions(hir, promise));
      if (exprKind2 === null) return null;
      if (exprKind2.kind === ExprKindTag.ImportCall) {
        const range = exprKind2.args.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        argument = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
        face = ModuleFace.Namespace;
      } else {
        return null;
      }
    } else if (kind.kind === ExprKindTag.Call) {
      if (left.requests < 1) return null;
      const requests = left.requests - 1;
      const text = Text.of(hir, this.bound, null);
      const argument2 = findRequestOfExports(
        text,
        e,
        new StepsLeft(
          left.parameters,
          requests,
          left.bindings,
          left.passesGetBuiltinModule,
          left.passesChoices,
          left.passesAnd,
          left.passesLate,
        ),
      );
      argument = argument2;
      face = ModuleFace.Exports;
    } else {
      return null;
    }
    if (argument === null) return null;
    const argumentExprKind = exprKind(hir, argument);
    if (argumentExprKind === null) return null;
    if (argumentExprKind.kind === ExprKindTag.String) {
      const specifier = argumentExprKind.value;
      return [specifier, face];
    }
    return null;
  }

  findNamesReadOffModule(e: ExprId, left: StepsLeft): [SemaAtom, ModuleFace, Pinned<Vec<SemaAtom>>] | null {
    const { hir, bound } = this;
    const names = pinned(new Vec<u32>(64));
    let e2: ExprId = e;
    const end = LONGEST_CHAIN_OF_BINDINGS + 1;
    for (let i = 0; i < end; i++) {
      e2 = fileInSkipTypeAssertions(hir, e2);
      for (;;) {
        const exprId = fileInMemberKey(hir, e2);
        if (exprId === null) break;
        const [object, key] = exprId;
        if (key.kind !== MemberKeyKind.Name) return null;
        const name = key.value;
        names.push(name);
        e2 = fileInSkipTypeAssertions(hir, object);
      }
      const returned = iifeReturnValue(hir, e2);
      if (returned !== null) {
        e2 = returned;
        continue;
      }
      const symbol = settledSymbol(hir, bound, e2);
      if (symbol === null) {
        const requestedModule = this.findRequestedModule(e2, left);
        if (requestedModule === null) return null;
        const [specifier, face] = requestedModule;
        return [specifier, face, names];
      }
      const bindingInitializer = bound.bindingInitializer(hir, symbol);
      switch (bindingInitializer.kind) {
        case BindingInitializerKind.Import: {
          const importedExport = findImportedExport(hir, bound, symbol);
          if (importedExport === null) return null;
          const [specifier, export_] = importedExport;
          if (export_ !== null) names.push(export_);
          const declarations = bound.symbol(symbol).decls;
          const face =
            export_ !== null || declarations.some(x => x.kind === DeclKind.ImportNamespace) ? ModuleFace.Namespace : ModuleFace.Exports;
          return [specifier, face, names];
        }
        case BindingInitializerKind.Expression:
          e2 = bindingInitializer.value;
          break;
        case BindingInitializerKind.PatternProperty: {
          const source = bindingInitializer.source;
          const all = bindingInitializer.path.all();
          for (let i2 = all.length - 1; i2 >= 0; i2--) names.push(all[i2]);
          e2 = source;
          break;
        }
        default:
          return null;
      }
    }
    return null;
  }

  findExportReadOffModule(e: ExprId, left: StepsLeft, modules: [SemaAtom, SemaAtom]): SemaAtom | null {
    const namesReadOffModule = this.findNamesReadOffModule(e, left);
    if (namesReadOffModule === null) return null;
    const [specifier, face, names] = namesReadOffModule;
    if (names.length === 0) return null;
    const export_ = names.room[0];
    const before = subarray(names.room, 1, names.length);
    let isExport: boolean;
    if (before.length === 0) {
      isExport = true;
    } else if (before.length === 1) {
      const first = before[0];
      isExport = face === ModuleFace.Namespace && first === KNOWN_default;
    } else {
      isExport = false;
    }
    return isExport && (specifier === modules[0] || specifier === modules[1]) ? export_ : null;
  }

  isCreateRequire(e: ExprId, left: StepsLeft): boolean {
    const callee = fileInSkipTypeAssertions(this.hir, e);
    const key = fileInMemberKey(this.hir, callee);
    if (key !== null) {
      const key2 = key[1];
      if (!(key2.kind === MemberKeyKind.Name && key2.value === createRequire)) return false;
    }
    const namesReadOffModule = this.findNamesReadOffModule(e, left);
    if (namesReadOffModule === null) return false;
    const [specifier, face, names] = namesReadOffModule;
    if (names.length === 0) return false;
    const last = names.room[0];
    const before = subarray(names.room, 1, names.length);
    let before2: Lasting<SemaAtom[]>;
    done: {
      if (before.length > 0) {
        const first = before[before.length - 1];
        const later = subarray(before, 0, before.length - 1);
        if (face === ModuleFace.Namespace && first === KNOWN_default) {
          before2 = later;
          break done;
        }
      }
      before2 = before;
    }
    return isNodeModule(specifier) && last === createRequire && before2.every(x => x === Module);
  }
}

export class UrlsHanded implements Value {
  constructor(
    readonly known: Inline<Pinned<HashMap<[SymbolId, SemaAtom | null], boolean, typeof OfSymbolIdAndMaybeAtomAtom>>>,
    public foundOwnFile: boolean,
  ) {}

  static default(): UrlsHanded {
    return new UrlsHanded(HashMap.default2(OfSymbolIdAndMaybeAtomAtom), false);
  }
}

export function mayBeModified(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, variable: CommonJsVariable): boolean {
  const isRedeclared = bound.runtime.redeclaredCommonjsVariables().some(x => x[1] === variable);
  const variable2: Binding = { kind: BindingTag.CommonJs, value: variable };
  const unboundNameStores = bound.runtime.unboundNameStores();
  return (
    isRedeclared ||
    unboundNameStores.some(x => equalsBinding(bound.binding(x[0]), variable2)) ||
    bound.runtime.evalScopes().length !== 0 ||
    (bound.fileUsesArguments() && hasMappedArguments(hir, { kind: CodeUnitKind.File }))
  );
}

function isExported(bound: Pinned<BoundInInArena>, holder: SymbolId): boolean {
  const exports = bound.table(bound.symbol(bound.fileSymbol).exports);
  let found: boolean = false;
  for (const [, symbol] of exports) {
    const boundFound = bound.symbol(symbol).decls.some(item => {
      const holds =
        item.kind === DeclKind.ExportSpec
          ? equalsBinding(bound.exportedBinding(item.value), { kind: BindingTag.Symbol, value: holder })
          : item.kind === DeclKind.Var
            ? bound.declaredSymbol(item) === holder
            : false;
      return holds;
    });
    if (boundFound) {
      found = true;
      break;
    }
  }
  return found;
}

function isOnlyCalledOrRead(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: ExprId, bindingsLeft: usize): boolean {
  let function2: ExprId = function_;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(function2);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) === null) break;
    function2 = parent;
  }
  const parentOfExpr = bound.parentOfExpr(function2);
  if (parentOfExpr.kind !== ParentKind.Expr) {
    if (parentOfExpr.kind === ParentKind.VarInit) {
      const declaration = parentOfExpr.value;
      if (bindingsLeft > 0) {
        const pattern = hir.varDecls[declaration].pat;
        const holder = bound.declaredSymbol({ kind: DeclKind.Var, value: pattern });
        const kind = hir.pats[pattern].kind;
        const holds =
          kind.kind === PatKindTag.Ident &&
          bound.bindingStability(holder) === BindingStability.Stable &&
          !isExported(bound, holder) &&
          allFrom(
            0,
            hir.exprs.length,
            i =>
              !bound.isEvaluatedIdent(i) ||
              !equalsBinding(bound.binding(i), { kind: BindingTag.Symbol, value: holder }) ||
              isOnlyCalledOrRead(hir, bound, i, bindingsLeft - 1),
          );
        return holds;
      }
    }
    return false;
  }
  const user = parentOfExpr.value;
  const kind = exprKind(hir, user);
  if (kind !== null && kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return hir.calls[call].callee === function2;
  }
  if (kind !== null && kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) return true;
  if (kind !== null && (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) && kind.obj === function2) {
    let member: ExprId = user;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(member);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const parent = parentOfExpr.value;
      if (fileInTypeAssertionOperand(hir, parent) === null) break;
      member = parent;
    }
    const parentOfExpr = bound.parentOfExpr(member);
    let isDeleted: boolean = false;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const above = parentOfExpr.value;
      const kind = exprKind(hir, above);
      if (kind !== null && kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) isDeleted = true;
    }
    return !isDeleted && bound.getAssignmentTarget(hir, member) === null;
  }
  return false;
}

export function mayRequireGetMembers(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): boolean {
  "use inline";
  return bound.mayRequireGetMembers(() => computeMayRequireGetMembers(hir, bound));
}

function computeMayRequireGetMembers(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): boolean {
  const ownRequire: Binding = { kind: BindingTag.CommonJs, value: CommonJsVariable.Require };
  const all = bound.identBindings();
  const holds =
    bound.importMetaMayBeModified() ||
    bound.runtime.evalScopes().length !== 0 ||
    all.some(x => equalsBinding(x[1], ownRequire) && !isOnlyCalledOrRead(hir, bound, x[0], LONGEST_CHAIN_OF_BINDINGS)) ||
    anyFrom(0, hir.exprs.length, i => isImportMetaRequire(hir, i) && !isOnlyCalledOrRead(hir, bound, i, LONGEST_CHAIN_OF_BINDINGS));
  return holds;
}

export function namesOwnFile(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  "use inline";
  const text = Text.of(hir, bound, null);
  return namesOwnFileBehind(text, e, LONGEST_CHAIN_OF_BINDINGS, STEPS_LEFT_ALL);
}

function namesOwnFileBehind(text: Text, e: ExprId, conversionsLeft: usize, left: StepsLeft): boolean {
  const first = fileInSkipTypeAssertions(text.hir, e);
  const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(text.hir, text.bound, given)));
  const most = LONGEST_CHAIN_OF_BINDINGS + 1;
  let found: boolean = false;
  let count = 0;
  while (count < most) {
    const next = chain.iteratorNext();
    if (next === null) break;
    count++;
    if (isWrittenAsOwnFile(text, next, conversionsLeft, left)) {
      found = true;
      break;
    }
  }
  return found;
}

function isImportMetaPath(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const key = fileInMemberKey(hir, e);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name === url || name === meta_filename || name === path) {
      const kind = exprKind(hir, fileInSkipTypeAssertions(hir, object));
      if (kind !== null && kind.kind === ExprKindTag.ImportMeta) return true;
    }
  }
  return false;
}

function isWrittenAsOwnFile(text: Text, e: ExprId, conversionsLeft: usize, left: StepsLeft): boolean {
  const { hir, bound } = text;
  if (isFreeCommonJs(hir, bound, e, CommonJsVariable.Filename)) return !mayBeModified(hir, bound, CommonJsVariable.Filename);
  if (isImportMetaPath(hir, e)) return !bound.importMetaMayBeModified();
  if (conversionsLeft < 1) return false;
  const conversionsLeft2 = conversionsLeft - 1;
  const key = fileInMemberKey(hir, e);
  if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === href) {
    const url = key[0];
    const first = fileInSkipTypeAssertions(hir, url);
    const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
    const most = LONGEST_CHAIN_OF_BINDINGS + 1;
    let found: boolean = false;
    let count = 0;
    while (count < most) {
      const url = chain.iteratorNext();
      if (url === null) break;
      count++;
      const kind = exprKind(hir, url);
      let makesUrl: boolean;
      if (kind !== null && kind.kind === ExprKindTag.New) {
        makesUrl = true;
      } else if (kind !== null && kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const export_ = text.findExportReadOffModule(hir.calls[call].callee, left, URL_MODULES);
        makesUrl = export_ === pathToFileURL;
      } else {
        makesUrl = false;
      }
      if (makesUrl && isWrittenAsOwnFile(text, url, conversionsLeft2, left)) {
        found = true;
        break;
      }
    }
    return found;
  }
  const kind = exprKind(hir, e);
  if (kind !== null && kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
    const { left: scheme, right: path } = kind;
    const exprKind2 = exprKind(hir, fileInSkipTypeAssertions(hir, scheme));
    if (!(
      exprKind2 !== null &&
      exprKind2.kind === ExprKindTag.String &&
      (exprKind2.value === file_scheme || exprKind2.value === file_scheme_and_slashes)
    ))
      return false;
    const first = fileInSkipTypeAssertions(hir, path);
    const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
    const most = LONGEST_CHAIN_OF_BINDINGS + 1;
    let found: boolean = false;
    let count = 0;
    while (count < most) {
      const url = chain.iteratorNext();
      if (url === null) break;
      count++;
      if (isPathOfOwnFile(text, url, conversionsLeft2, left)) {
        found = true;
        break;
      }
    }
    return found;
  }
  const exprKind2 = exprKind(hir, e);
  let call: Call;
  let isConversion: boolean;
  if (exprKind2 !== null && exprKind2.kind === ExprKindTag.Call) {
    const call2 = exprKind2.value;
    const call3 = hir.calls[call2];
    const export_ = text.findExportReadOffModule(call3.callee, left, URL_MODULES);
    if (export_ === pathToFileURL) {
      if (call3.args.len !== 1) return false;
      const first = fileInSkipTypeAssertions(hir, fileInIdAt(hir, call3.args, 0));
      const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
      const most = LONGEST_CHAIN_OF_BINDINGS + 1;
      let found: boolean = false;
      let count = 0;
      while (count < most) {
        const url = chain.iteratorNext();
        if (url === null) break;
        count++;
        if (isPathOfOwnFile(text, url, conversionsLeft2, left)) {
          found = true;
          break;
        }
      }
      return found;
    }
    call = call3;
    isConversion = export_ === fileURLToPath;
  } else if (exprKind2 !== null && exprKind2.kind === ExprKindTag.New) {
    const call2 = exprKind2.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call2].callee);
    call = hir.calls[call2];
    isConversion = isFreeName(hir, bound, callee, [URL]);
  } else {
    return false;
  }
  return isConversion && call.args.len === 1 && namesOwnFileBehind(text, fileInIdAt(hir, call.args, 0), conversionsLeft2, left);
}

function isPathOfOwnFile(text: Text, e: ExprId, conversionsLeft: usize, left: StepsLeft): boolean {
  const hir = text.hir;
  const key = fileInMemberKey(hir, e);
  let isUrl: boolean = false;
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const name = getValueOfMemberKey(key[1]);
    if (name === url || name === href) isUrl = true;
  }
  const kind = exprKind(hir, e);
  let isPath: boolean;
  if (kind !== null && kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const export_ = text.findExportReadOffModule(hir.calls[call].callee, left, URL_MODULES);
    isPath = export_ === fileURLToPath;
  } else if (kind !== null && (kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.Binary)) {
    isPath = false;
  } else {
    isPath = !isUrl;
  }
  return isPath && isWrittenAsOwnFile(text, e, conversionsLeft, left);
}

const URL_MODULES: [SemaAtom, SemaAtom] = [url, node_url];

const PATH_MODULES: [SemaAtom, SemaAtom] = [path, node_path];

function namesOwnFolder(text: Text, e: ExprId, left: StepsLeft): boolean {
  const { hir, bound } = text;
  if (isFreeCommonJs(hir, bound, e, CommonJsVariable.Dirname)) return !mayBeModified(hir, bound, CommonJsVariable.Dirname);
  const kind = exprKind(hir, e);
  if (kind !== null && kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const call2 = hir.calls[call];
    const export_ = text.findExportReadOffModule(call2.callee, left, PATH_MODULES);
    const range = call2.args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const file = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    return (
      call2.args.len === 1 && export_ === meta_dirname && file !== null && namesOwnFileBehind(text, file, LONGEST_CHAIN_OF_BINDINGS, left)
    );
  }
  const exprKind2 = exprKind(hir, e);
  let holds: boolean = false;
  if (exprKind2 !== null && exprKind2.kind === ExprKindTag.Dot && exprKind2.chain === Chain.No) {
    const { obj, name } = exprKind2;
    if (name === meta_dir || name === meta_dirname) {
      const kind = exprKind(hir, fileInSkipTypeAssertions(hir, obj));
      if (kind !== null && kind.kind === ExprKindTag.ImportMeta) holds = true;
    }
  }
  return holds && !bound.importMetaMayBeModified();
}

function startsAtOwnFolder(text: Text, e: ExprId, partsLeft: usize, left: StepsLeft): boolean {
  const { hir, bound } = text;
  if (partsLeft < 1) return false;
  const partsLeft2 = partsLeft - 1;
  const first = fileInSkipTypeAssertions(hir, e);
  const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
  const most = LONGEST_CHAIN_OF_BINDINGS + 1;
  let found: boolean = false;
  let count = 0;
  while (count < most) {
    const next = chain.iteratorNext();
    if (next === null) break;
    count++;
    const kind = exprKind(hir, next);
    let first: ExprId | null;
    if (kind !== null && kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
      first = kind.left;
    } else if (kind !== null && kind.kind === ExprKindTag.Template) {
      const range = kind.exprs.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      first = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    } else if (kind !== null && kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const callee = hir.calls[call].callee;
      const export_ = text.findExportReadOffModule(callee, left, PATH_MODULES);
      const joins = export_ === join || export_ === resolve;
      const isPathOfUrl = hir.calls[call].args.len === 1 && text.findExportReadOffModule(callee, left, URL_MODULES) === fileURLToPath;
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      first = rangeFrom < to && (joins || isPathOfUrl) ? exprIdFrom(ids[rangeFrom]) : null;
    } else {
      first = null;
    }
    const nextExprKind = exprKind(hir, next);
    const isUrlFromOwnFile =
      nextExprKind !== null &&
      nextExprKind.kind === ExprKindTag.New &&
      hir.calls[nextExprKind.value].args.len === 2 &&
      isFreeName(hir, bound, fileInSkipTypeAssertions(hir, hir.calls[nextExprKind.value].callee), [URL]) &&
      namesOwnFileBehind(text, fileInIdAt(hir, hir.calls[nextExprKind.value].args, 1), partsLeft2, left);
    if (namesOwnFolder(text, next, left) || isUrlFromOwnFile || (first !== null && startsAtOwnFolder(text, first, partsLeft2, left))) {
      found = true;
      break;
    }
  }
  return found;
}

function findArgumentsOfCreateRequire(text: Text, e: ExprId, left: StepsLeft): IdList<ExprId> | null {
  const hir = text.hir;
  const kind = exprKind(hir, fileInSkipTypeAssertions(hir, e));
  if (!(kind !== null && kind.kind === ExprKindTag.Call)) return null;
  const call = kind.value;
  const call2 = hir.calls[call];
  const { callee, args } = call2;
  let e2: ExprId = callee;
  for (;;) {
    const kind = exprKind(hir, fileInSkipTypeAssertions(hir, e2));
    if (!(kind !== null && kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) break;
    e2 = kind.right;
  }
  const callee2 = fileInSkipTypeAssertions(hir, e2);
  if (text.isCreateRequire(callee2, left)) return args;
  const key = fileInMemberKey(hir, callee2);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === atomCall)) return null;
  const function_ = key[0];
  const range = args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const receiver = exprIdFrom(ids[rangeFrom]);
  const receiverExprKind = exprKind(hir, receiver);
  let isCall = !(receiverExprKind === null || (receiverExprKind !== null && receiverExprKind.kind === ExprKindTag.Spread));
  if (isCall) {
    let e: ExprId = function_;
    for (;;) {
      const kind = exprKind(hir, fileInSkipTypeAssertions(hir, e));
      if (!(kind !== null && kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) break;
      e = kind.right;
    }
    isCall = text.isCreateRequire(fileInSkipTypeAssertions(hir, e), left);
  }
  return isCall ? IdList.new<ExprId>((args.start + 1) >>> 0, (args.len - 1) >>> 0) : null;
}

function findMadeRequire(text: Text, e: ExprId, left: StepsLeft): OwnRequire | null {
  const arguments_ = findArgumentsOfCreateRequire(text, e, left);
  if (arguments_ === null) return null;
  const range = arguments_.range();
  const ids = text.hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const base = exprIdFrom(ids[rangeFrom]);
  if (namesOwnFileBehind(text, base, LONGEST_CHAIN_OF_BINDINGS, left) || isHandedOwnFileByCallsInSight(text, base, left)) {
    return { kind: OwnRequireKind.Made };
  }
  if (startsAtOwnFolder(text, base, LONGEST_CHAIN_OF_BINDINGS, left)) return { kind: OwnRequireKind.MadeForPath, value: base };
  return null;
}

function findIdentifiersWritten(hir: Pinned<FileInInArena>, name: SemaAtom): Vec<ExprId> {
  if (hir.lazy.cells.identifiersByNameAt[0] === null) {
    const turn = beginOnce(addressOfElement(hir.lazy.cells.identifiersByNameAt, 0));
    try {
      if (hir.lazy.cells.identifiersByNameAt[0] === null) {
        hir.lazy.cells.identifiersByNameAt[0] = null;
        const all = hir.exprs;
        const count = all.length;
        const vec = pinned(new Vec<[u32, u32]>());
        for (let item = 0; item < count; item++) {
          const written = all[item];
          const kind = written.kind;
          const atom: [SemaAtom, ExprId] | null = kind.kind === ExprKindTag.Ident ? [kind.value, item] : null;
          if (atom === null) continue;
          vec.push(atom);
        }
        sharedSortUnstableByKey(vec.all(), (it: [SemaAtom, ExprId]): [u32, ExprId] => [it[0], it[1]], u32AndExprIdCmpOrd2);
        hir.lazy.cells.identifiersByNameAt[0] = vec.all();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const all = hir.lazy.cells.identifiersByNameAt[0]!;
  const first = partitionPoint(all, 0, all.length, it => it[0] < name);
  const count = partitionPoint(all, first, all.length, it => it[0] === name);
  const to = first + count;
  const vec = pinned(new Vec<u32>());
  vec.reserve(Math.max(to - first, 0));
  for (let i = first; i < to; i++) vec.push(all[i][1]);
  return vec.moved();
}

function isHandedOwnFileByCallsInSight(text: Text, base: ExprId, left: StepsLeft): boolean {
  const { hir, bound, decisions, urlsHanded } = text;
  if (!(left.passesLate && decisions !== null && urlsHanded !== null)) return false;
  const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => findIdentifiersWritten(hir, name);
  let isHanded: boolean = false;
  const walked = pinned(new Vec<[[u32, u32 | null], usize, boolean]>());
  const places = pinned(
    HashMap.default2<[SymbolId, SemaAtom | null], usize, typeof OfSymbolIdAndMaybeAtomAtom>(OfSymbolIdAndMaybeAtomAtom),
  );
  const toAsk = pinned(vecOf<[u32, usize]>([[base, USIZE_MAX]]));
  let refused: usize | null;
  outer: for (;;) {
    const exprId = toAsk.length > 0 ? toAsk.pop() : null;
    if (exprId === null) {
      refused = null;
      break;
    }
    const [value, asker] = exprId;
    let reachesOwnFile = namesOwnFileBehind(text, value, LONGEST_CHAIN_OF_BINDINGS, STEPS_LEFT_ALL);
    if (!reachesOwnFile) {
      const value2 = fileInSkipTypeAssertions(hir, value);
      const exprId = fileInMemberKey(hir, value2);
      let mention: u32;
      let key: u32 | null;
      if (exprId !== null && exprId[1].kind === MemberKeyKind.Name) {
        const object = exprId[0];
        const key2 = getValueOfMemberKey(exprId[1]);
        mention = fileInSkipTypeAssertions(hir, object);
        key = key2;
      } else {
        if (exprId !== null) {
          refused = asker;
          break;
        }
        mention = value2;
        key = null;
      }
      const key2 = key;
      const kind = exprKind(hir, mention);
      const binding = bound.binding(mention);
      if (!(kind !== null && kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) {
        refused = asker;
        break;
      }
      const name = kind.value;
      const parameter = binding.value;
      const known = urlsHanded.known.get([parameter, key2]);
      const placesX = places.find([parameter, key2]);
      if (placesX !== null) {
        const place = places.rows.values.room[placesX];
        reachesOwnFile = walked.room[place][2];
      } else if (placesX === null && known !== null && known) {
        reachesOwnFile = true;
      } else {
        if (placesX === null && known !== null && !known) {
          refused = asker;
          break;
        }
        const place = walked.length;
        walked.push([[parameter, key2], asker, false]);
        places.insert([parameter, key2], place);
        if (key2 !== null && !isOnlyReadByMember(hir, bound, parameter, name, given => false)) {
          refused = place;
          break;
        }
        const parameterKeyPath = findParameterKeyPath(hir, bound, mention);
        const passed =
          parameterKeyPath !== null ? findValuesPassedForPattern(hir, bound, decisions, parameterKeyPath, findWritten, true) : null;
        if (passed === null) {
          refused = place;
          break;
        }
        const [values, path] = passed;
        for (const value of values.all()) {
          const all = path.all();
          const all2: Lasting<u32[]> = key2 !== null ? [key2] : [];
          let sum: u32 | null = value;
          outer3: {
            for (const item of all) {
              if (sum === null) break outer3;
              sum = findValueWrittenUnder(hir, sum, item);
            }
            for (const item of all2) {
              if (sum === null) break outer3;
              sum = findValueWrittenUnder(hir, sum, item);
            }
          }
          if (sum !== null) {
            toAsk.push([sum, place]);
          } else {
            refused = place;
            break outer;
          }
        }
      }
    }
    if (reachesOwnFile) {
      let place: usize = asker;
      for (;;) {
        if (place >= walked.length) break;
        if (!!walked.room[place][2]) break;
        walked.room[place] = [walked.room[place][0], walked.room[place][1], true];
        place = walked.room[place][1];
      }
      isHanded ||= place === USIZE_MAX;
    }
  }
  const known = urlsHanded.known;
  if (refused !== null) {
    let place: usize = refused;
    for (;;) {
      if (place >= walked.length) break;
      const it = walked.room[place];
      known.insert(it[0], false);
      place = it[1];
    }
    return false;
  }
  for (const item of walked.all()) {
    if (!item[2]) continue;
    const k = item[0];
    known.insert(k, true);
  }
  if (isHanded) urlsHanded.foundOwnFile = true;
  return isHanded;
}

export function isOnlyReadByMember(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  object: SymbolId,
  name: SemaAtom,
  isOtherRead: (a: ExprId) => boolean,
): boolean {
  const found = findIdentifiersWritten(hir, name)
    .all()
    .every(item => {
      if (!bound.isEvaluatedIdent(item) || !equalsBinding(bound.binding(item), { kind: BindingTag.Symbol, value: object })) return true;
      const parentOfExpr = bound.parentOfExpr(item);
      if (parentOfExpr.kind !== ParentKind.Expr) return isOtherRead(item);
      const member = parentOfExpr.value;
      const key = fileInMemberKey(hir, member);
      let holds: boolean = key !== null && key[0] === item;
      if (holds) {
        const parentOfExpr = bound.parentOfExpr(member);
        let holds2: boolean;
        if (parentOfExpr.kind === ParentKind.Expr) {
          const user = parentOfExpr.value;
          const kind = exprKind(hir, user);
          if (kind !== null && kind.kind === ExprKindTag.Call) {
            const call = kind.value;
            holds2 = hir.calls[call].callee === member;
          } else if ((kind !== null && kind.kind === ExprKindTag.TaggedTemplate) || kind === null) {
            holds2 = true;
          } else {
            holds2 = false;
          }
        } else {
          holds2 = false;
        }
        holds = !holds2;
      }
      return holds && isOnlyCalledOrRead(hir, bound, item, 0);
    });
  return found;
}

/** Returns where the file mentions `object`, whose name is `name`. */
export function findMentionsOf(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: SymbolId, name: SemaAtom): Vec<ExprId> {
  const mentions = pinned(findIdentifiersWritten(hir, name));
  mentions.retain(given => bound.isEvaluatedIdent(given));
  mentions.retain(given => equalsBinding(bound.binding(given), { kind: BindingTag.Symbol, value: object }));
  return mentions.moved();
}

function findValueWrittenUnder(hir: Pinned<FileInInArena>, object: ExprId, key: SemaAtom): ExprId | null {
  const kind = exprKind(hir, fileInSkipTypeAssertions(hir, object));
  if (!(kind !== null && kind.kind === ExprKindTag.Object)) return null;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: boolean = true;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const kind = hir.props[id].kind;
    if (!((kind === PropKind.Init || kind === PropKind.Shorthand) && hir.props[id].key.kind === PropKeyKind.Name)) {
      found = false;
      break;
    }
  }
  const fromStart = properties.start;
  const end2 = (properties.start + properties.len) >>> 0;
  const all: Pinned<Vec<PropId>> = new Vec<u32>();
  all.reserve(Math.max(end2 - fromStart, 0));
  for (let i = fromStart; i < end2; i++) all.push(propIdFrom(i));
  let left = all.all();
  let property: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (!equalsPropKey(hir.props[item].key, { kind: PropKeyKind.Name, value: key })) continue;
    property = item;
    break;
  }
  let result: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (!equalsPropKey(hir.props[item].key, { kind: PropKeyKind.Name, value: key })) continue;
    result = item;
    break;
  }
  if (found && property !== null && result === null) return hir.props[property].value;
  return null;
}

function findRequireMadeForChoice(text: Text, call: ExprId, left: StepsLeft): OwnRequire | null {
  "use inline";
  return mayUseOwnFile(text, call, left, true) ? { kind: OwnRequireKind.MadeForChoice } : null;
}

/** `asksRun`: where something may modify `import.meta`, the run asks whether the base is the own file. */
function mayUseOwnFile(text: Text, call: ExprId, left: StepsLeft, asksRun: boolean): boolean {
  const hir = text.hir;
  const isHeld = findNameThatTakes(hir, text.bound, call) !== null;
  const arguments_ = findArgumentsOfCreateRequire(text, call, left);
  let base: ExprId | null;
  if (arguments_ !== null) {
    const range = arguments_.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    base = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
  } else {
    base = null;
  }
  let holds: boolean = left.passesChoices && (isHeld || asksRun);
  if (holds) {
    if (base !== null) {
      const steps = LONGEST_CHAIN_OF_BINDINGS;
      holds = mayNameOwnFile(text, base, steps, left, [isHeld, asksRun]);
    } else {
      holds = false;
    }
  }
  return holds;
}

function mayNameOwnFile(text: Text, e: ExprId, stepsLeft: usize, left: StepsLeft, given: [boolean, boolean]): boolean {
  const [converts, asksRun] = given;
  const { hir, bound } = text;
  if (stepsLeft < 1) return false;
  const stepsLeft2 = stepsLeft - 1;
  const first = fileInSkipTypeAssertions(hir, e);
  const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
  const most = LONGEST_CHAIN_OF_BINDINGS + 1;
  let found: boolean = false;
  let count = 0;
  while (count < most) {
    const next = chain.iteratorNext();
    if (next === null) break;
    count++;
    let holds: boolean;
    if ((asksRun && isImportMetaPath(hir, next)) || isWrittenAsOwnFile(text, next, LONGEST_CHAIN_OF_BINDINGS, left)) {
      holds = true;
    } else {
      const kind = exprKind(hir, next);
      let parts: [ExprId | null, ExprId | null];
      if (kind !== null && kind.kind === ExprKindTag.Cond) {
        const branches2 = fileInBranches(hir, kind.branches);
        parts = [branches2.yes, branches2.no];
      } else if (
        kind !== null &&
        kind.kind === ExprKindTag.Binary &&
        (kind.op === BinOp.Or || kind.op === BinOp.Nullish || kind.op === BinOp.And || kind.op === BinOp.Comma)
      ) {
        const { left: first, right: second } = kind;
        parts = [first, second];
      } else if (!converts) {
        parts = [null, null];
      } else if (kind !== null && kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
        const { left: first, right: second } = kind;
        parts = [first, second];
      } else if (kind !== null && kind.kind === ExprKindTag.Template) {
        const range = kind.exprs.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        parts = [rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null, null];
      } else if (kind !== null && kind.kind === ExprKindTag.Dot && kind.name === href) {
        parts = [kind.obj, null];
      } else if (kind !== null && kind.kind === ExprKindTag.New) {
        const call = kind.value;
        const call2 = hir.calls[call];
        parts = [call2.args.len === 1 ? fileInIdAt(hir, call2.args, 0) : null, null];
      } else if (kind !== null && kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const callee = followSettledBindings(hir, bound, hir.calls[call].callee);
        const call2 = hir.calls[call];
        parts = [(call2.args.len as usize) === 1 ? fileInIdAt(hir, call2.args, 0) : null, returnValueOf(hir, hir.calls[call], callee)];
      } else {
        parts = [null, null];
      }
      let holds2: boolean = false;
      for (const item of [parts[0], parts[1]] as const) {
        if (item === null) continue;
        if (mayNameOwnFile(text, item, stepsLeft2, left, [converts, asksRun])) {
          holds2 = true;
          break;
        }
      }
      holds = holds2;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function isCallOfCreateRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: ExprId): boolean {
  "use inline";
  return findArgumentsOfCreateRequire(Text.of(hir, bound, null), call, STEPS_LEFT_ALL) !== null;
}

function findBaseThatACallMadeOfOwnFile(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: ExprId): usize | null {
  const text = Text.of(hir, bound, null);
  const kind = exprKind(hir, call);
  if (kind === null) return null;
  if (kind.kind !== ExprKindTag.Call) return null;
  const written = kind.value;
  const given = findArgumentsOfCreateRequire(text, call, STEPS_LEFT_ALL);
  if (given === null) return null;
  const range = given.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const base = exprIdFrom(ids[rangeFrom]);
  return namesOwnFileBehind(text, base, LONGEST_CHAIN_OF_BINDINGS, STEPS_LEFT_ALL) && !namesOwnFileBehind(text, base, 0, STEPS_LEFT_ALL)
    ? (given.start - hir.calls[written].args.start) >>> 0
    : null;
}

export function mayCallHaveMadeBaseOfRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, made: ExprId): boolean {
  const first = fileInSkipTypeAssertions(hir, made);
  const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
  const most = LONGEST_CHAIN_OF_BINDINGS + 1;
  let call: u32 | null = null;
  let count = 0;
  let count2 = 0;
  while (count < LONGEST_CHAIN_OF_BINDINGS) {
    if (count2 >= most) break;
    const next = chain.iteratorNext();
    if (next === null) break;
    count2++;
    count++;
    call = next;
  }
  return call === null || !isCallOfCreateRequire(hir, bound, call) || findBaseThatACallMadeOfOwnFile(hir, bound, call) !== null;
}

export const enum OwnRequireKind {
  OfFile,
  Made,
  MadeForPath,
  MadeForChoice,
  OfOtherFile,
  MadeInOtherFile,
}
export type OwnRequire =
  | { readonly kind: OwnRequireKind.OfFile }
  | { readonly kind: OwnRequireKind.Made }
  | { readonly kind: OwnRequireKind.MadeForPath; readonly value: ExprId }
  | { readonly kind: OwnRequireKind.MadeForChoice }
  | { readonly kind: OwnRequireKind.OfOtherFile; readonly value: SemaAtom }
  | { readonly kind: OwnRequireKind.MadeInOtherFile; readonly value: SemaAtom };

function iifeReturnValue(hir: Pinned<FileInInArena>, e: ExprId): ExprId | null {
  const kind = exprKind(hir, e);
  if (!(kind !== null && kind.kind === ExprKindTag.Call)) return null;
  const call = kind.value;
  return returnValueOf(hir, hir.calls[call], hir.calls[call].callee);
}

function returnValueOf(hir: Pinned<FileInInArena>, call: Call, callee: ExprId): ExprId | null {
  const kind = exprKind(hir, fileInSkipTypeAssertions(hir, callee));
  if (!(kind !== null && kind.kind === ExprKindTag.Fn)) return null;
  const function_ = kind.value;
  return returnValueOfFunction(hir, call, function_);
}

function returnValueOfSettledFunction(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): ExprId | null {
  const kind = exprKind(hir, e);
  if (!(kind !== null && kind.kind === ExprKindTag.Call)) return null;
  const call = kind.value;
  const callee = followSettledBindings(hir, bound, hir.calls[call].callee);
  const symbolId = settledSymbol(hir, bound, callee);
  const declared = symbolId !== null ? bound.bindingInitializer(hir, symbolId) : null;
  if (declared !== null && declared.kind === BindingInitializerKind.Function) {
    const function_ = declared.value;
    return returnValueOfFunction(hir, hir.calls[call], function_);
  }
  return returnValueOf(hir, hir.calls[call], callee);
}

function isAnswerOfCalleeOnlyCalled(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const kind = exprKind(hir, e);
  if (!(kind !== null && kind.kind === ExprKindTag.Call)) return false;
  const call = kind.value;
  const first = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
  const most = LONGEST_CHAIN_OF_BINDINGS + 1;
  let found: boolean = false;
  let count = 0;
  while (count < most) {
    const name = chain.iteratorNext();
    if (name === null) break;
    count++;
    const function_ = settledSymbol(hir, bound, name);
    if (function_ !== null && isAnswerUsedOtherwiseThanCalled(hir, bound, function_)) {
      found = true;
      break;
    }
  }
  return !found;
}

export function isNothing(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const e2 = fileInSkipTypeAssertions(hir, e);
  const kind = exprKind(hir, e2);
  return (
    (kind !== null && (kind.kind === ExprKindTag.Null || (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void))) ||
    isFreeName(hir, bound, e2, [KNOWN_undefined])
  );
}

function findRequireAmongAllThatIsStored(text: Text, e: ExprId, left: StepsLeft): OwnRequire | null {
  const { hir, bound } = text;
  if (!left.passesLate || !left.passesAnd || !left.passesGetBuiltinModule) return null;
  const kind = exprKind(hir, e);
  const binding = bound.binding(e);
  if (!(kind !== null && kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
  const holder = binding.value;
  if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: e }) !== null) return null;
  const localkey = IS_ASKING_WHOLE_FILE();
  const old = localkey.value;
  localkey.value = true;
  if (old) return null;
  makeOnce(hir.lazy.cells.namesThatHoldOwnRequiresAt, 0, () => listNamesThatHoldOwnRequires(text));
  catchUp();
  const holders = hir.lazy.cells.namesThatHoldOwnRequiresAt[0]!;
  const localkey2 = IS_ASKING_WHOLE_FILE();
  localkey2.value = false;
  const found = searchBy(holders, x => symbolIdCmp(x[0], holder));
  if (!!(found instanceof ThrownUsize)) return null;
  if (letsMadeRequiresOutOfSight(text)) return null;
  return holders[found][1] ? { kind: OwnRequireKind.Made } : { kind: OwnRequireKind.OfFile };
}

function otherUseCmp(self: OtherUse, other: OtherUse): int {
  return orderOf(self, other);
}

export const enum OtherUse {
  Escaped,
  Tracked,
  OfCallResult,
}

function listNamesUsedOtherwiseThanCalled(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): Lasting<[SymbolId, OtherUse][]> {
  const names = pinned(new Vec<[u32, OtherUse]>());
  const end = hir.exprs.length;
  for (let mention = 0; mention < end; mention++) {
    if (!bound.isEvaluatedIdent(mention) || bound.isStoreTarget(mention)) continue;
    const binding = bound.binding(mention);
    if (binding.kind !== BindingTag.Symbol) continue;
    const name = binding.value;
    const written = outermostCast(hir, bound, mention);
    const parentOfExpr = bound.parentOfExpr(written);
    let isCallee: boolean = false;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const user = parentOfExpr.value;
      const kind = exprKind(hir, user);
      if (kind !== null && kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === written) isCallee = true;
    }
    if (!isCalledOrAskedToResolve(hir, bound, mention) && !isOnlyTested(hir, bound, written)) {
      const parentOfExpr = bound.parentOfExpr(written);
      let isTracked: boolean;
      if (parentOfExpr.kind === ParentKind.Expr) {
        const member = parentOfExpr.value;
        const key = fileInMemberKey(hir, member);
        isTracked = key !== null && key[0] === written;
      } else if (parentOfExpr.kind === ParentKind.VarInit) {
        const declaration = parentOfExpr.value;
        const initializedBinding = bound.initializedBinding(hir.varDecls[declaration].pat);
        if (initializedBinding.kind === BindingTag.Symbol && bound.isStableBinding(initializedBinding.value)) isTracked = true;
        else isTracked = false;
      } else {
        isTracked = false;
      }
      names.push(isTracked ? [name, OtherUse.Tracked] : [name, OtherUse.Escaped]);
    } else {
      const parentOfExpr = bound.parentOfExpr(written);
      if (isCallee && parentOfExpr.kind === ParentKind.Expr) {
        const answer = parentOfExpr.value;
        if (!isCalledOrAskedToResolve(hir, bound, answer) && !isOnlyTested(hir, bound, outermostCast(hir, bound, answer)))
          names.push([name, OtherUse.OfCallResult]);
      }
    }
  }
  sharedSortUnstable2<u32, OtherUse>(names.all(), u32Cmp, otherUseCmp);
  names.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  return names.all();
}

function isUsedOtherwiseThanCalled(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: SymbolId): boolean {
  makeOnce(hir.lazy.cells.namesUsedOtherwiseThanCalledAt, 0, () => listNamesUsedOtherwiseThanCalled(hir, bound));
  catchUp();
  const names = hir.lazy.cells.namesUsedOtherwiseThanCalledAt[0]!;
  const start = partitionPoint(names, 0, names.length, it => symbolIdCmp(it[0], name) < 0);
  if (names.length - start <= 0) return false;
  const it = names[start];
  return it[0] === name && it[1] !== OtherUse.OfCallResult;
}

function hasEscapingUse(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: SymbolId): boolean {
  makeOnce(hir.lazy.cells.namesUsedOtherwiseThanCalledAt, 0, () => listNamesUsedOtherwiseThanCalled(hir, bound));
  catchUp();
  const names = hir.lazy.cells.namesUsedOtherwiseThanCalledAt[0]!;
  return !(searchBy(names, x => symbolIdCmp(x[0], name) || otherUseCmp(x[1], OtherUse.Escaped)) instanceof ThrownUsize);
}

function isAnswerUsedOtherwiseThanCalled(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: SymbolId): boolean {
  makeOnce(hir.lazy.cells.namesUsedOtherwiseThanCalledAt, 0, () => listNamesUsedOtherwiseThanCalled(hir, bound));
  catchUp();
  const names = hir.lazy.cells.namesUsedOtherwiseThanCalledAt[0]!;
  return !(searchBy(names, x => symbolIdCmp(x[0], function_)) instanceof ThrownUsize);
}

function isCalledOrAskedToResolve(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const e2 = outermostCast(hir, bound, e);
  const parentOfExpr = bound.parentOfExpr(e2);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const user = parentOfExpr.value;
    const kind = exprKind(hir, user);
    if (kind !== null && kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === e2) return true;
  }
  const boundParentOfExpr = bound.parentOfExpr(e2);
  if (boundParentOfExpr.kind === ParentKind.Expr) {
    const member = boundParentOfExpr.value;
    const key = fileInMemberKey(hir, member);
    let holds: boolean = key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === resolve && key[0] === e2;
    if (holds) {
      const e = outermostCast(hir, bound, member);
      const parentOfExpr = bound.parentOfExpr(e);
      done4: {
        if (parentOfExpr.kind === ParentKind.Expr) {
          const user = parentOfExpr.value;
          const kind = exprKind(hir, user);
          if (kind !== null && kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === e) {
            holds = true;
            break done4;
          }
        }
        holds = false;
      }
    }
    if (holds) return true;
  }
  return false;
}

function findChoiceThatHandsOn(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): ExprId | null {
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const above = parentOfExpr.value;
  const kind = exprKind(hir, above);
  let handsOn: boolean;
  if (kind !== null && kind.kind === ExprKindTag.Cond) {
    handsOn = kind.test !== e;
  } else if (kind !== null && kind.kind === ExprKindTag.Binary) {
    const op = kind.op;
    if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) handsOn = true;
    else handsOn = false;
  } else {
    handsOn = false;
  }
  return handsOn ? outermostCast(hir, bound, above) : null;
}

function goesOutOfSight(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, made: ExprId): boolean {
  let e: ExprId = outermostCast(hir, bound, made);
  for (;;) {
    if (isCalledOrAskedToResolve(hir, bound, e) || isOnlyTested(hir, bound, e)) return false;
    const parentOfExpr = bound.parentOfExpr(e);
    let above: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        above = parentOfExpr.value;
        break;
      case ParentKind.VarInit: {
        const declaration = parentOfExpr.value;
        const kind = hir.pats[hir.varDecls[declaration].pat].kind;
        const initializedBinding = bound.initializedBinding(hir.varDecls[declaration].pat);
        if (kind.kind === PatKindTag.Ident && initializedBinding.kind === BindingTag.Symbol) {
          const name = initializedBinding.value;
          return !bound.isStableBinding(name) && isUsedOtherwiseThanCalled(hir, bound, name);
        }
        return true;
      }
      case ParentKind.FnBody: {
        const function_ = parentOfExpr.value;
        const owner = bound.fns[function_].owner;
        let exprId: ExprId | null;
        if (owner.kind === FnOwnerKind.Expr) {
          const written = owner.value;
          const written2 = outermostCast(hir, bound, written);
          const parentOfExpr = bound.parentOfExpr(written2);
          if (parentOfExpr.kind === ParentKind.Expr) {
            const call = parentOfExpr.value;
            const kind = exprKind(hir, call);
            exprId = kind !== null && kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === written2 ? call : null;
          } else {
            exprId = null;
          }
        } else {
          exprId = null;
        }
        if (exprId !== null) {
          e = outermostCast(hir, bound, exprId);
          continue;
        }
        const boundOwner = bound.fns[function_].owner;
        let symbolId: SymbolId | null;
        if (boundOwner.kind === FnOwnerKind.Stmt) {
          symbolId = bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ });
        } else if (boundOwner.kind === FnOwnerKind.Expr) {
          const written = boundOwner.value;
          const parentOfExpr = bound.parentOfExpr(outermostCast(hir, bound, written));
          if (parentOfExpr.kind === ParentKind.VarInit) {
            const declaration = parentOfExpr.value;
            const initializedBinding = bound.initializedBinding(hir.varDecls[declaration].pat);
            if (initializedBinding.kind === BindingTag.Symbol) symbolId = initializedBinding.value;
            else symbolId = null;
          } else {
            symbolId = null;
          }
        } else {
          symbolId = null;
        }
        return !(
          symbolId !== null &&
          holdsFor(
            symbolId,
            name => bound.isStableBinding(name) && !isExported(bound, name) && !isAnswerUsedOtherwiseThanCalled(hir, bound, name),
          )
        );
      }
      case ParentKind.Stmt: {
        const statement = parentOfExpr.value;
        const kind = hir.stmts[statement].kind;
        if (kind.kind === StmtKindTag.Expr) return false;
        if (kind.kind === StmtKindTag.Return) {
          let around: StmtId = statement;
          let function_: FnId | null;
          outer2: for (;;) {
            const parentOfStmt = bound.parentOfStmt(around);
            let stmtId: StmtId;
            switch (parentOfStmt.kind) {
              case ParentKind.Stmt:
                stmtId = parentOfStmt.value;
                break;
              case ParentKind.Case: {
                const case_ = parentOfStmt.value;
                stmtId = bound.caseStmt[case_];
                break;
              }
              case ParentKind.FnBody:
                function_ = parentOfStmt.value;
                break outer2;
              default:
                function_ = null;
                break outer2;
            }
            around = stmtId;
          }
          let holds: boolean;
          if (function_ !== null) {
            const owner = bound.fns[function_].owner;
            let symbolId: SymbolId | null;
            if (owner.kind === FnOwnerKind.Stmt) {
              symbolId = bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ });
            } else if (owner.kind === FnOwnerKind.Expr) {
              const written = owner.value;
              const parentOfExpr = bound.parentOfExpr(outermostCast(hir, bound, written));
              if (parentOfExpr.kind === ParentKind.VarInit) {
                const declaration = parentOfExpr.value;
                const initializedBinding = bound.initializedBinding(hir.varDecls[declaration].pat);
                if (initializedBinding.kind === BindingTag.Symbol) symbolId = initializedBinding.value;
                else symbolId = null;
              } else {
                symbolId = null;
              }
            } else {
              symbolId = null;
            }
            holds =
              symbolId !== null &&
              holdsFor(
                symbolId,
                name => bound.isStableBinding(name) && !isExported(bound, name) && !isAnswerUsedOtherwiseThanCalled(hir, bound, name),
              );
          } else {
            holds = false;
          }
          return !holds;
        }
        return true;
      }
      default:
        return true;
    }
    const around = findChoiceThatHandsOn(hir, bound, e);
    if (around !== null) {
      e = around;
      continue;
    }
    const kind = exprKind(hir, above);
    if (!(
      kind !== null &&
      kind.kind === ExprKindTag.Assign &&
      (kind.op === 255 || (kind.op !== 255 && ((kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish)))
    ))
      return true;
    const target = kind.target;
    let staysInSight: boolean = kind.value === e;
    if (staysInSight) {
      const kind = exprKind(hir, target);
      const binding = bound.binding(target);
      const it =
        kind !== null &&
        kind.kind === ExprKindTag.Ident &&
        binding.kind === BindingTag.Symbol &&
        !isUsedOtherwiseThanCalled(hir, bound, binding.value) &&
        !isExported(bound, binding.value);
      staysInSight = it;
    }
    if (!staysInSight) return true;
    e = outermostCast(hir, bound, above);
  }
}

function findNameThatTakes(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, made: ExprId): SymbolId | null {
  let e: ExprId = outermostCast(hir, bound, made);
  for (;;) {
    const around = findChoiceThatHandsOn(hir, bound, e);
    if (around === null) break;
    e = around;
  }
  const parentOfExpr = bound.parentOfExpr(e);
  let taker: Binding;
  if (parentOfExpr.kind === ParentKind.VarInit) {
    const declaration = parentOfExpr.value;
    taker = bound.initializedBinding(hir.varDecls[declaration].pat);
  } else if (parentOfExpr.kind === ParentKind.Expr) {
    const above = parentOfExpr.value;
    const kind = exprKind(hir, above);
    if (kind !== null && kind.kind === ExprKindTag.Assign && kind.value === e) taker = bound.binding(kind.target);
    else return null;
  } else {
    return null;
  }
  if (taker.kind === BindingTag.Symbol) return taker.value;
  return null;
}

function isFollowedToEveryCall(text: Text, made: ExprId): boolean {
  const { hir, bound } = text;
  if (goesOutOfSight(hir, bound, made)) return false;
  const isBaseRead = findMadeRequire(text, made, STEPS_LEFT_ALL) !== null || mayUseOwnFile(text, made, STEPS_LEFT_ALL, false);
  const holder = findNameThatTakes(hir, bound, made);
  if (holder === null) {
    const written = outermostCast(hir, bound, made);
    if (isBaseRead || isOnlyTested(hir, bound, written)) return true;
    const parentOfExpr = bound.parentOfExpr(written);
    return parentOfExpr.kind === ParentKind.Stmt && hir.stmts[parentOfExpr.value].kind.kind === StmtKindTag.Expr;
  }
  if (bound.isStableBinding(holder)) return isBaseRead && (isExported(bound, holder) || !hasEscapingUse(hir, bound, holder));
  const localkey = IS_ASKING_WHOLE_FILE();
  const old = localkey.value;
  localkey.value = true;
  if (old) return true;
  makeOnce(hir.lazy.cells.namesThatHoldOwnRequiresAt, 0, () => listNamesThatHoldOwnRequires(text));
  catchUp();
  const holders = hir.lazy.cells.namesThatHoldOwnRequiresAt[0]!;
  const localkey2 = IS_ASKING_WHOLE_FILE();
  localkey2.value = false;
  return !(searchBy(holders, x => symbolIdCmp(x[0], holder)) instanceof ThrownUsize);
}

export function findMadeRequiresThatGoOutOfSight(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
): Vec<ExprId> {
  const text = Text.of(hir, bound, null);
  const early = STEPS_LEFT_ALL.withoutLate();
  const end = hir.exprs.length;
  const all = pinned(new Vec<u32>());
  for (let made = 0; made < end; made++) {
    const kind = exprKind(hir, made);
    if (!(
      kind !== null &&
      kind.kind === ExprKindTag.Call &&
      !decisions.isDeadExpr(made) &&
      findArgumentsOfCreateRequire(text, made, early) !== null
    ))
      continue;
    if (isFollowedToEveryCall(text, made)) continue;
    all.push(made);
  }
  return all.moved();
}

function letsMadeRequiresOutOfSight(text: Text): boolean {
  const { hir, bound } = text;
  const localkey = IS_ASKING_WHOLE_FILE();
  const old = localkey.value;
  localkey.value = true;
  if (old) return true;
  const answer = bound.letsMadeRequiresOutOfSight(() => {
    const text = Text.of(hir, bound, null);
    const early = STEPS_LEFT_ALL.withoutLate();
    const end = hir.exprs.length;
    return anyFrom(0, end, i => {
      const kind = exprKind(hir, i);
      return (
        kind !== null &&
        kind.kind === ExprKindTag.Call &&
        findArgumentsOfCreateRequire(text, i, early) !== null &&
        goesOutOfSight(hir, bound, i)
      );
    });
  });
  const localkey2 = IS_ASKING_WHOLE_FILE();
  localkey2.value = false;
  return answer;
}

function listNamesThatHoldOwnRequires(text: Text): Lasting<[SymbolId, boolean][]> {
  const text2 = Text.of(text.hir, text.bound, null);
  const holders = pinned(new Vec<[u32, boolean]>());
  let stores = text2.bound.stores();
  while (stores.length > 0) {
    const first = stores[0];
    const count = partitionPoint(stores, 0, stores.length, store => store.symbol === first.symbol);
    const ofHolder = subarray(stores, 0, count);
    const rest = subarray(stores, count);
    const requireInAllStores = findRequireInAllStores(text2, first.symbol, ofHolder);
    if (requireInAllStores !== null && requireInAllStores.kind === OwnRequireKind.Made) holders.push([first.symbol, true]);
    else if (requireInAllStores !== null && requireInAllStores.kind === OwnRequireKind.OfFile) holders.push([first.symbol, false]);
    stores = rest;
  }
  return holders.all();
}

function findRequireInAllStores(text: Text, holder: SymbolId, stores: Lasting<SymbolStore[]>): OwnRequire | null {
  const { hir, bound } = text;
  const decls = bound.symbol(holder).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Var)) return null;
  const pattern = item.value;
  const bindingStability = bound.bindingStability(holder);
  const holds =
    (bindingStability === BindingStability.Stored || bindingStability === BindingStability.NotInitializedOnce) &&
    holdsFor(bound.bindingKind(holder), bindingKind => bindingKind === BindingKind.Let || bindingKind === BindingKind.Var);
  const holds2 = holds && hir.pats[pattern].kind.kind === PatKindTag.Ident;
  const holds3 =
    holds2 &&
    !bound.isVisibleToEval(holder) &&
    !bound.isAppendedSymbol(holder) &&
    !bound.runtime.isStoredByFunctionOfBlock(holder) &&
    !bound.runtime.redeclaredCommonjsVariables().some(x => x[0] === holder);
  const isStoredAsWritten = holds3 && !isExported(bound, holder);
  if (!isStoredAsWritten) return null;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Var) return null;
  const declaration = boundItem.value;
  const statement = bound.varStmt[declaration];
  const parentOfStmt = bound.parentOfStmt(statement);
  if (parentOfStmt.kind === ParentKind.Stmt) {
    const above = parentOfStmt.value;
    const kind = hir.stmts[above].kind;
    const holds =
      kind.kind === StmtKindTag.ForOf && kind.left === statement
        ? true
        : kind.kind === StmtKindTag.ForIn && kind.left === statement
          ? true
          : false;
    if (holds) return null;
  }
  const within = new StepsLeft(
    LONGEST_CHAIN_OF_PARAMETERS,
    LONGEST_CHAIN_OF_REQUESTS,
    LONGEST_CHAIN_OF_BINDINGS,
    /* passesGetBuiltinModule */ true,
    /* passesChoices */ false,
    /* passesAnd */ false,
    /* passesLate */ true,
  );
  let held: OwnRequire | null | undefined = undefined;
  const value = exprIdSome(hir.varDecls[declaration].init);
  if (value !== null) {
    const found = followToOwnRequire(text, value, within);
    if (found !== null && (found.kind === OwnRequireKind.Made || found.kind === OwnRequireKind.OfFile)) {
      if (held === undefined) held = found as OwnRequire | null | undefined;
      const ownRequire = defined(held);
      if (!(ownRequire === null || found === null ? ownRequire === null && found === null : equalsOwnRequire(ownRequire, found)))
        return null;
    } else if (!isNothing(hir, bound, value)) return null;
  }
  for (const store of stores) {
    const kind = store.kind;
    const isPlain2 =
      kind.kind === StoreKindTag.Assign ||
      (kind.kind === StoreKindTag.CompoundAssign && (kind.value === BinOp.Or || kind.value === BinOp.Nullish));
    const parentOfExpr = bound.parentOfExpr(store.target);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const assignment = parentOfExpr.value;
    const assignmentExprKind = exprKind(hir, assignment);
    if (assignmentExprKind !== null && assignmentExprKind.kind === ExprKindTag.Assign) {
      const { target, value } = assignmentExprKind;
      let holds: boolean = isPlain2 && target === store.target;
      if (holds) {
        const found = followToOwnRequire(text, value, within);
        if (found !== null && (found.kind === OwnRequireKind.Made || found.kind === OwnRequireKind.OfFile)) {
          if (held === undefined) held = found as OwnRequire | null | undefined;
          const ownRequire = defined(held);
          holds = ownRequire === null || found === null ? ownRequire === null && found === null : equalsOwnRequire(ownRequire, found);
        } else {
          holds = isNothing(hir, bound, value);
        }
      }
      if (holds) continue;
    }
    return null;
  }
  const ownRequire2 = held !== undefined ? held : null;
  return ownRequire2 !== null && !isUsedOtherwiseThanCalled(hir, bound, holder) ? ownRequire2 : null;
}

function returnValueOfFunction(hir: Pinned<FileInInArena>, call: Call, function_: FnId): ExprId | null {
  const function2 = hir.fns[function_];
  const kind = function2.kind;
  const isPlainFunction =
    (kind === FnKind.Arrow || kind === FnKind.Expr || kind === FnKind.Decl) && (function2.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
  if (call.chain !== Chain.No || !isPlainFunction) return null;
  const body = function2.body;
  switch (body.kind) {
    case FnBodyKind.Expr:
      return body.value;
    case FnBodyKind.Block: {
      const statements = body.value;
      if (statements.len === 1) {
        const kind = hir.stmts[fileInIdAt(hir, statements, 0)].kind;
        if (kind.kind === StmtKindTag.Return) return exprIdSome(kind.value);
        return null;
      }
      return null;
    }
    case FnBodyKind.None:
      return null;
  }
}

function liveBranch(hir: Pinned<FileInInArena>, decisions: Pinned<Decisions>, e: ExprId): ExprId | null {
  const kind = exprKind(hir, e);
  if (!(kind !== null && kind.kind === ExprKindTag.Cond)) return null;
  const branches2 = fileInBranches(hir, kind.branches);
  const { yes, no } = branches2;
  const isDeadExpr = decisions.isDeadExpr(yes);
  const decisionsIsDeadExpr = decisions.isDeadExpr(no);
  if (!isDeadExpr && decisionsIsDeadExpr) return yes;
  if (isDeadExpr && !decisionsIsDeadExpr) return no;
  return null;
}

export function findResultExpression(hir: Pinned<FileInInArena>, decisions: Pinned<Decisions>, e: ExprId): ExprId | null {
  "use inline";
  return liveBranch(hir, decisions, e) ?? iifeReturnValue(hir, e);
}

function findSettledParameter(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): [FnId, usize] | null {
  const kind = exprKind(hir, e);
  if (!(kind !== null && kind.kind === ExprKindTag.Ident)) return null;
  const binding = bound.binding(e);
  if (binding.kind !== BindingTag.Symbol) return null;
  const symbol = binding.value;
  const decls = bound.symbol(symbol).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Param) return null;
  const id = boundItem.value;
  const isSettled =
    bound.storesTo(symbol).length === 0 &&
    !bound.isVisibleToEval(symbol) &&
    bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: e }) === null &&
    (hir.params[id].flags & FLAGS_REST) === 0 &&
    exprIdIsNone(hir.params[id].default_);
  const function_ = bound.paramFn[id];
  const self = hir.fns[function_].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const index = positionFrom(from, end, i => paramIdFrom(i) === id);
  if (index === null) return null;
  return isSettled ? [function_, index] : null;
}

function argumentAt(hir: Pinned<FileInInArena>, arguments_: IdList<ExprId>, index: usize): ExprId | null {
  const range = arguments_.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = Math.min(to - from, index + 1);
  const x = anyFrom(0, count, i => {
    const it = exprIdFrom(all[from + i]);
    const kind = exprKind(hir, it);
    return kind !== null && kind.kind === ExprKindTag.Spread;
  });
  if (x) return null;
  return index < count ? exprIdFrom(all[from + index]) : null;
}

function findCallAround(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): [ExprId, Call] | null {
  const owner = bound.fns[function_].owner;
  if (owner.kind !== FnOwnerKind.Expr) return null;
  const expression = owner.value;
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const above = parentOfExpr.value;
  const kind = exprKind(hir, above);
  if (kind !== null && kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return [expression, hir.calls[call]];
  }
  return null;
}

function isGivenRequireOfFile(text: Text, given: [FnId, usize], left: StepsLeft): boolean {
  const [function_, index] = given;
  const { hir, bound, decisions } = text;
  const callAround = findCallAround(hir, bound, function_);
  if (callAround === null) return false;
  const [expression, call] = callAround;
  if (call.callee === expression) {
    const arguments_ = call.args;
    const argument = argumentAt(hir, arguments_, index);
    if (argument === null) return false;
    const follow = followToOwnRequire(text, argument, left);
    return follow !== null && follow.kind === OwnRequireKind.OfFile;
  }
  const kind = exprKind(hir, fileInSkipTypeAssertions(hir, call.callee));
  if (!(kind !== null && kind.kind === ExprKindTag.Fn)) return false;
  const caller = kind.value;
  const range = call.args.range();
  const all = hir.ids;
  const [from, to] = range;
  const place = positionFrom(from, to, i => exprIdFrom(all[i]) === expression);
  if (!(place !== null && argumentAt(hir, call.args, place) !== null)) return false;
  const self2 = hir.fns[caller].params;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  const from2 = fromStart + place;
  if (from2 >= end) return false;
  const heldBy = hir.params[paramIdFrom(from2)];
  const kind2 = hir.pats[heldBy.pat].kind;
  if (kind2.kind !== PatKindTag.Ident) return false;
  const name = kind2.value;
  if ((heldBy.flags & FLAGS_REST) !== 0) return false;
  const heldBy2: Binding = { kind: BindingTag.Symbol, value: bound.declaredSymbol({ kind: DeclKind.Param, value: heldBy.pat }) };
  const end2 = hir.exprs.length;
  let found: boolean = false;
  for (let item = 0; item < end2; item++) {
    const kind = hir.exprs[item].kind;
    if (kind.kind === ExprKindTag.Call) {
      const inner = kind.value;
      const inner2 = hir.calls[inner];
      const exprKind2 = exprKind(hir, inner2.callee);
      const x = exprKind2 !== null && exprKind2.kind === ExprKindTag.Ident && exprKind2.value === name;
      const holds =
        x &&
        equalsBinding(bound.binding(inner2.callee), heldBy2) &&
        !(decisions !== null && decisions.isDeadExpr(item)) &&
        isSomeAnd(argumentAt(hir, inner2.args, index), argumentAt2 =>
          isSomeAnd(followToOwnRequire(text, argumentAt2, left), followToOwnRequire2 => followToOwnRequire2.kind === OwnRequireKind.OfFile),
        );
      if (holds) {
        found = true;
        break;
      }
    }
  }
  return found;
}

export function givesFirstArgumentToOwnRequire(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  call: Call,
): boolean {
  const text = Text.of(hir, bound, decisions);
  const kind = exprKind(hir, followSettledBindings(hir, bound, call.callee));
  if (!(kind !== null && kind.kind === ExprKindTag.Call)) return false;
  const making = kind.value;
  const making2 = hir.calls[making];
  const maker = followSettledBindings(hir, bound, making2.callee);
  const makerExprKind = exprKind(hir, maker);
  if (!(makerExprKind !== null && makerExprKind.kind === ExprKindTag.Fn)) return false;
  const makerFunction = makerExprKind.value;
  const loader = returnValueOf(hir, making2, maker);
  if (loader === null) return false;
  const loader2 = fileInSkipTypeAssertions(hir, loader);
  const exprKind2 = exprKind(hir, loader2);
  if (!(exprKind2 !== null && exprKind2.kind === ExprKindTag.Fn)) return false;
  const loadingFunction = exprKind2.value;
  const answer = returnValueOf(hir, call, loader2);
  if (answer === null) return false;
  const exprKind3 = exprKind(hir, fileInSkipTypeAssertions(hir, answer));
  if (!(exprKind3 !== null && exprKind3.kind === ExprKindTag.Call)) return false;
  const loading = exprKind3.value;
  const loading2 = hir.calls[loading];
  const given = findSettledParameter(hir, bound, fileInSkipTypeAssertions(hir, loading2.callee));
  if (given === null) return false;
  const [owner, place] = given;
  const argument = argumentAt(hir, loading2.args, 0);
  const namesOwnParameter =
    argument !== null &&
    holdsFor(fileInSkipTypeAssertions(hir, argument), name =>
      isSomeAnd(
        findSettledParameter(hir, bound, name),
        settledParameter => settledParameter[0] === loadingFunction && settledParameter[1] === 0,
      ),
    );
  const exprId = argumentAt(hir, making2.args, place);
  const isGivenOwnRequire =
    exprId !== null &&
    isSomeAnd(
      followToOwnRequire(text, exprId, STEPS_LEFT_ALL.proofsAlone()),
      followToOwnRequire2 => followToOwnRequire2.kind === OwnRequireKind.OfFile,
    );
  return loading2.chain === Chain.No && owner === makerFunction && namesOwnParameter && isGivenOwnRequire;
}

export function findOwnRequire(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions> | null,
  e: ExprId,
): OwnRequire | null {
  return followToOwnRequire(Text.of(hir, bound, decisions), e, STEPS_LEFT_ALL);
}

export function followToOwnRequire(text: Text, e: ExprId, left: StepsLeft): OwnRequire | null {
  const room = pinned(
    HashMap.default2<
      [ExprId, [boolean, boolean], usize, usize],
      [usize, OwnRequire | null],
      typeof OfU32AndBooleanAndBooleanAndUsizeAndUsize
    >(OfU32AndBooleanAndBooleanAndUsizeAndUsize),
  );
  return followEachSideOnce(text, e, left, room);
}

function followEachSideOnce(
  text: Text,
  e: ExprId,
  left: StepsLeft,
  asked: Pinned<
    HashMap<[ExprId, [boolean, boolean], usize, usize], [usize, OwnRequire | null], typeof OfU32AndBooleanAndBooleanAndUsizeAndUsize>
  >,
): OwnRequire | null {
  const { hir, bound, decisions } = text;
  if (!bound.mayNameOwnRequire() && (hir.importedRequires !== null ? hir.importedRequires.all() : []).length === 0) return null;
  let e2: ExprId = fileInSkipTypeAssertions(hir, e);
  const holders = filled<u32 | null>(8, null);
  const end = left.bindings;
  for (let bindings = end - 1; bindings >= 0; bindings--) {
    if (isFreeCommonJs(hir, bound, e2, CommonJsVariable.Require) || findModulePrintedAsRequire(hir, bound, e2) !== null) {
      return { kind: OwnRequireKind.OfFile };
    }
    if (left.passesLate) {
      const kind = exprKind(hir, e2);
      if (
        kind !== null &&
        kind.kind === ExprKindTag.Ident &&
        equalsBinding(bound.binding(e2), { kind: BindingTag.CommonJs, value: CommonJsVariable.Require })
      ) {
        return { kind: OwnRequireKind.OfFile };
      }
    }
    if (!left.isProofsAlone() && namesRedeclaredRequire(hir, bound, e2)) {
      const source = settledInitializer(hir, bound, e2);
      let written: OwnRequire | null;
      if (source !== null) {
        const left2: StepsLeft = new StepsLeft(
          left.parameters,
          left.requests,
          bindings,
          left.passesGetBuiltinModule,
          left.passesChoices,
          left.passesAnd,
          left.passesLate,
        );
        written = followEachSideOnce(text, source, left2, asked);
      } else {
        written = null;
      }
      return written ?? { kind: OwnRequireKind.OfFile };
    }
    const result: ExprId | null = decisions !== null ? findResultExpression(hir, decisions, e2) : null;
    if (result !== null) {
      e2 = fileInSkipTypeAssertions(hir, result);
      continue;
    }
    if (left.passesLate) {
      const result = returnValueOfSettledFunction(hir, bound, e2);
      if (result !== null) {
        const found = followEachSideOnce(
          text,
          result,
          new StepsLeft(
            left.parameters,
            left.requests,
            bindings,
            left.passesGetBuiltinModule,
            left.passesChoices,
            left.passesAnd,
            left.passesLate,
          ),
          asked,
        );
        if (found !== null && isAnswerOfCalleeOnlyCalled(hir, bound, e2)) {
          const found2 = holders.every(item => {
            if (item === null) return true;
            return !isUsedOtherwiseThanCalled(hir, bound, item);
          });
          if (found2 && !letsMadeRequiresOutOfSight(text)) return found;
        }
      }
    }
    if (left.passesLate) {
      const kind = exprKind(hir, e2);
      if (kind !== null && kind.kind === ExprKindTag.Assign) {
        const target = kind.target;
        const targetExprKind = exprKind(hir, target);
        if (targetExprKind !== null && targetExprKind.kind === ExprKindTag.Ident) {
          e2 = target;
          continue;
        }
      }
    }
    const kind = exprKind(hir, e2);
    if (kind !== null && kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Comma)) {
      const op = kind.op;
      const right = kind.right;
      if (op === BinOp.Comma || left.passesAnd) {
        e2 = fileInSkipTypeAssertions(hir, right);
        continue;
      }
    }
    if (left.passesChoices) {
      const kind = exprKind(hir, e2);
      let sides: [ExprId, ExprId] | null;
      if (kind !== null && kind.kind === ExprKindTag.Cond) {
        const branches2 = fileInBranches(hir, kind.branches);
        sides = [branches2.yes, branches2.no];
      } else if (kind !== null && kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.Nullish)) {
        const { left: first, right: second } = kind;
        sides = [first, second];
      } else {
        sides = null;
      }
      if (sides !== null) {
        const sides2 = sides as [u32, u32];
        const left2: StepsLeft = new StepsLeft(
          left.parameters,
          left.requests,
          bindings + 1,
          left.passesGetBuiltinModule,
          left.passesChoices,
          left.passesAnd,
          left.passesLate,
        );
        const side = sides2[0];
        const { passesAnd: passes, passesLate: passes2 } = left2;
        const key: [ExprId, [boolean, boolean], usize, usize] = [side, [passes, passes2], left2.parameters, left2.requests];
        const state = fxBuildHasherBuildHasher();
        exprIdHash2(key[0], state);
        const parts = key[1];
        state.writeUsize(2);
        for (const item of [parts[0], parts[1]] as const) state.writeU8(bitOf(item));
        state.writeUsize(key[2]);
        state.writeUsize(key[3]);
        const x = asked.rows.places.find(state.finish(), i => {
          const askedKey = asked.rows.keys.room[i];
          const pair = askedKey[1];
          const keyPair = key[1];
          return (
            askedKey[0] === key[0] && pair[0] === keyPair[0] && pair[1] === keyPair[1] && askedKey[2] === key[2] && askedKey[3] === key[3]
          );
        });
        let ownRequire: OwnRequire | null;
        done3: {
          if (x !== null) {
            const steps = asked.rows.values.room[x][0];
            const found = asked.rows.values.room[x][1];
            if (steps >= left2.bindings) {
              ownRequire = found;
              break done3;
            }
          }
          const found = followEachSideOnce(text, side, left2, asked);
          asked.insert(key, [left2.bindings, found]);
          ownRequire = found;
        }
        const side2 = sides2[1];
        const { passesAnd: passes3, passesLate: passes4 } = left2;
        const key2: [ExprId, [boolean, boolean], usize, usize] = [side2, [passes3, passes4], left2.parameters, left2.requests];
        const state2 = fxBuildHasherBuildHasher();
        exprIdHash2(key2[0], state2);
        const parts2 = key2[1];
        state2.writeUsize(2);
        for (const item of [parts2[0], parts2[1]] as const) state2.writeU8(bitOf(item));
        state2.writeUsize(key2[2]);
        state2.writeUsize(key2[3]);
        const askedX = asked.rows.places.find(state2.finish(), i => {
          const key = asked.rows.keys.room[i];
          const pair = key[1];
          const pair2 = key2[1];
          return key[0] === key2[0] && pair[0] === pair2[0] && pair[1] === pair2[1] && key[2] === key2[2] && key[3] === key2[3];
        });
        let ownRequire2: OwnRequire | null;
        done4: {
          if (askedX !== null) {
            const steps = asked.rows.values.room[askedX][0];
            const found = asked.rows.values.room[askedX][1];
            if (steps >= left2.bindings) {
              ownRequire2 = found;
              break done4;
            }
          }
          const found = followEachSideOnce(text, side2, left2, asked);
          asked.insert(key2, [left2.bindings, found]);
          ownRequire2 = found;
        }
        let found: [OwnRequire | null, OwnRequire | null] = [ownRequire, ownRequire2];
        let left3 = left2;
        if (left3.passesLate) {
          const [ownRequire, foundOwnRequire] = found;
          if (!(ownRequire === null && foundOwnRequire === null)) {
            const found2 = holders.every(item => {
              if (item === null) return true;
              return !isUsedOtherwiseThanCalled(hir, bound, item);
            });
            if (!found2) {
              left3 = left3.withoutLate();
              const left = left3;
              const side = sides2[0];
              const { passesAnd: passes, passesLate: passes2 } = left;
              const key: [ExprId, [boolean, boolean], usize, usize] = [side, [passes, passes2], left.parameters, left.requests];
              const state = fxBuildHasherBuildHasher();
              exprIdHash2(key[0], state);
              const parts = key[1];
              state.writeUsize(2);
              for (const item of [parts[0], parts[1]] as const) state.writeU8(bitOf(item));
              state.writeUsize(key[2]);
              state.writeUsize(key[3]);
              const x = asked.rows.places.find(state.finish(), i => {
                const askedKey = asked.rows.keys.room[i];
                const pair = askedKey[1];
                const keyPair = key[1];
                return (
                  askedKey[0] === key[0] &&
                  pair[0] === keyPair[0] &&
                  pair[1] === keyPair[1] &&
                  askedKey[2] === key[2] &&
                  askedKey[3] === key[3]
                );
              });
              let ownRequire: OwnRequire | null;
              done6: {
                if (x !== null) {
                  const steps = asked.rows.values.room[x][0];
                  const found = asked.rows.values.room[x][1];
                  if (steps >= left.bindings) {
                    ownRequire = found;
                    break done6;
                  }
                }
                const eachSideOnce = followEachSideOnce(text, side, left, asked);
                asked.insert(key, [left.bindings, eachSideOnce]);
                ownRequire = eachSideOnce;
              }
              const side2 = sides2[1];
              const { passesAnd: passes3, passesLate: passes4 } = left;
              const key2: [ExprId, [boolean, boolean], usize, usize] = [side2, [passes3, passes4], left.parameters, left.requests];
              const state2 = fxBuildHasherBuildHasher();
              exprIdHash2(key2[0], state2);
              const parts2 = key2[1];
              state2.writeUsize(2);
              for (const item of [parts2[0], parts2[1]] as const) state2.writeU8(bitOf(item));
              state2.writeUsize(key2[2]);
              state2.writeUsize(key2[3]);
              const askedX = asked.rows.places.find(state2.finish(), i => {
                const key = asked.rows.keys.room[i];
                const pair = key[1];
                const pair2 = key2[1];
                return key[0] === key2[0] && pair[0] === pair2[0] && pair[1] === pair2[1] && key[2] === key2[2] && key[3] === key2[3];
              });
              let ownRequire2: OwnRequire | null;
              done7: {
                if (askedX !== null) {
                  const steps = asked.rows.values.room[askedX][0];
                  const found = asked.rows.values.room[askedX][1];
                  if (steps >= left.bindings) {
                    ownRequire2 = found;
                    break done7;
                  }
                }
                const eachSideOnce = followEachSideOnce(text, side2, left, asked);
                asked.insert(key2, [left.bindings, eachSideOnce]);
                ownRequire2 = eachSideOnce;
              }
              found = [ownRequire, ownRequire2];
            }
          }
        }
        const ownRequire3: OwnRequire = { kind: OwnRequireKind.OfFile };
        const [foundOwnRequire, ownRequire4] = found;
        if (
          (ownRequire3 === null || foundOwnRequire === null
            ? ownRequire3 === null && foundOwnRequire === null
            : equalsOwnRequire(ownRequire3, foundOwnRequire)) ||
          (ownRequire3 === null || ownRequire4 === null
            ? ownRequire3 === null && ownRequire4 === null
            : equalsOwnRequire(ownRequire3, ownRequire4))
        ) {
          return { kind: OwnRequireKind.OfFile };
        }
        const all: Lasting<u32[]> = [sides2[0], sides2[1]];
        const ownRequires: Lasting<(OwnRequire | null)[]> = [found[0], found[1]];
        const isMadeOrNothing = allFrom(0, 2, i => {
          const ownRequire = ownRequires[i];
          return (ownRequire !== null && ownRequire.kind === OwnRequireKind.Made) || isNothing(hir, bound, all[i]);
        });
        let holds: boolean = (left3.passesLate as boolean) && isMadeOrNothing;
        if (holds) {
          const ownRequire: OwnRequire = { kind: OwnRequireKind.Made };
          const [foundOwnRequire, ownRequire2] = found;
          holds =
            (ownRequire === null || foundOwnRequire === null
              ? ownRequire === null && foundOwnRequire === null
              : equalsOwnRequire(ownRequire, foundOwnRequire)) ||
            (ownRequire === null || ownRequire2 === null
              ? ownRequire === null && ownRequire2 === null
              : equalsOwnRequire(ownRequire, ownRequire2));
        }
        const isMade = holds && !letsMadeRequiresOutOfSight(text);
        if (isMade) return { kind: OwnRequireKind.Made };
        const ownRequires2: Lasting<(OwnRequire | null)[]> = [found[0], found[1]];
        const ownRequire5 =
          ownRequires2.find(item => {
            if (item === null) return false;
            return item.kind === OwnRequireKind.MadeForChoice;
          }) ?? null;
        return ownRequire5;
      }
    }
    const key = fileInMemberKey(hir, e2);
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === require) {
      const object = key[0];
      if (
        isFreeCommonJs(hir, bound, fileInSkipTypeAssertions(hir, object), CommonJsVariable.Module) &&
        !mayBeModified(hir, bound, CommonJsVariable.Module)
      ) {
        return { kind: OwnRequireKind.OfFile };
      }
    }
    const source = settledInitializer(hir, bound, e2);
    if (source === null) {
      const made = findMadeRequire(text, e2, left);
      if (made !== null) return made;
      const made2 = findRequireMadeForChoice(text, e2, left);
      if (made2 !== null) return made2;
      const fewer: StepsLeft = new StepsLeft(
        left.parameters,
        left.requests,
        bindings,
        left.passesGetBuiltinModule,
        left.passesChoices,
        left.passesAnd,
        left.passesLate,
      );
      const made3 = findRequireAmongAllThatIsStored(text, e2, fewer);
      if (made3 !== null) {
        const found = holders.every(item => {
          if (item === null) return true;
          return !isUsedOtherwiseThanCalled(hir, bound, item);
        });
        if (found) return made3;
      }
      const imported = findImportedRequire(hir, bound, e2, left);
      if (imported !== null) {
        return imported.isMade
          ? { kind: OwnRequireKind.MadeInOtherFile, value: imported.path }
          : { kind: OwnRequireKind.OfOtherFile, value: imported.path };
      }
      let holds: boolean;
      if (left.parameters >= 1) {
        const parameters = left.parameters - 1;
        const settledParameter = findSettledParameter(hir, bound, e2);
        holds =
          settledParameter !== null &&
          isGivenRequireOfFile(
            text,
            settledParameter,
            new StepsLeft(
              parameters,
              left.requests,
              left.bindings,
              left.passesGetBuiltinModule,
              left.passesChoices,
              left.passesAnd,
              left.passesLate,
            ),
          );
      } else {
        holds = false;
      }
      return holds ? { kind: OwnRequireKind.OfFile } : null;
    }
    const next = settledSymbol(hir, bound, e2);
    holders[Math.min(bindings, LONGEST_CHAIN_OF_BINDINGS - 1)] = next;
    e2 = source;
  }
  return null;
}

function findImportedRequireNamed(
  hir: Pinned<FileInInArena>,
  specifier: SemaAtom,
  export_: SemaAtom,
  left: StepsLeft,
): ImportedRequire | null {
  const { importedRequires: imported, placesOfImportedRequires: places } = hir;
  const found = ImportedRequire.findByNames(
    imported !== null ? imported.all() : [],
    places !== null ? places.all() : [],
    specifier,
    export_,
  );
  if (found === null) return null;
  return otherValuesCmp(found.otherValues, left.mostOtherValues()) <= 0 ? found : null;
}

function findRequireImportedAs(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  symbol: SymbolId,
  left: StepsLeft,
): ImportedRequire | null {
  const all = bound.symbol(symbol).decls;
  let found: [u32, u32] | null = null;
  for (const item of all) {
    const importId: [ImportId, SemaAtom] | null =
      item.kind === DeclKind.ImportSpec
        ? !hir.importSpecs[item.value].typeOnly
          ? [hir.importSpecs[item.value].import_, hir.importSpecs[item.value].imported]
          : null
        : item.kind === DeclKind.ImportDefault
          ? [item.value, KNOWN_default]
          : null;
    if (importId !== null) {
      found = importId;
      break;
    }
  }
  if (found === null) return null;
  const [import_, export_] = found;
  if (hir.imports[import_].typeOnly) return null;
  return findImportedRequireNamed(hir, hir.imports[import_].spec, export_, left);
}

function findImportedRequire(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  e: ExprId,
  left: StepsLeft,
): ImportedRequire | null {
  const list = hir.importedRequires;
  if ((list !== null ? list.all() : []).length === 0) return null;
  const key = fileInMemberKey(hir, e);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) {
    const symbolId = settledSymbol(hir, bound, e);
    if (symbolId === null) return null;
    return findRequireImportedAs(hir, bound, symbolId, left);
  }
  const object = key[0];
  const export_ = getValueOfMemberKey(key[1]);
  const namespace = settledSymbol(hir, bound, fileInSkipTypeAssertions(hir, object));
  if (namespace === null) return null;
  const all = bound.symbol(namespace).decls;
  let import_: u32 | null = null;
  for (const item of all) {
    const importId = item.kind === DeclKind.ImportNamespace ? (!hir.imports[item.value].typeOnly ? item.value : null) : null;
    if (importId !== null) {
      import_ = importId;
      break;
    }
  }
  if (import_ === null) return null;
  return findImportedRequireNamed(hir, hir.imports[import_].spec, export_, left);
}

export class ExportedRequire implements Value {
  constructor(
    readonly export_: SemaAtom,
    readonly path: SemaAtom | null,
    readonly isMade: boolean,
    readonly otherValues: OtherValues,
  ) {}
}

function findRequireWrittenAs(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  e: ExprId,
  left: StepsLeft,
): [SemaAtom | null, boolean] | null {
  const follow = followToOwnRequire(Text.of(hir, bound, decisions), e, left);
  if (follow === null) return null;
  switch (follow.kind) {
    case OwnRequireKind.OfFile:
      return !mayBeModified(hir, bound, CommonJsVariable.Require) ? [null, false] : null;
    case OwnRequireKind.Made:
      return [null, true];
    case OwnRequireKind.MadeForPath:
    case OwnRequireKind.MadeForChoice:
      return null;
    case OwnRequireKind.OfOtherFile: {
      const path = follow.value;
      return [path, false];
    }
    case OwnRequireKind.MadeInOtherFile: {
      const path = follow.value;
      return [path, true];
    }
  }
}

function findRequireHeldBy(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  symbol: SymbolId,
  left: StepsLeft,
): [SemaAtom | null, boolean] | null {
  const stability = bound.bindingStability(symbol);
  const bindingInitializer = bound.bindingInitializer(hir, symbol);
  if (stability === BindingStability.Stable && bindingInitializer.kind === BindingInitializerKind.Expression) {
    const source = bindingInitializer.value;
    return findRequireWrittenAs(hir, bound, decisions, source, left);
  }
  if (stability === BindingStability.Linked && bindingInitializer.kind === BindingInitializerKind.Import) {
    const imported = findRequireImportedAs(hir, bound, symbol, left);
    if (imported === null) return null;
    return [imported.path, imported.isMade];
  }
  return null;
}

export function findExportedRequires(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
): Vec<ExportedRequire> {
  const exports = bound.table(bound.symbol(bound.fileSymbol).exports);
  const found = pinned(new Vec<ExportedRequire>());
  for (const export2 of exports) {
    const f = ([export_, symbol]: [SemaAtom, SymbolId]): ExportedRequire | null => {
      const left = STEPS_LEFT_ALL;
      const decls = bound.symbol(symbol).decls;
      let found: [u32 | null, boolean] | null = null;
      for (const decl of decls) {
        const f = (declaration: Decl, left: StepsLeft): [SemaAtom | null, boolean] | null => {
          switch (declaration.kind) {
            case DeclKind.ExportSpec: {
              const specifier = declaration.value;
              const exportSpec = hir.exportSpecs[specifier];
              const statement = hir.exports[exportSpec.export_];
              if (exportSpec.typeOnly || statement.typeOnly) return null;
              if (statement.hasModuleSpecifier) {
                const imported = findImportedRequireNamed(hir, statement.spec, exportSpec.local, left);
                if (imported === null) return null;
                return [imported.path, imported.isMade];
              }
              const exportedBinding = bound.exportedBinding(specifier);
              if (exportedBinding.kind === BindingTag.Symbol) {
                const local = exportedBinding.value;
                return findRequireHeldBy(hir, bound, decisions, local, left);
              }
              return null;
            }
            case DeclKind.Var:
              return findRequireHeldBy(hir, bound, decisions, bound.declaredSymbol(declaration), left);
            case DeclKind.ExportExpr: {
              const statement = declaration.value;
              const kind = hir.stmts[statement].kind;
              if (kind.kind === StmtKindTag.ExportDefault) return findRequireWrittenAs(hir, bound, decisions, kind.value, left);
              return null;
            }
            default:
              return null;
          }
        };
        const atom = f(decl, left);
        if (atom !== null) {
          found = atom;
          break;
        }
      }
      const result = found;
      if (result === null) return null;
      const [path, isMade] = result;
      const left2 = STEPS_LEFT_ALL.proofsAlone();
      const boundDecls = bound.symbol(symbol).decls;
      let found2: [u32 | null, boolean] | null = null;
      for (const boundDecl of boundDecls) {
        const f = (declaration: Decl, left: StepsLeft): [SemaAtom | null, boolean] | null => {
          switch (declaration.kind) {
            case DeclKind.ExportSpec: {
              const specifier = declaration.value;
              const exportSpec = hir.exportSpecs[specifier];
              const statement = hir.exports[exportSpec.export_];
              if (exportSpec.typeOnly || statement.typeOnly) return null;
              if (statement.hasModuleSpecifier) {
                const imported = findImportedRequireNamed(hir, statement.spec, exportSpec.local, left);
                if (imported === null) return null;
                return [imported.path, imported.isMade];
              }
              const exportedBinding = bound.exportedBinding(specifier);
              if (exportedBinding.kind === BindingTag.Symbol) {
                const local = exportedBinding.value;
                return findRequireHeldBy(hir, bound, decisions, local, left);
              }
              return null;
            }
            case DeclKind.Var:
              return findRequireHeldBy(hir, bound, decisions, bound.declaredSymbol(declaration), left);
            case DeclKind.ExportExpr: {
              const statement = declaration.value;
              const kind = hir.stmts[statement].kind;
              if (kind.kind === StmtKindTag.ExportDefault) return findRequireWrittenAs(hir, bound, decisions, kind.value, left);
              return null;
            }
            default:
              return null;
          }
        };
        const atom = f(boundDecl, left2);
        if (atom !== null) {
          found2 = atom;
          break;
        }
      }
      let otherValues: OtherValues;
      if (found2 !== null) {
        otherValues = OtherValues.None;
      } else {
        const left = STEPS_LEFT_ALL.withoutChoices();
        const decls = bound.symbol(symbol).decls;
        let found: [u32 | null, boolean] | null = null;
        for (const decl of decls) {
          const f = (declaration: Decl, left: StepsLeft): [SemaAtom | null, boolean] | null => {
            switch (declaration.kind) {
              case DeclKind.ExportSpec: {
                const specifier = declaration.value;
                const exportSpec = hir.exportSpecs[specifier];
                const statement = hir.exports[exportSpec.export_];
                if (exportSpec.typeOnly || statement.typeOnly) return null;
                if (statement.hasModuleSpecifier) {
                  const imported = findImportedRequireNamed(hir, statement.spec, exportSpec.local, left);
                  if (imported === null) return null;
                  return [imported.path, imported.isMade];
                }
                const exportedBinding = bound.exportedBinding(specifier);
                if (exportedBinding.kind === BindingTag.Symbol) {
                  const local = exportedBinding.value;
                  return findRequireHeldBy(hir, bound, decisions, local, left);
                }
                return null;
              }
              case DeclKind.Var:
                return findRequireHeldBy(hir, bound, decisions, bound.declaredSymbol(declaration), left);
              case DeclKind.ExportExpr: {
                const statement = declaration.value;
                const kind = hir.stmts[statement].kind;
                if (kind.kind === StmtKindTag.ExportDefault) return findRequireWrittenAs(hir, bound, decisions, kind.value, left);
                return null;
              }
              default:
                return null;
            }
          };
          const atom = f(decl, left);
          if (atom !== null) {
            found = atom;
            break;
          }
        }
        if (found !== null) otherValues = OtherValues.Falsy;
        else otherValues = OtherValues.Any;
      }
      return new ExportedRequire(export_, path, isMade, otherValues);
    };
    const exportedRequire = f(export2);
    if (exportedRequire === null) continue;
    found.push(exportedRequire);
  }
  let taken: Pinned<HashSet<SemaAtom, typeof OfU32>> | null = null;
  const range = hir.body.range();
  const ids = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(ids[i]);
    const kind = hir.stmts[statement].kind;
    if (!(kind.kind === StmtKindTag.ExportStar && !kind.typeOnly)) continue;
    const spec = kind.spec;
    if (atomIsSome(kind.alias)) continue;
    const list = hir.importedRequires;
    const importedRequires: Lasting<ImportedRequire[]> = list !== null ? list.all() : [];
    for (const imported of importedRequires) {
      if (imported.specifier !== spec) continue;
      if (taken === null) {
        const exportedRequires = found.all();
        const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
        for (const export2 of exports) set.insert(export2[0]);
        for (const exportedRequire of exportedRequires) set.insert(exportedRequire.export_);
        taken = set;
      }
      if (taken.insert(imported.export_))
        found.push(new ExportedRequire(imported.export_, imported.path, imported.isMade, imported.otherValues));
    }
  }
  return found.moved();
}

function settledInitializer(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): ExprId | null {
  const symbolId = settledSymbol(hir, bound, e);
  if (symbolId === null) return null;
  const bindingInitializer = bound.bindingInitializer(hir, symbolId);
  if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    const source = bindingInitializer.value;
    return fileInSkipTypeAssertions(hir, source);
  }
  return null;
}

export function followSettledBindings(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): ExprId {
  const first = fileInSkipTypeAssertions(hir, e);
  const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
  const most = LONGEST_CHAIN_OF_BINDINGS + 1;
  let sum: u32 | null = null;
  let count = 0;
  while (count < most) {
    const next = chain.iteratorNext();
    if (next === null) break;
    count++;
    sum = next;
  }
  return sum ?? e;
}

export function holdsImportMetaRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  if (!bound.mayNameOwnRequire() || isImportMetaRequire(hir, e)) return false;
  const first = fileInSkipTypeAssertions(hir, e);
  const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
  const most = LONGEST_CHAIN_OF_BINDINGS + 1;
  let found: boolean = false;
  let count = 0;
  while (count < most) {
    const next = chain.iteratorNext();
    if (next === null) break;
    count++;
    const key = fileInMemberKey(hir, next);
    let holds: boolean;
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === require) {
      const object = key[0];
      const held = followSettledBindings(hir, bound, object);
      const kind = exprKind(hir, held);
      holds = kind !== null && kind.kind === ExprKindTag.ImportMeta;
    } else {
      const symbolId = settledSymbol(hir, bound, next);
      const held = symbolId !== null ? bound.bindingInitializer(hir, symbolId) : null;
      done: {
        if (held !== null && held.kind === BindingInitializerKind.PatternProperty) {
          const source = held.source;
          if (isSameList(held.path.all(), [require], (x, y) => x === y)) {
            const held2 = followSettledBindings(hir, bound, source);
            const kind = exprKind(hir, held2);
            if (kind !== null && kind.kind === ExprKindTag.ImportMeta) {
              holds = true;
              break done;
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
  return found;
}

export function isMadeRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const text = Text.of(hir, bound, null);
  const first = fileInSkipTypeAssertions(hir, e);
  const chain = pinned(new Successors<ExprId>(first, given => settledInitializer(hir, bound, given)));
  const most = LONGEST_CHAIN_OF_BINDINGS + 1;
  let sum: u32 | null = null;
  let count = 0;
  let count2 = 0;
  while (count < LONGEST_CHAIN_OF_BINDINGS) {
    if (count2 >= most) break;
    const next = chain.iteratorNext();
    if (next === null) break;
    count2++;
    count++;
    sum = next;
  }
  return sum !== null && findArgumentsOfCreateRequire(text, sum, STEPS_LEFT_ALL) !== null;
}

/** `make()` and `(() => require)()`: a function of the file answers with a `require()`. */
export function answersWithRequire(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  e: ExprId,
): boolean {
  let e2: ExprId = followSettledBindings(hir, bound, e);
  for (let i = 0; i < LONGEST_CHAIN_OF_BINDINGS; i++) {
    const result = returnValueOfSettledFunction(hir, bound, e2);
    if (result === null) return false;
    if (isMadeRequire(hir, bound, result)) return true;
    const ownRequire = findOwnRequire(hir, bound, decisions, result);
    if (ownRequire !== null && ownRequire.kind === OwnRequireKind.OfFile) return true;
    e2 = followSettledBindings(hir, bound, result);
  }
  return false;
}
