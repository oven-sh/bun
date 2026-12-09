"use on demand";
"use among threads";
import { isAsciiDigit } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../../rust/lists.ts";
import { type Aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, mappedList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, catchUp, int, subarray } from "dough";
import { classOfMemberFn, thisContainer } from "../../../ahead.ts";
import {
  fnIdAndSymbolIdCmpOrd2,
  fnIdAndU32CmpOrd2,
  symbolIdAndU32AndExprIdCmpOrd2,
  thisOwnerAndU32AndExprIdCmpOrd2,
  thisOwnerAndU32CmpOrd2,
} from "../../../common/answers.ts";
import { OfFnIdAndAtomAtom, OfMaybeStoreIndex, OfMaybeWrittenStores } from "../../../common/manuals.ts";
import { allocSliceFillDefault } from "../../../model/alloc/mimalloc-arena.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  KNOWN_get,
  KNOWN_set,
  KNOWN_value,
  type SemaAtom,
  __proto__,
  apply,
  call as atomCall,
  configurable,
  enumerable,
  length,
  prototype,
  writable,
} from "../../atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  ParentKind,
  PatParentKind,
  type SymbolId,
  equalsParent,
  symbolIdCmp,
} from "../../bind/index.ts";
import { BindingInitializerKind, BindingTag, equalsBinding } from "../../bind/runtime.ts";
import { type FunctionRef, MemberForm, ObjectMemberKind } from "./answers.ts";
import { constantString, isDeadExpression, isDeadStatement } from "./compiled-file.ts";
import { findNamedLiteral } from "./constructor-evidence.ts";
import type { Queries } from "./inferred-from-use.ts";
import { symbolMemberName } from "./member-types.ts";
import { type NamedValue, NamedValueKind, PrototypeOperationKind, listIn } from "./prototype-links.ts";
import { atomBytes } from "./queries.ts";
import type { Checker } from "../flow.ts";
import { checkerBound, checkerHir, exprsByKind } from "../index.ts";
import { ThrownClassIdAndBool } from "../records.ts";
import { indexesOfParts } from "../shared-indexes.ts";
import {
  BinOp,
  type CallId,
  type ClassId,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  OfFnId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  classIdCmp,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInCopiedFactoryOf,
  fnIdCmp,
  paramIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  stmtIdSome,
} from "../../hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";
import { type FileId } from "../../program.ts";
import "../../session.ts";
import { sharedSortUnstableByKey } from "../../util.ts";

function equalsThisOwner(thisOwner: ThisOwner, thisOwner2: ThisOwner): boolean {
  switch (thisOwner.kind) {
    case ThisOwnerKind.Instance:
      return thisOwner2.kind === ThisOwnerKind.Instance && thisOwner.value === thisOwner2.value;
    case ThisOwnerKind.Static:
      return thisOwner2.kind === ThisOwnerKind.Static && thisOwner.value === thisOwner2.value;
    case ThisOwnerKind.Function:
      return thisOwner2.kind === ThisOwnerKind.Function && thisOwner.value === thisOwner2.value;
  }
}

export function onceLockStoreIndexDefault(): StoreIndex | null {
  return null;
}

export function onceLockWrittenStoresDefault(): WrittenStores | null {
  return null;
}

export class StoreIndex implements Value {
  constructor(
    readonly thisStores: Lasting<ThisStore[]>,
    readonly bindingStores: Lasting<BindingStore[]>,
    readonly definedNames: Lasting<DefinedName[]>,
  ) {}

  thisStoresOf(owner: ThisOwner): Lasting<ThisStore[]> {
    const stores = this.thisStores;
    const start = partitionPoint(stores, 0, stores.length, store => thisOwnerCmp(store.owner, owner) < 0);
    const len = partitionPoint(stores, start, stores.length, store => equalsThisOwner(store.owner, owner));
    return subarray(stores, start, start + len);
  }

  namesDefinedOnPrototypeOf(owner: ThisOwner): Lasting<DefinedName[]> {
    const names = this.definedNames;
    const start = partitionPoint(names, 0, names.length, it => thisOwnerCmp(it.owner, owner) < 0);
    const len = partitionPoint(names, start, names.length, it => equalsThisOwner(it.owner, owner));
    return subarray(names, start, start + len);
  }

  bindingStoresOf(symbol: SymbolId): Lasting<BindingStore[]> {
    return findStoresOfBinding(this.bindingStores, symbol);
  }
}

/**
 * `Object.defineProperty(Class.prototype, "name", { get() { .. }, set(value) { .. } })`,
 * `__decorate([observable], Class.prototype, "name", void 0)`
 */
export class DefinedName implements Value {
  constructor(
    readonly owner: ThisOwner,
    readonly name: SemaAtom,
    readonly isAccessor: boolean,
    readonly setter: FnId | null,
  ) {}
}

class FirstExits implements Value {
  constructor(
    readonly mentionsOfSuper: Inline<Pinned<Vec<u32>>>,
    readonly ofFunctions: Inline<Pinned<HashMap<FnId, u32, typeof OfFnId>>>,
  ) {}

  findSuperBehind(this: Pinned<FirstExits>, start: u32): u32 {
    "use inline";
    const behind = partitionPoint(this.mentionsOfSuper.room, 0, this.mentionsOfSuper.length, given => given <= start);
    return behind < this.mentionsOfSuper.length ? this.mentionsOfSuper.room[behind] : 0;
  }
}

export class WrittenStores implements Value {
  constructor(
    readonly namesStoredIntoThis: Lasting<[FnId, SemaAtom][]>,
    readonly bindingStores: Lasting<BindingStore[]>,
    /** Literals that become prototype objects by a name: `methods` of `constructor.prototype = methods`. */
    readonly namedPrototypeLiterals: Lasting<ExprId[]>,
  ) {}

  isNamedPrototypeLiteral(literal: ExprId): boolean {
    "use inline";
    return !(searchBy(this.namedPrototypeLiterals, x => exprIdCmp(x, literal)) instanceof ThrownUsize);
  }

  namesStoredIntoThisOf(function_: FnId): Lasting<[FnId, SemaAtom][]> {
    const names = this.namesStoredIntoThis;
    const start = partitionPoint(names, 0, names.length, stored => fnIdCmp(stored[0], function_) < 0);
    const len = partitionPoint(names, start, names.length, stored => stored[0] === function_);
    return subarray(names, start, start + len);
  }

  bindingStoresOf(symbol: SymbolId): Lasting<BindingStore[]> {
    return findStoresOfBinding(this.bindingStores, symbol);
  }
}

