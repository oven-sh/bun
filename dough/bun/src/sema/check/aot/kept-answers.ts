"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { divCeil } from "../../../../rust/integers.ts";
import { Ptr } from "../../../../rust/pointers.ts";
import { Vec, filled, madeTimes, pinned, sortPart, vecOf } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import { optionAtomAtomAndPositionTypesDefault } from "../../../common/answers.ts";
import { OfFileIdAndTypeNodeId } from "../../../common/manuals.ts";
import { allocSliceCopy } from "../../../model/alloc/mimalloc-arena.ts";
import type { DynAny_2 } from "../../../model/core/any.ts";
import type { FxHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32, type SemaAtom } from "../../atom.ts";
import {
  type ClassRef,
  type FunctionRef,
  type IndexSignature,
  type ListedMember,
  type ObjectMember,
  OfFunctionRef,
  type PositionTypes,
  type SignatureShape,
  type WrittenType,
} from "./answers.ts";
import type { StoreIndex } from "./class-stores.ts";
import type { AliasScan } from "./queries.ts";
import type { TypeIdentity } from "./type-identity.ts";
import { type BuiltinShape, FunctionSignatures, type PrimitiveKinds, type ShapeKind, ShapeKindTag, TypeShape } from "./type-shape.ts";
import { ByType } from "../links.ts";
import type { TypeNodeId } from "../../hir.ts";
import { type FileId, OfFileId, OfSym, type Sym } from "../../program.ts";
import { OfSigId, type SigId, TYPE_ID_ANY, type TypeId } from "../../types.ts";

export class ToAwaitedOfTypeAnswers extends Ptr<u32 | null> {
  constructor(private readonly it: Pinned<TypeAnswers>) {
    super();
  }

  get(): u32 | null {
    return this.it.awaited;
  }

  set(x: u32 | null): void {
    this.it.awaited = x;
  }
}

export class ToBuiltinBaseOfObjectAnswers extends Ptr<TypeShape | null | undefined> {
  constructor(private readonly it: Pinned<ObjectAnswers>) {
    super();
  }

  get(): TypeShape | null | undefined {
    return this.it.builtinBase;
  }

  set(x: TypeShape | null | undefined): void {
    this.it.builtinBase = x;
  }
}

export class ToIdentityOfTypeAnswers extends Ptr<[u64, u64] | null> {
  constructor(private readonly it: Pinned<TypeAnswers>) {
    super();
  }

  get(): [u64, u64] | null {
    return this.it.identity;
  }

  set(x: [u64, u64] | null): void {
    this.it.identity = x;
  }
}

export class ToIndexSignaturesOfObjectAnswers extends Ptr<Lasting<IndexSignature[]> | null> {
  constructor(private readonly it: Pinned<ObjectAnswers>) {
    super();
  }

  get(): Lasting<IndexSignature[]> | null {
    return this.it.indexSignatures;
  }

  set(x: Lasting<IndexSignature[]> | null): void {
    this.it.indexSignatures = x;
  }
}

export class ToPrimitivesOfObjectAnswers extends Ptr<u8 | null> {
  constructor(private readonly it: Pinned<ObjectAnswers>) {
    super();
  }

  get(): u8 | null {
    return this.it.primitives;
  }

  set(x: u8 | null): void {
    this.it.primitives = x;
  }
}

export class ToShapeOfTypeAnswers extends Ptr<TypeShape | null> {
  constructor(private readonly it: Pinned<TypeAnswers>) {
    super();
  }

  get(): TypeShape | null {
    return this.it.shape;
  }

  set(x: TypeShape | null): void {
    this.it.shape = x;
  }
}

export function typeQuestionEq(self: TypeQuestion, other: TypeQuestion): boolean {
  return self === other;
}

export class KeptAnswers implements Value {
  constructor(
    readonly memo: Inline<Pinned<KeptMemo>>,
    /** Holds what the task in progress has found. */
    public arena: true | null,
    /** Holds what the rows that earlier tasks carried over have. */
    public carriedArena: true | null,
    public ofLowering: DynAny_2 | null,
    public ofLoweringInLastTask: DynAny_2 | null,
    readonly handOnOfLowering: ((a: DynAny_2, b: RowsCarriedOver | null) => DynAny_2 | null) | null,
    public outlivesTask: boolean,
  ) {}

  moved(): KeptAnswers {
    return new KeptAnswers(
      this.memo.moved(),
      this.arena,
      this.carriedArena,
      this.ofLowering,
      this.ofLoweringInLastTask,
      this.handOnOfLowering,
      this.outlivesTask,
    );
  }

  static default(): KeptAnswers {
    "use inline";
    return new KeptAnswers(
      KeptMemo.default(),
      /* arena */ null,
      /* carriedArena */ null,
      /* ofLowering */ null,
      /* ofLoweringInLastTask */ null,
      /* handOnOfLowering */ null,
      /* outlivesTask */ false,
    );
  }

