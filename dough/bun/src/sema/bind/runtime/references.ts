"use on demand";
"use among threads";
import { cut } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { type One, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Vec, partitionPoint, pinned, reversePart, roomy, searchBy } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { COMMONJS_VARIABLES, Found, Lookup, RecentLookups, isAppendedVisible, isGlobalOfScript } from "../../../ahead.ts";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../../common/answers.ts";
import "../../../model/rustc-hash.ts";
import { type Entry, EntryKind, HashMap, IntoKeys, type VacantEntry, entryOrInsertWith2 } from "../../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../../model/std/collections/hash/set.ts";
import { ATOM_NONE, type Intern, KNOWN_arguments, OfU32, React, type SemaAtom, atomIsNone, bun_bundle, empty } from "../../atom.ts";
import { MetadataCollector, MetadataReferenceKind, firstName, metadataGlobalName, metadataReferenceCmp } from "../decorator-metadata.ts";
import {
  type BoundInGrowable,
  ClassOwnerKind,
  type Decl,
  DeclKind,
  GrowingDeclsKind,
  OfBindScopeId,
  type Parent,
  ParentKind,
  SCOPE_ID_NONE,
  SYMBOL_ID_NONE,
  type ScopeId,
  type ScopeKind,
  ScopeKindTag,
  type SymbolId,
  scopeIdCmp,
  scopeIdIsNone,
  scopeIdIsSome,
  scopeIdSome,
  symbolIdSome,
} from "../index.ts";
import {
  type Binding,
  BindingKind,
  BindingTag,
  type CodeUnit,
  CodeUnitKind,
  CommonJsVariable,
  EvalScope,
  FUNCTION_FLAGS_HANDS_ARGUMENTS_ON,
  FUNCTION_FLAGS_HAS_ARGUMENTS_VARIABLE,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  FUNCTION_FLAGS_MAY_READ_ABOVE_ARGUMENTS,
  FUNCTION_FLAGS_MENTIONS_OWN_NAME,
  FUNCTION_FLAGS_READS_ELEMENTS_OF_ARGUMENTS,
  FUNCTION_FLAGS_USES_ARGUMENTS,
  ImplicitReference,
  type ImplicitReferenceKind,
  ImplicitReferenceKindTag,
  type RuntimeBindOptions,
  type RuntimeInput,
  type StoreKind,
  StoreKindTag,
  SymbolStore,
  commonJsVariableName,
  equalsBinding,
} from "../runtime.ts";
import { hasBit, insertBit } from "./bits.ts";
import { DeclarationKind, type DeclarationKindsDeclaration, declarationKind, forEachName } from "./declaration-kinds.ts";
import type { RuntimeScopes } from "./declarations.ts";
import { type DirectEval, DynamicScopes, computeDynamicScopes, findCallOfName, findDirectEvals } from "./direct-evals.ts";
import { findRootOfWrittenPath } from "./implicit-references.ts";
import { PendingReference, collectClass } from "./metadata-references.ts";
import { ExportedBlockBindings } from "./namespace-exports.ts";
import { IDENTS_IN_RUN, findEntry } from "./queries.ts";
import { RuntimeReferencesInGrowable } from "./storage.ts";
import {
  isObjectOfElement,
  isObjectOfOwnMemberOfArguments,
  isObjectOfRead,
  mayModifyImportMeta,
  mayWritePathUnderAlias,
  writesImportMetaPath as storesWritesImportMetaPath,
} from "./stores.ts";
import { TypeOnlyCode } from "./type-only-code.ts";
import { DefinePath, DefineRootKind, type PathInPlace } from "../../fold/inputs.ts";
import {
  type BinOp,
  type ClassId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_TYPE_ONLY,
  type FnId,
  FnKind,
  GlobalCode,
  IdList,
  type ImportEquals,
  ImportEqualsTargetKind,
  ODD_JUMP,
  OfExprId,
  type PatId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  UnOp,
  VarKind,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInFindNameOfLoadedImport,
  fileInGlobalCode,
  fileInIsInKnownEvaluation,
  importSpecIdFrom,
  isIntrinsicJsxName,
  propIdFrom,
  stmtIdIsNone,
  stmtIdSome,
} from "../../hir.ts";
import { MemberKeyKind, fileInMemberKey, getValueOfMemberKey } from "../../hir/expr-flags.ts";
import { fileInHasTypescriptSemantics } from "../../hir/runtime-syntax.ts";
import { type FileInInArena, type NodeData, NodeDataKind } from "../../node.ts";
import { sharedSortUnstable2, sharedSortUnstableByKey } from "../../util.ts";

