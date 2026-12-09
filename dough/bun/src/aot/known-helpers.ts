"use on demand";
"use among threads";
import { holdsFor } from "../../rust/core.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { Vec, isSameList, searchBy } from "../../rust/vec.ts";
import { Certainty, Helper, Shape } from "../ahead.ts";
import type { BindingValues, FileHelpers, KnownFunction } from "./known-helpers/find.ts";
import { type FilePrivateStates, replacesMethodOfCollections } from "./known-helpers/private-state.ts";
import type { ModuleGraph } from "./modules/plan.ts";
import { u32Cmp } from "../common/answers.ts";
import "../model/rustc-hash.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "../sema/atom.ts";
import type { SymbolId } from "../sema/bind/index.ts";
import { BindingTag } from "../sema/bind/runtime.ts";
import { BinOp, type ExprId, ExprKindTag, type FnId, type StmtId, StmtKindTag, fileInIdAt } from "../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../sema/hir/expr-flags.ts";
import { type FileInInArena, NodeDataKind } from "../sema/node.ts";
import { type FileId, type Files, Sym } from "../sema/program.ts";

export function equalsReference(reference: Reference, reference2: Reference): boolean {
  switch (reference.kind) {
    case ReferenceKind.Helper:
      return reference2.kind === ReferenceKind.Helper && reference.value === reference2.value;
    case ReferenceKind.Global:
      return reference2.kind === ReferenceKind.Global && isSameList(reference.value, reference2.value, (x, y) => x === y);
    case ReferenceKind.Holder:
      return reference2.kind === ReferenceKind.Holder;
  }
}

export class PublishedFunction implements Value {
  constructor(
    readonly shape: Shape,
    readonly text: string,
    readonly references: Lasting<[string, Reference][]>,
  ) {}
}

export const enum ReferenceKind {
  Helper,
  Global,
  Holder,
}
export type Reference =
  | { readonly kind: ReferenceKind.Helper; readonly value: Helper }
  | { readonly kind: ReferenceKind.Global; readonly value: Lasting<string[]> }
  | { readonly kind: ReferenceKind.Holder };

export class KnownHelpers implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<Pinned<FileHelpers>>>>,
    readonly privateStates: Inline<Pinned<Vec<FilePrivateStates | null>>>,
    readonly bindingNames: Inline<Pinned<HashSet<SemaAtom, typeof OfU32>>>,
  ) {}

  moved(): KnownHelpers {
    return new KnownHelpers(this.files.moved(), this.privateStates.moved(), this.bindingNames.moved());
  }

  static default(): Pinned<KnownHelpers> {
    "use inline";
    return new KnownHelpers(new Vec<Pinned<FileHelpers>>(), new Vec<FilePrivateStates | null>(), HashSet.default2(OfU32));
  }

  keepPrivateStatesInCollections(this: Pinned<KnownHelpers>, replaced: Lasting<u32[]>): void {
    "use inline";
    if (replacesMethodOfCollections(replaced)) this.privateStates.become(new Vec<FilePrivateStates | null>());
  }

  leaveReplaceableVariables(this: Pinned<KnownHelpers>, modules: ModuleGraph): void {
    const all = this.files.all();
    for (let index = 0; index < all.length; index++) {
      const helpers = all[index];
      const file = index >>> 0;
      if (helpers.bindings.length !== 0 && modules.holdsReplaceableVariable(file))
        helpers.leaveReplaceableVariables(id => modules.isReplaceable(new Sym(file, id)));
    }
  }

  isBindingName(this: Pinned<KnownHelpers>, name: SemaAtom): boolean {
    return this.bindingNames.has(name);
  }

  file(this: Pinned<KnownHelpers>, file: FileId): Pinned<FileHelpers> | null {
    "use inline";
    return file < this.files.length ? this.files.room[file] : null;
  }

  hasFunctions(this: Pinned<KnownHelpers>, file: FileId): boolean {
    const helpers = this.file(file);
    return helpers !== null && helpers.functions.length !== 0;
  }

  function(this: Pinned<KnownHelpers>, file: FileId, function_: FnId): Pinned<KnownFunction> | null {
    "use inline";
    const file2 = this.file(file);
    if (file2 === null) return null;
    return file2.function(function_);
  }

  binding(this: Pinned<KnownHelpers>, file: FileId, symbol: SymbolId): Pinned<BindingValues> | null {
    "use inline";
    const file2 = this.file(file);
    if (file2 === null) return null;
    return file2.binding(symbol);
  }

  static holdsAtCall(files: Files, file: FileId, values: Pinned<BindingValues>, callee: ExprId): boolean {
    if (values.holdsFromTheStart) return true;
    if (values.certainty === Certainty.MayHoldOtherValues) return false;
    const defined2 = values.definedBy;
    return defined2 !== null && holdsFor(files.hir(file), hir => isMadeBehind(hir, defined2, hir.exprs[callee].pos));
  }

  static findCalledSymbol(files: Files, file: FileId, callee: ExprId): SymbolId | null {
    const hir = files.hir(file);
    const bound = files.bound(file);
    let callee2: ExprId = fileInSkipTypeAssertions(hir, callee);
    for (;;) {
      const kind = hir.exprs[callee2].kind;
      if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) break;
      const { left, right } = kind;
      if (hir.exprs[fileInSkipTypeAssertions(hir, left)].kind.kind !== ExprKindTag.Number) return null;
      callee2 = fileInSkipTypeAssertions(hir, right);
    }
    const isPlainName =
      hir.exprs[callee2].kind.kind === ExprKindTag.Ident && bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: callee2 }) === null;
    const binding = bound.binding(callee2);
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      if (isPlainName) return symbol;
    }
    return null;
  }

  certainCallee(this: Pinned<KnownHelpers>, files: Files, file: FileId, callee: ExprId): Pinned<KnownFunction> | null {
    const calledSymbol = KnownHelpers.findCalledSymbol(files, file, callee);
    if (calledSymbol === null) return null;
    const values = this.binding(file, calledSymbol);
    if (values === null) return null;
    if (values.functions.length !== 1) return null;
    const held = values.functions.room[0];
    const known = this.function(file, held.definition);
    if (known === null) return null;
    return values.holdsFromTheStart && known.reliesOnFacts ? known : null;
  }

  /** The only function that `callee` ever holds. A call before its initialization throws. */
  onlyCallee(this: Pinned<KnownHelpers>, files: Files, file: FileId, callee: ExprId): Pinned<KnownFunction> | null {
    const symbol2 = KnownHelpers.findCalledSymbol(files, file, callee);
    if (symbol2 === null) return null;
    const values = this.binding(file, symbol2);
    if (values === null) return null;
    if (values.functions.length !== 1) return null;
    const held = values.functions.room[0];
    const known = this.function(file, held.definition);
    if (known === null) return null;
    const isOnlyValue =
      values.certainty !== Certainty.MayHoldOtherValues && held.closure === held.definition && !files.bound(file).isVisibleToEval(symbol2);
    return isOnlyValue && known.reliesOnFacts ? known : null;
  }

  /** A helper that answers a value with a marker before it asks anything else. What it names for other values does not matter there. */
  calleeReturningMarkedValue(this: Pinned<KnownHelpers>, files: Files, file: FileId, callee: ExprId): Pinned<KnownFunction> | null {
    const calledSymbol = KnownHelpers.findCalledSymbol(files, file, callee);
    if (calledSymbol === null) return null;
    const values = this.binding(file, calledSymbol);
    if (values === null) return null;
    if (values.functions.length !== 1) return null;
    const held = values.functions.room[0];
    const known = this.function(file, held.definition);
    if (known === null) return null;
    const testsMarkerFirst = known.shape === Shape.ImportStarMarkedOrCopied;
    return values.holdsFromTheStart && (known.reliesOnFacts || testsMarkerFirst) ? known : null;
  }
}