  take(this: Pinned<KeptAnswers>): [Pinned<KeptMemo>, true] {
    const old = this.arena;
    this.arena = null;
    const memo = pinned(this.memo.moved());
    this.memo.become(KeptMemo.default());
    memo.visit = (memo.visit + 1) >>> 0;
    memo.lastRow = null;
    return [memo, true];
  }

  putBack(this: Pinned<KeptAnswers>, memo: Pinned<KeptMemo>): void {
    "use inline";
    this.memo.become(memo);
    this.arena = true;
  }

  clear(this: Pinned<KeptAnswers>): void {
    this.memo.clear();
    this.arena = null;
    this.carriedArena = null;
    const state = this.ofLowering;
    this.ofLowering = null as DynAny_2 | null;
    let any2: DynAny_2 | null;
    if (state !== null) {
      any2 = state;
    } else {
      const old = this.ofLoweringInLastTask;
      this.ofLoweringInLastTask = null as DynAny_2 | null;
      any2 = old;
    }
    if (any2 !== null) {
      const handOn = this.handOnOfLowering;
      this.ofLoweringInLastTask = handOn !== null ? handOn(any2, null) : null;
    }
  }

  endTask(this: Pinned<KeptAnswers>): void {
    "use inline";
    const old = this.outlivesTask;
    this.outlivesTask = false;
    if (old) {
      this.carryOver();
      return;
    }
    this.clear();
  }

  carryOver(this: Pinned<KeptAnswers>): void {
    const state = this.ofLowering;
    this.ofLowering = null as DynAny_2 | null;
    if (state === null) return;
    this.arena = null;
    const memo = pinned(this.memo.moved());
    this.memo.become(KeptMemo.default());
    if (this.carriedArena === null) this.carriedArena = true as true | null;
    const newRows = pinned(memo.carryRowsOver());
    this.memo.become(memo.outlivingItsBorrow());
    const carried = new RowsCarriedOver();
    const handOn = this.handOnOfLowering;
    this.ofLoweringInLastTask = handOn !== null ? handOn(state, carried) : null;
  }
}

class RowsCarriedOver implements Value {}

function copyList<T>(list: Lasting<T[]>): Lasting<T[]> {
  "use inline";
  if (list.length === 0) return [];
  return allocSliceCopy<T>(list);
}

function copyObject(object: Pinned<ObjectAnswers>): ObjectAnswers {
  const base = object.builtinBase;
  const acceptedBuiltins = object.acceptedBuiltins;
  const list = object.acceptedClassConstructors;
  const members = object.members;
  const listedMembers = object.listedMembers;
  const indexSignatures = object.indexSignatures;
  return new ObjectAnswers(
    object.primitives,
    base !== undefined ? (base !== null ? copyShape(base) : null) : undefined,
    acceptedBuiltins !== null ? copyList(acceptedBuiltins) : null,
    /* acceptedClassConstructors */ list !== null ? copyList(list) : null,
    members !== null ? copyList(members) : null,
    listedMembers !== null ? copyList(listedMembers) : null,
    indexSignatures !== null ? copyList(indexSignatures) : null,
    object.firstMemberType,
    object.memberTypeCount,
  );
}