export function computeReferences(input: Pinned<RuntimeInput>, scopes: Pinned<RuntimeScopes>): void {
  const hir = input.hir;
  const idents = input.idents;
  const { options, atoms } = input;
  const argumentsVariables = pinned(findArgumentsVariables(hir, input.bound, scopes, atoms));
  const all = argumentsVariables.all();
  for (const [, binding] of all) {
    if (binding.kind === BindingTag.Arguments && binding.value.kind === CodeUnitKind.Function) {
      const function_ = binding.value.value;
      const tables = input.bound.runtime.tables;
      tables!.functionFlags.room[function_] = tables!.functionFlags.room[function_] | FUNCTION_FLAGS_HAS_ARGUMENTS_VARIABLE;
    }
  }
  const bound = input.bound;
  const typeOnly = TypeOnlyCode.new(hir, bound);
  const directEvals = pinned(findDirectEvals(hir, bound, idents, scopes, typeOnly));
  const hasSloppyEval = directEvals.all().some(x => x.isSloppy);
  const dynamic = pinned(computeDynamicScopes(hir, bound, directEvals.all()));
  const exportedBlockBindings = pinned(ExportedBlockBindings.collect(hir, bound, scopes));
  const pass = pinned(
    new ReferencePass(
      new Lookup(hir, bound, scopes, atoms, dynamic, fileInGlobalCode(hir)),
      idents,
      options,
      atoms,
      input.namesInPlace,
      typeOnly,
      directEvals.moved(),
      /* firstEvalId */ bound.ids.length,
      /* evalSymbolIds */ new Vec<u32>(),
      RuntimeReferencesInGrowable.default(),
      /* usesArguments */ new Vec<CodeUnit>(),
      /* handsArgumentsOn */ new Vec<u32>(),
      /* readsElementsOfArguments */ new Vec<u32>(),
      /* mayReadAboveArguments */ new Vec<u32>(),
      /* mentionsOwnName */ new Vec<u32>(),
      /* hasDirectEval */ new Vec<u32>(),
      /* importMetaMayBeModified */ false,
      /* writesImportMetaPath */ false,
      /* hasImportMeta */ false,
    ),
  );
  pass.resolveIdents();
  pass.collectEvalScopes();
  pass.resolveHoistedVars();
  pass.resolveVarsOfScripts();
  pass.references.initializedBindings.add(argumentsVariables.all());
  pass.findRedeclaredCommonjsVariables();
  pass.collectDynamicDeclarators();
  pass.collectStores();
  pass.resolveExports();
  pass.resolveEntityRoots();
  pass.resolveClassicJsx();
  pass.resolveDefinedPaths();
  pass.resolveDecoratorMetadata();
  pass.collectJumpTargets();
  pass.finishResults();
  const references = pinned(pass.references.moved());
  const evalSymbolIds = pinned(pass.evalSymbolIds.moved());
  const usesArguments = pinned(pass.usesArguments.moved());
  const handsArgumentsOn = pinned(pass.handsArgumentsOn.moved());
  const readsElementsOfArguments = pinned(pass.readsElementsOfArguments.moved());
  const mayReadAboveArguments = pinned(pass.mayReadAboveArguments.moved());
  const mentionsOwnName = pinned(pass.mentionsOwnName.moved());
  const hasDirectEval = pinned(pass.hasDirectEval.moved());
  const { importMetaMayBeModified, writesImportMetaPath, hasImportMeta } = pass;
  const inputBound = input.bound;
  const bindings = references.identBindings.all();
  const commonJsVariables = references.redeclaredCommonjsVariables.all();
  const next =
    hasImportMeta ||
    bindings.some(([, binding]) => {
      return (
        binding.kind === BindingTag.CommonJs &&
        (binding.value === CommonJsVariable.Require ||
          binding.value === CommonJsVariable.Module ||
          binding.value === CommonJsVariable.Filename ||
          binding.value === CommonJsVariable.Dirname)
      );
    }) ||
    commonJsVariables.some(x => x[1] === CommonJsVariable.Require);
  inputBound.runtime.tables!.mayNameOwnRequire = next;
  const referencesBindings = references.identBindings.all();
  const next2 =
    hasImportMeta ||
    referencesBindings.some(([, binding]) => {
      return (
        binding.kind === BindingTag.CommonJs && (binding.value === CommonJsVariable.Filename || binding.value === CommonJsVariable.Dirname)
      );
    });
  inputBound.runtime.tables!.mayNameOwnPath = next2;
  inputBound.runtime.tables!.references.become(references);
  exportedBlockBindings.record(inputBound.runtime.tables!.declarations);
  inputBound.runtime.tables!.dependsOnSloppyMode ||= hasSloppyEval;
  inputBound.runtime.tables!.importMetaMayBeModified = importMetaMayBeModified;
  inputBound.runtime.tables!.writesImportMetaPath = writesImportMetaPath;
  inputBound.ids.add(evalSymbolIds.all());
  for (const unit of usesArguments.all()) {
    switch (unit.kind) {
      case CodeUnitKind.File:
        inputBound.runtime.tables!.fileUsesArguments = true;
        break;
      case CodeUnitKind.Function: {
        const function_ = unit.value;
        const tables13 = inputBound.runtime.tables;
        tables13!.functionFlags.room[function_] = tables13!.functionFlags.room[function_] | FUNCTION_FLAGS_USES_ARGUMENTS;
        break;
      }
      case CodeUnitKind.FieldInitializer:
        break;
    }
  }
  for (const function_ of handsArgumentsOn.all()) {
    const tables13 = inputBound.runtime.tables;
    tables13!.functionFlags.room[function_] = tables13!.functionFlags.room[function_] | FUNCTION_FLAGS_HANDS_ARGUMENTS_ON;
  }
  for (const function_ of readsElementsOfArguments.all()) {
    const tables13 = inputBound.runtime.tables;
    tables13!.functionFlags.room[function_] = tables13!.functionFlags.room[function_] | FUNCTION_FLAGS_READS_ELEMENTS_OF_ARGUMENTS;
  }
  for (const function_ of mayReadAboveArguments.all()) {
    const tables13 = inputBound.runtime.tables;
    tables13!.functionFlags.room[function_] = tables13!.functionFlags.room[function_] | FUNCTION_FLAGS_MAY_READ_ABOVE_ARGUMENTS;
  }
  for (const function_ of mentionsOwnName.all()) {
    const tables13 = inputBound.runtime.tables;
    tables13!.functionFlags.room[function_] = tables13!.functionFlags.room[function_] | FUNCTION_FLAGS_MENTIONS_OWN_NAME;
  }
  for (const function_ of hasDirectEval.all()) {
    const tables13 = inputBound.runtime.tables;
    tables13!.functionFlags.room[function_] = tables13!.functionFlags.room[function_] | FUNCTION_FLAGS_HAS_DIRECT_EVAL;
  }
}

function findArgumentsVariables(
  hir: Pinned<FileInInArena>,
  bound: BoundInGrowable,
  scopes: Pinned<RuntimeScopes>,
  atoms: Intern,
): Vec<[PatId, Binding]> {
  const name = KNOWN_arguments;
  const variables = pinned(new Vec<[u32, Binding]>());
  if (!bound.entries.all().some(x => x[0] === name)) return variables.moved();
  const lookup = new Lookup(hir, bound, scopes, atoms, DynamicScopes.default(), fileInGlobalCode(hir));
  for (const scope of bound.scopes.all()) {
    const local = bound.findInTable(scope.locals, name);
    if (local === null) continue;
    const binding = lookup.localBinding(scope.kind, { kind: ScopeKindTag.Block }, name, local);
    if (!(binding !== null && binding.kind === BindingTag.Arguments)) continue;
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
      if (decl.kind === DeclKind.Var || decl.kind === DeclKind.Require) {
        const pat = decl.value;
        if (declarationKind(hir, bound, decl) === DeclarationKind.Var) variables.push([pat, binding]);
      }
    }
  }
  return variables.moved();
}

class ReferencePass implements Value {
  constructor(
    readonly lookup: Lookup,
    readonly idents: Lasting<[ExprId, ScopeId][]>,
    readonly options: RuntimeBindOptions,
    readonly atoms: Intern,
    readonly namesInPlace: Lasting<PathInPlace[]>,
    readonly typeOnly: TypeOnlyCode,
    readonly directEvals: Inline<Pinned<Vec<DirectEval>>>,
    readonly firstEvalId: u32,
    readonly evalSymbolIds: Inline<Pinned<Vec<u32>>>,
    readonly references: Inline<Pinned<RuntimeReferencesInGrowable>>,
    readonly usesArguments: Inline<Pinned<Vec<CodeUnit>>>,
    readonly handsArgumentsOn: Inline<Pinned<Vec<FnId>>>,
    readonly readsElementsOfArguments: Inline<Pinned<Vec<FnId>>>,
    readonly mayReadAboveArguments: Inline<Pinned<Vec<FnId>>>,
    readonly mentionsOwnName: Inline<Pinned<Vec<FnId>>>,
    readonly hasDirectEval: Inline<Pinned<Vec<FnId>>>,
    public importMetaMayBeModified: boolean,
    public writesImportMetaPath: boolean,
    public hasImportMeta: boolean,
  ) {}