export function thisOwnerCmp(self: ThisOwner, other: ThisOwner): int {
  if (self.kind === ThisOwnerKind.Instance && other.kind === ThisOwnerKind.Instance) {
    const self0 = self.value;
    const arg10 = other.value;
    return classIdCmp(self0, arg10);
  }
  if (self.kind === ThisOwnerKind.Static && other.kind === ThisOwnerKind.Static) {
    const self0 = self.value;
    const arg10 = other.value;
    return classIdCmp(self0, arg10);
  }
  if (self.kind === ThisOwnerKind.Function && other.kind === ThisOwnerKind.Function) {
    const self0 = self.value;
    const arg10 = other.value;
    return fnIdCmp(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

export const enum ThisOwnerKind {
  Instance,
  Static,
  Function,
}
export type ThisOwner =
  | { readonly kind: ThisOwnerKind.Instance; readonly value: ClassId }
  | { readonly kind: ThisOwnerKind.Static; readonly value: ClassId }
  | { readonly kind: ThisOwnerKind.Function; readonly value: FnId };

function thisOwnerIsConstructedBy(self: ThisOwner, hir: Pinned<FileInInArena>, function_: FnId): boolean {
  "use inline";
  switch (self.kind) {
    case ThisOwnerKind.Instance:
      return hir.fns[function_].kind === FnKind.Constructor;
    case ThisOwnerKind.Function: {
      const constructor_ = self.value;
      return function_ === constructor_;
    }
    case ThisOwnerKind.Static:
      return false;
  }
}

export const enum StoreForm {
  Plain,
  Logical,
  Compound,
}

export class ThisStore implements Value {
  constructor(
    readonly owner: ThisOwner,
    readonly name: SemaAtom,
    readonly assign: ExprId,
    readonly value: ExprId,
    readonly form: StoreForm,
    readonly isInEveryConstruction: boolean,
    readonly defined: MemberForm,
    readonly isStoredByCallee: boolean,
    readonly birth: u32,
  ) {}
}

export const enum BindingStoreKindTag {
  Static,
  Prototype,
}
export type BindingStoreKind =
  { readonly kind: BindingStoreKindTag.Static } | { readonly kind: BindingStoreKindTag.Prototype; readonly value: ObjectMemberKind };

export class BindingStore implements Value {
  constructor(
    readonly symbol: SymbolId,
    readonly kind: BindingStoreKind,
    readonly name: SemaAtom,
    readonly source: ExprId,
    readonly value: ExprId,
    readonly form: StoreForm,
  ) {}
}

function findStoresOfBinding(stores: Lasting<BindingStore[]>, symbol: SymbolId): Lasting<BindingStore[]> {
  const start = partitionPoint(stores, 0, stores.length, store => symbolIdCmp(store.symbol, symbol) < 0);
  const len = partitionPoint(stores, start, stores.length, store => store.symbol === symbol);
  return subarray(stores, start, start + len);
}

export function writtenStores(self: Checker, file: FileId): WrittenStores {
  if (self.p.aotWrittenStoresAt[0] === null) {
    const turn = beginOnce(addressOfElement(self.p.aotWrittenStoresAt, 0));
    try {
      if (self.p.aotWrittenStoresAt[0] === null) {
        self.p.aotWrittenStoresAt[0] = null;
        self.p.aotWrittenStoresAt[0] = allocSliceFillDefault<typeof OfMaybeWrittenStores, WrittenStores | null>(
          self.p.files.modules.length,
          OfMaybeWrittenStores,
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const ofFiles = self.p.aotWrittenStoresAt[0]!;
  const isSet = ofFiles[file] !== null;
  catchUp();
  if (isSet) {
    const stores = ofFiles[file]!;
    return stores;
  }
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const expressions = exprsByKind(self, file);
  const storedIntoThis = pinned(new Vec<[u32, u32, u32]>());
  const bindingStores = pinned(new Vec<BindingStore>());
  const namedPrototypeLiterals = pinned(new Vec<u32>());
  for (const assign of expressions.of(ExprTag.Assign)) {
    const kind = hir.exprs[assign].kind;
    if (kind.kind !== ExprKindTag.Assign) continue;
    const op = kind.op !== 255 ? (kind.op as BinOp) : null;
    const { target, value } = kind;
    const isUnreached = bound.parentOfExpr(assign).kind === ParentKind.None;
    if (isUnreached || isDeadExpression(self, file, assign)) continue;
    const key = fileInMemberKey(hir, target);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name === __proto__) continue;
    const form = classifyStoreForm(op);
    let value2: ExprId = value;
    if (name === prototype && form === StoreForm.Plain) {
      const literal = findNamedLiteral(hir, bound, value2);
      if (literal !== null) {
        namedPrototypeLiterals.push(literal);
        value2 = literal as u32;
      }
    }
    const object2 = fileInSkipTypeAssertions(hir, object);
    const object3 = findPrototypeObjectHeldBy(hir, bound, object2) ?? object2;
    const this_ = findThisHeldBy(hir, bound, object3);
    if (this_ !== null) {
      const function_ = thisContainer(self, file, this_);
      if (function_ !== null && !(function_ instanceof ThrownClassIdAndBool)) {
        if (bound.fns[function_].owner.kind !== FnOwnerKind.Member) storedIntoThis.push([function_, hir.exprs[assign].pos, name]);
      }
    } else {
      const symbol = boundSymbol(hir, bound, object3);
      if (symbol !== null) {
        if (name !== prototype) {
          bindingStores.push(new BindingStore(symbol, { kind: BindingStoreKindTag.Static }, name, /* source */ assign, value2, form));
        } else if (form === StoreForm.Plain) {
          addPrototypeLiteralStores(hir, symbol, value2, bindingStores);
        }
      } else {
        const symbolId = prototypeObjectSymbol(hir, bound, object3);
        if (symbolId !== null) {
          const memberKind = form === StoreForm.Plain || form === StoreForm.Logical ? storedValueKind(hir, value2) : ObjectMemberKind.Field;
          bindingStores.push(
            new BindingStore(symbolId, { kind: BindingStoreKindTag.Prototype, value: memberKind }, name, /* source */ assign, value2, form),
          );
        }
      }
    }
  }
  sharedSortUnstableByKey<[FnId, u32, SemaAtom], [FnId, u32]>(
    storedIntoThis.all(),
    given => {
      const [function_, position] = given;
      return [function_, position];
    },
    fnIdAndU32CmpOrd2,
  );
  const listed = pinned(HashSet.default2<[FnId, SemaAtom], typeof OfFnIdAndAtomAtom>(OfFnIdAndAtomAtom));
  const all = storedIntoThis.all();
  const namesStoredIntoThis = pinned(new Vec<[u32, u32]>());
  for (const [item, , item2] of all) {
    if (!listed.insert([item, item2])) continue;
    namesStoredIntoThis.push([item, item2]);
  }
  sharedSortUnstableByKey(
    bindingStores.all(),
    (store: BindingStore): [SymbolId, u32, ExprId] => [store.symbol, hir.exprs[store.source].pos, store.source],
    symbolIdAndU32AndExprIdCmpOrd2,
  );
  const bindingStores2 = bindingStores.all();
  const prototypeFunctions = pinned(new Vec<[u32, u32]>());
  for (const item of bindingStores2) {
    if (item.kind.kind !== BindingStoreKindTag.Prototype) continue;
    const f = (store: BindingStore): [FnId, SymbolId] | null => {
      const storedFunction = findStoredFunction(hir, bound, store.value);
      if (storedFunction === null) return null;
      return [storedFunction, store.symbol];
    };
    const fnId = f(item);
    if (fnId === null) continue;
    prototypeFunctions.push(fnId);
  }
  sharedSortUnstableByKey<[FnId, SymbolId], [FnId, SymbolId]>(prototypeFunctions.all(), given => given, fnIdAndSymbolIdCmpOrd2);
  prototypeFunctions.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  sortPart(namedPrototypeLiterals.room, 0, namedPrototypeLiterals.length, (x, y) => exprIdCmp(x, y));
  namedPrototypeLiterals.dedup((x, y) => x === y);
  if (self.p.aotWrittenStoresAt[0] === null) {
    const turn = beginOnce(addressOfElement(self.p.aotWrittenStoresAt, 0));
    try {
      if (self.p.aotWrittenStoresAt[0] === null) {
        self.p.aotWrittenStoresAt[0] = null;
        self.p.aotWrittenStoresAt[0] = allocSliceFillDefault<typeof OfMaybeWrittenStores, WrittenStores | null>(
          self.p.files.modules.length,
          OfMaybeWrittenStores,
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const ofFiles2 = self.p.aotWrittenStoresAt[0]!;
  if (ofFiles2[file] === null) {
    const turn = beginOnce(addressOfElement(ofFiles2, file));
    try {
      if (ofFiles2[file] === null) {
        ofFiles2[file] = null;
        ofFiles2[file] = new WrittenStores(
          listIn(namesStoredIntoThis.all()),
          listIn(bindingStores.all()),
          listIn(namedPrototypeLiterals.all()),
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return ofFiles2[file]!;
}

export function classAndSideOfMemberFn(self: Pinned<Queries>, file: FileId, function_: FnId): [ClassId, boolean] | null {
  const class_ = classOfMemberFn(self.c, file, function_);
  if (class_ === null) return null;
  const owner = checkerBound(self.c, file).fns[function_].owner;
  if (owner.kind !== FnOwnerKind.Member) return null;
  const member = owner.value;
  return [class_, (checkerHir(self.c, file).members[member].flags & FLAGS_STATIC) !== 0];
}

export function storeIndex(self: Pinned<Queries>, file: FileId): StoreIndex {
  if (self.c.p.aotStoreIndexesAt[0] === null) {
    const turn = beginOnce(addressOfElement(self.c.p.aotStoreIndexesAt, 0));
    try {
      if (self.c.p.aotStoreIndexesAt[0] === null) {
        self.c.p.aotStoreIndexesAt[0] = null;
        self.c.p.aotStoreIndexesAt[0] = allocSliceFillDefault<typeof OfMaybeStoreIndex, StoreIndex | null>(
          self.c.p.files.modules.length,
          OfMaybeStoreIndex,
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const ofFiles = self.c.p.aotStoreIndexesAt[0]!;
  const isSet = ofFiles[file] !== null;
  catchUp();
  if (isSet) {
    const index = ofFiles[file]!;
    return index;
  }
  const finish = self.kept.storeIndexes.lookUp(file);
  if (finish !== undefined) {
    const index = finish;
    return index;
  }
  const indexes = indexesOfParts(self.c, file);
  if (indexes !== null) {
    const isSet = indexes.storeIndexAt[0] !== null;
    catchUp();
    if (isSet) {
      const index = indexes.storeIndexAt[0]!;
      self.kept.storeIndexes.insert(file, index);
      return index;
    }
  }
  return computeStoreIndex(self, file);
}

function computeStoreIndex(self: Pinned<Queries>, file: FileId): StoreIndex {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const assigns = exprsByKind(self.c, file);
  // Whatever holds `this` got it from such an expression.
  if (assigns.of(ExprTag.This).length === 0) {
    const bindingStores = writtenStores(self.c, file).bindingStores;
    if (self.c.p.aotStoreIndexesAt[0] === null) {
      const turn = beginOnce(addressOfElement(self.c.p.aotStoreIndexesAt, 0));
      try {
        if (self.c.p.aotStoreIndexesAt[0] === null) {
          self.c.p.aotStoreIndexesAt[0] = null;
          self.c.p.aotStoreIndexesAt[0] = allocSliceFillDefault<typeof OfMaybeStoreIndex, StoreIndex | null>(
            self.c.p.files.modules.length,
            OfMaybeStoreIndex,
          );
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const ofFiles = self.c.p.aotStoreIndexesAt[0]!;
    if (ofFiles[file] === null) {
      const turn = beginOnce(addressOfElement(ofFiles, file));
      try {
        if (ofFiles[file] === null) {
          ofFiles[file] = null;
          ofFiles[file] = new StoreIndex([], bindingStores, []);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return ofFiles[file]!;
  }
  const thisStores = pinned(new Vec<ThisStore>());
  const definedNames = pinned(new Vec<DefinedName>());
  const mentionsOfSuper = mappedList<u32, u32>(assigns.of(ExprTag.Super), item => hir.exprs[item].pos);
  sortPart(mentionsOfSuper.room, 0, mentionsOfSuper.length, (x, y) => orderOf(x, y));
  const firstExits = pinned(new FirstExits(mentionsOfSuper.moved(), HashMap.default2(OfFnId)));
  const firstReturns = pinned(HashMap.default2<FnId, u32, typeof OfFnId>(OfFnId));
  let hasAskedChecker: boolean = false;
  const handedThis = pinned(findParametersHandedThis(self, file, firstExits));
  for (const assign of assigns.of(ExprTag.Assign)) {
    const kind = hir.exprs[assign].kind;
    if (kind.kind !== ExprKindTag.Assign) continue;
    const op = kind.op !== 255 ? (kind.op as BinOp) : null;
    const { target, value } = kind;
    const form = classifyStoreForm(op);
    const isUnreached = bound.parentOfExpr(assign).kind === ParentKind.None;
    if (isUnreached || isDeadExpression(self.c, file, assign)) continue;
    const key = fileInMemberKey(hir, target);
    let object: u32;
    let names: Pinned<Vec<u32>>;
    done: {
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const keyObject = key[0];
        const name = getValueOfMemberKey(key[1]);
        if (name !== __proto__) {
          object = keyObject;
          names = vecOf([name]);
          break done;
        }
      }
      if (key !== null && key[1].kind === MemberKeyKind.Computed) {
        const keyObject = key[0];
        const key2 = getValueOfMemberKey(key[1]);
        const isThis = hir.exprs[fileInSkipTypeAssertions(hir, keyObject)].kind.kind === ExprKindTag.This;
        const atom = findConstantName(self, file, key2);
        let name: SemaAtom | null;
        if (atom === null && isThis) {
          hasAskedChecker = true;
          name = symbolMemberName(self, file, key2);
        } else {
          name = atom;
        }
        if (name !== null) {
          object = keyObject;
          names = vecOf([name]);
        } else {
          const mentions = assigns.of(ExprTag.Ident);
          object = keyObject;
          names = findListedNames(self, file, assign, key2, mentions);
        }
      } else {
        continue;
      }
    }
    const object2 = fileInSkipTypeAssertions(hir, object);
    const object3 = findPrototypeObjectHeldBy(hir, bound, object2) ?? object2;
    for (const name of names.all()) {
      const parameter = boundSymbol(hir, bound, object3);
      let ofParameter: Lasting<[SymbolId, ThisOwner, u32, FnId][]>;
      if (parameter !== null) {
        const start = partitionPoint(handedThis.room, 0, handedThis.length, ([symbol]) => {
          return symbolIdCmp(symbol, parameter) < 0;
        });
        const len = partitionPoint(handedThis.room, start, handedThis.length, ([symbol]) => {
          return symbol === parameter;
        });
        ofParameter = subarray(handedThis.room, start, start + len);
      } else {
        ofParameter = [];
      }
      for (const [, owner, birth, helper] of ofParameter) {
        const birth2 = isAlwaysEvaluatedIn(self, file, helper, assign, firstReturns) ? birth : 0xffffffff;
        thisStores.push(
          new ThisStore(
            owner,
            name,
            assign,
            value,
            form,
            /* isInEveryConstruction */ false,
            /* defined */ MemberForm.default(),
            /* isStoredByCallee */ true,
            birth2,
          ),
        );
      }
      const this_ = findThisHeldBy(hir, bound, object3);
      if (this_ !== null) {
        const owner = thisOwner(self, file, this_);
        if (owner !== null) {
          const isInEveryConstruction = form === StoreForm.Plain && queriesIsInEveryConstruction(self, file, owner, assign, firstExits);
          thisStores.push(
            new ThisStore(
              owner,
              name,
              assign,
              value,
              form,
              isInEveryConstruction,
              /* defined */ MemberForm.default(),
              /* isStoredByCallee */ false,
              /* birth */ isInEveryConstruction ? hir.exprs[assign].pos : 0xffffffff,
            ),
          );
        }
      }
    }
  }
  addDefinitionsOnThis(self, file, handedThis.all(), firstExits, firstReturns, thisStores, definedNames);
  sharedSortUnstableByKey(definedNames.all(), (it: DefinedName): [ThisOwner, u32] => [it.owner, it.name], thisOwnerAndU32CmpOrd2);
  sharedSortUnstableByKey(
    thisStores.all(),
    (store: ThisStore): [ThisOwner, u32, ExprId] => [store.owner, hir.exprs[store.assign].pos, store.assign],
    thisOwnerAndU32AndExprIdCmpOrd2,
  );
  const bindingStores = writtenStores(self.c, file).bindingStores;
  if (hasAskedChecker) {
    const index = new StoreIndex(listIn(thisStores.all()), bindingStores, listIn(definedNames.all()));
    self.kept.storeIndexes.insert(file, index);
    return index;
  }
  if (self.c.p.aotStoreIndexesAt[0] === null) {
    const turn = beginOnce(addressOfElement(self.c.p.aotStoreIndexesAt, 0));
    try {
      if (self.c.p.aotStoreIndexesAt[0] === null) {
        self.c.p.aotStoreIndexesAt[0] = null;
        self.c.p.aotStoreIndexesAt[0] = allocSliceFillDefault<typeof OfMaybeStoreIndex, StoreIndex | null>(
          self.c.p.files.modules.length,
          OfMaybeStoreIndex,
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const ofFiles = self.c.p.aotStoreIndexesAt[0]!;
  if (ofFiles[file] === null) {
    const turn = beginOnce(addressOfElement(ofFiles, file));
    try {
      if (ofFiles[file] === null) {
        ofFiles[file] = null;
        ofFiles[file] = new StoreIndex(listIn(thisStores.all()), bindingStores, listIn(definedNames.all()));
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return ofFiles[file]!;
}

function findConstantName(self: Pinned<Queries>, file: FileId, key: ExprId): SemaAtom | null {
  if (checkerHir(self.c, file).exprs[key].kind.kind !== ExprKindTag.Ident) return null;
  const name = constantString(self.c, file, key);
  if (name === null) return null;
  const text = atomBytes(self, name);
  const mayBeIndex = text.length > 0 && isAsciiDigit(text[0]);
  return name !== __proto__ && !mayBeIndex ? name : null;
}

/** The names of a list that `object[names[i]] = v` goes over in a loop of a function's body. */
function findListedNames(self: Pinned<Queries>, file: FileId, assign: ExprId, key: ExprId, mentions: Lasting<ExprId[]>): Vec<SemaAtom> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const kind = hir.exprs[key].kind;
  if (kind.kind !== ExprKindTag.Index) return new Vec<u32>(64);
  const list = kind.obj;
  const names = findWrittenNames(self, hir, bound, list);
  if (names !== null && isInLoopOfFunctionBody(hir, bound, assign) && isOnlyReadByIndex(hir, bound, list, mentions)) return names.moved();
  return new Vec<u32>(64);
}

function findWrittenNames(
  self: Pinned<Queries>,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  list: ExprId,
): Pinned<Vec<SemaAtom>> | null {
  const written = findStableInitializer(hir, bound, list);
  if (written === null) return null;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, written)].kind;
  if (kind.kind !== ExprKindTag.Array) return null;
  const elements = kind.value;
  const range = elements.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec = pinned(new Vec<u32>(64));
  let found: boolean = true;
  for (let i = from; i < to; i++) {
    const element = exprIdFrom(all[i]);
    const kind = hir.exprs[element].kind;
    let atom: SemaAtom | null;
    if (kind.kind === ExprKindTag.String && kind.value !== __proto__) {
      const name = kind.value;
      const nameAtomBytes = atomBytes(self, name);
      const first = nameAtomBytes.length > 0 ? nameAtomBytes[0] : null;
      atom = first !== null && !isAsciiDigit(first) ? name : null;
    } else {
      atom = null;
    }
    if (atom !== null) vec.push(atom);
    if (atom === null) {
      found = false;
      break;
    }
  }
  return found ? vec : null;
}

function findParametersHandedThis(
  self: Pinned<Queries>,
  file: FileId,
  firstExits: Pinned<FirstExits>,
): Vec<[SymbolId, ThisOwner, u32, FnId]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const handed = pinned(new Vec<[u32, ThisOwner, u32, u32]>());
  if (expressions.of(ExprTag.This).length === 0) return handed.moved();
  const holders = pinned(new Vec<[usize, u32, boolean]>());
  for (const site of expressions.of(ExprTag.Call)) {
    const kind = hir.exprs[site].kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const call = kind.value;
    holders.length = 0;
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [from, to] = range;
    const count = to - from;
    for (let index = 0; index < count; index++) {
      const operand = exprIdFrom(ids[from + index]);
      if (hir.exprs[operand].kind.kind === ExprKindTag.Spread) break;
      const operand2 = fileInSkipTypeAssertions(hir, operand);
      const this_ = findThisThatMayBeHeldBy(hir, bound, operand2);
      if (this_ !== null) holders.push([index, this_, findThisHeldBy(hir, bound, operand2) !== null]);
    }
    if (holders.length === 0 || isNeverEvaluated(self, file, site)) continue;
    const callee = self.inputs.namedValues.findNamedValue(file, hir.calls[call].callee);
    if (!(callee !== null && callee.kind === NamedValueKind.Function)) continue;
    const callee2 = callee.value;
    if (callee2.file !== file) continue;
    const all = holders.all();
    for (const [index, this_, isSurelyThis] of all) {
      const owner = thisOwner(self, file, this_);
      const parameter = findPlainParameter(hir, bound, callee2.function_, index);
      if (owner !== null && (owner.kind === ThisOwnerKind.Instance || owner.kind === ThisOwnerKind.Function) && parameter !== null) {
        const isAtBirth = isSurelyThis && queriesIsInEveryConstruction(self, file, owner, site, firstExits);
        const birth = isAtBirth ? hir.exprs[site].pos : 0xffffffff;
        handed.push([parameter, owner, birth, callee2.function_]);
      }
    }
  }
  sortPart(handed.room, 0, handed.length, (x, y) => {
    const x2 = x[2];
    const x3 = y[2];
    return symbolIdCmp(x[0], y[0]) || thisOwnerCmp(x[1], y[1]) || orderOf(x2, x3) || fnIdCmp(x[3], y[3]);
  });
  handed.dedup((x, y) => x[0] === y[0] && equalsThisOwner(x[1], y[1]));
  return handed.moved();
}

function isNeverEvaluated(self: Pinned<Queries>, file: FileId, expression: ExprId): boolean {
  return checkerBound(self.c, file).parentOfExpr(expression).kind === ParentKind.None || isDeadExpression(self.c, file, expression);
}

function addDefinitionsOnThis(
  self: Pinned<Queries>,
  file: FileId,
  handedThis: Lasting<[SymbolId, ThisOwner, u32, FnId][]>,
  firstExits: Pinned<FirstExits>,
  firstReturns: Pinned<HashMap<FnId, u32, typeof OfFnId>>,
  thisStores: Pinned<Vec<ThisStore>>,
  definedNames: Pinned<Vec<DefinedName>>,
): void {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  for (const site of expressions.of(ExprTag.Call)) {
    const kind = hir.exprs[site].kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const call = kind.value;
    const name = findNameDefinedOnPrototype(hir, bound, call);
    if (name !== null && !isNeverEvaluated(self, file, site)) definedNames.push(name);
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [from, to] = range;
    let found: boolean = false;
    for (let i = from; i < to; i++) {
      const operand = exprIdFrom(ids[i]);
      const operand2 = fileInSkipTypeAssertions(hir, operand);
      let holds: boolean = findThisThatMayBeHeldBy(hir, bound, operand2) !== null || findThisHeldBy(hir, bound, operand2) !== null;
      if (!holds) {
        const parameter = boundSymbol(hir, bound, operand2);
        let ofParameter: Lasting<[SymbolId, ThisOwner, u32, FnId][]>;
        if (parameter !== null) {
          const start = partitionPoint(handedThis, 0, handedThis.length, ([symbol]) => {
            return symbolIdCmp(symbol, parameter) < 0;
          });
          const len = partitionPoint(handedThis, start, handedThis.length, ([symbol]) => {
            return symbol === parameter;
          });
          ofParameter = subarray(handedThis, start, start + len);
        } else {
          ofParameter = [];
        }
        const parameter2 = boundSymbol(hir, bound, operand2);
        let ofParameter2: Lasting<[SymbolId, ThisOwner, u32, FnId][]>;
        if (parameter2 !== null) {
          const start = partitionPoint(handedThis, 0, handedThis.length, ([symbol]) => {
            return symbolIdCmp(symbol, parameter2) < 0;
          });
          const len = partitionPoint(handedThis, start, handedThis.length, ([symbol]) => {
            return symbol === parameter2;
          });
          ofParameter2 = subarray(handedThis, start, start + len);
        } else {
          ofParameter2 = [];
        }
        let thisOwner2: [ThisOwner, u32, u32] | null = null;
        for (const item of ofParameter2) {
          thisOwner2 = [item[1], item[2], item[3]];
          break;
        }
        holds = thisOwner2 !== null;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    if (!found) continue;
    const callee = self.inputs.namedValues.findNamedValue(file, hir.calls[call].callee);
    if (callee !== null && callee.kind === NamedValueKind.PrototypeOperation && callee.value.kind === PrototypeOperationKind.DefineField) {
      const { object, key, value } = callee.value;
      const operands = findOperandAt(hir, call, object);
      const operands2 = findOperandAt(hir, call, key);
      const operands3 = findOperandAt(hir, call, value);
      const fieldDefinedBy = findFieldDefinedBy(self, file, site, [operands, operands2, operands3], firstExits);
      if (fieldDefinedBy !== null) thisStores.push(fieldDefinedBy);
      continue;
    }
    if (
      callee !== null &&
      callee.kind === NamedValueKind.PrototypeOperation &&
      callee.value.kind === PrototypeOperationKind.CopyProperties
    ) {
      addFieldsAssignedBy(self, file, site, call, callee.value.target, firstExits, thisStores);
      continue;
    }
    const writtenDefinitions = findWrittenDefinitions(hir, bound, call, callee);
    if (writtenDefinitions === null) continue;
    const [object, definitions] = writtenDefinitions;
    if (isNeverEvaluated(self, file, site)) continue;
    const this_ = findThisThatMayBeHeldBy(hir, bound, object);
    const owner = this_ !== null ? thisOwner(self, file, this_) : null;
    const own: ThisOwner | null = owner !== null ? (owner.kind !== ThisOwnerKind.Static ? owner : null) : null;
    const parameter = boundSymbol(hir, bound, object);
    let ofParameter: Lasting<[SymbolId, ThisOwner, u32, FnId][]>;
    if (parameter !== null) {
      const start = partitionPoint(handedThis, 0, handedThis.length, ([symbol]) => {
        return symbolIdCmp(symbol, parameter) < 0;
      });
      const len = partitionPoint(handedThis, start, handedThis.length, ([symbol]) => {
        return symbol === parameter;
      });
      ofParameter = subarray(handedThis, start, start + len);
    } else {
      ofParameter = [];
    }
    const own2: [ThisOwner, u32, FnId | null] | null =
      own !== null
        ? queriesIsInEveryConstruction(self, file, own, site, firstExits)
          ? [own, hir.exprs[site].pos, null]
          : [own, 0xffffffff, null]
        : null;
    const thisOwners: Lasting<[ThisOwner, u32, u32 | null][]> = own2 !== null ? [own2] : [];
    const count = thisOwners.length;
    const count2 = count + ofParameter.length;
    for (let i = 0; i < count2; i++) {
      let thisOwner2: [ThisOwner, u32, FnId | null];
      if (i < count) {
        thisOwner2 = thisOwners[i];
      } else {
        const item = ofParameter[i - count];
        thisOwner2 = [item[1], item[2], item[3]];
      }
      const [owner, birth, helper] = thisOwner2;
      const birth2 = helper !== null && !isAlwaysEvaluatedIn(self, file, helper, site, firstReturns) ? 0xffffffff : birth;
      // Only the constructor of a class without a parent allocates the object that it fills.
      const fillsNewObject =
        helper === null &&
        birth2 !== 0xffffffff &&
        owner.kind === ThisOwnerKind.Instance &&
        exprIdIsNone(hir.classes[owner.value].extends_);
      for (const definition of definitions.all()) {
        if (!(!definition.isAccessor || fillsNewObject)) continue;
        thisStores.push(
          new ThisStore(
            owner,
            definition.name,
            /* assign */ definition.descriptor ?? site,
            definition.value,
            StoreForm.Plain,
            /* isInEveryConstruction */ false,
            /* defined */ definition.form,
            /* isStoredByCallee */ helper !== null,
            birth2,
          ),
        );
      }
    }
  }
}

/** `Object.assign(this, { a, b: 1 })`, which the lowering stores name by name. */
function addFieldsAssignedBy(
  self: Pinned<Queries>,
  file: FileId,
  site: ExprId,
  call: CallId,
  target: u32,
  firstExits: Pinned<FirstExits>,
  thisStores: Pinned<Vec<ThisStore>>,
): void {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const object = findOperandAt(hir, call, target);
  if (object === null) return;
  const this_ = findThisHeldBy(hir, bound, object);
  const owner = this_ !== null ? thisOwner(self, file, this_) : null;
  const owner2: ThisOwner | null = owner !== null ? (owner.kind !== ThisOwnerKind.Static ? owner : null) : null;
  if (!(owner2 !== null && !isNeverEvaluated(self, file, site))) return;
  const isInEveryConstruction = queriesIsInEveryConstruction(self, file, owner2, site, firstExits);
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const from2 = from + (target + 1);
  for (let i = from2; i < to; i++) {
    const source = exprIdFrom(all[i]);
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, source)].kind;
    if (kind.kind !== ExprKindTag.Object) continue;
    const properties = kind.value;
    const fromStart = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const names = pinned(new Vec<[u32, u32]>(64));
    let found: boolean = true;
    for (let i2 = fromStart; i2 < end; i2++) {
      const id = propIdFrom(i2);
      const property = hir.props[id];
      const kind = property.kind;
      const isPlain2 = kind === PropKind.Init || kind === PropKind.Shorthand;
      const propertyKey = fileInRuntimePropertyKey(hir, id);
      const atom: [SemaAtom, ExprId] | null =
        propertyKey.kind === PropKeyKind.Name && isPlain2 && propertyKey.value !== __proto__ ? [propertyKey.value, property.value] : null;
      if (atom !== null) names.push(atom);
      if (atom === null) {
        found = false;
        break;
      }
    }
    if (!found) continue;
    const namesAll = names.all();
    for (const [name, value] of namesAll) {
      thisStores.push(
        new ThisStore(
          owner2,
          name,
          /* assign */ value,
          value,
          StoreForm.Plain,
          isInEveryConstruction,
          /* defined */ MemberForm.default(),
          /* isStoredByCallee */ false,
          /* birth */ isInEveryConstruction ? hir.exprs[site].pos : 0xffffffff,
        ),
      );
    }
  }
}

/** The statement of a constructor's body that defines a field of `this`: the only place where the lowering leaves the helper out. */
function findFieldDefinedBy(
  self: Pinned<Queries>,
  file: FileId,
  site: ExprId,
  operands: [ExprId | null, ExprId | null, ExprId | null],
  firstExits: Pinned<FirstExits>,
): ThisStore | null {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  if (!(operands[0] !== null && operands[1] !== null)) return null;
  const object = operands[0];
  const key = operands[1];
  const value = operands[2];
  const kind = hir.exprs[key].kind;
  if (kind.kind !== ExprKindTag.String) return null;
  const name = kind.value;
  const this_ = findThisHeldBy(hir, bound, object);
  if (this_ === null) return null;
  if (name === __proto__ || isNeverEvaluated(self, file, site)) return null;
  const statement = findStatementAlwaysEvaluating(hir, bound, site);
  if (statement === null) return null;
  const parentOfStmt = bound.parentOfStmt(statement);
  if (parentOfStmt.kind !== ParentKind.FnBody) return null;
  const constructor_ = parentOfStmt.value;
  const owner = thisOwner(self, file, this_);
  if (owner === null) return null;
  if (!thisOwnerIsConstructedBy(owner, hir, constructor_)) return null;
  const isInEveryConstruction = queriesIsInEveryConstruction(self, file, owner, site, firstExits);
  return new ThisStore(
    owner,
    name,
    /* assign */ site,
    value ?? EXPR_ID_NONE,
    StoreForm.Plain,
    isInEveryConstruction,
    /* defined */ MemberForm.default(),
    /* isStoredByCallee */ false,
    /* birth */ isInEveryConstruction ? hir.exprs[site].pos : 0xffffffff,
  );
}

function thisOwner(self: Pinned<Queries>, file: FileId, this_: ExprId): ThisOwner | null {
  const function_ = thisContainer(self.c, file, this_);
  if (function_ === null) return null;
  if (function_ instanceof ThrownClassIdAndBool && !function_.error[1]) {
    const class_ = function_.error[0];
    return { kind: ThisOwnerKind.Instance, value: class_ };
  }
  if (function_ instanceof ThrownClassIdAndBool && function_.error[1]) {
    const class_ = function_.error[0];
    return { kind: ThisOwnerKind.Static, value: class_ };
  }
  if (!!(function_ instanceof ThrownClassIdAndBool)) unreachable();
  const kind = checkerHir(self.c, file).fns[function_].kind;
  {
    switch (kind) {
      case FnKind.Decl:
      case FnKind.Expr:
        return { kind: ThisOwnerKind.Function, value: function_ };
      case FnKind.StaticBlock: {
        const class_ = checkerBound(self.c, file).functionClass(function_);
        if (class_ === null) return null;
        return { kind: ThisOwnerKind.Static, value: class_ };
      }
      case FnKind.Method:
        if (isSetterOfDescriptor(checkerHir(self.c, file), checkerBound(self.c, file), function_)) {
          return { kind: ThisOwnerKind.Function, value: function_ };
        }
        break;
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        break;
      default:
        return null;
    }
    const classAndSide = classAndSideOfMemberFn(self, file, function_);
    if (classAndSide === null) return null;
    const [class_, isStatic] = classAndSide;
    return isStatic ? { kind: ThisOwnerKind.Static, value: class_ } : { kind: ThisOwnerKind.Instance, value: class_ };
  }
}

export function isEvaluatedInEveryConstruction(self: Pinned<Queries>, constructor_: FunctionRef, call: ExprId): boolean {
  const firstExits = pinned(new FirstExits(new Vec<u32>(), HashMap.default2(OfFnId)));
  const owner: ThisOwner = { kind: ThisOwnerKind.Function, value: constructor_.function_ };
  return queriesIsInEveryConstruction(self, constructor_.file, owner, call, firstExits);
}

/** The caller may drop what the function returns. */
export function isEvaluatedBeforeReturns(self: Pinned<Queries>, function_: FunctionRef, expression: ExprId): boolean {
  "use inline";
  const firstReturns = pinned(HashMap.default2<FnId, u32, typeof OfFnId>(OfFnId));
  return isAlwaysEvaluatedIn(self, function_.file, function_.function_, expression, firstReturns);
}

function queriesIsInEveryConstruction(
  self: Pinned<Queries>,
  file: FileId,
  owner: ThisOwner,
  assign: ExprId,
  firstExits: Pinned<FirstExits>,
): boolean {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const statement = findStatementAlwaysEvaluating(hir, bound, assign);
  if (statement === null) return false;
  const parentOfStmt = bound.parentOfStmt(statement);
  if (parentOfStmt.kind !== ParentKind.FnBody) return false;
  const function_ = parentOfStmt.value;
  if (!thisOwnerIsConstructedBy(owner, hir, function_)) return false;
  const firstSuper =
    owner.kind === ThisOwnerKind.Instance && exprIdIsSome(hir.classes[owner.value].extends_)
      ? firstExits.findSuperBehind(hir.fns[function_].start)
      : 0;
  const firstExit = firstExits.ofFunctions.getOrInsertWith(function_, () => findFirstExitWithThis(self, file, function_, firstSuper));
  return hir.stmts[statement].start <= firstExit;
}

function isAlwaysEvaluatedIn(
  self: Pinned<Queries>,
  file: FileId,
  function_: FnId,
  expression: ExprId,
  firstReturns: Pinned<HashMap<FnId, u32, typeof OfFnId>>,
): boolean {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  if ((hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return false;
  const statement = findStatementAlwaysEvaluating(hir, bound, expression);
  if (statement === null) return false;
  if (!equalsParent(bound.parentOfStmt(statement), { kind: ParentKind.FnBody, value: function_ })) return false;
  const entry = firstReturns.entry(function_);
  let x: Aim<u32>;
  if (entry.kind === EntryKind.Occupied) {
    const it = entry.value;
    const at = it.at;
    x = oneOf(it.rows.values.room, at);
  } else {
    const it = entry.value;
    const range = bound.fns[function_].returns.range();
    const all = bound.ids;
    const [from, to] = range;
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      if (isDeadStatement(self.c, file, statement)) continue;
      const start = hir.stmts[statement].start;
      if (top === null || orderOf(start, top) < 0) {
        best = start;
        top = start;
      }
    }
    const at = it.rows.add(it.hash, it.key, best ?? 0xffffffff);
    x = oneOf(it.rows.values.room, at);
  }
  const firstReturn = aimed<u32>(x);
  return hir.stmts[statement].start <= firstReturn;
}

function findFirstExitWithThis(self: Pinned<Queries>, file: FileId, function_: FnId, firstSuper: u32): u32 {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const range = bound.fns[function_].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    if (!(
      !isDeadStatement(self.c, file, statement) &&
      !returnsCreatedObject(hir, statement) &&
      !exitsBefore(hir, bound, statement, firstSuper)
    ))
      continue;
    const start = hir.stmts[statement].start;
    if (top === null || orderOf(start, top) < 0) {
      best = start;
      top = start;
    }
  }
  return best ?? 0xffffffff;
}

/** `if (isMatrix(rows)) return rows.clone(); super(rows);`: what leaves a derived constructor in front of `super` leaves no instance behind. */
function exitsBefore(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, statement: StmtId, place: u32): boolean {
  const kind = hir.stmts[statement].kind;
  const end = kind.kind === StmtKindTag.Return && exprIdIsSome(kind.value) ? hir.exprs[kind.value].end : hir.stmts[statement].start;
  if (end >= place) return false;
  let around = bound.parentOfStmt(statement);
  for (;;) {
    if (around.kind !== ParentKind.Stmt) break;
    const outer = around.value;
    if (stmtIdIsNone(outer)) return false;
    switch (hir.stmts[outer].kind.kind) {
      case StmtKindTag.For:
      case StmtKindTag.ForIn:
      case StmtKindTag.ForOf:
      case StmtKindTag.While:
      case StmtKindTag.DoWhile:
      case StmtKindTag.Try:
        return false;
    }
    around = bound.parentOfStmt(outer);
  }
  if (around.kind === ParentKind.FnBody) return true;
  return false;
}

function classifyStoreForm(op: BinOp | null): StoreForm {
  "use inline";
  if (op === null) return StoreForm.Plain;
  if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) return StoreForm.Logical;
  return StoreForm.Compound;
}

function findStatementAlwaysEvaluating(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expression: ExprId): StmtId | null {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(expression);
    if (parentOfExpr.kind !== ParentKind.Expr) {
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const statement = parentOfExpr.value;
        const statement2 = stmtIdSome(statement);
        if (statement2 === null) return null;
        const kind = hir.stmts[statement2].kind;
        const isEvaluated = kind.kind === StmtKindTag.Expr || kind.kind === StmtKindTag.Return;
        return isEvaluated ? statement2 : null;
      }
      return null;
    }
    const parentOfExprParent = parentOfExpr.value;
    const exprId = exprIdSome(parentOfExprParent);
    if (exprId === null) return null;
    const kind = hir.exprs[exprId].kind;
    const isStoredValue = kind.kind === ExprKindTag.Assign && kind.op === 255 && kind.value === expression;
    const kind2 = hir.exprs[exprId].kind;
    const isInSequence = kind2.kind === ExprKindTag.Binary && kind2.op === BinOp.Comma;
    const kind3 = hir.exprs[exprId].kind;
    const isLeftOperand = kind3.kind === ExprKindTag.Binary && kind3.left === expression;
    // `Base.call(this) || this`
    if (!isStoredValue && !isInSequence && !isLeftOperand) return null;
    expression = exprId;
  }
}

function returnsCreatedObject(hir: Pinned<FileInInArena>, statement: StmtId): boolean {
  const kind = hir.stmts[statement].kind;
  if (kind.kind !== StmtKindTag.Return) return false;
  const value = exprIdSome(kind.value);
  if (value === null) return false;
  switch (hir.exprs[fileInSkipTypeAssertions(hir, value)].kind.kind) {
    case ExprKindTag.Regex:
    case ExprKindTag.Array:
    case ExprKindTag.Object:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.New:
      return true;
    default:
      return false;
  }
}

/** What the copy of a factory creates and returns. */
function findFunctionOfCopiedFactory(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, sequence: ExprId): FnId | null {
  const copiedFactory = fileInCopiedFactoryOf(hir, sequence);
  if (copiedFactory === null) return null;
  const kind = hir.exprs[copiedFactory.function_].kind;
  if (kind.kind !== ExprKindTag.Fn) return null;
  const copy_ = kind.value;
  const body = hir.fns[copy_].body;
  let value: ExprId;
  switch (body.kind) {
    case FnBodyKind.None:
      return null;
    case FnBodyKind.Expr:
      value = body.value;
      break;
    case FnBodyKind.Block: {
      const range = bound.fns[copy_].returns.range();
      const ids = bound.ids;
      const [rangeFrom, to] = range;
      if (rangeFrom >= to) return null;
      const first = stmtIdFrom(ids[rangeFrom]);
      const kind = hir.stmts[first].kind;
      if (kind.kind === StmtKindTag.Return) {
        const exprId = exprIdSome(kind.value);
        if (exprId === null) return null;
        value = exprId;
      } else {
        return null;
      }
      break;
    }
  }
  return findStoredFunction(hir, bound, value);
}

export function findStoredFunction(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): FnId | null {
  const sequence = fileInSkipTypeAssertions(hir, value);
  const kind = hir.exprs[sequence].kind;
  let function_: FnId;
  switch (kind.kind) {
    case ExprKindTag.Fn:
      function_ = kind.value;
      break;
    case ExprKindTag.Binary:
      return findFunctionOfCopiedFactory(hir, bound, sequence);
    case ExprKindTag.Ident: {
      const symbolId = boundSymbol(hir, bound, sequence);
      if (symbolId === null) return null;
      if (!bound.isStableBesideEvals(symbolId)) return null;
      const bindingInitializer = bound.bindingInitializer(hir, symbolId);
      if (bindingInitializer.kind === BindingInitializerKind.Function) {
        function_ = bindingInitializer.value;
      } else if (bindingInitializer.kind === BindingInitializerKind.Expression) {
        const initializer = bindingInitializer.value;
        const initializer2 = fileInSkipTypeAssertions(hir, initializer);
        const kind = hir.exprs[initializer2].kind;
        if (kind.kind === ExprKindTag.Fn) {
          function_ = kind.value;
        } else {
          if (kind.kind === ExprKindTag.Binary) return findFunctionOfCopiedFactory(hir, bound, initializer2);
          return null;
        }
      } else {
        return null;
      }
      break;
    }
    default:
      return null;
  }
  return hir.fns[function_].kind !== FnKind.Arrow ? function_ : null;
}

function isInLoopOfFunctionBody(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expression: ExprId): boolean {
  const body = findStatementAlwaysEvaluating(hir, bound, expression);
  if (body === null) return false;
  let body2: StmtId = body;
  if (hir.stmts[body2].kind.kind !== StmtKindTag.Expr) return false;
  const parentOfStmt = bound.parentOfStmt(body2);
  if (parentOfStmt.kind === ParentKind.Stmt) {
    const block = parentOfStmt.value;
    if (stmtIdIsSome(block)) {
      if (hir.stmts[block].kind.kind === StmtKindTag.Block) body2 = block;
    }
  }
  const boundParentOfStmt = bound.parentOfStmt(body2);
  if (boundParentOfStmt.kind !== ParentKind.Stmt) return false;
  const around = boundParentOfStmt.value;
  return stmtIdIsSome(around) && hir.stmts[around].kind.kind === StmtKindTag.For && bound.parentOfStmt(around).kind === ParentKind.FnBody;
}

function isOnlyReadByIndex(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, list: ExprId, mentions: Lasting<ExprId[]>): boolean {
  const binding = bound.binding(list);
  const found = mentions.every(item => {
    if (!equalsBinding(bound.binding(item), binding)) return true;
    const parentOfExpr = bound.parentOfExpr(item);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const access = parentOfExpr.value;
    const kind = hir.exprs[access].kind;
    const isAccess =
      kind.kind === ExprKindTag.Index
        ? kind.obj === item
        : kind.kind === ExprKindTag.Dot
          ? kind.obj === item && kind.name === length
          : false;
    return isAccess && isReadAsValue(hir, bound, access);
  });
  return found;
}

function isReadAsValue(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, access: ExprId): boolean {
  const parentOfExpr = bound.parentOfExpr(access);
  switch (parentOfExpr.kind) {
    case ParentKind.Expr: {
      const parent = parentOfExpr.value;
      const kind = hir.exprs[parent].kind;
      let call: CallId;
      switch (kind.kind) {
        case ExprKindTag.Index:
        case ExprKindTag.Dot:
        case ExprKindTag.Binary:
        case ExprKindTag.Template:
        case ExprKindTag.Cond:
          return true;
        case ExprKindTag.Assign:
          return kind.target !== access;
        case ExprKindTag.Call:
          call = kind.value;
          break;
        case ExprKindTag.New:
          call = kind.value;
          break;
        default:
          return false;
      }
      return hir.calls[call].callee !== access;
      break;
    }
    case ParentKind.VarInit:
      return true;
    case ParentKind.Stmt: {
      const statement = parentOfExpr.value;
      return stmtIdIsSome(statement) && hir.stmts[statement].kind.kind !== StmtKindTag.Expr;
    }
    default:
      return false;
  }
}

function storedValueKind(hir: Pinned<FileInInArena>, value: ExprId): ObjectMemberKind {
  "use inline";
  const kind = hir.exprs[value].kind;
  if (kind.kind === ExprKindTag.Fn) {
    const function_ = kind.value;
    if (hir.fns[function_].kind !== FnKind.Arrow) return ObjectMemberKind.Method;
  }
  return ObjectMemberKind.Field;
}

function addPrototypeLiteralStores(hir: Pinned<FileInInArena>, symbol: SymbolId, value: ExprId, stores: Pinned<Vec<BindingStore>>): void {
  const kind = hir.exprs[value].kind;
  if (kind.kind !== ExprKindTag.Object) return;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const property = hir.props[id];
    const kind = property.kind;
    let memberKind: ObjectMemberKind;
    switch (kind) {
      case PropKind.Spread:
        continue;
      case PropKind.Method:
        memberKind = ObjectMemberKind.Method;
        break;
      case PropKind.Getter:
        memberKind = ObjectMemberKind.Getter;
        break;
      case PropKind.Setter:
        memberKind = ObjectMemberKind.Setter;
        break;
      default:
        memberKind = storedValueKind(hir, property.value);
        break;
    }
    const propertyKey = fileInRuntimePropertyKey(hir, id);
    if (propertyKey.kind === PropKeyKind.Name) {
      const name = propertyKey.value;
      if (name !== __proto__) {
        stores.push(
          new BindingStore(
            symbol,
            { kind: BindingStoreKindTag.Prototype, value: memberKind },
            name,
            /* source */ property.value,
            property.value,
            StoreForm.Plain,
          ),
        );
      }
    }
  }
}

function findThisThatMayBeHeldBy(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): ExprId | null {
  if (hir.exprs[object].kind.kind === ExprKindTag.This) return object;
  const value = findStableInitializer(hir, bound, object);
  if (value === null) return null;
  const this_ = findThisInInitializer(hir, value);
  if (this_ !== null) return this_;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
  if (kind.kind !== ExprKindTag.Cond) return null;
  const branches2 = fileInBranches(hir, kind.branches);
  const all: Lasting<u32[]> = [branches2.yes, branches2.no];
  let left = vecOf(all).all();
  let found: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const arm = fileInSkipTypeAssertions(hir, left2[0]);
    if (hir.exprs[arm].kind.kind === ExprKindTag.This) {
      found = arm;
      break;
    }
  }
  return found;
}

function findPlainParameter(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId, index: usize): SymbolId | null {
  const self2 = hir.fns[function_].params;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  const from2 = fromStart + index;
  if (from2 >= end) return null;
  const written = hir.params[paramIdFrom(from2)];
  const isPlainName =
    hir.pats[written.pat].kind.kind === PatKindTag.Ident && exprIdIsNone(written.default_) && (written.flags & FLAGS_REST) === 0;
  const symbol = bound.patSymbol[written.pat];
  return isPlainName && bound.isStableBinding(symbol) ? symbol : null;
}

function findOperandAt(hir: Pinned<FileInInArena>, call: CallId, index: u32): ExprId | null {
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = Math.min(to - from, index + 1);
  if (
    anyFrom(0, count, i => {
      const operand = exprIdFrom(all[from + i]);
      return hir.exprs[operand].kind.kind === ExprKindTag.Spread;
    })
  ) {
    return null;
  }
  if (index >= count) return null;
  return fileInSkipTypeAssertions(hir, exprIdFrom(all[from + index]));
}

class WrittenDefinition implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly isAccessor: boolean,
    /** The entry of a map of descriptors. */
    readonly descriptor: ExprId | null,
    readonly form: MemberForm,
    readonly value: ExprId,
  ) {}
}

/** `Object.defineProperty(object, "name", { value: v })` and `Object.defineProperties(object, { name: { value: v } })`. */
function findWrittenDefinitions(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  call: CallId,
  callee: NamedValue | null,
): [ExprId, Pinned<Vec<WrittenDefinition>>] | null {
  if (callee !== null && callee.kind === NamedValueKind.PrototypeOperation && callee.value.kind === PrototypeOperationKind.DefineProperty) {
    const { object, key, descriptor } = callee.value;
    const operands = findOperandAt(hir, call, object);
    const operands2 = findOperandAt(hir, call, key);
    const operands3 = findOperandAt(hir, call, descriptor);
    if (!(operands !== null && operands2 !== null && operands3 !== null)) return null;
    const kind = hir.exprs[operands2].kind;
    if (kind.kind !== ExprKindTag.String) return null;
    const name = kind.value;
    if (name === __proto__) return null;
    const written = findWrittenDataDescriptor(hir, bound, operands3);
    const isAccessor = written === null && isWrittenAccessorDescriptor(hir, operands3);
    let form: MemberForm;
    let value: u32;
    if (isAccessor) {
      form = MemberForm.default();
      value = EXPR_ID_NONE;
    } else {
      if (written === null) return null;
      form = written[0];
      value = written[1];
    }
    const definition = new WrittenDefinition(name, isAccessor, /* descriptor */ null, form, value);
    return [operands, vecOf([definition])];
  }
  if (
    callee !== null &&
    callee.kind === NamedValueKind.PrototypeOperation &&
    callee.value.kind === PrototypeOperationKind.DefineProperties
  ) {
    const { object, descriptors } = callee.value;
    const operands = findOperandAt(hir, call, object);
    const operands2 = findOperandAt(hir, call, descriptors);
    if (!(operands !== null && operands2 !== null)) return null;
    const kind = hir.exprs[operands2].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const entries = kind.value;
    const from = entries.start;
    const end = (entries.start + entries.len) >>> 0;
    const all = pinned(new Vec<WrittenDefinition>(64));
    for (let i = from; i < end; i++) {
      const f = (entry: PropId): WrittenDefinition | null => {
        const kind = hir.props[entry].kind;
        const propertyKey = fileInRuntimePropertyKey(hir, entry);
        if (!(kind === PropKind.Init && propertyKey.kind === PropKeyKind.Name)) return null;
        const name = propertyKey.value;
        const descriptor = fileInSkipTypeAssertions(hir, hir.props[entry].value);
        if (name === __proto__ || hir.exprs[descriptor].kind.kind !== ExprKindTag.Object) return null;
        const writtenDataDescriptor = findWrittenDataDescriptor(hir, bound, descriptor);
        if (writtenDataDescriptor === null) return null;
        const form = writtenDataDescriptor[0];
        return new WrittenDefinition(name, /* isAccessor */ false, descriptor, form, /* value */ writtenDataDescriptor[1]);
      };
      const writtenDefinition = f(propIdFrom(i));
      if (writtenDefinition === null) continue;
      all.push(writtenDefinition);
    }
    return [operands, all];
  }
  return null;
}

/** `{ get() { .. }, set(v) { .. } }` */
function isWrittenAccessorDescriptor(hir: Pinned<FileInInArena>, descriptor: ExprId): boolean {
  const kind = hir.exprs[descriptor].kind;
  if (kind.kind !== ExprKindTag.Object) return false;
  const properties = kind.value;
  let hasHalf: boolean = false;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const property = hir.props[id];
    const propertyKey = fileInRuntimePropertyKey(hir, id);
    if (propertyKey.kind !== PropKeyKind.Name) return false;
    const name = propertyKey.value;
    const value = hir.exprs[fileInSkipTypeAssertions(hir, property.value)].kind;
    if (name === KNOWN_get || name === KNOWN_set) {
      const kind = property.kind;
      if (!(kind === PropKind.Init || kind === PropKind.Method) || value.kind !== ExprKindTag.Fn) return false;
      hasHalf = true;
    } else if (name === enumerable || name === configurable) {
      if (
        property.kind !== PropKind.Init ||
        holdsFor(value, exprKind => !(exprKind.kind === ExprKindTag.True || exprKind.kind === ExprKindTag.False))
      ) {
        return false;
      }
    } else {
      return false;
    }
  }
  return hasHalf;
}

function findWrittenDataDescriptor(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  descriptor: ExprId,
): [MemberForm, ExprId] | null {
  let literal: u32;
  let isInPlace: boolean;
  if (hir.exprs[descriptor].kind.kind === ExprKindTag.Object) {
    literal = descriptor;
    isInPlace = true;
  } else {
    const holder = boundSymbol(hir, bound, descriptor);
    if (holder === null) return null;
    if (!bound.isStableBinding(holder)) return null;
    const bindingInitializer = bound.bindingInitializer(hir, holder);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    const held = bindingInitializer.value;
    literal = fileInSkipTypeAssertions(hir, held);
    isInPlace = false;
  }
  const kind = hir.exprs[literal].kind;
  if (kind.kind !== ExprKindTag.Object) return null;
  const properties = kind.value;
  let form: MemberForm = new MemberForm(true, true, true);
  let value2: ExprId = EXPR_ID_NONE;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const property = hir.props[id];
    const kind = property.kind;
    const propertyKey = fileInRuntimePropertyKey(hir, id);
    if (!(kind === PropKind.Init && propertyKey.kind === PropKeyKind.Name)) return null;
    const name = propertyKey.value;
    if (name === KNOWN_value) {
      value2 = property.value;
      continue;
    }
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, property.value)].kind;
    let isSet: boolean;
    if (kind2.kind === ExprKindTag.True) isSet = true;
    else if (kind2.kind === ExprKindTag.False) isSet = false;
    else return null;
    if (name === writable) form = form.withIsReadOnly(!isSet);
    else if (name === enumerable) form = form.withIsNotEnumerable(!isSet);
    else if (name === configurable) form = form.withIsNotConfigurable(!isSet);
    else return null;
  }
  return [form, isInPlace ? value2 : EXPR_ID_NONE];
}

function findThisHeldBy(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): ExprId | null {
  const kind = hir.exprs[object].kind;
  let held: ExprId;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.This:
        return object;
      case ExprKindTag.Assign:
        if (kind.op === 255) {
          held = kind.value;
          break matched;
        }
        break;
      case ExprKindTag.Call:
        held = object;
        break matched;
    }
    const onlyStoredValue = findStableInitializer(hir, bound, object) ?? findOnlyStoredValue(hir, bound, object);
    if (onlyStoredValue === null) return null;
    held = onlyStoredValue;
  }
  const this_ = findThisInInitializer(hir, held);
  if (this_ !== null) return this_;
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, held)].kind;
  if (kind2.kind !== ExprKindTag.Call) return null;
  const call = kind2.value;
  const first = findOperandAt(hir, call, 0);
  if (first === null) return null;
  const isThis = hir.exprs[first].kind.kind === ExprKindTag.This;
  const kind3 = hir.exprs[object].kind;
  const passed = isThis ? first : kind3.kind === ExprKindTag.Call ? findThisHeldBy(hir, bound, first) : null;
  return passed !== null &&
    (answersFirstOperand(hir, bound, hir.calls[call].callee, 3) ||
      (isThis && callsFunctionReturningReceiver(hir, bound, hir.calls[call].callee)))
    ? passed
    : null;
}

/** `function f(object, other) { return other || object; }`: the calls answer what they are handed first, or another object. */
function answersFirstOperand(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId, depth: u32): boolean {
  const function_ = findFunctionHeldBy(hir, bound, callee);
  if (function_ === null) return false;
  const parameter = findPlainParameter(hir, bound, function_, 0);
  if (parameter === null) return false;
  const range = bound.fns[function_].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  let found: boolean = false;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    if (kind.kind === StmtKindTag.Return && exprIdIsSome(kind.value) && mayAnswer(hir, bound, kind.value, parameter, depth)) {
      found = true;
      break;
    }
  }
  return found;
}

/** `f.call(this)` of `var f = make(..)`, where `make` answers a function that answers its `this`. */
function callsFunctionReturningReceiver(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId): boolean {
  const callee2 = fileInSkipTypeAssertions(hir, callee);
  const key = fileInMemberKey(hir, callee2);
  if (!(
    key !== null &&
    key[1].kind === MemberKeyKind.Name &&
    (getValueOfMemberKey(key[1]) === atomCall || getValueOfMemberKey(key[1]) === apply)
  ))
    return false;
  const object = key[0];
  const made = findStableInitializer(hir, bound, fileInSkipTypeAssertions(hir, object));
  if (made === null) return false;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, made)].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const site = kind.value;
  const maker = findFunctionHeldBy(hir, bound, hir.calls[site].callee);
  if (maker === null) return false;
  const range = bound.fns[maker].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  let found: boolean = false;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    let holds: boolean;
    if (kind.kind === StmtKindTag.Return && exprIdIsSome(kind.value)) {
      const value = kind.value;
      const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
      if (kind2.kind === ExprKindTag.Fn) {
        const function_ = kind2.value;
        const range = bound.fns[function_].returns.range();
        const ids = bound.ids;
        const [rangeFrom, to] = range;
        let holds2: boolean = false;
        for (let i2 = rangeFrom; i2 < to; i2++) {
          const statement = stmtIdFrom(ids[i2]);
          const kind = hir.stmts[statement].kind;
          if (kind.kind === StmtKindTag.Return) {
            const exprId = kind.value;
            if (!exprIdIsNone(exprId)) {
              const kind = hir.exprs[fileInSkipTypeAssertions(hir, exprId)].kind;
              if (kind.kind === ExprKindTag.Call) {
                const call = kind.value;
                const first = findOperandAt(hir, call, 0);
                if (
                  first !== null &&
                  hir.exprs[first].kind.kind === ExprKindTag.This &&
                  answersFirstOperand(hir, bound, hir.calls[call].callee, 2)
                ) {
                  holds2 = true;
                  break;
                }
              }
            }
          }
        }
        holds = holds2;
      } else {
        holds = false;
      }
    } else {
      holds = false;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function findFunctionHeldBy(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId): FnId | null {
  const symbolId = boundSymbol(hir, bound, fileInSkipTypeAssertions(hir, callee));
  if (symbolId === null) return null;
  if (!bound.isStableBesideEvals(symbolId)) return null;
  const bindingInitializer = bound.bindingInitializer(hir, symbolId);
  let function_: FnId;
  if (bindingInitializer.kind === BindingInitializerKind.Function) {
    function_ = bindingInitializer.value;
  } else if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    const value = bindingInitializer.value;
    const kind = hir.exprs[value].kind;
    if (kind.kind === ExprKindTag.Fn) function_ = kind.value;
    else return null;
  } else {
    return null;
  }
  const runsWhole = (hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
  return runsWhole ? function_ : null;
}

function mayAnswer(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId, parameter: SymbolId, depth: u32): boolean {
  const value2 = fileInSkipTypeAssertions(hir, value);
  const kind = hir.exprs[value2].kind;
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return boundSymbol(hir, bound, value2) === parameter;
    case ExprKindTag.Cond: {
      const branches2 = fileInBranches(hir, kind.branches);
      const all: Lasting<u32[]> = [branches2.yes, branches2.no];
      return all.some(x => mayAnswer(hir, bound, x, parameter, depth));
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Or || kind.op === BinOp.Comma) return mayAnswer(hir, bound, kind.right, parameter, depth);
      break;
    case ExprKindTag.Call: {
      const call = kind.value;
      if (depth > 0) {
        const operandAt = findOperandAt(hir, call, 0);
        return (
          operandAt !== null &&
          boundSymbol(hir, bound, operandAt) === parameter &&
          answersFirstOperand(hir, bound, hir.calls[call].callee, (depth - 1) >>> 0)
        );
      }
      break;
    }
  }
  return false;
}

/** `var t; t = value;` without another store into `t`. */
function findOnlyStoredValue(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): ExprId | null {
  const variable = boundSymbol(hir, bound, object);
  if (variable === null) return null;
  const decls = bound.symbol(variable).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Var)) return null;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Var) return null;
  const declaration = boundItem.value;
  const storesTo = bound.storesTo(variable);
  if (storesTo.length !== 1) return null;
  const store = storesTo[0];
  if (exprIdIsSome(hir.varDecls[declaration].init) || bound.isVisibleToEval(variable)) return null;
  const parentOfExpr = bound.parentOfExpr(store.target);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const around = parentOfExpr.value;
  const exprId = exprIdSome(around);
  if (exprId === null) return null;
  const kind = hir.exprs[exprId].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
    const { target, value } = kind;
    if (target === store.target) return value;
  }
  return null;
}

export function findStableInitializer(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): ExprId | null {
  const variable = boundSymbol(hir, bound, object);
  if (variable === null) return null;
  if (!bound.isStableBinding(variable)) return null;
  const bindingInitializer = bound.bindingInitializer(hir, variable);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
  return bindingInitializer.value;
}

function findThisInInitializer(hir: Pinned<FileInInArena>, value: ExprId): ExprId | null {
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
  const value2 = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Or ? kind.right : value;
  const value3 = fileInSkipTypeAssertions(hir, value2);
  return hir.exprs[value3].kind.kind === ExprKindTag.This ? value3 : null;
}

export function findPrototypeObjectHeldBy(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): ExprId | null {
  const variable = boundSymbol(hir, bound, object);
  if (variable === null) return null;
  if (!bound.isStableBinding(variable)) return null;
  const bindingInitializer = bound.bindingInitializer(hir, variable);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
  const value = fileInSkipTypeAssertions(hir, bindingInitializer.value);
  return isPrototypeProperty(hir, value) ? value : null;
}

export function isPrototypeProperty(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  const key = fileInMemberKey(hir, e);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const name = getValueOfMemberKey(key[1]);
    if (name === prototype) return true;
  }
  return false;
}

/** The method of `{ set(value) { .. } }` */
function isSetterOfDescriptor(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): boolean {
  const owner = bound.fns[function_].owner;
  if (owner.kind !== FnOwnerKind.Expr) return false;
  const expression = owner.value;
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Prop) return false;
  const property = parentOfExpr.value;
  const propertyKey = fileInRuntimePropertyKey(hir, property);
  if (propertyKey.kind === PropKeyKind.Name) {
    const name = propertyKey.value;
    if (name === KNOWN_set) return true;
  }
  return false;
}

function findNameDefinedOnPrototype(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: CallId): DefinedName | null {
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  let operands = subarray(all, from, to);
  const left = operands;
  if (left.length > 0) operands = subarray(left, 1);
  if (left.length === 0) return null;
  let before: ExprId = left[0];
  let symbol: u32;
  let name: u32;
  for (;;) {
    const left = operands;
    if (left.length > 0) operands = subarray(left, 1);
    if (left.length === 0) return null;
    const operand = left[0];
    const kind = hir.exprs[operand].kind;
    if (kind.kind === ExprKindTag.String) {
      const name2 = kind.value;
      const symbolId = prototypeObjectSymbol(hir, bound, before);
      if (symbolId !== null) {
        symbol = symbolId;
        name = name2;
        break;
      }
    }
    before = operand;
  }
  const owner = findOwnerHeldBy(hir, bound, symbol);
  if (owner === null) return null;
  const left2 = operands;
  if (left2.length > 0) operands = subarray(left2, 1);
  if (left2.length === 0) return null;
  const descriptor = left2[0];
  const kind = hir.exprs[descriptor].kind;
  if (kind.kind !== ExprKindTag.Object) return new DefinedName(owner, name, /* isAccessor */ false, /* setter */ null);
  const properties = kind.value;
  if (!isWrittenAccessorDescriptor(hir, descriptor)) return null;
  const fromStart = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: u32 | null = null;
  for (let i = fromStart; i < end; i++) {
    const property = propIdFrom(i);
    const propertyKey = fileInRuntimePropertyKey(hir, property);
    if (propertyKey.kind === PropKeyKind.Name && propertyKey.value === KNOWN_set) {
      found = property;
      break;
    }
  }
  let setter: FnId | null;
  if (found !== null) {
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, hir.props[found].value)].kind;
    const fnId = kind.kind === ExprKindTag.Fn ? kind.value : null;
    setter = fnId;
  } else {
    setter = null;
  }
  return new DefinedName(owner, name, /* isAccessor */ true, setter);
}

function findOwnerHeldBy(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, symbol: SymbolId): ThisOwner | null {
  const bindingInitializer = bound.bindingInitializer(hir, symbol);
  switch (bindingInitializer.kind) {
    case BindingInitializerKind.Class: {
      const class_ = bindingInitializer.value;
      return { kind: ThisOwnerKind.Instance, value: class_ };
    }
    case BindingInitializerKind.Function: {
      const function_ = bindingInitializer.value;
      return { kind: ThisOwnerKind.Function, value: function_ };
    }
    case BindingInitializerKind.Expression: {
      const value = bindingInitializer.value;
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
      if (kind.kind === ExprKindTag.Class) {
        const class_ = kind.value;
        return { kind: ThisOwnerKind.Instance, value: class_ };
      }
      if (kind.kind === ExprKindTag.Fn) {
        const function_ = kind.value;
        return { kind: ThisOwnerKind.Function, value: function_ };
      }
      return null;
    }
    default:
      return null;
  }
}

export function boundSymbol(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): SymbolId | null {
  if (hir.exprs[e].kind.kind !== ExprKindTag.Ident) return null;
  const binding = bound.binding(e);
  if (binding.kind === BindingTag.Symbol) return binding.value;
  return null;
}

function prototypeObjectSymbol(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId): SymbolId | null {
  const key = fileInMemberKey(hir, object);
  if (key === null) return null;
  if (key[1].kind === MemberKeyKind.Name) {
    const root = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name === prototype) return boundSymbol(hir, bound, fileInSkipTypeAssertions(hir, root));
  }
  return null;
}