function copyShape(shape: TypeShape): TypeShape {
  const shapeKind = shape.kind;
  let kind: ShapeKind;
  switch (shapeKind.kind) {
    case ShapeKindTag.TemplateLiteral: {
      const texts = shapeKind.texts;
      const types = shapeKind.types;
      kind = { kind: ShapeKindTag.TemplateLiteral, texts: copyList<SemaAtom>(texts), types: copyList<TypeId>(types) };
      break;
    }
    case ShapeKindTag.Function: {
      const signatures = shapeKind.value;
      kind = { kind: ShapeKindTag.Function, value: new FunctionSignatures(copyList(signatures.declared)) };
      break;
    }
    case ShapeKindTag.Tuple: {
      const elements = shapeKind.elements;
      const isReadonly = shapeKind.isReadonly;
      kind = { kind: ShapeKindTag.Tuple, elements: copyList(elements), isReadonly };
      break;
    }
    case ShapeKindTag.Builtin: {
      const class_ = shapeKind.class_;
      const arguments_ = shapeKind.arguments_;
      kind = { kind: ShapeKindTag.Builtin, class_, arguments_: copyList<TypeId>(arguments_) };
      break;
    }
    case ShapeKindTag.Union: {
      const members = shapeKind.value;
      kind = { kind: ShapeKindTag.Union, value: copyList<TypeId>(members) };
      break;
    }
    case ShapeKindTag.Anything: {
      const reason = shapeKind.value;
      kind = { kind: ShapeKindTag.Anything, value: reason };
      break;
    }
    case ShapeKindTag.TypeVariable:
      kind = { kind: ShapeKindTag.TypeVariable, constraint: shapeKind.constraint };
      break;
    case ShapeKindTag.Never:
      kind = { kind: ShapeKindTag.Never };
      break;
    case ShapeKindTag.Undefined:
      kind = { kind: ShapeKindTag.Undefined };
      break;
    case ShapeKindTag.Null:
      kind = { kind: ShapeKindTag.Null };
      break;
    case ShapeKindTag.Boolean:
      kind = { kind: ShapeKindTag.Boolean };
      break;
    case ShapeKindTag.BooleanLiteral:
      kind = { kind: ShapeKindTag.BooleanLiteral, value: shapeKind.value };
      break;
    case ShapeKindTag.Number:
      kind = { kind: ShapeKindTag.Number };
      break;
    case ShapeKindTag.NumberLiteral:
      kind = { kind: ShapeKindTag.NumberLiteral, value: shapeKind.value };
      break;
    case ShapeKindTag.NumericEnumMember:
      kind = { kind: ShapeKindTag.NumericEnumMember, value: shapeKind.value };
      break;
    case ShapeKindTag.BigInt:
      kind = { kind: ShapeKindTag.BigInt };
      break;
    case ShapeKindTag.BigIntLiteral:
      kind = { kind: ShapeKindTag.BigIntLiteral, digits: shapeKind.digits, isNegative: shapeKind.isNegative };
      break;
    case ShapeKindTag.String:
      kind = { kind: ShapeKindTag.String };
      break;
    case ShapeKindTag.StringLiteral: {
      const text = shapeKind.value;
      kind = { kind: ShapeKindTag.StringLiteral, value: text };
      break;
    }
    case ShapeKindTag.Symbol:
      kind = { kind: ShapeKindTag.Symbol };
      break;
    case ShapeKindTag.AnyObject:
      kind = { kind: ShapeKindTag.AnyObject };
      break;
    case ShapeKindTag.ClassConstructor: {
      const class_ = shapeKind.value;
      kind = { kind: ShapeKindTag.ClassConstructor, value: class_ };
      break;
    }
    case ShapeKindTag.Array:
      kind = { kind: ShapeKindTag.Array, element: shapeKind.element, isReadonly: shapeKind.isReadonly };
      break;
    case ShapeKindTag.Class: {
      const class_ = shapeKind.value;
      kind = { kind: ShapeKindTag.Class, value: class_ };
      break;
    }
    case ShapeKindTag.ConstructorFunctionInstance: {
      const function_ = shapeKind.value;
      kind = { kind: ShapeKindTag.ConstructorFunctionInstance, value: function_ };
      break;
    }
    case ShapeKindTag.Object:
      kind = { kind: ShapeKindTag.Object };
      break;
    case ShapeKindTag.Int32:
      kind = { kind: ShapeKindTag.Int32, base: shapeKind.base };
      break;
  }
  return new TypeShape(kind, shape.trust);
}

const ROWS_IN_BLOCK: usize = 1 << 10;

class Blocks<T> implements Value {
  constructor(
    readonly blocks: Inline<Pinned<Vec<Lasting<T[]>>>>,
    public len: usize,
  ) {}

  moved(): Blocks<T> {
    return new Blocks<T>(this.blocks.moved(), this.len);
  }

  become(this: Pinned<Blocks<T>>, other: Blocks<T>): void {
    this.blocks.become(other.blocks);
    this.len = other.len;
  }

  static default<T>(): Blocks<T> {
    return new Blocks<T>(new Vec<Lasting<T[]>>(), 0);
  }

  push(this: Pinned<Blocks<Pinned<ObjectAnswers>>>, value: Pinned<ObjectAnswers>): void {
    "use inline";
    const index = this.len;
    this.growTo(index + 1);
    this.indexMut(index).become(value);
  }

  pushMaybeAtomAtomAndPositionTypes(this: Pinned<Blocks<[SemaAtom, PositionTypes] | null>>, value: [SemaAtom, PositionTypes] | null): void {
    "use inline";
    const index = this.len;
    this.growToMaybeAtomAtomAndPositionTypes(index + 1);
    const at = Math.trunc(index / ROWS_IN_BLOCK);
    const at2 = index % ROWS_IN_BLOCK;
    this.blocks.room[at][at2] = value;
  }

  pushTypeAnswers(this: Pinned<Blocks<Pinned<TypeAnswers>>>, value: Pinned<TypeAnswers>): void {
    "use inline";
    const index = this.len;
    this.growToTypeAnswers(index + 1);
    this.indexMut(index).become(value);
  }

  growTo(this: Pinned<Blocks<Pinned<ObjectAnswers>>>, len: usize): void {
    "use inline";
    this.len = len;
    if (this.blocks.length * ROWS_IN_BLOCK < len) this.addBlocks();
  }

  growToMaybeAtomAtomAndPositionTypes(this: Pinned<Blocks<[SemaAtom, PositionTypes] | null>>, len: usize): void {
    "use inline";
    this.len = len;
    if (this.blocks.length * ROWS_IN_BLOCK < len) this.addBlocks_2();
  }

