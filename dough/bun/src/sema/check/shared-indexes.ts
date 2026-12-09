"use on demand";
"use among threads";
import { ownedAgain } from "../../../rust/pointers.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec } from "../../../rust/vec.ts";
import type { OfClassIdAndAtomAtom } from "../../common/manuals.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import type { SemaAtom } from "../atom.ts";
import type { SymbolId } from "../bind/index.ts";
import type { StoreIndex } from "./aot/class-stores.ts";
import type { Checker, FlowIndexes } from "./flow.ts";
import { checkerHir } from "./index.ts";
import { type ClassId, type ExprId, ExprsByKind, type FnId } from "../hir.ts";
import type { FileId } from "../program.ts";

export class SharedIndexes implements Value {
  readonly exprsByKindAt: Inline<Lasting<(Pinned<ExprsByKind> | null)[]>, 1>;

  get exprsByKind(): Pinned<ExprsByKind> | null {
    return this.exprsByKindAt[0];
  }

  set exprsByKind(x: Pinned<ExprsByKind> | null) {
    this.exprsByKindAt[0] = x;
  }

  readonly referencesToBindingsAt: Inline<Lasting<(Lasting<[u32, u32][]> | null)[]>, 1>;

  get referencesToBindings(): Lasting<[SymbolId, ExprId][]> | null {
    return this.referencesToBindingsAt[0];
  }

  set referencesToBindings(x: Lasting<[SymbolId, ExprId][]> | null) {
    this.referencesToBindingsAt[0] = x;
  }

  readonly referencesToThisAt: Inline<Lasting<(Lasting<[u32, u32][]> | null)[]>, 1>;

  get referencesToThis(): Lasting<[FnId, ExprId][]> | null {
    return this.referencesToThisAt[0];
  }

  set referencesToThis(x: Lasting<[FnId, ExprId][]> | null) {
    this.referencesToThisAt[0] = x;
  }

  readonly readsOfFieldsOffThisAt: Inline<
    Lasting<(Pinned<HashMap<[ClassId, SemaAtom], Pinned<Vec<ExprId>>, typeof OfClassIdAndAtomAtom>> | null)[]>,
    1
  >;

  get readsOfFieldsOffThis(): Pinned<HashMap<[ClassId, SemaAtom], Pinned<Vec<ExprId>>, typeof OfClassIdAndAtomAtom>> | null {
    return this.readsOfFieldsOffThisAt[0];
  }

  set readsOfFieldsOffThis(x: Pinned<HashMap<[ClassId, SemaAtom], Pinned<Vec<ExprId>>, typeof OfClassIdAndAtomAtom>> | null) {
    this.readsOfFieldsOffThisAt[0] = x;
  }

  readonly storeIndexAt: Inline<Lasting<(StoreIndex | null)[]>, 1>;

  get storeIndex(): StoreIndex | null {
    return this.storeIndexAt[0];
  }

  set storeIndex(x: StoreIndex | null) {
    this.storeIndexAt[0] = x;
  }

  constructor(
    readonly flow: Inline<Pinned<FlowIndexes>>,
    exprsByKind: Pinned<ExprsByKind> | null,
    referencesToBindings: Lasting<[SymbolId, ExprId][]> | null,
    referencesToThis: Lasting<[FnId, ExprId][]> | null,
    readsOfFieldsOffThis: Pinned<HashMap<[ClassId, SemaAtom], Pinned<Vec<ExprId>>, typeof OfClassIdAndAtomAtom>> | null,
    storeIndex: StoreIndex | null,
  ) {
    this.exprsByKindAt = [exprsByKind];
    this.referencesToBindingsAt = [referencesToBindings];
    this.referencesToThisAt = [referencesToThis];
    this.readsOfFieldsOffThisAt = [readsOfFieldsOffThis];
    this.storeIndexAt = [storeIndex];
  }
}

export function indexesOfParts(self: Checker, file: FileId): Pinned<SharedIndexes> | null {
  "use inline";
  const shared = self.sharedIndexes;
  const indexes = shared !== null && shared[0] === file ? shared : null;
  return indexes !== null ? indexes[1] : null;
}

export function sharedExprsByKind(self: Checker, file: FileId): Pinned<ExprsByKind> {
  for (const item of self.exprsByKind) {
    if (item === null) continue;
    const [of, index] = item;
    if (of === file) return ownedAgain(index, index.others);
  }
  const create = (): Pinned<ExprsByKind> => ExprsByKind.new(checkerHir(self, file), null);
  const indexes = indexesOfParts(self, file);
  if (indexes !== null) {
    makeOnce(indexes.exprsByKindAt, 0, () => create());
    const x = indexes.exprsByKindAt[0]!;
    return ownedAgain(x, x.others);
  }
  return ExprsByKind.new(checkerHir(self, file), self.words);
}