  collectStores(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    const all = hir.exprs;
    for (let index = 0; index < all.length; index++) {
      const expr = all[index];
      const e = index >>> 0;
      const kind = expr.kind;
      switch (kind.kind) {
        case ExprKindTag.Assign: {
          const op = kind.op !== 255 ? (kind.op as BinOp) : null;
          const target = kind.target;
          if (bound.parentOfExpr(e).kind === ParentKind.None) continue;
          const isPatternDefault = bound.isShorthandPropertyAssignment(hir, e) || bound.getAssignmentTarget(hir, e) !== null;
          if (!isPatternDefault) {
            const kind: StoreKind = op !== null ? { kind: StoreKindTag.CompoundAssign, value: op } : { kind: StoreKindTag.Assign };
            this.collectStoreTargets(target, kind);
          }
          continue;
        }
        case ExprKindTag.Unary:
          if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
            const op = kind.op;
            const operand = kind.operand;
            if (bound.parentOfExpr(e).kind !== ParentKind.None) this.collectStoreTargets(operand, { kind: StoreKindTag.Update, value: op });
            continue;
          }
          break;
        case ExprKindTag.ImportMeta:
          this.hasImportMeta = true;
          if (bound.parentOfExpr(e).kind !== ParentKind.None) {
            const more = mayModifyImportMeta(hir, bound, e);
            this.importMetaMayBeModified ||= more;
            const more2 = storesWritesImportMetaPath(hir, bound, e);
            this.writesImportMetaPath ||= more2;
          }
          continue;
      }
    }
    if (this.importMetaMayBeModified && !this.writesImportMetaPath) this.writesImportMetaPath = mayWritePathUnderAlias(hir, bound);
    const stmts = hir.stmts;
    for (let index = 0; index < stmts.length; index++) {
      const stmt = stmts[index];
      const kind = stmt.kind;
      if (!(kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf)) continue;
      const left = kind.left;
      if (bound.parentOfStmt(index >>> 0).kind === ParentKind.None) continue;
      const kind2 = hir.stmts[left].kind;
      if (kind2.kind === StmtKindTag.Expr) {
        const target = kind2.value;
        const isForIn = stmt.kind.kind === StmtKindTag.ForIn;
        const kind: StoreKind = isForIn ? { kind: StoreKindTag.ForIn } : { kind: StoreKindTag.ForOf };
        this.collectStoreTargets(target, kind);
      }
    }
  }

  resolveClassicJsx(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    const pragmas = pinned(hir.jsxPragmas.copy());
    const options = this.options;
    const isClassic = pragmas.classic ?? options.jsxFactoryRoot !== null;
    if (!isClassic || (hir.jsx !== null ? hir.jsx.all() : []).length === 0) return;
    const factory = this.jsxRoot(pragmas.factory, options.jsxFactoryRoot);
    const fragment = this.jsxRoot(pragmas.fragmentFactory, options.jsxFragmentRoot);
    const all = hir.exprs;
    for (let index = 0; index < all.length; index++) {
      const expr = all[index];
      const kind = expr.kind;
      if (kind.kind !== ExprKindTag.Jsx) continue;
      const j = kind.value;
      const e = index >>> 0;
      const scope = bound.exprScope.getOr(e, SCOPE_ID_NONE);
      const isReached = bound.parentOfExpr(e).kind !== ParentKind.None && scopeIdIsSome(scope);
      if (!isReached || this.typeOnly.hasExpr(e, scope)) continue;
      const node: NodeData = { kind: NodeDataKind.Expr, value: e };
      this.addImplicitReference(scope, factory, node, { kind: ImplicitReferenceKindTag.JsxFactory });
      const list = hir.jsx;
      if (exprIdIsNone((list !== null ? list.all() : [])[j].tag)) {
        const kind: ImplicitReferenceKind = { kind: ImplicitReferenceKindTag.JsxFragment };
        this.addImplicitReference(scope, fragment, node, kind);
      }
    }
  }

  findNameInPlace(this: Pinned<ReferencePass>, scope: ScopeId, inPlace: PathInPlace, pos: u32): Found | null {
    const found = this.lookup.find(scope, inPlace.firstName, pos);
    const binding = found.binding;
    let isSeen: boolean;
    matched: {
      switch (binding.kind) {
        case BindingTag.Free:
          isSeen = false;
          break matched;
        case BindingTag.CommonJs:
          if (binding.value === CommonJsVariable.Require) {
            isSeen = !inPlace.isInBundle;
            break matched;
          }
          break;
        case BindingTag.Symbol:
        case BindingTag.Arguments:
          break;
      }
      isSeen = !inPlace.isInBundle || inPlace.isOneName || found.scope !== 0;
    }
    return isSeen ? found : null;
  }

  collectStoreTargets(this: Pinned<ReferencePass>, root: ExprId, rootKind: StoreKind): void {
    const hir = this.lookup.hir;
    const targets = pinned(new Vec<[u32, StoreKind]>());
    let next: [ExprId, StoreKind] | null = [root, rootKind];
    for (;;) {
      const old: [ExprId, StoreKind] | null = next;
      next = null;
      const exprId: [ExprId, StoreKind] | null = old !== null ? old : targets.length > 0 ? targets.pop() : null;
      if (exprId === null) break;
      const target: ExprId = exprId[0];
      const kind: StoreKind = exprId[1];
      const kind2: ExprKind = hir.exprs[target].kind;
      switch (kind2.kind) {
        case ExprKindTag.As:
          next = [kind2.expr, kind];
          break;
        case ExprKindTag.Satisfies:
          next = [kind2.expr, kind];
          break;
        case ExprKindTag.AsConst: {
          const expr: ExprId = kind2.value;
          next = [expr, kind];
          break;
        }
        case ExprKindTag.NonNull: {
          const expr: ExprId = kind2.value;
          next = [expr, kind];
          break;
        }
        case ExprKindTag.Instantiation:
          next = [kind2.expr, kind];
          break;
        case ExprKindTag.Spread: {
          const expr: ExprId = kind2.value;
          next = [expr, kind];
          break;
        }
        case ExprKindTag.Assign:
          if (kind2.op === 255) {
            const expr: ExprId = kind2.target;
            next = [expr, kind];
            break;
          }
          if (kind2.op !== 255) break;
          unreachable();
        case ExprKindTag.Ident:
          this.recordStore(target, kind);
          break;
        case ExprKindTag.Array: {
          const range = kind2.value.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) targets.push([exprIdFrom(all[i]), { kind: StoreKindTag.Destructure }]);
          break;
        }
        case ExprKindTag.Object: {
          const props = kind2.value;
          const from = props.start;
          const end = (props.start + props.len) >>> 0;
          for (let i = from; i < end; i++) {
            const exprId = hir.props[propIdFrom(i)].value;
            if (!exprIdIsSome(exprId)) continue;
            targets.push([exprId, { kind: StoreKindTag.Destructure }]);
          }
          break;
        }
        case ExprKindTag.Missing:
        case ExprKindTag.PrivateIdentifier:
        case ExprKindTag.This:
        case ExprKindTag.Super:
        case ExprKindTag.Null:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Number:
        case ExprKindTag.String:
        case ExprKindTag.BigInt:
        case ExprKindTag.Regex:
        case ExprKindTag.Template:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
        case ExprKindTag.Call:
        case ExprKindTag.New:
        case ExprKindTag.Unary:
        case ExprKindTag.Binary:
        case ExprKindTag.Cond:
        case ExprKindTag.Await:
        case ExprKindTag.Yield:
        case ExprKindTag.Jsx:
        case ExprKindTag.ImportCall:
        case ExprKindTag.ImportMeta:
        case ExprKindTag.NewTarget:
        case ExprKindTag.JsxText:
          break;
      }
    }
  }

  resolveDefinedPaths(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    const namesInPlace = this.namesInPlace;
    if (namesInPlace.every(x => x.path.members.length === 0)) return;
    const all = this.idents;
    const map = pinned(HashMap.default2<ExprId, ScopeId, typeof OfExprId>(OfExprId));
    for (const [k, v] of all) map.insert(k, v);
    const end = hir.exprs.length;
    for (let index = 0; index < end; index++) {
      const key = fileInMemberKey(hir, index);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
      const last = getValueOfMemberKey(key[1]);
      if (fileInIsInKnownEvaluation(hir, hir.exprs[index].pos)) continue;
      for (const inPlace of namesInPlace) {
        if (!(inPlace.path.members.length > 0 && inPlace.path.members[inPlace.path.members.length - 1] === last)) continue;
        const root = findRootOfWrittenPath(hir, index, inPlace.path.members);
        if (root === null) continue;
        const kind = hir.exprs[root].kind;
        const inPlaceRoot = inPlace.path.root;
        let scope: ScopeId | null;
        if (kind.kind === ExprKindTag.ImportMeta && inPlaceRoot.kind === DefineRootKind.ImportMeta) {
          scope = bound.exprScope.get(root);
        } else if (kind.kind === ExprKindTag.Ident && inPlaceRoot.kind === DefineRootKind.Global && kind.value === inPlaceRoot.value) {
          scope = map.get(root);
        } else {
          scope = null;
        }
        if (scope === null) continue;
        const kind2 = hir.exprs[root].kind;
        const isFree = kind2.kind !== ExprKindTag.Ident || this.lookup.findBinding(scope, kind2.value).kind === BindingTag.Free;
        if (
          isFree &&
          bound.parentOfExpr(index).kind !== ParentKind.None &&
          this.findNameInPlace(scope, inPlace, hir.exprs[index].pos) !== null
        ) {
          const node: NodeData = { kind: NodeDataKind.Expr, value: index };
          const kind: ImplicitReferenceKind = { kind: ImplicitReferenceKindTag.DefinedPath };
          this.addImplicitReference(scope, inPlace.firstName, node, kind);
        }
      }
    }
  }

  resolveDecoratorMetadata(this: Pinned<ReferencePass>): void {
    const hir = this.lookup.hir;
    const hasLegacyDecorators = fileInHasTypescriptSemantics(hir) && hir.legacyDecorators;
    if (!this.options.emitsDecoratorMetadata || !hasLegacyDecorators) return;
    const pending = pinned(new Vec<PendingReference>());
    const end = hir.classes.length;
    for (let index = 0; index < end; index++) this.collectClassReferences(index, pending);
    sharedSortUnstableByKey(pending.all(), entry => entry.reference, metadataReferenceCmp);
    for (const entry of pending.all()) {
      const kind: ImplicitReferenceKind = {
        kind: ImplicitReferenceKindTag.DecoratorMetadata,
        value: entry.reference,
      };
      this.addImplicitReference(entry.scope, entry.name, entry.node, kind);
    }
  }

  collectClassReferences(this: Pinned<ReferencePass>, class_: ClassId, pending: Pinned<Vec<PendingReference>>): void {
    const { hir, bound } = this.lookup;
    const classScope = bound.classScope.room[class_];
    if (scopeIdIsNone(classScope) || this.typeOnly.hasScope(classScope)) return;
    const collector = pinned(MetadataCollector.new(hir));
    const serialized = pinned(collectClass(collector, class_));
    for (const visited of collector.getVisited()) {
      const name = firstName(hir, visited.node);
      if (name !== null) {
        pending.push(
          new PendingReference(
            { kind: MetadataReferenceKind.TypeName, value: visited.node },
            classScope,
            name,
            /* node */ visited.annotated,
          ),
        );
      }
    }
    if (bound.classOwner.room[class_].kind !== ClassOwnerKind.Stmt) return;
    const enclosingScope = bound.scopes.room[classScope].parent;
    const metadataGlobals = serialized.firstMembers.all();
    for (const [global, member] of metadataGlobals) {
      const name = metadataGlobalName(global);
      if (this.lookup.findBinding(enclosingScope, name).kind !== BindingTag.Free) {
        pending.push(
          new PendingReference({ kind: MetadataReferenceKind.Global, first: class_, second: global }, enclosingScope, name, {
            kind: NodeDataKind.Member,
            value: member,
          }),
        );
      }
    }
  }

  jsxRoot(this: Pinned<ReferencePass>, pragma: SemaAtom, option: SemaAtom | null): SemaAtom {
    if (atomIsNone(pragma)) return option ?? React;
    const text = this.atoms.bytes(pragma);
    const end = indexOfCharUsize(text, ch("."));
    return this.atoms.intern(cut(text, 0, end ?? text.length));
  }

  addImplicitReference(this: Pinned<ReferencePass>, scope: ScopeId, name: SemaAtom, node: NodeData, kind: ImplicitReferenceKind): void {
    let binding = this.lookup.findBinding(scope, name);
    let member = ATOM_NONE;
    if (binding.kind === BindingTag.Free) {
      const nameOfLoadedImport = fileInFindNameOfLoadedImport(this.lookup.hir, name);
      if (nameOfLoadedImport !== null) {
        const [variable, key] = nameOfLoadedImport;
        binding = this.lookup.findBinding(scope, variable);
        member = key;
      }
    }
    this.references.implicitReferences.push(new ImplicitReference(node, kind, name, binding));
  }

  recordStore(this: Pinned<ReferencePass>, target: ExprId, kind: StoreKind): void {
    if (!hasBit(this.references.evaluatedIdents.all(), target)) return;
    const binding = this.evaluatedIdentBinding(target);
    if (this.isFirstNameOfPathInPlace(target, binding)) return;
    insertBit(this.references.storeTargets, target);
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      const symbol2 = this.findBindingThatTakesStore(target, symbol);
      this.references.stores.push(new SymbolStore(symbol2, target, kind));
      return;
    }
    this.references.unboundNameStores.push([target, kind]);
  }

  isFirstNameOfPathInPlace(this: Pinned<ReferencePass>, ident: ExprId, binding: Binding): boolean {
    const { hir, bound } = this.lookup;
    const kind = hir.exprs[ident].kind;
    if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return false;
    const name = kind.value;
    const symbol = binding.value;
    const written = new DefinePath({ kind: DefineRootKind.Global, value: name }, []);
    return this.namesInPlace.some(x => !x.isOneName && x.path.equals(written)) && bound.symbols.room[symbol].name !== name;
  }

  findBindingThatTakesStore(this: Pinned<ReferencePass>, target: ExprId, named: SymbolId): SymbolId {
    const own = this.lookup.bound.ownBindingOfDecoratedClass(named);
    if (own === null) return named;
    const bindings = this.references.identBindings;
    const index = searchBy(bindings.all(), x => exprIdCmp(x[0], target));
    if (!(index instanceof ThrownUsize)) {
      bindings.room[index] = [bindings.room[index][0], { kind: BindingTag.Symbol, value: own }];
    } else {
      const index2 = index.error;
      bindings.insert(index2, [target, { kind: BindingTag.Symbol, value: own }]);
    }
    return own;
  }

  evaluatedIdentBinding(this: Pinned<ReferencePass>, ident: ExprId): Binding {
    return findEntry<ExprId, Binding>(this.references.identBindings.all(), ident, u32Cmp) ?? this.lookup.bound.defaultBinding(ident);
  }

  collectEvalScopes(this: Pinned<ReferencePass>): void {
    if (this.directEvals.length === 0) return;
    const bindings = pinned(
      this.lookup.scopes.appendedBindings.iter<[SymbolId, DeclarationKindsDeclaration], [SymbolId, DeclarationKindsDeclaration]>(),
    );
    const iterator = bindings;
    const appended = pinned(new Vec<[u32, u32]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) appended.push([next[0][0], next[1][0]]);
    sharedSortUnstable2<u32, u32>(appended.all(), u32Cmp, u32Cmp);
    const evalsInScope = pinned(HashMap.default2<ScopeId, usize, typeof OfBindScopeId>(OfBindScopeId));
    for (const eval_ of this.directEvals.all()) {
      const x = evalsInScope.findOrInsert(eval_.scope, 0);
      evalsInScope.rows.values.room[x] = evalsInScope.rows.values.room[x] + 1;
    }
    const symbolLists = pinned(HashMap.default2<ScopeId, [IdList<SymbolId>, IdList<SymbolId>], typeof OfBindScopeId>(OfBindScopeId));
    const evalsThatHide = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
    const bound = this.lookup.bound;
    const fileScope = this.findFileScope(this.directEvals.room[0].scope);
    const scopeId = scopeIdSome(fileScope);
    const namesOfFile: Lasting<[SemaAtom, SymbolId][]> = scopeId !== null ? bound.table(bound.scopes.room[scopeId].locals) : [];
    const end = this.directEvals.length;
    for (let index = 0; index < end; index++) {
      const eval_ = this.directEvals.room[index];
      const entry: Entry<
        ScopeId,
        [IdList<SymbolId>, IdList<SymbolId>],
        VacantEntry<ScopeId, [IdList<SymbolId>, IdList<SymbolId>]>
      > = symbolLists.entry(eval_.scope);
      let one: One<[IdList<SymbolId>, IdList<SymbolId>]>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        one = oneOf<[IdList<SymbolId>, IdList<SymbolId>]>(it.rows.values.room, at);
      } else {
        const it = entry.value;
        const [symbols, names]: [IdList<SymbolId>, Pinned<HashSet<SemaAtom, typeof OfU32>>] = this.appendEvalSymbols(eval_, appended.all());
        const evalCount = evalsInScope.rows.values.room[evalsInScope.find(eval_.scope)!];
        if (names.all.length <= namesOfFile.length) {
          reversePart(names.all.room, 0, names.all.length);
          const iterator: Pinned<IntoIter<SemaAtom>> = new IntoIter<SemaAtom>(names.all.moved());
          while (iterator.reversed.length > 0) {
            const name = iterator.reversed.pop();
            const to = entryOrInsertWith2<SemaAtom>(evalsThatHide.entry(name), () => {
              return 0;
            });
            aim<usize>(to, aimed<usize>(to) + evalCount);
          }
        } else {
          for (const [name] of namesOfFile) {
            if (!names.has(name)) continue;
            const to = entryOrInsertWith2<SemaAtom>(evalsThatHide.entry(name), () => {
              return 0;
            });
            aim<usize>(to, aimed<usize>(to) + evalCount);
          }
        }
        const at = it.rows.add(it.hash, it.key, [symbols, this.appendConstructorSymbols(eval_, appended.all())]);
        one = oneOf<[IdList<SymbolId>, IdList<SymbolId>]>(it.rows.values.room, at);
      }
    }
    const evalCount = this.directEvals.length;
    evalsThatHide.retain((given, count) => count.value === evalCount);
    const iter = pinned(new IntoKeys<SemaAtom, usize>(evalsThatHide.intoIter()));
    const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    set.extend2IntoKeys(iter);
    this.appendFileSymbols(fileScope, appended.all(), set);
    const end2 = this.directEvals.length;
    for (let index = 0; index < end2; index++) {
      const eval_ = this.directEvals.room[index];
      const symbols = symbolLists.rows.values.room[symbolLists.find(eval_.scope)!][0];
      this.isInGlobalCode(eval_.scope);
      const evalScope: EvalScope = new EvalScope(eval_.scope);
      this.references.evalScopes.push([eval_.call, evalScope]);
      this.noteEvalFunctions(eval_.scope);
    }
  }

  findNamesThatTheBundlerTakesOut(this: Pinned<ReferencePass>): Vec<SymbolId> {
    const { hir, bound } = this.lookup;
    const all = hir.imports;
    const vec = pinned(new Vec<u32>());
    for (const part of all) {
      if (!(part.spec === bun_bundle && !part.typeOnly && bound.parentOfStmt(part.stmt).kind === ParentKind.File)) continue;
      const from = part.named.start;
      const end = (part.named.start + part.named.len) >>> 0;
      for (let i = from; i < end; i++) {
        const name = importSpecIdFrom(i);
        if (!!hir.importSpecs[name].typeOnly) continue;
        const binding = this.lookup.findBinding(0, hir.importSpecs[name].local);
        const symbolId = binding.kind === BindingTag.Symbol ? binding.value : null;
        if (symbolId === null) continue;
        vec.push(symbolId);
      }
    }
    return vec.moved();
  }

  resolveIdents(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    const takenOutByBundler = pinned(this.findNamesThatTheBundlerTakesOut());
    const bindingKinds = bound.runtime.tables!.declarations.bindingKinds;
    const recent = pinned(RecentLookups.new(this.lookup));
    const all = this.idents;
    for (const [ident, scope] of all) {
      const kind = hir.exprs[ident].kind;
      if (kind.kind !== ExprKindTag.Ident) continue;
      const name = kind.value;
      if (this.isUnevaluatedIdent(ident, scope, name)) continue;
      insertBit(this.references.evaluatedIdents, ident);
      let found = recent.find(this.lookup, scope, name, hir.exprs[ident].pos);
      const written: DefinePath = new DefinePath({ kind: DefineRootKind.Global, value: name }, []);
      if (found.binding.kind === BindingTag.Free && !fileInIsInKnownEvaluation(hir, hir.exprs[ident].pos)) {
        const inPlace = this.namesInPlace.find(item => item.path.equals(written)) ?? null;
        if (inPlace !== null) {
          const atHand = this.findNameInPlace(scope, inPlace, hir.exprs[ident].pos);
          if (atHand !== null) found = atHand;
        }
      }
      const binding = found.binding;
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        if (takenOutByBundler.all().includes(symbol) && findCallOfName(hir, bound, ident) === null) {
          found = new Found({ kind: BindingTag.Free }, SCOPE_ID_NONE, found.enteredFrom, found.dynamicScope);
        }
      }
      if (!bound.isDefaultBinding(ident, found.binding)) this.references.identBindings.push([ident, found.binding]);
      const foundBinding = found.binding;
      if (foundBinding.kind === BindingTag.Symbol) {
        const symbol = foundBinding.value;
        if (symbol < bindingKinds.length && bindingKinds.room[symbol] === BindingKind.FunctionName) {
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
          const decl = decls2.length > 0 ? decls2[0] : null;
          if (decl !== null && decl.kind === DeclKind.Fn) {
            const function_ = decl.value;
            if (!(this.mentionsOwnName.length > 0 && this.mentionsOwnName.room[this.mentionsOwnName.length - 1] === function_))
              this.mentionsOwnName.push(function_);
          }
        }
      }
      const binding2 = found.binding;
      if (binding2.kind === BindingTag.Arguments) {
        const unit = binding2.value;
        this.usesArguments.push(unit);
        if (unit.kind === CodeUnitKind.Function) {
          const function_ = unit.value;
          if (!isObjectOfRead(hir, bound, ident)) this.handsArgumentsOn.push(function_);
        }
        if (unit.kind === CodeUnitKind.Function) {
          const function_ = unit.value;
          if (isObjectOfElement(hir, bound, ident)) this.readsElementsOfArguments.push(function_);
        }
        if (unit.kind === CodeUnitKind.Function) {
          const function_ = unit.value;
          if (this.options.objectPrototypeTakesNames && !isObjectOfOwnMemberOfArguments(hir, bound, ident))
            this.mayReadAboveArguments.push(function_);
        }
      }
      let dynamicScope: ScopeId = found.dynamicScope;
      if (scopeIdIsSome(dynamicScope) && this.lookup.findContainer(found.binding) !== null)
        dynamicScope = this.lookup.findWithInside(scope, found.scope);
      if (this.lookup.isBehindEvalVariables(found, name, hir.exprs[ident].pos)) {
        insertBit(this.references.identsBehindEvalVariables, ident);
        if (scopeIdIsNone(dynamicScope)) dynamicScope = found.scope;
      }
      if (scopeIdIsSome(dynamicScope)) this.references.dynamicIdentLookups.push([ident, dynamicScope]);
    }
    this.references.sort();
  }

  appendEvalSymbols(
    this: Pinned<ReferencePass>,
    eval_: DirectEval,
    appended: Lasting<[ScopeId, SymbolId][]>,
  ): [IdList<SymbolId>, Pinned<HashSet<SemaAtom, typeof OfU32>>] {
    const { hir, bound } = this.lookup;
    const first = this.evalSymbolIds.length;
    const seen = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    const from: ScopeKind = { kind: ScopeKindTag.Block };
    let at: ScopeId = eval_.scope;
    let fromScopeKind: ScopeKind = from;
    while (scopeIdIsSome(at) && bound.scopes.room[at].kind.kind !== ScopeKindTag.File) {
      this.listNamesOfScope(at, fromScopeKind, eval_.isSloppy, appended, seen);
      fromScopeKind = bound.scopes.room[at].kind;
      if (this.lookup.globalCodeOf(fromScopeKind) !== null) break;
      at = bound.runtimeParentScope(hir, at);
    }
    const count = this.evalSymbolIds.length - first;
    const symbols = IdList.new<SymbolId>((this.firstEvalId + first) >>> 0, count);
    return [symbols, seen];
  }

  isInGlobalCode(this: Pinned<ReferencePass>, start: ScopeId): boolean {
    const { hir, bound } = this.lookup;
    let at: ScopeId = start;
    while (scopeIdIsSome(at)) {
      if (this.lookup.globalCodeOf(bound.scopes.room[at].kind) !== null) return true;
      at = bound.runtimeParentScope(hir, at);
    }
    return false;
  }

  findFileScope(this: Pinned<ReferencePass>, at: ScopeId): ScopeId {
    const { hir, bound } = this.lookup;
    while (scopeIdIsSome(at) && bound.scopes.room[at].kind.kind !== ScopeKindTag.File) at = bound.runtimeParentScope(hir, at);
    return at;
  }

  appendFileSymbols(
    this: Pinned<ReferencePass>,
    fileScope: ScopeId,
    appended: Lasting<[ScopeId, SymbolId][]>,
    hiddenFromEveryEval: Pinned<HashSet<SemaAtom, typeof OfU32>>,
  ): IdList<SymbolId> {
    const first = this.evalSymbolIds.length;
    if (scopeIdIsSome(fileScope)) this.listNamesOfScope(fileScope, { kind: ScopeKindTag.Block }, false, appended, hiddenFromEveryEval);
    const count = this.evalSymbolIds.length - first;
    return IdList.new((this.firstEvalId + first) >>> 0, count);
  }

  listNamesOfScope(
    this: Pinned<ReferencePass>,
    at: ScopeId,
    from: ScopeKind,
    isSloppy: boolean,
    appended: Lasting<[ScopeId, SymbolId][]>,
    seen: Pinned<HashSet<SemaAtom, typeof OfU32>>,
  ): void {
    const { hir, bound } = this.lookup;
    const scope = bound.scopes.room[at];
    const isScript = this.lookup.globalCodeOf(scope.kind) === GlobalCode.Script;
    const all = bound.table(scope.locals);
    for (const [name, local] of all) {
      if (isScript && isGlobalOfScript(hir, bound, local)) continue;
      const binding = this.lookup.localBinding(scope.kind, from, name, local);
      if (binding !== null) {
        if (!seen.has(name) && this.lookup.findContainer(binding) === null) {
          const isPassedByDeclarations = isSloppy && this.isSimpleCatchParameter(binding);
          if (!isPassedByDeclarations) seen.insert(name);
          this.listEvalBinding(binding);
        }
      }
    }
    const firstAppended = partitionPoint(appended, 0, appended.length, entry => scopeIdCmp(entry[0], at) < 0);
    for (let i = firstAppended; i < appended.length; i++) {
      const item = appended[i];
      if (item[0] !== at) break;
      const symbol = item[1];
      if (isAppendedVisible(from) && seen.insert(bound.symbols.room[symbol].name)) {
        const own = bound.ownBindingOfDecoratedClass(symbol);
        this.listEvalBinding({ kind: BindingTag.Symbol, value: own ?? symbol });
      }
    }
  }

  isUnevaluatedIdent(this: Pinned<ReferencePass>, ident: ExprId, scope: ScopeId, name: SemaAtom): boolean {
    const queried = this.lookup.bound.typeQueryOperands;
    return (
      name === empty ||
      this.typeOnly.hasExpr(ident, scope) ||
      (queried.length !== 0 && !(searchBy(queried.all(), x => exprIdCmp(x, ident)) instanceof ThrownUsize)) ||
      this.isUnresolvedJsxName(ident, name)
    );
  }

  isUnresolvedJsxName(this: Pinned<ReferencePass>, ident: ExprId, name: SemaAtom): boolean {
    const { hir, bound } = this.lookup;
    const list = hir.jsx;
    if ((list !== null ? list.all() : []).length !== 0) {
      const parentOfExpr = bound.parentOfExpr(ident);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const parent = parentOfExpr.value;
        if (exprIdIsSome(parent)) {
          const kind = hir.exprs[parent].kind;
          if (kind.kind === ExprKindTag.Jsx) {
            const j = kind.value;
            const list = hir.jsx;
            const jsx = (list !== null ? list.all() : [])[j];
            return ident === jsx.closeTag || (ident === jsx.tag && isIntrinsicJsxName(this.atoms.bytes(name)));
          }
        }
      }
    }
    return false;
  }

  appendConstructorSymbols(this: Pinned<ReferencePass>, eval_: DirectEval, appended: Lasting<[ScopeId, SymbolId][]>): IdList<SymbolId> {
    const { hir, bound } = this.lookup;
    const first = this.evalSymbolIds.length;
    let around: ScopeId = eval_.scope;
    while (scopeIdIsSome(around)) {
      const constructor_ = bound.constructorOfFieldValue(hir, around);
      if (constructor_ !== null) {
        const at = bound.fns.room[constructor_].scope;
        const scope = bound.scopes.room[at];
        const all = bound.table(scope.locals);
        for (const [name, local] of all) {
          const from: ScopeKind = { kind: ScopeKindTag.Block };
          const binding = this.lookup.localBinding(scope.kind, from, name, local);
          if (binding !== null) this.listEvalBinding(binding);
        }
        const firstAppended = partitionPoint(appended, 0, appended.length, entry => scopeIdCmp(entry[0], at) < 0);
        for (let i = firstAppended; i < appended.length; i++) {
          const item = appended[i];
          if (item[0] !== at) break;
          const symbol = item[1];
          this.listEvalBinding({ kind: BindingTag.Symbol, value: symbol });
        }
        this.hasDirectEval.push(constructor_);
      }
      around = bound.runtimeParentScope(hir, around);
    }
    const count = this.evalSymbolIds.length - first;
    return IdList.new((this.firstEvalId + first) >>> 0, count);
  }

  resolveHoistedVars(this: Pinned<ReferencePass>): void {
    const { hir, bound, scopes } = this.lookup;
    const all = bound.hoistedVars.all();
    const scopesAll = scopes.hoistedRequires.all();
    for (const [pat, scope] of all) {
      const kind = hir.pats[pat].kind;
      if (kind.kind !== PatKindTag.Ident) continue;
      const name = kind.value;
      const binding = this.lookup.findBinding(scope, name);
      if (!equalsBinding(binding, { kind: BindingTag.Symbol, value: this.declaredVarSymbol(pat) }))
        this.references.initializedBindings.push([pat, binding]);
    }
    for (const [pat, scope] of scopesAll) {
      const kind = hir.pats[pat].kind;
      if (kind.kind !== PatKindTag.Ident) continue;
      const name = kind.value;
      const binding = this.lookup.findBinding(scope, name);
      if (!equalsBinding(binding, { kind: BindingTag.Symbol, value: this.declaredVarSymbol(pat) }))
        this.references.initializedBindings.push([pat, binding]);
    }
  }

  /** The variables of a script are properties of the global object. */
  resolveVarsOfScripts(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    if (this.lookup.globalCode.all().every(x => x[1] !== GlobalCode.Script)) return;
    const varDecls = hir.varDecls;
    for (let index = 0; index < varDecls.length; index++) {
      const decl = varDecls[index];
      const stmt = bound.varStmt.room[index];
      if (decl.kind !== VarKind.Var || stmtIdIsNone(stmt) || !fileInIsInKnownEvaluation(hir, decl.loc.pos)) continue;
      const scope = bound.stmtScope.room[stmt];
      forEachName(hir, decl.pat, (pat, name) => {
        if (this.lookup.findBinding(scope, name).kind === BindingTag.Free) {
          this.references.initializedBindings.push([pat, { kind: BindingTag.Free }]);
          return;
        }
      });
    }
  }

  isSimpleCatchParameter(this: Pinned<ReferencePass>, binding: Binding): boolean {
    if (binding.kind !== BindingTag.Symbol) return false;
    const symbol = binding.value;
    const kinds = this.lookup.bound.runtime.tables!.declarations.bindingKinds;
    return symbol < kinds.length && kinds.room[symbol] === BindingKind.SimpleCatchParameter;
  }

  listEvalBinding(this: Pinned<ReferencePass>, binding: Binding): void {
    if (binding.kind !== BindingTag.Symbol) return;
    const symbol = binding.value;
    if (this.lookup.findContainer(binding) !== null) return;
    this.evalSymbolIds.push(symbol);
    insertBit(this.references.evalVisibleSymbols, symbol);
  }

  declaredVarSymbol(this: Pinned<ReferencePass>, pat: PatId): SymbolId {
    "use inline";
    const bound = this.lookup.bound;
    const symbol = symbolIdSome(bound.declaredPatternSymbol(pat));
    return symbol !== null ? bound.exportedValue(symbol) : SYMBOL_ID_NONE;
  }

  findRedeclaredCommonjsVariables(this: Pinned<ReferencePass>): void {
    const bound = this.lookup.bound;
    if (bound.scopes.length === 0) return;
    const fileScope = bound.scopes.room[0];
    const all: Lasting<CommonJsVariable[]> = [
      COMMONJS_VARIABLES[0],
      COMMONJS_VARIABLES[1],
      COMMONJS_VARIABLES[2],
      COMMONJS_VARIABLES[3],
      COMMONJS_VARIABLES[4],
    ];
    for (const variable of all) {
      const local = bound.findInTable(fileScope.locals, commonJsVariableName(variable));
      if (local !== null && this.lookup.scopes.isScopeBinding(bound, local) && this.lookup.isVar(local)) {
        const symbol = bound.exportedValue(local);
        this.references.redeclaredCommonjsVariables.push([symbol, variable]);
        continue;
      }
      const appended = this.lookup.scopes.appendedBindings;
      const k = commonJsVariableName(variable);
      const x = appended.find([0, k]);
      if (x !== null) {
        const symbol = appended.rows.values.room[x][0];
        const declaration = appended.rows.values.room[x][1];
        if (declaration.kind === DeclarationKind.Var) this.references.redeclaredCommonjsVariables.push([symbol, variable]);
      }
    }
  }

  noteEvalFunctions(this: Pinned<ReferencePass>, start: ScopeId): void {
    const { hir, bound } = this.lookup;
    let at: ScopeId = start;
    while (scopeIdIsSome(at)) {
      const scope = bound.scopes.room[at];
      const kind = scope.kind;
      switch (kind.kind) {
        case ScopeKindTag.Fn: {
          const f = kind.value;
          this.hasDirectEval.push(f);
          if (hir.fns[f].kind !== FnKind.Arrow) {
            if (bound.hasArguments(hir, f)) this.usesArguments.push({ kind: CodeUnitKind.Function, value: f });
            return;
          }
          break;
        }
        case ScopeKindTag.File:
          this.usesArguments.push({ kind: CodeUnitKind.File });
          return;
        case ScopeKindTag.FieldInitializer: {
          const around = bound.scopes.room[scope.parent].kind;
          if (around.kind !== ScopeKindTag.ClassDecorators) return;
          break;
        }
        case ScopeKindTag.Module:
        case ScopeKindTag.Block:
        case ScopeKindTag.Class:
        case ScopeKindTag.Interface:
        case ScopeKindTag.TypeAlias:
        case ScopeKindTag.TypeParams:
        case ScopeKindTag.Enum:
        case ScopeKindTag.TypeParamList:
        case ScopeKindTag.Param:
        case ScopeKindTag.ReturnType:
        case ScopeKindTag.Extends:
        case ScopeKindTag.InferConstraint:
        case ScopeKindTag.StaticMember:
        case ScopeKindTag.ComputedName:
        case ScopeKindTag.BaseExpression:
        case ScopeKindTag.FunctionName:
        case ScopeKindTag.PropertyDeclaration:
        case ScopeKindTag.PropertyType:
        case ScopeKindTag.With:
        case ScopeKindTag.ClassDecorators:
        case ScopeKindTag.ImplicitBlock:
          break;
      }
      at = bound.runtimeParentScope(hir, at);
    }
  }

  collectDynamicDeclarators(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    if (this.lookup.dynamic.scopes.length === 0) return;
    const all = hir.varDecls;
    for (let index = 0; index < all.length; index++) {
      const decl = all[index];
      const stmt = bound.varStmt.room[index];
      if (decl.kind !== VarKind.Var || stmtIdIsNone(stmt)) continue;
      const parent = bound.parentOfStmt(stmt);
      const isStored = exprIdIsSome(decl.init) || isLoopHead(hir, parent, stmt);
      if (parent.kind === ParentKind.None || !isStored) continue;
      forEachName(hir, decl.pat, (pat, name) => {
        const scope = bound.stmtScope.room[stmt];
        const dynamicScope = this.lookup.find(scope, name, hir.pats[pat].pos).dynamicScope;
        if (scopeIdIsSome(dynamicScope)) {
          this.references.dynamicDeclaratorLookups.push([pat, dynamicScope]);
          return;
        }
      });
    }
  }

  resolveExports(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    const all = hir.exports;
    for (let index = 0; index < all.length; index++) {
      const export_ = all[index];
      const scope = bound.exportScope.room[index];
      if (export_.hasModuleSpecifier || export_.typeOnly || scopeIdIsNone(scope) || this.typeOnly.hasScope(scope)) continue;
      const from = export_.items.start;
      const end = (export_.items.start + export_.items.len) >>> 0;
      for (let i = from; i < end; i++) {
        const spec = exportSpecIdFrom(i);
        if (!!hir.exportSpecs[spec].typeOnly) continue;
        const binding = this.lookup.findBinding(scope, hir.exportSpecs[spec].local);
        this.references.exportedBindings.push([spec, binding]);
      }
    }
  }

  resolveEntityRoots(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    const list = hir.importEquals;
    const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
    for (let index = 0; index < all.length; index++) {
      const import_ = all[index];
      const target = import_.target;
      if (target.kind !== ImportEqualsTargetKind.Entity) continue;
      const names = target.value;
      const scope = bound.importEqualsScope.room[index];
      if ((import_.flags & (FLAGS_TYPE_ONLY | FLAGS_AMBIENT)) !== 0 || scopeIdIsNone(scope) || this.typeOnly.hasScope(scope)) continue;
      const range = names.range();
      const names2 = hir.names;
      const [rangeFrom, to] = range;
      if (rangeFrom < to) {
        const root = names2[rangeFrom].text;
        let binding = this.lookup.findBinding(scope, root);
        if (binding.kind === BindingTag.Free) {
          const nameOfLoadedImport = fileInFindNameOfLoadedImport(hir, root);
          if (nameOfLoadedImport !== null) {
            const variable = nameOfLoadedImport[0];
            binding = this.lookup.findBinding(scope, variable);
          }
        }
        const entry = index >>> 0;
        this.references.entityRootBindings.push([entry, binding]);
      }
    }
  }

  collectJumpTargets(this: Pinned<ReferencePass>): void {
    const { hir, bound } = this.lookup;
    if ((hir.rareSyntax & ODD_JUMP) === 0) return;
    const all = hir.stmts;
    for (let index = 0; index < all.length; index++) {
      const stmt = all[index];
      const kind = stmt.kind;
      if (!(kind.kind === StmtKindTag.Break || kind.kind === StmtKindTag.Continue)) continue;
      const label = kind.value;
      const jump = index >>> 0;
      if (atomIsNone(label) || bound.parentOfStmt(jump).kind === ParentKind.None) continue;
      const target = findLabeledStmt(hir, bound, jump, label);
      if (target !== null) this.references.jumpTargets.push([jump, target]);
    }
  }

  finishResults(this: Pinned<ReferencePass>): void {
    "use inline";
    this.references.sort();
    this.references.identBindingRuns.become(countEntriesInFrontOfRuns(this.references.identBindings.all()));
    this.references.initializedBindings.dedup((x, y) => x[0] === y[0]);
  }
}