  growToTypeAnswers(this: Pinned<Blocks<Pinned<TypeAnswers>>>, len: usize): void {
    "use inline";
    this.len = len;
    if (this.blocks.length * ROWS_IN_BLOCK < len) this.addBlocksTypeAnswers();
  }

  addBlocks(this: Pinned<Blocks<Pinned<ObjectAnswers>>>): void {
    "use cold";
    while (this.blocks.length * ROWS_IN_BLOCK < this.len) {
      const each = ObjectAnswers.default();
      const block = vecOf(madeTimes(ROWS_IN_BLOCK, (): Pinned<ObjectAnswers> => each.copy())).all();
      let block2: Lasting<Pinned<ObjectAnswers>[]> | ThrownBoxObjectAnswerss;
      try {
        if (block.length !== 1024) throw new ThrownBoxObjectAnswerss(block);
        block2 = block;
      } catch (e) {
        if (!(e instanceof ThrownBoxObjectAnswerss)) throw e;
        block2 = e;
      }
      if (!!(block2 instanceof ThrownBoxObjectAnswerss)) unreachable();
      this.blocks.push(block2);
    }
  }

  addBlocks_2(this: Pinned<Blocks<[SemaAtom, PositionTypes] | null>>): void {
    "use cold";
    while (this.blocks.length * ROWS_IN_BLOCK < this.len) {
      const list = pinned(vecOf(filled(ROWS_IN_BLOCK, optionAtomAtomAndPositionTypesDefault())));
      const block = list.all();
      let block2: Lasting<([SemaAtom, PositionTypes] | null)[]> | ThrownBoxOptionAtomAtomAndPositionTypess;
      try {
        if (block.length !== 1024) throw new ThrownBoxOptionAtomAtomAndPositionTypess(block);
        block2 = block;
      } catch (e) {
        if (!(e instanceof ThrownBoxOptionAtomAtomAndPositionTypess)) throw e;
        block2 = e;
      }
      if (!!(block2 instanceof ThrownBoxOptionAtomAtomAndPositionTypess)) unreachable();
      this.blocks.push(block2);
    }
  }

  addBlocksTypeAnswers(this: Pinned<Blocks<Pinned<TypeAnswers>>>): void {
    "use cold";
    while (this.blocks.length * ROWS_IN_BLOCK < this.len) {
      const each = TypeAnswers.default();
      const block = vecOf(madeTimes(ROWS_IN_BLOCK, (): Pinned<TypeAnswers> => each.copy())).all();
      let block2: Lasting<Pinned<TypeAnswers>[]> | ThrownBoxTypeAnswerss;
      try {
        if (block.length !== 1024) throw new ThrownBoxTypeAnswerss(block);
        block2 = block;
      } catch (e) {
        if (!(e instanceof ThrownBoxTypeAnswerss)) throw e;
        block2 = e;
      }
      if (!!(block2 instanceof ThrownBoxTypeAnswerss)) unreachable();
      this.blocks.push(block2);
    }
  }

  truncate<T extends { become(other: T): void }>(this: Pinned<Blocks<T>>, len: usize, defaultT_: () => T): void {
    this.blocks.truncate(divCeil(this.len, ROWS_IN_BLOCK));
    const end = this.len;
    for (let index = len; index < end; index++) {
      const next = defaultT_();
      this.indexMut(index).become(next);
    }
    this.len = len;
  }

  truncate_2(this: Pinned<Blocks<[SemaAtom, PositionTypes] | null>>, len: usize): void {
    this.blocks.truncate(divCeil(this.len, ROWS_IN_BLOCK));
    const end = this.len;
    for (let index = len; index < end; index++) {
      const next = optionAtomAtomAndPositionTypesDefault();
      const at = Math.trunc(index / ROWS_IN_BLOCK);
      const at2 = index % ROWS_IN_BLOCK;
      this.blocks.room[at][at2] = next;
    }
    this.len = len;
  }

  replaceRowsFrom(this: Pinned<Blocks<Pinned<ObjectAnswers>>>, first: usize, rows: Lasting<Pinned<ObjectAnswers>[]>): void {
    this.truncate(first, ObjectAnswers.default);
    for (const row of rows) {
      const row2 = pinned(row.copy());
      this.push(row2);
    }
  }

  replaceRowsFrom_2(
    this: Pinned<Blocks<[SemaAtom, PositionTypes] | null>>,
    first: usize,
    rows: Lasting<([SemaAtom, PositionTypes] | null)[]>,
  ): void {
    this.truncate_2(first);
    for (const row of rows) this.pushMaybeAtomAtomAndPositionTypes(row);
  }

  index(this: Pinned<Blocks<T>>, index: usize): T {
    "use inline";
    return this.blocks.room[Math.trunc(index / ROWS_IN_BLOCK)][index % ROWS_IN_BLOCK];
  }