export function findByKey<K extends number, V>(sorted: Lasting<[K, V][]>, key: K): V | null {
  const at = searchBy(sorted, entry => u32Cmp(entry[0], key));
  const result = at instanceof ThrownUsize ? null : at;
  return result !== null ? sorted[result][1] : null;
}

function isMadeBehind(hir: Pinned<FileInInArena>, defined: StmtId, position: u32): boolean {
  const statements = hir.body;
  const find = (position: u32): [usize, StmtId] | null => {
    const end = statements.len;
    let first: usize = 0;
    let end2: usize = end;
    while (first < end2) {
      const middle = Math.trunc((first + end2) / 2);
      if (hir.stmts[fileInIdAt(hir, statements, middle)].start <= position) first = middle + 1;
      else end2 = middle;
    }
    if (first < 1) return null;
    const at = first - 1;
    return [at, fileInIdAt(hir, statements, at)];
  };
  const stmtId = find(hir.stmts[defined].start);
  const stmtId2 = find(position);
  if (!(stmtId !== null && stmtId2 !== null)) return false;
  const [before, found] = stmtId;
  const [behind, around] = stmtId2;
  const kind = hir.stmts[around].kind;
  const mayRunEarlier = kind.kind === StmtKindTag.Fn || kind.kind === StmtKindTag.Labeled;
  const holds =
    found === defined &&
    before < behind &&
    holdsFor(hir.stmts[defined].kind, kind => kind.kind === StmtKindTag.Var || kind.kind === StmtKindTag.Expr);
  return (
    holds &&
    position >= hir.stmts[around].start &&
    position < hir.stmts[around].loc.end &&
    hir.stmts[defined].loc.end <= hir.stmts[around].start &&
    !mayRunEarlier
  );
}

export function readsPrivateState(helper: Helper): boolean {
  "use inline";
  switch (helper) {
    case Helper.ClassPrivateFieldGet:
    case Helper.ClassPrivateFieldSet:
    case Helper.ClassPrivateFieldIn:
    case Helper.AssertClassBrand:
    case Helper.PrivateElementAdd:
      return true;
    default:
      return false;
  }
}