function countEntriesInFrontOfRuns(identBindings: Lasting<[ExprId, Binding][]>): Vec<u32> {
  if (identBindings.length === 0) return new Vec<u32>();
  const last = identBindings[identBindings.length - 1];
  const runs = pinned(roomy<u32>(Math.trunc(last[0] / IDENTS_IN_RUN) + 2));
  const count = identBindings.length;
  for (let i = 0; i < count; i++) {
    const entry = identBindings[i];
    while (runs.length <= Math.trunc(entry[0] / IDENTS_IN_RUN)) runs.push(i);
  }
  runs.push(identBindings.length);
  return runs.moved();
}

export function isLoopHead(hir: Pinned<FileInInArena>, parent: Parent, stmt: StmtId): boolean {
  if (parent.kind !== ParentKind.Stmt) return false;
  const owner = parent.value;
  if (owner >= hir.stmts.length) return false;
  const kind = hir.stmts[owner].kind;
  return !(kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) ? false : kind.left === stmt;
}

function findLabeledStmt(hir: Pinned<FileInInArena>, bound: BoundInGrowable, jump: StmtId, label: SemaAtom): StmtId | null {
  let parent = bound.parentOfStmt(jump);
  for (;;) {
    if (parent.kind !== ParentKind.Stmt) break;
    const stmt = parent.value;
    if (stmtIdSome(stmt) === null) return null;
    const kind = hir.stmts[stmt].kind;
    if (kind.kind === StmtKindTag.Labeled && kind.label === label) return stmt;
    parent = bound.parentOfStmt(stmt);
  }
  return null;
}