  indexMut(this: Pinned<Blocks<T>>, index: usize): T {
    "use inline";
    return this.blocks.room[Math.trunc(index / ROWS_IN_BLOCK)][index % ROWS_IN_BLOCK];
  }
}

/**
 * Where the task in progress has made room for `object`'s member types, they move to the end of `memberTypes`, which
 * follow the first `first` ones.
 */
function moveMemberTypes(
  object: Pinned<ObjectAnswers>,
  first: usize,
  known: Pinned<Blocks<[SemaAtom, PositionTypes] | null>>,
  memberTypes: Pinned<Vec<[SemaAtom, PositionTypes] | null>>,
): void {
  const start = object.firstMemberType;
  if (object.memberTypeCount === 0 || start < first) return;
  object.firstMemberType = (first + memberTypes.length) >>> 0;
  const to = start + object.memberTypeCount;
  for (let i = start; i < to; i++) memberTypes.push(known.index(i));
}

export class TypeAnswers implements Value {
  constructor(
    public shape: TypeShape | null,
    public identity: TypeIdentity | null,
    public awaited: TypeId | null,
    public readsUntrustedDeclaration: boolean | null,
    public object: u32,
    public ty: TypeId,
    public madeIn: u32,
    public seenIn: u32,
  ) {}

  copy(): TypeAnswers {
    return new TypeAnswers(
      this.shape,
      this.identity,
      this.awaited,
      this.readsUntrustedDeclaration,
      this.object,
      this.ty,
      this.madeIn,
      this.seenIn,
    );
  }

  become(this: Pinned<TypeAnswers>, other: TypeAnswers): void {
    this.shape = other.shape;
    this.identity = other.identity;
    this.awaited = other.awaited;
    this.readsUntrustedDeclaration = other.readsUntrustedDeclaration;
    this.object = other.object;
    this.ty = other.ty;
    this.madeIn = other.madeIn;
    this.seenIn = other.seenIn;
  }

  static default(): Pinned<TypeAnswers> {
    return TypeAnswers.default2();
  }

  static default2(): TypeAnswers {
    "use inline";
    return new TypeAnswers(
      /* shape */ null,
      /* identity */ null,
      /* awaited */ null,
      /* readsUntrustedDeclaration */ null,
      /* object */ 0,
      TYPE_ID_ANY,
      /* madeIn */ 0,
      /* seenIn */ 0,
    );
  }
}

export class ObjectAnswers implements Value {
  constructor(
    public primitives: PrimitiveKinds | null,
    public builtinBase: TypeShape | null | undefined,
    public acceptedBuiltins: Lasting<BuiltinShape[]> | null,
    public acceptedClassConstructors: Lasting<ClassRef[]> | null,
    public members: Lasting<ObjectMember[]> | null,
    public listedMembers: Lasting<ListedMember[]> | null,
    public indexSignatures: Lasting<IndexSignature[]> | null,
    public firstMemberType: u32,
    public memberTypeCount: u32,
  ) {}

  copy(): ObjectAnswers {
    return new ObjectAnswers(
      this.primitives,
      this.builtinBase,
      this.acceptedBuiltins,
      this.acceptedClassConstructors,
      this.members,
      this.listedMembers,
      this.indexSignatures,
      this.firstMemberType,
      this.memberTypeCount,
    );
  }

  become(this: Pinned<ObjectAnswers>, other: ObjectAnswers): void {
    this.primitives = other.primitives;
    this.builtinBase = other.builtinBase;
    this.acceptedBuiltins = other.acceptedBuiltins;
    this.acceptedClassConstructors = other.acceptedClassConstructors;
    this.members = other.members;
    this.listedMembers = other.listedMembers;
    this.indexSignatures = other.indexSignatures;
    this.firstMemberType = other.firstMemberType;
    this.memberTypeCount = other.memberTypeCount;
  }

  static default(): Pinned<ObjectAnswers> {
    return ObjectAnswers.default2();
  }

  static default2(): ObjectAnswers {
    "use inline";
    return new ObjectAnswers(
      /* primitives */ null,
      /* builtinBase */ undefined,
      /* acceptedBuiltins */ null,
      /* acceptedClassConstructors */ null,
      /* members */ null,
      /* listedMembers */ null,
      /* indexSignatures */ null,
      /* firstMemberType */ 0,
      /* memberTypeCount */ 0,
    );
  }
}

export class KeptMemo implements Value {
  constructor(
    readonly rows: Inline<Pinned<ByType>>,
    readonly types: Inline<Pinned<Blocks<Pinned<TypeAnswers>>>>,
    readonly objects: Inline<Pinned<Blocks<Pinned<ObjectAnswers>>>>,
    readonly memberTypes: Inline<Pinned<Blocks<[SemaAtom, PositionTypes] | null>>>,
    readonly signatures: Inline<Pinned<HashMap<SigId, SignatureShape, typeof OfSigId>>>,
    readonly functionSignatures: Inline<Pinned<HashMap<FunctionRef, SignatureShape, typeof OfFunctionRef>>>,
    readonly signatureResults: Inline<Pinned<HashMap<SigId, TypeId, typeof OfU32>>>,
    readonly variables: Inline<Pinned<HashMap<Sym, WrittenType, typeof OfSym>>>,
    readonly writtenForms: Inline<Pinned<HashMap<[FileId, TypeNodeId], TypeId, typeof OfFileIdAndTypeNodeId>>>,
    readonly aliasScans: Inline<Pinned<HashMap<Sym, AliasScan, typeof OfSym>>>,
    readonly aliasReads: Inline<Pinned<HashMap<Sym, boolean, typeof OfSym>>>,
    readonly storeIndexes: Inline<Pinned<HashMap<FileId, StoreIndex, typeof OfFileId>>>,
    /** Of names that are published: the primitives with a property of that name. */
    readonly primitivesWithProperty: Inline<Pinned<HashMap<SemaAtom, PrimitiveKinds, typeof OfU32, Buf>>>,
    /** The same of the subtypes of built-ins that the program declares, a bit each, and the list of those. */
    public subtypesWithProperty: [usize, Pinned<HashMap<SemaAtom, u64, typeof OfU32>>],
    public visit: u32,
    public lastRow: [TypeId, TypeRow] | null,
    /** The rows of the three tables that earlier tasks carried over: the first ones. */
    public carriedCount: usize,
    public carriedObjectCount: usize,
    public carriedMemberTypeCount: usize,
    /** Those of them, and of their objects, that the task in progress has written to. A row may be listed twice. */
    readonly changedRows: Inline<Pinned<Vec<u32>>>,
    readonly changedObjects: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): KeptMemo {
    return new KeptMemo(
      this.rows.moved(),
      this.types.moved(),
      this.objects.moved(),
      this.memberTypes.moved(),
      this.signatures.moved(),
      this.functionSignatures.moved(),
      this.signatureResults.moved(),
      this.variables.moved(),
      this.writtenForms.moved(),
      this.aliasScans.moved(),
      this.aliasReads.moved(),
      this.storeIndexes.moved(),
      this.primitivesWithProperty.moved(),
      this.subtypesWithProperty,
      this.visit,
      this.lastRow,
      this.carriedCount,
      this.carriedObjectCount,
      this.carriedMemberTypeCount,
      this.changedRows.moved(),
      this.changedObjects.moved(),
    );
  }

  become(this: Pinned<KeptMemo>, other: KeptMemo): void {
    this.rows.become(other.rows);
    this.types.become(other.types);
    this.objects.become(other.objects);
    this.memberTypes.become(other.memberTypes);
    this.signatures.become(other.signatures);
    this.functionSignatures.become(other.functionSignatures);
    this.signatureResults.become(other.signatureResults);
    this.variables.become(other.variables);
    this.writtenForms.become(other.writtenForms);
    this.aliasScans.become(other.aliasScans);
    this.aliasReads.become(other.aliasReads);
    this.storeIndexes.become(other.storeIndexes);
    this.primitivesWithProperty.become(other.primitivesWithProperty);
    this.subtypesWithProperty = other.subtypesWithProperty;
    this.visit = other.visit;
    this.lastRow = other.lastRow;
    this.carriedCount = other.carriedCount;
    this.carriedObjectCount = other.carriedObjectCount;
    this.carriedMemberTypeCount = other.carriedMemberTypeCount;
    this.changedRows.become(other.changedRows);
    this.changedObjects.become(other.changedObjects);
  }

  outlivingItsBorrow(this: Pinned<KeptMemo>): KeptMemo {
    return this.moved();
  }

  static default(): KeptMemo {
    return new KeptMemo(
      /* rows */ ByType.default(),
      /* types */ Blocks.default(),
      /* objects */ Blocks.default(),
      /* memberTypes */ Blocks.default(),
      /* signatures */ HashMap.default2(OfSigId),
      /* functionSignatures */ HashMap.default2(OfFunctionRef),
      /* signatureResults */ HashMap.default2(OfU32),
      /* variables */ HashMap.default2(OfSym),
      /* writtenForms */ HashMap.default2(OfFileIdAndTypeNodeId),
      /* aliasScans */ HashMap.default2(OfSym),
      /* aliasReads */ HashMap.default2(OfSym),
      /* storeIndexes */ HashMap.default2(OfFileId),
      /* primitivesWithProperty */ HashMap.default2_3(OfU32),
      /* subtypesWithProperty */ [0, HashMap.default2(OfU32)],
      /* visit */ 0,
      /* lastRow */ null,
      /* carriedCount */ 0,
      /* carriedObjectCount */ 0,
      /* carriedMemberTypeCount */ 0,
      /* changedRows */ new Vec<u32>(),
      /* changedObjects */ new Vec<u32>(),
    );
  }

  clear(this: Pinned<KeptMemo>): void {
    const {
      rows,
      types,
      objects,
      memberTypes,
      signatures,
      functionSignatures,
      signatureResults,
      variables,
      writtenForms,
      aliasScans,
      aliasReads,
      storeIndexes,
      primitivesWithProperty,
      changedRows,
      changedObjects,
    } = this;
    this.visit = 0;
    this.lastRow = null;
    this.carriedCount = 0;
    this.carriedObjectCount = 0;
    this.carriedMemberTypeCount = 0;
    changedRows.length = 0;
    changedObjects.length = 0;
    rows.clear();
    types.truncate(0, TypeAnswers.default);
    objects.truncate(0, ObjectAnswers.default);
    memberTypes.truncate_2(0);
    signatures.clear();
    functionSignatures.clear();
    signatureResults.clear();
    variables.clear();
    writtenForms.clear();
    aliasScans.clear();
    aliasReads.clear();
    storeIndexes.clear();
    primitivesWithProperty.clear();
    this.subtypesWithProperty[1].clear();
  }

  findType(this: Pinned<KeptMemo>, ty: TypeId): Pinned<TypeAnswers> | null {
    "use inline";
    const row = this.rows.get(ty);
    if (row === 0) return null;
    return this.types.index(row - 1);
  }

  typeRow(this: Pinned<KeptMemo>, ty: TypeId): TypeRow {
    const lastRow = this.lastRow;
    if (lastRow !== null) {
      const [last, row] = lastRow;
      if (last === ty) return row;
    }
    const row2 = this.rows.get(ty);
    let row: TypeRow;
    if (row2 === 0) {
      row = this.addType(ty);
    } else {
      const next = this.visit;
      this.types.indexMut(row2 - 1).seenIn = next;
      row = (row2 - 1) >>> 0;
    }
    this.lastRow = [ty, row];
    return row;
  }

  addType(this: Pinned<KeptMemo>, ty: TypeId): TypeRow {
    "use cold";
    this.types.pushTypeAnswers(
      new TypeAnswers(
        /* shape */ null,
        /* identity */ null,
        /* awaited */ null,
        /* readsUntrustedDeclaration */ null,
        /* object */ 0,
        ty,
        /* madeIn */ this.visit,
        /* seenIn */ this.visit,
      ),
    );
    const count = this.types.len >>> 0;
    this.rows.set(ty, count);
    return (count - 1) >>> 0;
  }

  /**
   * Forgets the rows that only the file that made them has asked for, and what isn't in a row. The others go on to the
   * next task: those that tasks before have carried over stay where they are, and `arena` already holds what they have,
   * except for what this task has written. Returns `RowsCarriedOver.newRows`.
   */
  carryRowsOver(this: Pinned<KeptMemo>): Vec<u32> {
    this.signatures.become(HashMap.default2<SigId, SignatureShape, typeof OfSigId>(OfSigId));
    this.functionSignatures.become(HashMap.default2<FunctionRef, SignatureShape, typeof OfFunctionRef>(OfFunctionRef));
    this.storeIndexes.become(HashMap.default2<FileId, StoreIndex, typeof OfFileId>(OfFileId));
    this.signatureResults.clear();
    this.variables.clear();
    this.writtenForms.clear();
    this.aliasScans.clear();
    this.aliasReads.clear();
    this.lastRow = null;
    const { carriedObjectCount: firstObject, carriedMemberTypeCount: firstMemberType } = this;
    const objects = pinned(new Vec<Pinned<ObjectAnswers>>());
    const memberTypes = pinned(new Vec<[u32, PositionTypes] | null>());
    const changed = pinned(this.changedRows.taken());
    sortPart(changed.room, 0, changed.length, (x, y) => orderOf(x, y));
    changed.dedup((x, y) => x === y);
    for (const row of changed.all()) {
      const answers = pinned(this.types.index(row).copy());
      const answersObject = answers.object;
      let object: u32;
      if (answersObject > firstObject) {
        const object2 = this.objects.index(answersObject - 1);
        const known = this.memberTypes;
        const copy_ = pinned(copyObject(object2));
        moveMemberTypes(copy_, firstMemberType, known, memberTypes);
        objects.push(copy_.copy());
        object = (firstObject + objects.length) >>> 0;
      } else {
        object = answers.object;
      }
      const shape = answers.shape;
      this.types
        .indexMut(row)
        .become(
          new TypeAnswers(
            shape !== null ? copyShape(shape) : null,
            answers.identity,
            answers.awaited,
            answers.readsUntrustedDeclaration,
            object,
            answers.ty,
            answers.madeIn,
            answers.seenIn,
          ),
        );
    }
    changed.length = 0;
    this.changedRows.become(changed);
    const newRows = pinned(vecOf(filled<u32>(this.types.len - this.carriedCount, 0)));
    let carriedCount: usize = this.carriedCount;
    const all = newRows.all();
    for (let added = 0; added < all.length; added++) {
      const row = this.carriedCount + added;
      const answers = pinned(this.types.index(row).copy());
      if (answers.seenIn === answers.madeIn) {
        this.rows.set(answers.ty, 0);
        continue;
      }
      const answersObject = answers.object;
      let object: u32;
      if (answersObject === 0) {
        object = 0;
      } else {
        const object2 = this.objects.index(answersObject - 1);
        const known = this.memberTypes;
        const copy_ = pinned(copyObject(object2));
        moveMemberTypes(copy_, firstMemberType, known, memberTypes);
        objects.push(copy_.copy());
        object = (firstObject + objects.length) >>> 0;
      }
      const shape = answers.shape;
      this.types
        .indexMut(carriedCount)
        .become(
          new TypeAnswers(
            shape !== null ? copyShape(shape) : null,
            answers.identity,
            answers.awaited,
            answers.readsUntrustedDeclaration,
            object,
            answers.ty,
            answers.madeIn,
            answers.seenIn,
          ),
        );
      carriedCount++;
      all[added] = carriedCount >>> 0;
      this.rows.set(answers.ty, all[added]);
    }
    const changed2 = pinned(this.changedObjects.taken());
    sortPart(changed2.room, 0, changed2.length, (x, y) => orderOf(x, y));
    changed2.dedup((x, y) => x === y);
    for (const row of changed2.all()) {
      const copy_ = pinned(copyObject(this.objects.index(row)));
      moveMemberTypes(copy_, firstMemberType, this.memberTypes, memberTypes);
      this.objects.indexMut(row).become(copy_);
    }
    changed2.length = 0;
    this.changedObjects.become(changed2);
    this.types.truncate(carriedCount, TypeAnswers.default);
    this.objects.replaceRowsFrom(firstObject, objects.all());
    this.memberTypes.replaceRowsFrom_2(firstMemberType, memberTypes.all());
    this.carriedCount = carriedCount;
    this.carriedObjectCount = this.objects.len;
    this.carriedMemberTypeCount = this.memberTypes.len;
    return newRows.moved();
  }

  /** Lists a row that the task is about to write to, if it was carried over. */
  noteChangeOfRow(this: Pinned<KeptMemo>, row: u32): void {
    "use inline";
    if (row < this.carriedCount) this.changedRows.push(row);
  }

  noteChangeOfObject(this: Pinned<KeptMemo>, row: u32): void {
    "use inline";
    if (row < this.carriedObjectCount) this.changedObjects.push(row);
  }

  objectRow(this: Pinned<KeptMemo>, ty: TypeId): ObjectRow {
    "use inline";
    const row = this.typeRow(ty);
    const object = this.types.index(row).object;
    if (object === 0) return this.addObject(row);
    return (object - 1) >>> 0;
  }

  addObject(this: Pinned<KeptMemo>, row: u32): ObjectRow {
    "use cold";
    this.objects.push(ObjectAnswers.default2());
    const count = this.objects.len >>> 0;
    this.noteChangeOfRow(row);
    this.types.indexMut(row).object = count;
    return (count - 1) >>> 0;
  }

  /** For reading. Takes a mutable borrow for the sake of `Queries.keptAboutType`. */
  typeAt(this: Pinned<KeptMemo>, row: TypeRow): Pinned<TypeAnswers> {
    return this.types.indexMut(row);
  }

  /** For writing. */
  typeToChange(this: Pinned<KeptMemo>, row: TypeRow): Pinned<TypeAnswers> {
    "use inline";
    this.noteChangeOfRow(row);
    return this.types.indexMut(row);
  }

  /** For reading, as `typeAt`. */
  objectAt(this: Pinned<KeptMemo>, row: ObjectRow): Pinned<ObjectAnswers> {
    return this.objects.indexMut(row);
  }

  /** For writing. */
  objectToChange(this: Pinned<KeptMemo>, row: ObjectRow): Pinned<ObjectAnswers> {
    "use inline";
    this.noteChangeOfObject(row);
    return this.objects.indexMut(row);
  }
}

export type TypeRow = u32;

type ObjectRow = u32;

export function typeQuestionHash_715(self: TypeQuestion, state: Pinned<FxHasher>): void {
  state.writeU8(self);
}

export const enum TypeQuestion {
  Shape,
  Awaited,
  Primitives,
  BuiltinBase,
  AcceptedBuiltins,
  AcceptedClassConstructors,
  ListedMembers,
  IndexSignatures,
  Identity,
}

class ThrownBoxObjectAnswerss {
  constructor(readonly error: Lasting<Pinned<ObjectAnswers>[]>) {}
}

class ThrownBoxOptionAtomAtomAndPositionTypess {
  constructor(readonly error: Lasting<([u32, PositionTypes] | null)[]>) {}
}

class ThrownBoxTypeAnswerss {
  constructor(readonly error: Lasting<Pinned<TypeAnswers>[]>) {}
}
