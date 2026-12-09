"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { either } from "../../../rust/lists.ts";
import { bitsIn, boxed } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOf, recordsOver } from "../../../rust/records.ts";
import { Vec, filled, mappedList, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import { bitOf, copyOver, load32, u64 } from "dough";
import { Places } from "../../ahead.ts";
import { astAllocVec, astAllocVec2 } from "../../bun-alloc/index.ts";
import {
  atomEq,
  atomicU32Default,
  packedValues64Clone,
  partsHashOne,
  rcPackedValues64s16Clone,
  rcValueSets64s16Clone,
  u32Hash,
} from "../../common/answers.ts";
import { OfIdentifierIdAndU32, OfString2, OfVecU32 } from "../../common/manuals.ts";
import { copied64U32 } from "../../common/members.ts";
import { ownPosition } from "../../common/traits.ts";
import { type Cow, CowKind, cowDeref2 } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { type FxHasher } from "../../model/rustc-hash.ts";
import { HashMap, Rows } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  CompilerDiagnosticDetailKind,
  CompilerErrorDetail,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  coldInvariant,
  invariant,
} from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  type AliasingEffect,
  AliasingEffectKind,
  AliasingSignature,
  ApplyEffect,
  ArrayElementKind,
  ArrayPatternElementKind,
  type BasicBlock,
  type BlockId,
  type DeclarationId,
  Effect,
  type FunctionId,
  type HirFunction,
  type IdentifierId,
  IdentifierNameKind,
  type Instruction,
  InstructionKind,
  InstructionValueKind,
  JsxAttributeKind,
  JsxTagKind,
  type LoweredFunction,
  ObjectPropertyOrSpreadKind,
  OfBlockId,
  OfDeclarationId,
  OfFunctionId,
  OfIdentifierId,
  type ParamPattern,
  ParamPatternKind,
  type Pattern,
  PatternKind,
  Place,
  type PlaceOrSpread,
  PlaceOrSpreadKind,
  type PlaceOrSpreadOrHole,
  PlaceOrSpreadOrHoleKind,
  PropertyLiteralKind,
  ReactFunctionType,
  SpreadPattern,
  TerminalKind,
  type Type,
  TypeCase,
  cloneAliasingEffect,
  getHandlerOfTerminal,
  identifierNameValue,
  isJsxType,
  isPrimitiveType,
  isRefOrRefValue,
  paramPatternPlace,
  withEffectsOfTerminal,
} from "../hir/index.ts";
import { BUILT_IN_ARRAY_ID, BUILT_IN_MAP_ID, BUILT_IN_SET_ID, type FunctionSignature, type HookKind } from "../hir/object-shape.ts";
import { AliasingEffectConfigKind, type AliasingSignatureConfig, ApplyArgConfigKind, ValueKind, ValueReason } from "../hir/type-config.ts";
import { eachTerminalSuccessor, operands, terminalOperands } from "../hir/visitors.ts";
import { indexMapGet } from "../index.ts";
import { nestedTooDeeply, threadHasStack } from "../lowering/index.ts";
import type { SemaAtom } from "../../sema/atom.ts";

const KINDS: Lasting<ValueKind[]> = [
  ValueKind.Mutable,
  ValueKind.Frozen,
  ValueKind.Primitive,
  ValueKind.MaybeFrozen,
  ValueKind.Global,
  ValueKind.Context,
  ValueKind.Context,
  ValueKind.Context,
];

const GET_KINDS_AT_HAND: Inline<Lasting<ValueKind[]>, 8> = KINDS.slice();

const MUTATE_WITH_LOC_TABLE: Inline<Lasting<MutationResult[]>, 6> = [1, 2, 0, 2, 3, 1];

function equalsValueKey(valueKey: ValueKey, valueKey2: ValueKey): boolean {
  switch (valueKey.kind) {
    case ValueKeyKind.Create:
      return (
        valueKey2.kind === ValueKeyKind.Create &&
        valueKey.into === valueKey2.into &&
        valueKey.what === valueKey2.what &&
        valueKey.reason === valueKey2.reason
      );
    case ValueKeyKind.CreateFrom:
      return valueKey2.kind === ValueKeyKind.CreateFrom && valueKey.from === valueKey2.from && valueKey.into === valueKey2.into;
    case ValueKeyKind.AssignFrozen:
      return valueKey2.kind === ValueKeyKind.AssignFrozen && valueKey.from === valueKey2.from && valueKey.into === valueKey2.into;
    case ValueKeyKind.AssignCopied:
      return valueKey2.kind === ValueKeyKind.AssignCopied && valueKey.from === valueKey2.from && valueKey.into === valueKey2.into;
  }
}

function packedValueBits(self: PackedValue): u32 {
  return self;
}

function valueKeyEq(self: ValueKey, other: ValueKey): boolean {
  return equalsValueKey(self, other);
}

/**
 * Infers mutation/aliasing effects for all instructions and terminals in `func`.
 *
 * Corresponds to TS `inferMutationAliasingEffects(fn, {isFunctionExpression})`.
 */
export function inferMutationAliasingEffects(func: Pinned<HirFunction>, env: Pinned<Environment>, isFunctionExpression: boolean): void {
  // ValueIds are dense and pass-local so `InferenceState.values` can be a
  // `ChunkedVec`; allocation starts at 0 and continues via `Context.nextValueId`.
  let nextValueId: u32 = 0;
  const initialState = pinned(InferenceState.empty());
  // Map of blocks to the last (merged) incoming state that was processed
  const statesByBlock = pinned(IdMap.new_2<Pinned<InferenceState>>());
  // Initialize context variables
  for (const item of func.context.all()) {
    const valueId = nextValueId;
    nextValueId = (nextValueId + 1) >>> 0;
    initialState.initialize(valueId, new AbstractValue(ValueKind.Context, hashsetOf(ValueReason.Other)));
    initialState.define(item.identifier, valueId);
  }
  const paramKind = isFunctionExpression
    ? new AbstractValue(ValueKind.Mutable, hashsetOf(ValueReason.Other))
    : new AbstractValue(ValueKind.Frozen, hashsetOf(ValueReason.ReactiveFunctionArgument));
  if (func.fnType === ReactFunctionType.Component) {
    // Component: at most 2 params (props, ref)
    const paramsLen = func.params.length;
    if (paramsLen > 0) {
      const ref = new Ref<u32>(nextValueId);
      inferParam(func.params.room[0], initialState, paramKind, ref);
      nextValueId = ref.value;
    }
    if (paramsLen > 1) {
      const refPlace = paramPatternPlace(func.params.room[1]);
      const valueId = nextValueId;
      nextValueId = (nextValueId + 1) >>> 0;
      initialState.initialize(valueId, new AbstractValue(ValueKind.Mutable, hashsetOf(ValueReason.Other)));
      initialState.define(refPlace.identifier, valueId);
    }
  } else {
    for (const param of func.params.all()) {
      const ref = new Ref<u32>(nextValueId);
      inferParam(param, initialState, paramKind, ref);
      nextValueId = ref.value;
    }
  }
  const queuedStates = pinned(IdMap.new_2<Pinned<InferenceState>>());
  // Queue helper. Clones a state that is lent only when actually inserting.
  queue(queuedStates, statesByBlock, func.body.entry, { kind: CowKind.Owned, value: initialState });
  const hoistedContextDeclarations = pinned(findHoistedContextDeclarations(func, env));
  const nonMutatingSpreads = pinned(findNonMutatedDestructureSpreads(func, env));
  const revisitable = pinned(blocksReachableFromBackEdges(func));
  const instructionSignatureCache = pinned(new Vec<Pinned<Vec<AliasingEffect>> | null>());
  if (!revisitable.isEmpty()) {
    const x = (): Pinned<Vec<AliasingEffect>> | null => null;
    instructionSignatureCache.resizeWith(func.instructions.length, x);
  }
  const context = pinned(
    new Context(
      /* internedEffects */ !env.config.effectsKeepTheirPlace
        ? HashMap.default2<Pinned<Vec<u32>>, Pinned<Rc<AliasingEffect, Gc<Ref<AliasingEffect>>>>, typeof OfVecU32>(OfVecU32)
        : null,
      instructionSignatureCache.moved(),
      /* signature */ new Vec<AliasingEffect>(),
      /* effects */ new Vec<AliasingEffect>(),
      /* catchHandlers */ HashMap.default2_2(OfBlockId),
      isFunctionExpression,
      hoistedContextDeclarations.moved(),
      nonMutatingSpreads.moved(),
      new HashMap<ValueKey, ValueId, typeof OfValueKey>(
        new Rows<ValueKey, ValueId>(Places.new(), new Vec<ValueKey>(), new Vec<u32>()),
        OfValueKey,
      ),
      /* functionValueIdCache */ HashMap.default2(OfVecU32),
      /* functionValues */ new Vec<u32 | null>(),
      /* functionSignatureCache */ HashMap.default2(OfFunctionId),
      /* aliasingConfigTempCache */ HashMap.default2_2(OfIdentifierIdAndU32),
      nextValueId,
      /* fallbackValueIds */ HashMap.default2(OfIdentifierId),
    ),
  );
  let iterationCount: i32 = 0;
  while (!queuedStates.isEmpty()) {
    iterationCount = (iterationCount + 1) | 0;
    if (iterationCount > 100)
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.new(
          ErrorCategory.Invariant,
          "[InferMutationAliasingEffects] Potential infinite loop: A value, temporary place, or effect was not cached properly",
          null,
        ),
      );
    const [keys, values] = func.body.blocks.asMutSlices<BasicBlock, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const blockId = keys[i];
      const block = values[i];
      const s = queuedStates.swapRemoveBlockId(blockId);
      if (s === null) continue;
      const isRevisitable = revisitable.contains(blockId);
      let state: Pinned<InferenceState>;
      if (isRevisitable) {
        const incomingStateState = pinned(s.clone());
        statesByBlock.insert_2<Pinned<InferenceState>>(blockId, s);
        state = incomingStateState;
      } else {
        state = s;
      }
      inferBlock(context, state, block, isRevisitable, func.instructions.all(), env);
      // Check for uninitialized identifier access (matches TS invariant:
      // "Expected value kind to be initialized")
      const uninitializedAccess = state.uninitializedAccess;
      if (uninitializedAccess !== null) {
        const [uninitializedId, usageLoc] = uninitializedAccess;
        const identInfo = uninitializedId < env.identifiers.length ? env.identifiers.room[uninitializedId] : null;
        const identifierName = identInfo !== null ? identInfo.name : null;
        const name = identifierName !== null ? asUtf8(identifierNameValue(identifierName)) : "";
        // Use usage_loc if available, otherwise fall back to identifier's own loc
        const errorLoc = usageLoc ?? (identInfo !== null ? identInfo.loc : null);
        // Match TS printPlace format: "<unknown> name$id:type"
        let x: string | null;
        if (identInfo !== null) {
          const ty = env.types.room[identInfo.type_];
          x = formatTypeForPrint(ty);
        } else {
          x = null;
        }
        const typeStr = x ?? "";
        const description = `<unknown> ${name}$${uninitializedId}${typeStr}`;
        const diag = pinned(
          CompilerDiagnostic.new(
            ErrorCategory.Invariant,
            "[InferMutationAliasingEffects] Expected value kind to be initialized",
            description,
          ).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc: errorLoc, message: "this is uninitialized" }),
        );
        throw new ThrownCompilerDiagnostic(diag);
      }
      // Queue successors
      const successors = pinned(eachTerminalSuccessor(block.terminal));
      const last = successors.length > 0 ? successors.pop() : null;
      for (const nextBlockId of successors.all()) {
        const state2: Cow<Pinned<InferenceState>, Pinned<InferenceState>> = { kind: CowKind.Borrowed, value: state } as Cow<
          Pinned<InferenceState>,
          Pinned<InferenceState>
        >;
        queue(queuedStates, statesByBlock, nextBlockId, state2);
      }
      if (last !== null) {
        const state2: Cow<Pinned<InferenceState>, Pinned<InferenceState>> = { kind: CowKind.Owned, value: state } as Cow<
          Pinned<InferenceState>,
          Pinned<InferenceState>
        >;
        queue(queuedStates, statesByBlock, last, state2);
      }
    }
  }
  if (!env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
}

function queue(
  queuedStates: Pinned<IdMap<BlockId, Pinned<InferenceState>, Records<InferenceState>>>,
  statesByBlock: Pinned<IdMap<BlockId, Pinned<InferenceState>, Records<InferenceState>>>,
  blockId: BlockId,
  state: Cow<Pinned<InferenceState>, Pinned<InferenceState>>,
): void {
  const queuedState = queuedStates.getMut(blockId);
  if (queuedState !== null) {
    queuedState.mergeFrom(cowDeref2(state));
    return;
  }
  const prev = statesByBlock.get(blockId);
  if (prev !== null) {
    const next = pinned(prev.clone());
    if (next.mergeFrom(cowDeref2(state))) {
      queuedStates.insert_2<Pinned<InferenceState>>(blockId, next);
      return;
    }
    return;
  }
  const inferenceState: Pinned<InferenceState> = state.kind === CowKind.Borrowed ? state.value.clone() : state.value;
  queuedStates.insert_2<Pinned<InferenceState>>(blockId, inferenceState);
}

/**
 * Blocks that the fixpoint loop can queue again after it processed them.
 *
 * A block is queued only when one of its predecessors is processed, and each
 * sweep processes blocks in `func.body.blocks` order. So a block is queued
 * after its own turn only if it is the target of an edge from the same or a
 * later block, or if such a target reaches it. Every other block is processed
 * exactly once and `statesByBlock` never reads its incoming state back.
 */
function blocksReachableFromBackEdges(func: Pinned<HirFunction>): IdBitSet<BlockId> {
  const notLater = pinned(IdBitSet.new<BlockId>());
  const worklist = pinned(new Vec<u32>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    notLater.insert(blockId);
    for (const successor of eachTerminalSuccessor(block.terminal).all()) if (notLater.contains(successor)) worklist.push(successor);
  }
  const reachable = pinned(IdBitSet.new<BlockId>());
  while (worklist.length > 0) {
    const blockId = worklist.pop();
    if (!reachable.insert(blockId)) continue;
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      blockId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    );
    if (block !== null) worklist.add(eachTerminalSuccessor(block.terminal).all());
  }
  return reachable.moved();
}

/**
 * Unique allocation-site identifier, replacing TS's object-identity on InstructionValue.
 *
 * IDs are dense and pass-local (allocated via `Context.nextValueId`) so
 * `InferenceState.values` can be a `ChunkedVec`.
 */
export type ValueId = u32;

class AbstractValue implements Value {
  constructor(
    readonly kind: ValueKind,
    readonly reason: u16,
  ) {}
}

function hashsetOf(r: ValueReason): u16 {
  return (1 << r) & 65535;
}

/** An `Option<AbstractValue>` in a number. Zero is `null`. */
export type PackedValue = u32;

function newPackedValue(value: AbstractValue): PackedValue {
  "use inline";
  const packed = (1 | (value.kind << 1) | (value.reason << 16)) >>> 0;
  return packed;
}

function packedValueGet(self: PackedValue): AbstractValue | null {
  "use inline";
  if (self === 0) return null;
  return new AbstractValue(GET_KINDS_AT_HAND[(self >>> 1) & 7], (self >>> 16) & 0xfff & 65535);
}

/**
 * The points-to set of an identifier. Two that are equal are the same set; two that are not can be.
 *
 * Typical cardinality is 1, and such a set is its `ValueId`. A larger one is a place in `ValueSets`.
 */
export type ValueSet = u32;

const VALUE_SET_EMPTY: ValueSet = 0;

function valueSetSingleton(v: ValueId): ValueSet {
  "use inline";
  return ((v << 1) | 1) >>> 0;
}

function valueSetIsEmpty(self: ValueSet): boolean {
  return self === 0;
}

function valueSetAsSingleton(self: ValueSet): ValueId | null {
  "use inline";
  return (self & 1) === 1 ? self >>> 1 : null;
}

/**
 * The sets of more than one value, of all the states of a pass.
 *
 * Each is a value added to a smaller set: the set of a phi at the end of n branches, or of the
 * binding of a handler after n calls, grows n times, and each time takes the room of one value.
 */
class ValueSets implements Value {
  constructor(readonly added: Inline<Pinned<Vec<[ValueId, ValueSet]>>>) {}

  static default(): Pinned<ValueSets> {
    return ValueSets.default2();
  }

  static default2(): ValueSets {
    return new ValueSets(new Vec<[u32, u32]>());
  }

  /** `set`, which is not empty, and a value that is not in it. */
  with(this: Pinned<ValueSets>, set: ValueSet, value: ValueId): ValueSet {
    "use inline";
    this.added.push([value, set]);
    return (this.added.length << 1) >>> 0;
  }

  /** The value that was added last, and the set that it was added to. */
  split(this: Pinned<ValueSets>, set: ValueSet): [ValueId, ValueSet] | null {
    "use inline";
    if (valueSetIsEmpty(set)) return null;
    const value = valueSetAsSingleton(set);
    return value !== null ? [value, VALUE_SET_EMPTY] : this.added.room[(set >>> 1) - 1];
  }

  oldestFirst(this: Pinned<ValueSets>, set: ValueSet): Vec<ValueId> {
    let rest: ValueSet = set;
    const next = (): ValueId | null => {
      const split = this.split(rest);
      if (split === null) return null;
      const [value, smaller] = split;
      rest = smaller;
      return value;
    };
    const values = pinned(new Vec<u32>(64));
    for (let item = next(); item !== null; item = next()) values.push(item);
    reversePart(values.room, 0, values.length);
    return values.moved();
  }

  /** `mine`, then what only `theirs` has, in its order. It is `mine` itself if there is no such value. */
  union(this: Pinned<ValueSets>, mine: ValueSet, theirs: ValueSet): ValueSet {
    if (valueSetIsEmpty(mine) || mine === theirs) return theirs;
    const members = pinned(new Vec<u32>(64));
    let rest: ValueSet = mine;
    for (;;) {
      const split = this.split(rest);
      if (split === null) break;
      const [value, smaller] = split;
      // What is merged is most often an earlier state of the same set.
      if (rest === theirs) return mine;
      members.push(value);
      rest = smaller;
    }
    let rest2: ValueSet = theirs;
    for (;;) {
      const split = this.split(rest2);
      if (split === null) break;
      const smaller = split[1];
      // Or a later one.
      if (smaller === mine) return theirs;
      rest2 = smaller;
    }
    const theirs2 = pinned(this.oldestFirst(theirs));
    let all: ValueSet = mine;
    if (members.length <= FEW || theirs2.length <= 1) {
      for (const value of theirs2.all()) if (!members.all().includes(value)) all = this.with(all, value);
    } else {
      const membersAll = members.all();
      const set = pinned(HashSet.default2<ValueId, typeof OfValueId>(OfValueId));
      for (const value of membersAll) set.insert(value);
      for (const value of theirs2.all()) {
        if (!set.has(value)) all = this.with(all, value);
      }
    }
    return all;
  }
}

const FEW: usize = 16;

const CHUNK: usize = 64;

const CHUNKS: usize = 16;

function newChunkedVec<T>(): Vec<
  Pinned<Rc<Lasting<Pinned<Rc<Lasting<T[]>, Lasting<T[]>>>[]>, Lasting<Pinned<Rc<Lasting<T[]>, Lasting<T[]>>>[]>>>
> {
  "use inline";
  return new Vec<Pinned<Rc<Lasting<Pinned<Rc<Lasting<T[]>, Lasting<T[]>>>[]>, Lasting<Pinned<Rc<Lasting<T[]>, Lasting<T[]>>>[]>>>>(64);
}

function chunkedVecGrow(
  self: Pinned<
    Vec<Pinned<Rc<Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>, Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>>>>
  >,
  chunksOfChunks: usize,
): void {
  "use cold";
  const empty = Rc.of<Lasting<u32[]>, Lasting<u32[]>>(filled(64, atomicU32Default()));
  const all = pinned(new Vec<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>>());
  all.reserve(16);
  for (let i = 0; i < 16; i++) all.push(Rc.another(empty.it));
  const empty2 = Rc.of<Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>, Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>>(
    all.all(),
  );
  self.resizeWith(chunksOfChunks, () => Rc.another(empty2.it));
}

/** The default where nothing was written. */
function chunkedVecGet(
  self: Pinned<
    Vec<Pinned<Rc<Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>, Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>>>>
  >,
  i: usize,
): u32 {
  "use inline";
  const at = Math.trunc(i / (CHUNK * CHUNKS));
  if (at < self.length) {
    const chunks = self.room[at];
    return chunks.it.value[Math.trunc(i / CHUNK) % CHUNKS].it.value[i % CHUNK];
  }
  return atomicU32Default();
}

function chunkedVecSet(
  chunkedVec: Pinned<
    Vec<Pinned<Rc<Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>, Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>>>>
  >,
  i: usize,
  value: u32,
  clone: (self: Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>) => Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>,
): void {
  "use inline";
  if (Math.trunc(i / (CHUNK * CHUNKS)) >= chunkedVec.length) chunkedVecGrow(chunkedVec, Math.trunc(i / (CHUNK * CHUNKS)) + 1);
  const chunks = Rc.makeMut(chunkedVec.room[Math.trunc(i / (CHUNK * CHUNKS))], clone);
  Rc.makeMut(chunks[Math.trunc(i / CHUNK) % CHUNKS], packedValues64Clone)[i % CHUNK] = value;
}

/** Puts `merged(mine, theirs)` at each index where it is something, and copies no chunk for less. Whether it was. */
function chunkedVecMergeFrom(
  chunkedVec: Pinned<
    Vec<Pinned<Rc<Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>, Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>>>>
  >,
  other: Pinned<
    Vec<Pinned<Rc<Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>, Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>>>>
  >,
  merged: (a: u32, b: u32) => u32 | null,
  clone: (self: Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>) => Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>,
): boolean {
  if (other.length > chunkedVec.length) chunkedVecGrow(chunkedVec, other.length);
  let changed: boolean = false;
  const all: Lasting<
    Pinned<Rc<Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>, Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>>>[]
  > = chunkedVec.all();
  const rcs: Lasting<
    Pinned<Rc<Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>, Lasting<Pinned<Rc<Lasting<u32[]>, Lasting<u32[]>>>[]>>>[]
  > = other.all();
  const count = Math.min(all.length, rcs.length);
  for (let i = 0; i < count; i++) {
    const mine = all[i];
    const theirs = rcs[i];
    if (mine.it === theirs.it) continue;
    const theirsRcs = theirs.it.value;
    for (let chunk = 0; chunk < 16; chunk++) {
      const theirs = theirsRcs[chunk];
      if (mine.it.value[chunk].it === theirs.it) continue;
      const before = mine.it.value[chunk].it.value;
      let all: Lasting<u32[]> | null = null;
      for (let start = 0; start < CHUNK; start += STRETCH) {
        const to = start + STRETCH;
        const [from, to2]: [usize, usize] = [start, to];
        const pair: [usize, usize] = [start, to];
        const theirsAll = theirs.it.value;
        const [pairFrom, pairTo] = pair;
        const count = Math.min(to2 - from, pairTo - pairFrom);
        let sum: u32 = 0;
        for (let i2 = 0; i2 < count; i2++) {
          sum = (sum | (packedValueBits(before[from + i2]) ^ packedValueBits(theirsAll[pairFrom + i2]))) >>> 0;
        }
        if (sum === 0) continue;
        for (let at = start; at < to; at++) {
          const merged2 = merged(before[at], theirs.it.value[at]);
          if (merged2 !== null) {
            if (all === null) all = before.slice();
            all[at] = merged2;
          }
        }
      }
      if (all !== null) {
        const copied64U322 = copied64U32(all);
        const chunk2 = Rc.makeMut(mine, clone)[chunk];
        const chunk3 = chunk2.it.isCloned ? null : chunk2.it.value;
        if (chunk3 !== null) copyOver(chunk3, 0, copied64U322);
        else chunk2.become(Rc.of<Lasting<u32[]>, Lasting<u32[]>>(copied64U322.slice()));
        changed = true;
      }
    }
  }
  return changed;
}

const STRETCH: usize = 8;

/** The abstract state tracked during inference. */
class InferenceState implements Value {
  constructor(
    /** Kind of each allocation site, indexed by `ValueId.0`. `null` = unset. */
    readonly values: Inline<
      Pinned<
        Vec<
          Pinned<
            Rc<
              Lasting<Pinned<Rc<Lasting<PackedValue[]>, Lasting<PackedValue[]>>>[]>,
              Lasting<Pinned<Rc<Lasting<PackedValue[]>, Lasting<PackedValue[]>>>[]>
            >
          >
        >
      >
    >,
    /** Points-to set per identifier, indexed by `IdentifierId.0`. */
    readonly variables: Inline<
      Pinned<
        Vec<
          Pinned<
            Rc<
              Lasting<Pinned<Rc<Lasting<ValueSet[]>, Lasting<ValueSet[]>>>[]>,
              Lasting<Pinned<Rc<Lasting<ValueSet[]>, Lasting<ValueSet[]>>>[]>
            >
          >
        >
      >
    >,
    public sets: Pinned<Rc<Pinned<ValueSets>, Pinned<ValueSets>>>,
    public uninitializedAccess: [IdentifierId, SourceLocation | null] | null,
  ) {}

  moved(): InferenceState {
    return new InferenceState(this.values.moved(), this.variables.moved(), this.sets, this.uninitializedAccess);
  }

  become(this: Pinned<InferenceState>, other: InferenceState): void {
    this.values.become(other.values);
    this.variables.become(other.variables);
    this.sets = other.sets;
    this.uninitializedAccess = other.uninitializedAccess;
  }

  swapWith(this: Pinned<InferenceState>, other: Pinned<InferenceState>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<InferenceState>): InferenceState {
    return new InferenceState(
      vecOf<
        Pinned<
          Rc<
            Lasting<Pinned<Rc<Lasting<PackedValue[]>, Lasting<PackedValue[]>>>[]>,
            Lasting<Pinned<Rc<Lasting<PackedValue[]>, Lasting<PackedValue[]>>>[]>
          >
        >
      >(this.values.all().map(x => Rc.another(x.it))),
      vecOf<
        Pinned<
          Rc<
            Lasting<Pinned<Rc<Lasting<ValueSet[]>, Lasting<ValueSet[]>>>[]>,
            Lasting<Pinned<Rc<Lasting<ValueSet[]>, Lasting<ValueSet[]>>>[]>
          >
        >
      >(this.variables.all().map(x => Rc.another(x.it))),
      Rc.another(this.sets.it),
      this.uninitializedAccess,
    );
  }

  static empty(): InferenceState {
    "use inline";
    return new InferenceState(
      /* values */ newChunkedVec<PackedValue>(),
      /* variables */ newChunkedVec<ValueSet>(),
      Rc.default(ValueSets.default),
      /* uninitializedAccess */ null,
    );
  }

  value(this: Pinned<InferenceState>, id: ValueId): AbstractValue | null {
    "use inline";
    return packedValueGet(chunkedVecGet(this.values, id));
  }

  setOf(this: Pinned<InferenceState>, placeId: IdentifierId): ValueSet {
    "use inline";
    return chunkedVecGet(this.variables, placeId);
  }

  union(this: Pinned<InferenceState>, mine: ValueSet, theirs: ValueSet): ValueSet {
    "use inline";
    if (valueSetIsEmpty(theirs) || mine === theirs) return mine;
    if (valueSetIsEmpty(mine)) return theirs;
    return this.sets.it.value.union(mine, theirs);
  }

  /** Check the kind of a place, recording the usage location for error reporting. */
  kindWithLoc(this: Pinned<InferenceState>, placeId: IdentifierId, usageLoc: SourceLocation | null): AbstractValue {
    const valueId = valueSetAsSingleton(this.setOf(placeId));
    if (valueId !== null) {
      const value = this.value(valueId);
      if (value !== null) return value;
    }
    return this.kindOfAnySet(placeId, usageLoc);
  }

  kindOfAnySet(this: Pinned<InferenceState>, placeId: IdentifierId, usageLoc: SourceLocation | null): AbstractValue {
    "use noinline";
    const unknown_ = new AbstractValue(ValueKind.Mutable, hashsetOf(ValueReason.Other));
    const values = this.setOf(placeId);
    const valueId = valueSetAsSingleton(values);
    if (valueId !== null) return this.value(valueId) ?? unknown_;
    if (valueSetIsEmpty(values)) {
      if (this.uninitializedAccess === null) this.uninitializedAccess = [placeId, usageLoc];
      return unknown_;
    }
    let mergedKind: AbstractValue | null = null;
    let rest: ValueSet = values;
    const next = (): ValueId | null => {
      const split = this.sets.it.value.split(rest);
      if (split === null) return null;
      const [value, smaller] = split;
      rest = smaller;
      return value;
    };
    for (let valueId = next(); valueId !== null; valueId = next()) {
      const k = this.value(valueId);
      if (k === null) continue;
      mergedKind = mergedKind !== null ? mergeAbstractValues(mergedKind, k) : k;
    }
    return mergedKind ?? unknown_;
  }

  initialize(this: Pinned<InferenceState>, valueId: ValueId, kind: AbstractValue): void {
    chunkedVecSet(this.values, valueId, newPackedValue(kind), rcPackedValues64s16Clone);
  }

  define(this: Pinned<InferenceState>, placeId: IdentifierId, valueId: ValueId): void {
    chunkedVecSet(this.variables, placeId, valueSetSingleton(valueId), rcValueSets64s16Clone);
  }

  assign(this: Pinned<InferenceState>, into: IdentifierId, from: IdentifierId, context: Pinned<Context>): void {
    let values: ValueSet = this.setOf(from);
    if (valueSetIsEmpty(values)) {
      const fallback = context.fallbackValueId(from);
      if (this.value(fallback) === null) this.initialize(fallback, new AbstractValue(ValueKind.Mutable, hashsetOf(ValueReason.Other)));
      values = valueSetSingleton(fallback);
    }
    chunkedVecSet(this.variables, into, values, rcValueSets64s16Clone);
  }

  /** No-op if either is undefined. */
  appendAlias(this: Pinned<InferenceState>, place: IdentifierId, value: IdentifierId): void {
    const values = this.setOf(place);
    if (valueSetIsEmpty(values)) return;
    const all = this.union(values, this.setOf(value));
    if (all !== values) chunkedVecSet(this.variables, place, all, rcValueSets64s16Clone);
  }

  isDefined(this: Pinned<InferenceState>, placeId: IdentifierId): boolean {
    "use inline";
    return !valueSetIsEmpty(this.setOf(placeId));
  }

  /** In the order in which they came into the set. */
  valuesFor(this: Pinned<InferenceState>, placeId: IdentifierId): Vec<ValueId> {
    const values = this.setOf(placeId);
    const valueId = valueSetAsSingleton(values);
    if (valueId !== null) {
      const vec = pinned(new Vec<u32>(64));
      vec.push(valueId);
      return vec.moved();
    }
    return this.sets.it.value.oldestFirst(values);
  }

  kind(this: Pinned<InferenceState>, placeId: IdentifierId): AbstractValue {
    return this.kindWithLoc(placeId, null);
  }

  freeze(this: Pinned<InferenceState>, placeId: IdentifierId, reason: ValueReason): boolean {
    if (!this.isDefined(placeId)) return false;
    switch (this.kind(placeId).kind) {
      case ValueKind.Context:
      case ValueKind.Mutable:
      case ValueKind.MaybeFrozen:
        for (const vid of this.valuesFor(placeId).all()) this.freezeValue(vid, reason);
        return true;
      default:
        return false;
    }
  }

  freezeValue(this: Pinned<InferenceState>, valueId: ValueId, reason: ValueReason): void {
    "use inline";
    this.initialize(valueId, new AbstractValue(ValueKind.Frozen, hashsetOf(reason)));
  }

  mutateWithLoc(
    this: Pinned<InferenceState>,
    variant: MutateVariant,
    placeId: IdentifierId,
    env: Pinned<Environment>,
    usageLoc: SourceLocation | null,
  ): MutationResult {
    const ty = env.types.room[env.identifiers.room[placeId].type_];
    if (isRefOrRefValue(ty)) return MutationResult.MutateRef;
    const kind = this.kindWithLoc(placeId, usageLoc).kind;
    if (variant === MutateVariant.MutateConditionally || variant === MutateVariant.MutateTransitiveConditionally) {
      if (kind === ValueKind.Mutable || kind === ValueKind.Context) return MutationResult.Mutate;
      return MutationResult.None;
    }
    return MUTATE_WITH_LOC_TABLE[kind];
  }

  /** Merge `other` into `self` in place. Returns `true` if `self` changed. */
  mergeFrom(this: Pinned<InferenceState>, other: Pinned<InferenceState>): boolean {
    const valuesChanged = chunkedVecMergeFrom(
      this.values,
      other.values,
      (value, ov) => {
        if (value === ov) return null;
        const this_ = packedValueGet(value);
        let merged: PackedValue;
        if (this_ !== null) {
          const abstractValue = packedValueGet(ov);
          if (abstractValue === null) return null;
          merged = newPackedValue(mergeAbstractValues(this_, abstractValue));
        } else {
          merged = ov;
        }
        return value !== merged ? merged : null;
      },
      rcPackedValues64s16Clone,
    );
    const sets = this.sets;
    const variablesChanged = chunkedVecMergeFrom(
      this.variables,
      other.variables,
      (mine, theirs) => {
        if (valueSetIsEmpty(theirs) || mine === theirs) return null;
        if (valueSetIsEmpty(mine)) return theirs;
        const all = sets.it.value.union(mine, theirs);
        return all !== mine ? all : null;
      },
      rcValueSets64s16Clone,
    );
    return either(valuesChanged, variablesChanged);
  }

  inferPhi(
    this: Pinned<InferenceState>,
    phiPlaceId: IdentifierId,
    phiOperands: Pinned<IdMap<BlockId, Pinned<Place>, Records<Place>>>,
  ): void {
    let values: ValueSet = VALUE_SET_EMPTY;
    for (const item of phiOperands.entriesValues<Pinned<Place>, Records<Place>, Place>()) {
      // If not found, it's a backedge that will be handled later by merge
      values = this.union(values, this.setOf(item.identifier));
    }
    if (!valueSetIsEmpty(values)) chunkedVecSet(this.variables, phiPlaceId, values, rcValueSets64s16Clone);
  }
}

const enum MutateVariant {
  Mutate,
  MutateConditionally,
  MutateTransitive,
  MutateTransitiveConditionally,
}

/** What a value is to an effect that lets data flow from it or into it. `null`: nothing to track. */
const enum DataFlowType {
  Context,
  Mutable,
  Frozen,
}

function dataFlowTypeOfDestination(kind: ValueKind): DataFlowType | null {
  "use inline";
  if (kind === ValueKind.Context) return DataFlowType.Context;
  if (kind === ValueKind.Mutable || kind === ValueKind.MaybeFrozen) return DataFlowType.Mutable;
  return null;
}

function dataFlowTypeOfSource(kind: ValueKind): DataFlowType | null {
  "use inline";
  switch (kind) {
    case ValueKind.Context:
      return DataFlowType.Context;
    case ValueKind.Global:
    case ValueKind.Primitive:
      return null;
    case ValueKind.MaybeFrozen:
    case ValueKind.Frozen:
      return DataFlowType.Frozen;
    default:
      return DataFlowType.Mutable;
  }
}

const enum MutationResult {
  None,
  Mutate,
  MutateFrozen,
  MutateGlobal,
  MutateRef,
}

class Context implements Value {
  constructor(
    /** `null`: `EnvironmentConfig.effectsKeepTheirPlace` */
    public internedEffects: Pinned<HashMap<Pinned<Vec<u32>>, Pinned<Rc<AliasingEffect, Gc<Ref<AliasingEffect>>>>, typeof OfVecU32>> | null,
    /** By index into `HirFunction.instructions`, for the blocks that can be visited again. */
    readonly instructionSignatureCache: Inline<Pinned<Vec<Pinned<Vec<AliasingEffect>> | null>>>,
    /** The signature of the instruction at hand, in a block that is visited once. */
    readonly signature: Inline<Pinned<Vec<AliasingEffect>>>,
    /** The effects of the instruction at hand. */
    readonly effects: Inline<Pinned<Vec<AliasingEffect>>>,
    readonly catchHandlers: Inline<Pinned<HashMap<BlockId, Pinned<Place>, typeof OfBlockId, Records<Place>>>>,
    readonly isFunctionExpression: boolean,
    readonly hoistedContextDeclarations: Inline<Pinned<HashMap<DeclarationId, Pinned<Place> | null, typeof OfDeclarationId>>>,
    readonly nonMutatingSpreads: Inline<Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>>,
    /**
     * Cache of ValueIds keyed by effect, ensuring stable allocation-site identity
     * across fixpoint iterations. Mirrors TS `effectInstructionValueCache`.
     */
    readonly effectValueIdCache: Inline<Pinned<HashMap<ValueKey, ValueId, typeof OfValueKey>>>,
    /** The same for `CreateFunction`, whose key has no fixed size. */
    readonly functionValueIdCache: Inline<Pinned<HashMap<Pinned<Vec<u32>>, ValueId, typeof OfVecU32>>>,
    /**
     * Maps ValueId to FunctionId for function expressions, so we can look up
     * locally-declared functions when processing Apply effects.
     */
    readonly functionValues: Inline<Pinned<Vec<FunctionId | null>>>,
    /** Cache of function expression signatures, keyed by FunctionId */
    readonly functionSignatureCache: Inline<
      Pinned<HashMap<FunctionId, Pinned<Rc<AliasingSignature, Gc<Ref<AliasingSignature>>>>, typeof OfFunctionId>>
    >,
    /**
     * Cache of temporary places created for aliasing signature config temporaries.
     * Keyed by (lvalue_identifier_id, index into config.temporaries) to ensure
     * stable allocation across fixpoint iterations.
     */
    readonly aliasingConfigTempCache: Inline<
      Pinned<HashMap<[IdentifierId, u32], Pinned<Place>, typeof OfIdentifierIdAndU32, Records<Place>>>
    >,
    /** Pass-local ValueId allocator. */
    public nextValueId: u32,
    /**
     * Stable per-identifier fallback ValueIds for the read-before-define path
     * (`assign()` from an undefined source).
     */
    readonly fallbackValueIds: Inline<Pinned<HashMap<IdentifierId, ValueId, typeof OfIdentifierId>>>,
  ) {}

  /** `null`: the effect itself. */
  internedEffect(this: Pinned<Context>, effect: AliasingEffect): Pinned<Rc<AliasingEffect, Gc<Ref<AliasingEffect>>>> | null {
    "use inline";
    const internedEffects = this.internedEffects;
    if (internedEffects === null) return null;
    return intern(internedEffects, effect);
  }

  internEffect(this: Pinned<Context>, effect: AliasingEffect): AliasingEffect {
    "use inline";
    const interned = this.internedEffect(effect);
    if (interned !== null) return cloneAliasingEffect(interned.it.value.value);
    return effect;
  }

  functionOf(this: Pinned<Context>, valueId: ValueId): FunctionId | null {
    return inferMutationAliasingEffectsFunctionOf(this.functionValues.all(), valueId);
  }

  newValueId(this: Pinned<Context>): ValueId {
    "use inline";
    const id = this.nextValueId;
    this.nextValueId = (this.nextValueId + 1) >>> 0;
    return id;
  }

  fallbackValueId(this: Pinned<Context>, id: IdentifierId): ValueId {
    const finish = this.fallbackValueIds.lookUp(id);
    if (finish !== undefined) {
      const v = finish;
      return v;
    }
    const v = this.newValueId();
    this.fallbackValueIds.insert(id, v);
    return v;
  }

  /** Get or create a stable ValueId for a given effect, ensuring fixpoint convergence. */
  valueIdOfKey(this: Pinned<Context>, key: ValueKey): ValueId {
    return this.effectValueIdCache.getOrInsertWith(key, () => {
      const id = this.nextValueId;
      this.nextValueId = (this.nextValueId + 1) >>> 0;

      return id;
    });
  }

  /** `valueIdOfKey` for a `CreateFunction`. */
  valueIdOfFunction(this: Pinned<Context>, effect: AliasingEffect): ValueId {
    const ids = this.functionValueIdCache;
    return ids.getOrInsertWith(effectKey(effect), () => {
      const id = this.nextValueId;
      this.nextValueId = (this.nextValueId + 1) >>> 0;

      return id;
    });
  }
}

function intern(
  internedEffects: Pinned<HashMap<Pinned<Vec<u32>>, Pinned<Rc<AliasingEffect, Gc<Ref<AliasingEffect>>>>, typeof OfVecU32>>,
  effect: AliasingEffect,
): Pinned<Rc<AliasingEffect, Gc<Ref<AliasingEffect>>>> {
  "use noinline";
  const interned = internedEffects.getOrInsertWith(effectKey(effect), () =>
    Rc.of<AliasingEffect, Gc<Ref<AliasingEffect>>>(boxed(cloneAliasingEffect(effect))),
  );
  return Rc.another(interned.it);
}

function valueKeyHash_992(self: ValueKey, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case ValueKeyKind.Create: {
      const { into: self0, what: self1, reason: self2 } = self;
      u32Hash(self0, state);
      state.writeU8(self1);
      state.writeU8(self2);
      return;
    }
    case ValueKeyKind.CreateFrom: {
      const { from: self0, into: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case ValueKeyKind.AssignFrozen: {
      const { from: self0, into: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case ValueKeyKind.AssignCopied: {
      const { from: self0, into: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
  }
}

/** An effect that makes a value, with all that `effectKey` has of it. */
const enum ValueKeyKind {
  Create,
  CreateFrom,
  /** `Assign` of a frozen value. */
  AssignFrozen,
  /** `Assign` of a global or a primitive. */
  AssignCopied,
}
type ValueKey =
  | { readonly kind: ValueKeyKind.Create; readonly into: IdentifierId; readonly what: u8; readonly reason: u8 }
  | { readonly kind: ValueKeyKind.CreateFrom; readonly from: IdentifierId; readonly into: IdentifierId }
  | { readonly kind: ValueKeyKind.AssignFrozen; readonly from: IdentifierId; readonly into: IdentifierId }
  | { readonly kind: ValueKeyKind.AssignCopied; readonly from: IdentifierId; readonly into: IdentifierId };

function inferMutationAliasingEffectsFunctionOf(functionValues: Lasting<(FunctionId | null)[]>, valueId: ValueId): FunctionId | null {
  return valueId < functionValues.length ? functionValues[valueId] : null;
}

function effectKey(effect: AliasingEffect): Vec<u32> {
  const key = pinned(new Vec<u32>(64));
  switch (effect.kind) {
    case AliasingEffectKind.Apply: {
      const apply = effect.value;
      key.pushAll(
        0,
        apply.it.value.receiver.identifier,
        apply.it.value.function_.identifier,
        bitOf(apply.it.value.mutatesFunction),
        apply.it.value.into.identifier,
      );
      for (const a of apply.it.value.args.all()) {
        switch (a.kind) {
          case PlaceOrSpreadOrHoleKind.Hole:
            key.push(0);
            break;
          case PlaceOrSpreadOrHoleKind.Place:
            key.pushAll(1, a.value.identifier);
            break;
          case PlaceOrSpreadOrHoleKind.Spread:
            key.pushAll(2, a.value.place.identifier);
            break;
        }
      }
      break;
    }
    case AliasingEffectKind.CreateFrom: {
      const { from, into } = effect;
      key.pushAll(1, from.identifier, into.identifier);
      break;
    }
    case AliasingEffectKind.ImmutableCapture: {
      const { from, into } = effect;
      key.pushAll(2, from.identifier, into.identifier);
      break;
    }
    case AliasingEffectKind.Assign: {
      const { from, into } = effect;
      key.pushAll(3, from.identifier, into.identifier);
      break;
    }
    case AliasingEffectKind.Alias: {
      const { from, into } = effect;
      key.pushAll(4, from.identifier, into.identifier);
      break;
    }
    case AliasingEffectKind.Capture: {
      const { from, into } = effect;
      key.pushAll(5, from.identifier, into.identifier);
      break;
    }
    case AliasingEffectKind.MaybeAlias: {
      const { from, into } = effect;
      key.pushAll(6, from.identifier, into.identifier);
      break;
    }
    case AliasingEffectKind.Create: {
      const { into, value, reason } = effect;
      key.pushAll(7, into.identifier, value, reason);
      break;
    }
    case AliasingEffectKind.Freeze: {
      const { value, reason } = effect;
      key.pushAll(8, value.identifier, reason);
      break;
    }
    case AliasingEffectKind.Impure:
      key.pushAll(9, effect.place.identifier);
      break;
    case AliasingEffectKind.Render:
      key.pushAll(10, effect.place.identifier);
      break;
    case AliasingEffectKind.MutateFrozen: {
      const { place, error } = effect;
      key.pushAll(11, place.identifier);
      pushError(key, error.it.value);
      break;
    }
    case AliasingEffectKind.MutateGlobal: {
      const { place, error } = effect;
      key.pushAll(12, place.identifier);
      pushError(key, error.it.value);
      break;
    }
    case AliasingEffectKind.Mutate:
      key.pushAll(13, effect.value.identifier);
      break;
    case AliasingEffectKind.MutateConditionally:
      key.pushAll(14, effect.value.identifier);
      break;
    case AliasingEffectKind.MutateTransitive:
      key.pushAll(15, effect.value.identifier);
      break;
    case AliasingEffectKind.MutateTransitiveConditionally:
      key.pushAll(16, effect.value.identifier);
      break;
    case AliasingEffectKind.CreateFunction: {
      const { into, functionId, captures } = effect;
      key.pushAll(17, into.identifier, functionId);
      for (const capture of captures.all()) key.push(capture.identifier);
      break;
    }
  }
  return key.moved();
}

function pushBytes(key: Pinned<Vec<u32>>, bytes: Bytes): void {
  key.push(bytes.length >>> 0);
  const count = Math.trunc((bytes.length + 4 - 1) / 4);
  for (let i = 0; i < count; i++) {
    const word = cut(bytes, i * 4, Math.min(i * 4 + 4, bytes.length));
    const padded = zeros(4);
    padded.set(word);
    key.push(load32(padded, 0));
  }
}

function pushError(key: Pinned<Vec<u32>>, error: Pinned<CompilerDiagnostic>): void {
  key.push(error.severity());
  const loc = error.primaryLocation();
  const parts: [u32 | null, u32 | null] = loc !== null ? [loc.start, loc.end] : [null, null];
  for (const position of [parts[0], parts[1]] as const) key.pushAll(bitOf(position !== null), position ?? 0);
  pushBytes(key, bytesNear(error.reason));
  pushBytes(key, bytesNear(error.description ?? ""));
}

function mergeAbstractValues(a: AbstractValue, b: AbstractValue): AbstractValue {
  "use inline";
  return new AbstractValue(mergeValueKinds(a.kind, b.kind), (a.reason | b.reason) & 65535);
}

function mergeValueKinds(a: ValueKind, b: ValueKind): ValueKind {
  if (a === b) return a;
  if (a === ValueKind.MaybeFrozen || b === ValueKind.MaybeFrozen) return ValueKind.MaybeFrozen;
  if ((a as ValueKind) === ValueKind.Mutable || (b as ValueKind) === ValueKind.Mutable) {
    if ((a as ValueKind) === ValueKind.Frozen || (b as ValueKind) === ValueKind.Frozen) return ValueKind.MaybeFrozen;
    if ((a as ValueKind) === ValueKind.Context || (b as ValueKind) === ValueKind.Context) return ValueKind.Context;
    return ValueKind.Mutable;
  }
  if ((a as ValueKind) === ValueKind.Context || (b as ValueKind) === ValueKind.Context) {
    if ((a as ValueKind) === ValueKind.Frozen || (b as ValueKind) === ValueKind.Frozen) return ValueKind.MaybeFrozen;
    return ValueKind.Context;
  }
  if ((a as ValueKind) === ValueKind.Frozen || (b as ValueKind) === ValueKind.Frozen) return ValueKind.Frozen;
  if ((a as ValueKind) === ValueKind.Global || (b as ValueKind) === ValueKind.Global) return ValueKind.Global;
  return ValueKind.Primitive;
}

function findHoistedContextDeclarations(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
): HashMap<DeclarationId, Pinned<Place> | null, typeof OfDeclarationId> {
  const hoisted = pinned(HashMap.default2<DeclarationId, Pinned<Place> | null, typeof OfDeclarationId>(OfDeclarationId));
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.DeclareContext) {
        const lvalue = x.lvalue;
        const kind = lvalue.kind;
        if (
          kind === InstructionKind.HoistedConst ||
          (kind as InstructionKind) === InstructionKind.HoistedFunction ||
          (kind as InstructionKind) === InstructionKind.HoistedLet
        ) {
          const declId = env.identifiers.room[lvalue.place.identifier].declarationId;
          hoisted.insert_2(declId, null);
        }
      } else if (hoisted.rows.keys.length !== 0) {
        const iterator = pinned(operands(instr.value, env.functions.all()));
        for (let operand = iterator.next(); operand !== null; operand = iterator.next()) visit(hoisted, operand, env);
      }
    }
    if (hoisted.rows.keys.length === 0) continue;
    const iterator = pinned(terminalOperands(block.terminal));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) visit(hoisted, operand, env);
  }
  return hoisted.moved();
}

function visit(
  hoisted: Pinned<HashMap<DeclarationId, Pinned<Place> | null, typeof OfDeclarationId>>,
  place: Pinned<Place>,
  env: Pinned<Environment>,
): void {
  const declId = env.identifiers.room[place.identifier].declarationId;
  const i = hoisted.find(declId);
  if (i !== null && hoisted.rows.values.room[i] === null) hoisted.rows.values.room[i] = pinned(place.clone());
}

function findNonMutatedDestructureSpreads(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
): HashSet<IdentifierId, typeof OfIdentifierId> {
  const knownFrozen = pinned(IdBitSet.new<IdentifierId>());
  if (func.fnType === ReactFunctionType.Component) {
    if (func.params.length > 0) {
      const param = func.params.room[0];
      if (param.kind === ParamPatternKind.Place) knownFrozen.insert(param.value.identifier);
    }
  } else {
    for (const param of func.params.all()) if (param.kind === ParamPatternKind.Place) knownFrozen.insert(param.value.identifier);
  }
  const candidateNonMutatingSpreads = pinned(HashMap.default2<IdentifierId, IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    if (candidateNonMutatingSpreads.rows.keys.length !== 0) {
      for (const phi of block.phis.all()) {
        const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
        const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
        const count = Math.min(keys.length, entriesValues.length);
        for (let i2 = 0; i2 < count; i2++) {
          const operand = entriesValues[i2];
          const spread = candidateNonMutatingSpreads.lookUp(operand.identifier);
          if (spread !== undefined) {
            candidateNonMutatingSpreads.delete(spread);
          }
        }
      }
    }
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const lvalueId = instr.lvalue.identifier;
      const x = instr.value;
      let callee: Pinned<Place>;
      switch (x.kind) {
        case InstructionValueKind.Destructure: {
          const lvalue = x.lvalue;
          if (!knownFrozen.contains(x.value.identifier)) continue;
          if (!(lvalue.kind === InstructionKind.Let || (lvalue.kind as InstructionKind) === InstructionKind.Const)) continue;
          const pattern = lvalue.pattern;
          if (pattern.kind === PatternKind.Object) {
            const objPat = pattern.value;
            for (const prop of objPat.properties.all()) {
              if (prop.kind === ObjectPropertyOrSpreadKind.Spread) {
                const s = prop.value;
                candidateNonMutatingSpreads.insert(s.place.identifier, s.place.identifier);
              }
            }
          } else {
            continue;
          }
          continue;
        }
        case InstructionValueKind.LoadLocal: {
          const place = x.place;
          const spread = candidateNonMutatingSpreads.lookUp(place.identifier);
          if (spread !== undefined) {
            candidateNonMutatingSpreads.insert(lvalueId, spread);
          }
          continue;
        }
        case InstructionValueKind.StoreLocal: {
          const { lvalue: sl, value: sv } = x;
          const spread = candidateNonMutatingSpreads.lookUp(sv.identifier);
          if (spread !== undefined) {
            candidateNonMutatingSpreads.insert(lvalueId, spread);
            candidateNonMutatingSpreads.insert(sl.place.identifier, spread);
          }
          continue;
        }
        case InstructionValueKind.JsxFragment:
        case InstructionValueKind.JsxExpression:
        case InstructionValueKind.PropertyLoad:
          continue;
        case InstructionValueKind.CallExpression:
          callee = x.callee;
          break;
        case InstructionValueKind.MethodCall:
          callee = x.property;
          break;
        default:
          if (candidateNonMutatingSpreads.rows.keys.length !== 0) {
            const iterator = pinned(operands(instr.value, env.functions.all()));
            for (;;) {
              const operand = iterator.next();
              if (operand === null) break;
              const spread = candidateNonMutatingSpreads.lookUp(operand.identifier);
              if (spread !== undefined) {
                candidateNonMutatingSpreads.delete(spread);
              }
            }
          }
          continue;
      }
      // Passing objects created with spread to jsx can't mutate them
      // Properties must be frozen since the original value was frozen
      const calleeTy = env.types.room[env.identifiers.room[callee.identifier].type_];
      let result: HookKind | null | undefined;
      try {
        result = getHookKindForType(env, calleeTy);
      } catch (e) {
        if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
        result = undefined;
      }
      if ((result !== undefined ? result : null) !== null) {
        if (!isRefOrRefValueForId(env, lvalueId)) knownFrozen.insert(lvalueId);
      } else if (candidateNonMutatingSpreads.rows.keys.length !== 0) {
        const iterator = pinned(operands(instr.value, env.functions.all()));
        for (;;) {
          const operand = iterator.next();
          if (operand === null) break;
          const spread = candidateNonMutatingSpreads.lookUp(operand.identifier);
          if (spread !== undefined) {
            candidateNonMutatingSpreads.delete(spread);
          }
        }
      }
    }
  }
  const nonMutating = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
  const iterator = pinned(candidateNonMutatingSpreads.iter<u32, u32>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const key = next[0];
    if (key === next[1]) nonMutating.insert(key);
  }
  return nonMutating.moved();
}

function inferParam(param: ParamPattern, state: Pinned<InferenceState>, paramKind: AbstractValue, nextValueId: Ref<u32>): void {
  const place = paramPatternPlace(param);
  const valueId = nextValueId.value;
  nextValueId.value = (nextValueId.value + 1) >>> 0;
  state.initialize(valueId, paramKind);
  state.define(place.identifier, valueId);
}

function inferBlock(
  context: Pinned<Context>,
  state: Pinned<InferenceState>,
  block: Pinned<BasicBlock>,
  isRevisitable: boolean,
  instructions: Lasting<Pinned<Instruction>[]>,
  env: Pinned<Environment>,
): void {
  // Process phis
  for (const phi of block.phis.all()) state.inferPhi(phi.place.identifier, phi.operands);
  // Process instructions
  const signature = pinned(context.signature.taken());
  const effects = pinned(context.effects.taken());
  for (const instrId of block.instructions.all()) {
    const instr = instructions[instrId];
    if (isRevisitable) {
      const contextCached = context.instructionSignatureCache.room[instrId];
      context.instructionSignatureCache.room[instrId] = null;
      let cached: Pinned<Vec<AliasingEffect>>;
      if (contextCached !== null) {
        cached = contextCached;
      } else {
        const computed = pinned(new Vec<AliasingEffect>());
        computeSignatureForInstruction(context, env, instr, computed);
        cached = computed;
      }
      applySignature(context, state, cached.all(), instr, env, effects);
      context.instructionSignatureCache.room[instrId] = cached;
    } else {
      signature.length = 0;
      computeSignatureForInstruction(context, env, instr, signature);
      applySignature(context, state, signature.all(), instr, env, effects);
    }
    const aliasingEffects: Pinned<Vec<AliasingEffect>> | null =
      effects.length === 0 ? null : vecOf<AliasingEffect>(effects.drainFrom(0).slice());
    instructions[instrId].effects = aliasingEffects;
  }
  context.signature.become(signature);
  context.effects.become(effects);
  // Process terminal
  const terminal = block.terminal;
  switch (terminal.kind) {
    case TerminalKind.Try:
      if (terminal.handlerBinding !== null) {
        const handler = terminal.handler;
        const binding = terminal.handlerBinding;
        context.catchHandlers.insertRecords(handler, binding.clone());
        break;
      }
      break;
    case TerminalKind.MaybeThrow:
      if (terminal.handler !== null) {
        let termEffects = terminal.effects;
        const handlerOfTerminal = context.catchHandlers.lookUp(getHandlerOfTerminal(block.terminal)!);
        if (handlerOfTerminal !== undefined) {
          const handlerParam = pinned(handlerOfTerminal.clone());
          if (state.isDefined(handlerParam.identifier)) {
            const terminalEffects = pinned(astAllocVec<AliasingEffect>());
            for (const instrId of block.instructions.all()) {
              const instr = instructions[instrId];
              const x = instr.value;
              if (x.kind === InstructionValueKind.CallExpression || x.kind === InstructionValueKind.MethodCall) {
                state.appendAlias(handlerParam.identifier, instr.lvalue.identifier);
                const kind = state.kind(instr.lvalue.identifier).kind;
                if (kind === ValueKind.Mutable || (kind as ValueKind) === ValueKind.Context) {
                  terminalEffects.push(
                    context.internEffect({
                      kind: AliasingEffectKind.Alias,
                      from: pinned(instr.lvalue.clone()),
                      into: pinned(handlerParam.clone()),
                    }),
                  );
                }
              }
            }
            termEffects = terminalEffects.length === 0 ? null : terminalEffects;
            block.terminal = withEffectsOfTerminal(block.terminal, termEffects);
          }
        }
        break;
      }
      break;
    case TerminalKind.Return: {
      const value = terminal.value;
      let termEffects = terminal.effects;
      if (!context.isFunctionExpression) {
        const v = pinned(astAllocVec<AliasingEffect>());
        v.push(context.internEffect({ kind: AliasingEffectKind.Freeze, value: pinned(value.clone()), reason: ValueReason.JsxCaptured }));
        termEffects = v;
        block.terminal = withEffectsOfTerminal(block.terminal, termEffects);
      }
      break;
    }
  }
}

function applySignature(
  context: Pinned<Context>,
  state: Pinned<InferenceState>,
  signature: Lasting<AliasingEffect[]>,
  instr: Pinned<Instruction>,
  env: Pinned<Environment>,
  effects: Pinned<Vec<AliasingEffect>>,
): void {
  // For function instructions, validate frozen mutation
  const x = instr.value;
  if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
    const loweredFunc = x.loweredFunc;
    const innerFunc = env.functions.room[loweredFunc.func];
    const aliasingEffects = innerFunc.aliasingEffects;
    if (aliasingEffects !== null) {
      let contextIds: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>> | null = null;
      for (const effect of aliasingEffects.all()) {
        let mutateValue: Pinned<Place>;
        let isMutate: boolean;
        if (effect.kind === AliasingEffectKind.Mutate) {
          mutateValue = effect.value;
          isMutate = true;
        } else if (effect.kind === AliasingEffectKind.MutateTransitive) {
          mutateValue = effect.value;
          isMutate = false;
        } else {
          continue;
        }
        const mutateValue2 = mutateValue;
        if (contextIds === null) {
          const places = innerFunc.context.all();
          const set = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
          for (const place of places) set.insert(place.identifier);
          contextIds = set;
        }
        const contextIds2 = contextIds;
        if (!contextIds2.has(mutateValue2.identifier)) continue;
        if (!state.isDefined(mutateValue2.identifier)) continue;
        const valueAbstract = state.kind(mutateValue2.identifier);
        if (valueAbstract.kind === ValueKind.Frozen) {
          const reasonStr = getWriteErrorReason(valueAbstract);
          const ident = env.identifiers.room[mutateValue2.identifier];
          const name = ident.name;
          const variable = name !== null && name.kind === IdentifierNameKind.Named ? `\`${asUtf8(name.value)}\`` : "value";
          const diagnostic = pinned(CompilerDiagnostic.new(ErrorCategory.Immutability, "This value cannot be modified", reasonStr));
          diagnostic.details.push({
            kind: CompilerDiagnosticDetailKind.Error,
            loc: mutateValue2.loc,
            message: `${variable} cannot be modified`,
          });
          if (isMutate) {
            const aliasingEffect = effect as AliasingEffect;
            if (aliasingEffect.kind === AliasingEffectKind.Mutate && aliasingEffect.reason !== null) {
              diagnostic.details.push({
                kind: CompilerDiagnosticDetailKind.Hint,
                message: 'Hint: If this value is a Ref (value returned by `useRef()`), rename the variable to end in "Ref".',
              });
            }
          }
          effects.push({
            kind: AliasingEffectKind.MutateFrozen,
            place: pinned(mutateValue2.clone()),
            error: Rc.of<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>(diagnostic),
          });
        }
      }
    }
  }
  // Track which values we've already initialized
  const initialized = pinned(new Vec<u32>(64));
  for (const effect of signature) applyEffect(context, state, effect, initialized, effects, env);
  if (!state.isDefined(instr.lvalue.identifier)) {
    const reason = "Expected instruction lvalue to be initialized";
    throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(coldInvariant(reason, null, instr.loc)));
  }
}

/**
 * Recursively freeze through FunctionExpression captures. If `valueId`
 * corresponds to a FunctionExpression, freeze each of its context captures
 * and recurse into any that are themselves FunctionExpressions. This matches
 * the TS `freezeValue` → `freeze` → `freezeValue` recursion chain.
 */
function freezeFunctionCapturesTransitive(
  state: Pinned<InferenceState>,
  context: Pinned<Context>,
  env: Pinned<Environment>,
  valueId: ValueId,
  reason: ValueReason,
): void {
  const funcId = context.functionOf(valueId);
  if (funcId !== null) {
    if (!env.hasStack()) return;
    const all = env.functions.room[funcId].context.all();
    const ctxIds = pinned(new Vec<u32>());
    ctxIds.reserve(all.length);
    for (const item of all) ctxIds.push(item.identifier);
    for (const ctxId of ctxIds.all()) {
      // Replicate InferenceState::freeze() logic inline —
      // we need to recurse with context/env which freeze() doesn't have.
      if (!state.isDefined(ctxId)) continue;
      const kind = state.kind(ctxId).kind;
      // Already frozen or immutable — no-op
      switch (kind) {
        case ValueKind.Context:
        case ValueKind.Mutable:
        case ValueKind.MaybeFrozen:
          for (const vid of state.valuesFor(ctxId).all()) {
            state.freezeValue(vid, reason);
            // Recurse into nested function captures
            freezeFunctionCapturesTransitive(state, context, env, vid, reason);
          }
          break;
        default:
          break;
      }
    }
  }
}

/**
 * What `applyEffect` does with an effect of which it is known that it changes no state and is kept
 * as it is: an `ImmutableCapture` of a frozen value, a `MaybeAlias` of one that is not.
 */
function keepEffect(context: Pinned<Context>, effects: Pinned<Vec<AliasingEffect>>, effect: AliasingEffect): void {
  "use inline";
  effects.push(context.internEffect(effect));
}

function applyEffect(
  context: Pinned<Context>,
  state: Pinned<InferenceState>,
  effect: AliasingEffect,
  initialized: Pinned<Vec<IdentifierId>>,
  effects: Pinned<Vec<AliasingEffect>>,
  env: Pinned<Environment>,
): void {
  const interned = context.internedEffect(effect);
  const effect2 = interned !== null ? interned.it.value.value : effect;
  let from: Pinned<Place>;
  let into: Pinned<Place>;
  switch (effect2.kind) {
    case AliasingEffectKind.Freeze: {
      const value = effect2.value;
      const reason = effect2.reason;
      const didFreeze = state.freeze(value.identifier, reason);
      if (didFreeze) {
        for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
        // Transitively freeze FunctionExpression captures if enabled
        // (matches TS freezeValue which recurses into func.context)
        const enableTransitive =
          env.config.enablePreserveExistingMemoizationGuarantees || env.config.enableTransitivelyFreezeFunctionExpressions;
        if (enableTransitive) {
          // Recursively freeze through function captures. The TS
          // freezeValue() calls freeze() on each capture, which
          // calls freezeValue() again — creating a transitive
          // closure through arbitrarily nested function captures.
          for (const vid of state.valuesFor(value.identifier).all()) freezeFunctionCapturesTransitive(state, context, env, vid, reason);
        }
      }
      return;
    }
    case AliasingEffectKind.Create: {
      const { into, value: kind } = effect2;
      const reason = effect2.reason;
      const identifier = into.identifier;
      invariant(
        !initialized.all().includes(identifier),
        "[InferMutationAliasingEffects] Cannot re-initialize variable within an instruction",
      );
      initialized.push(into.identifier);
      const valueId = context.valueIdOfKey({ kind: ValueKeyKind.Create, into: into.identifier, what: kind, reason });
      state.initialize(valueId, new AbstractValue(kind, hashsetOf(reason)));
      state.define(into.identifier, valueId);
      for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
      return;
    }
    case AliasingEffectKind.ImmutableCapture: {
      const kind = state.kind(effect2.from.identifier).kind;
      if (!(kind === ValueKind.Global || kind === ValueKind.Primitive)) {
        // no-op: don't track data flow for copy types
        for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
      }
      return;
    }
    case AliasingEffectKind.CreateFrom: {
      const { from: from2, into } = effect2;
      const identifier = into.identifier;
      invariant(
        !initialized.all().includes(identifier),
        "[InferMutationAliasingEffects] Cannot re-initialize variable within an instruction",
      );
      initialized.push(into.identifier);
      const fromValue = state.kind(from2.identifier);
      const valueId = context.valueIdOfKey({ kind: ValueKeyKind.CreateFrom, from: from2.identifier, into: into.identifier });
      state.initialize(valueId, new AbstractValue(fromValue.kind, fromValue.reason));
      state.define(into.identifier, valueId);
      const kind = fromValue.kind;
      if (kind === ValueKind.Primitive || kind === ValueKind.Global) {
        const firstReason = primaryReason(fromValue.reason);
        effects.push({ kind: AliasingEffectKind.Create, into: pinned(into.clone()), value: fromValue.kind, reason: firstReason });
      } else if (kind === ValueKind.Frozen) {
        const firstReason = primaryReason(fromValue.reason);
        effects.push({ kind: AliasingEffectKind.Create, into: pinned(into.clone()), value: fromValue.kind, reason: firstReason });
        keepEffect(context, effects, {
          kind: AliasingEffectKind.ImmutableCapture,
          from: pinned(from2.clone()),
          into: pinned(into.clone()),
        });
      } else {
        for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
      }
      return;
    }
    case AliasingEffectKind.CreateFunction: {
      const { captures, functionId, into } = effect2;
      const identifier = into.identifier;
      invariant(
        !initialized.all().includes(identifier),
        "[InferMutationAliasingEffects] Cannot re-initialize variable within an instruction",
      );
      initialized.push(into.identifier);
      for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
      // Check if function is mutable
      const places = captures.all();
      let found: boolean = false;
      for (const place of places) {
        if (!!state.isDefined(place.identifier)) {
          const k = state.kind(place.identifier).kind;
          if (k === ValueKind.Context || k === ValueKind.Mutable) {
            found = true;
            break;
          }
        }
      }
      const innerFunc = env.functions.room[functionId];
      const effs = innerFunc.aliasingEffects;
      const x =
        effs !== null
          ? effs
              .all()
              .some(
                x =>
                  x.kind === AliasingEffectKind.MutateFrozen ||
                  x.kind === AliasingEffectKind.MutateGlobal ||
                  x.kind === AliasingEffectKind.Impure,
              )
          : null;
      const hasTrackedSideEffects = x ?? false;
      const capturesRef = innerFunc.context.all().some(x => isRefOrRefValueForId(env, x.identifier));
      const isMutable = found || hasTrackedSideEffects || capturesRef;
      // Update context variable effects
      for (const item of env.functions.room[functionId].context.all()) {
        if (item.effect !== Effect.Capture) continue;
        if (!state.isDefined(item.identifier)) continue;
        const kind = state.kind(item.identifier).kind;
        if (kind === ValueKind.Primitive || kind === ValueKind.Frozen || kind === ValueKind.Global) item.effect = Effect.Read as Effect;
      }
      const valueId = context.valueIdOfFunction(effect2);
      // Track this value as a function expression so Apply can look it up
      if (context.functionValues.length <= valueId) context.functionValues.resize(valueId + 1, null);
      context.functionValues.room[valueId] = functionId;
      state.initialize(valueId, new AbstractValue(isMutable ? ValueKind.Mutable : ValueKind.Frozen, 0));
      state.define(into.identifier, valueId);
      for (const capture of captures.all()) {
        applyEffect(
          context,
          state,
          { kind: AliasingEffectKind.Capture, from: pinned(capture.clone()), into: pinned(into.clone()) },
          initialized,
          effects,
          env,
        );
      }
      return;
    }
    case AliasingEffectKind.MaybeAlias: {
      const { from: from2, into: into2 } = effect2;
      from = from2;
      into = into2;
      break;
    }
    case AliasingEffectKind.Alias: {
      const { from: from2, into: into2 } = effect2;
      from = from2;
      into = into2;
      break;
    }
    case AliasingEffectKind.Capture: {
      const { from: from2, into: into2 } = effect2;
      from = from2;
      into = into2;
      break;
    }
    case AliasingEffectKind.Assign: {
      const { from: from2, into } = effect2;
      const identifier = into.identifier;
      invariant(
        !initialized.all().includes(identifier),
        "[InferMutationAliasingEffects] Cannot re-initialize variable within an instruction",
      );
      initialized.push(into.identifier);
      const fromValue = state.kindWithLoc(from2.identifier, from2.loc);
      const kind = fromValue.kind;
      if (kind === ValueKind.Frozen) {
        keepEffect(context, effects, {
          kind: AliasingEffectKind.ImmutableCapture,
          from: pinned(from2.clone()),
          into: pinned(into.clone()),
        });
        const valueId = context.valueIdOfKey({ kind: ValueKeyKind.AssignFrozen, from: from2.identifier, into: into.identifier });
        state.initialize(valueId, new AbstractValue(fromValue.kind, fromValue.reason));
        state.define(into.identifier, valueId);
      } else if (kind === ValueKind.Global || kind === ValueKind.Primitive) {
        const valueId = context.valueIdOfKey({ kind: ValueKeyKind.AssignCopied, from: from2.identifier, into: into.identifier });
        state.initialize(valueId, new AbstractValue(fromValue.kind, fromValue.reason));
        state.define(into.identifier, valueId);
      } else {
        state.assign(into.identifier, from2.identifier, context);
        for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
      }
      return;
    }
    case AliasingEffectKind.Apply: {
      const apply = effect2.value;
      const { receiver, function_, mutatesFunction, args, into, signature, loc } = apply.it.value;
      // The one kind whose effects can be of its own kind: each cycle of calls comes through here.
      if (!env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
      // First, check if the callee is a locally-declared function expression
      // whose aliasing effects we already know (TS lines 1016-1068)
      const valueId = valueSetAsSingleton(state.setOf(function_.identifier));
      if (valueId !== null) {
        const funcId = context.functionOf(valueId);
        if (funcId !== null && env.functions.room[funcId].aliasingEffects !== null) {
          // Build or retrieve the signature from the function expression
          if (!context.functionSignatureCache.has(funcId)) {
            const sig = buildSignatureFromFunctionExpression(env, funcId);
            context.functionSignatureCache.insert(funcId, Rc.of<AliasingSignature, Gc<Ref<AliasingSignature>>>(boxed(sig)));
          }
          const sig = Rc.another(context.functionSignatureCache.rows.values.room[context.functionSignatureCache.find(funcId)!].it);
          const innerFunc = env.functions.room[funcId];
          const contextPlaces = pinned(recordsOver(recordsMade(innerFunc.context.length, i => pinned(innerFunc.context.room[i].clone()))));
          const sigEffects = computeEffectsForAliasingSignature(
            env,
            sig.it.value.value,
            into,
            receiver,
            args.all(),
            contextPlaces.all(),
            loc,
          );
          if (sigEffects !== null) {
            // Conditionally mutate the function itself first
            applyEffect(
              context,
              state,
              { kind: AliasingEffectKind.MutateTransitiveConditionally, value: pinned(function_.clone()) },
              initialized,
              effects,
              env,
            );
            for (const se of sigEffects.all()) applyEffect(context, state, se, initialized, effects, env);
            return;
          }
        }
      }
      if (signature !== null) {
        // Check known_incompatible (TS line 2351-2370)
        const incompatibleMsg = signature.knownIncompatible;
        if (incompatibleMsg !== null) {
          if (env.enableValidations()) {
            const diagnostic = pinned(
              CompilerDiagnostic.new(
                ErrorCategory.IncompatibleLibrary,
                "Use of incompatible library",
                "This API returns functions which cannot be memoized without leading to stale UI. To prevent this, by default React Compiler will skip memoizing this component/hook. However, you may see issues if values from this API are passed to other components/hooks that are memoized",
              ),
            );
            diagnostic.details.push({ kind: CompilerDiagnosticDetailKind.Error, loc: receiver.loc, message: incompatibleMsg });
            // TS throws here, aborting compilation for this function
            throw new ThrownCompilerDiagnostic(diagnostic);
          }
        }
        const aliasing = signature.aliasing;
        if (aliasing !== null) {
          const sigEffects = computeEffectsForAliasingSignatureConfig(
            env,
            aliasing,
            into,
            receiver,
            args.all(),
            [],
            loc,
            context.aliasingConfigTempCache,
          );
          if (sigEffects !== null) {
            for (const se of sigEffects.all()) applyEffect(context, state, se, initialized, effects, env);
            return;
          }
        }
        // Legacy signature
        const todoErrors = pinned(new Vec<CompilerErrorDetail>());
        const legacyEffects = pinned(
          computeEffectsForLegacySignature(
            state,
            signature,
            into,
            receiver,
            args.all(),
            loc,
            env,
            context.functionValues.all(),
            todoErrors,
          ),
        );
        // Todo errors should short-circuit (TS throws throwTodo)
        const all = todoErrors.all();
        const compilerErrorDetails = todoErrors.all();
        if (0 < compilerErrorDetails.length) {
          const errDetail = compilerErrorDetails[0];
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.fromDetail(errDetail));
        }
        for (const le of legacyEffects.all()) applyEffect(context, state, le, initialized, effects, env);
      } else {
        // No signature: default behavior
        applyEffect(
          context,
          state,
          { kind: AliasingEffectKind.Create, into: pinned(into.clone()), value: ValueKind.Mutable, reason: ValueReason.Other },
          initialized,
          effects,
          env,
        );
        const allOperands = pinned(buildApplyOperands(receiver, function_, args.all()));
        // None of the effects below changes the state. An effect that is interned is
        // applied even if nothing comes of it: it is the one that later ones are replaced by.
        let kinds: Pinned<Vec<ValueKind>> | null;
        if (context.internedEffects === null) {
          const all = allOperands.all();
          const vec = pinned(new Vec<ValueKind>(64));
          vec.reserve(all.length);
          for (const [operand] of all) vec.push(state.kindWithLoc(operand.identifier, operand.loc).kind);
          kinds = vec;
        } else {
          kinds = null;
        }
        const all = allOperands.all();
        for (let at = 0; at < all.length; at++) {
          const [operand, isSpread] = all[at];
          // In TS, the check is `operand !== effect.function || effect.mutatesFunction`.
          // This compares by reference identity, so for CallExpression/NewExpression
          // where receiver === function, BOTH are skipped when !mutatesFunction.
          if (!(operand.identifier === function_.identifier && !mutatesFunction)) {
            // Don't mutate callee for non-mutating calls
            applyEffect(
              context,
              state,
              { kind: AliasingEffectKind.MutateTransitiveConditionally, value: pinned(operand.clone()) },
              initialized,
              effects,
              env,
            );
          }
          if (isSpread) {
            const ty = env.types.room[env.identifiers.room[operand.identifier].type_];
            const mutateIter = conditionallyMutateIterator(operand, ty);
            if (mutateIter !== null) applyEffect(context, state, mutateIter, initialized, effects, env);
          }
          applyEffect(
            context,
            state,
            { kind: AliasingEffectKind.MaybeAlias, from: pinned(operand.clone()), into: pinned(into.clone()) },
            initialized,
            effects,
            env,
          );
          // In TS, `other === arg` compares the Place extracted from
          // `otherArg` with the original `arg` element. For Identifier
          // args, the extracted Place IS the arg, so this is a reference
          // identity check. For Spread args, the extracted Place is
          // `.place` which is never `===` the Spread wrapper object,
          // so NO pairs are skipped when the outer arg is a Spread
          // (including self-pairs, producing self-captures).
          const places = allOperands.all();
          for (let otherAt = 0; otherAt < places.length; otherAt++) {
            const other = places[otherAt][0];
            if (!isSpread && other.identifier === operand.identifier) continue;
            if (kinds !== null) {
              const source = dataFlowTypeOfSource(kinds.room[at]);
              if (!(
                source !== null &&
                ((source !== null && source === DataFlowType.Frozen) || dataFlowTypeOfDestination(kinds.room[otherAt]) !== null)
              ))
                continue;
            }
            applyEffect(
              context,
              state,
              { kind: AliasingEffectKind.Capture, from: pinned(operand.clone()), into: pinned(other.clone()) },
              initialized,
              effects,
              env,
            );
          }
        }
      }
      return;
    }
    case AliasingEffectKind.Mutate:
    case AliasingEffectKind.MutateConditionally:
    case AliasingEffectKind.MutateTransitive:
    case AliasingEffectKind.MutateTransitiveConditionally: {
      let mutatePlace: Pinned<Place>;
      let variant: MutateVariant;
      switch (effect2.kind) {
        case AliasingEffectKind.Mutate:
          mutatePlace = effect2.value;
          variant = MutateVariant.Mutate;
          break;
        case AliasingEffectKind.MutateConditionally:
          mutatePlace = effect2.value;
          variant = MutateVariant.MutateConditionally;
          break;
        case AliasingEffectKind.MutateTransitive:
          mutatePlace = effect2.value;
          variant = MutateVariant.MutateTransitive;
          break;
        case AliasingEffectKind.MutateTransitiveConditionally:
          mutatePlace = effect2.value;
          variant = MutateVariant.MutateTransitiveConditionally;
          break;
        default:
          unreachable();
      }
      const mutationKind = state.mutateWithLoc(variant, mutatePlace.identifier, env, mutatePlace.loc);
      if (mutationKind === MutationResult.Mutate) {
        for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
      } else if ((mutationKind as MutationResult) !== MutationResult.MutateRef) {
        if (
          (mutationKind as MutationResult) !== MutationResult.None &&
          (variant === MutateVariant.Mutate || variant === MutateVariant.MutateTransitive)
        ) {
          // no-op
          const abstractValue = state.kind(mutatePlace.identifier);
          const ident = env.identifiers.room[mutatePlace.identifier];
          const declId = ident.declarationId;
          let holds: boolean = (mutationKind as MutationResult) === MutationResult.MutateFrozen;
          if (holds) {
            holds = context.hoistedContextDeclarations.has(declId);
          }
          if (holds) {
            const name = ident.name;
            const variable = name !== null && name.kind === IdentifierNameKind.Named ? `\`${asUtf8(name.value)}\`` : null;
            const finish = context.hoistedContextDeclarations.lookUp(declId);
            let place: Pinned<Place> | null | undefined;
            if (finish !== undefined) {
              const value = finish;
              place = value !== null ? value.clone() : null;
            } else {
              place = undefined;
            }
            const hoistedAccess = place !== undefined ? place : null;
            const diagnostic = pinned(
              CompilerDiagnostic.new(
                ErrorCategory.Immutability,
                "Cannot access variable before it is declared",
                `${variable ?? "This variable"} is accessed before it is declared, which prevents the earlier access from updating when this value changes over time`,
              ),
            );
            if (hoistedAccess !== null) {
              if (
                !(hoistedAccess.loc === null || mutatePlace.loc === null
                  ? hoistedAccess.loc === null && mutatePlace.loc === null
                  : hoistedAccess.loc.equals(mutatePlace.loc))
              ) {
                diagnostic.details.push({
                  kind: CompilerDiagnosticDetailKind.Error,
                  loc: hoistedAccess.loc,
                  message: `${variable ?? "variable"} accessed before it is declared`,
                });
              }
            }
            diagnostic.details.push({
              kind: CompilerDiagnosticDetailKind.Error,
              loc: mutatePlace.loc,
              message: `${variable ?? "variable"} is declared here`,
            });
            applyEffect(
              context,
              state,
              {
                kind: AliasingEffectKind.MutateFrozen,
                place: pinned(mutatePlace.clone()),
                error: Rc.of<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>(diagnostic),
              },
              initialized,
              effects,
              env,
            );
          } else {
            const reasonStr = getWriteErrorReason(abstractValue);
            const name = ident.name;
            const variable = name !== null && name.kind === IdentifierNameKind.Named ? `\`${asUtf8(name.value)}\`` : "value";
            const diagnostic = pinned(CompilerDiagnostic.new(ErrorCategory.Immutability, "This value cannot be modified", reasonStr));
            diagnostic.details.push({
              kind: CompilerDiagnosticDetailKind.Error,
              loc: mutatePlace.loc,
              message: `${variable} cannot be modified`,
            });
            if (effect2.kind === AliasingEffectKind.Mutate && effect2.reason !== null) {
              diagnostic.details.push({
                kind: CompilerDiagnosticDetailKind.Hint,
                message: 'Hint: If this value is a Ref (value returned by `useRef()`), rename the variable to end in "Ref".',
              });
            }
            const errorKind: AliasingEffect =
              abstractValue.kind === ValueKind.Frozen
                ? {
                    kind: AliasingEffectKind.MutateFrozen,
                    place: pinned(mutatePlace.clone()),
                    error: Rc.of<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>(diagnostic),
                  }
                : {
                    kind: AliasingEffectKind.MutateGlobal,
                    place: pinned(mutatePlace.clone()),
                    error: Rc.of<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>(diagnostic),
                  };
            applyEffect(context, state, errorKind, initialized, effects, env);
          }
        }
      }
      return;
    }
    case AliasingEffectKind.Impure:
    case AliasingEffectKind.Render:
    case AliasingEffectKind.MutateFrozen:
    case AliasingEffectKind.MutateGlobal:
      for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
      return;
  }
  const isCapture = effect2.kind === AliasingEffectKind.Capture;
  const isMaybeAlias = effect2.kind === AliasingEffectKind.MaybeAlias;
  // For Alias, destination must already be initialized (Capture/MaybeAlias are exempt)
  const holds = isCapture || isMaybeAlias || holdsFor(into.identifier, identifier => initialized.all().includes(identifier));
  invariant(holds, "[InferMutationAliasingEffects] Expected destination to already be initialized within this instruction");
  // Check destination kind
  const intoKind = state.kindWithLoc(into.identifier, into.loc).kind;
  const destinationType = dataFlowTypeOfDestination(intoKind);
  const fromKind = state.kindWithLoc(from.identifier, from.loc).kind;
  const sourceType = dataFlowTypeOfSource(fromKind);
  if (sourceType === DataFlowType.Frozen) {
    keepEffect(context, effects, { kind: AliasingEffectKind.ImmutableCapture, from: pinned(from.clone()), into: pinned(into.clone()) });
  } else if ((sourceType === DataFlowType.Mutable && destinationType === DataFlowType.Mutable) || isMaybeAlias) {
    for (const item of [effect2] as const) effects.push(cloneAliasingEffect(item));
  } else if (
    (sourceType === DataFlowType.Context && destinationType !== null) ||
    (sourceType === DataFlowType.Mutable && destinationType === DataFlowType.Context)
  ) {
    keepEffect(context, effects, { kind: AliasingEffectKind.MaybeAlias, from: pinned(from.clone()), into: pinned(into.clone()) });
  }
}

function computeSignatureForInstruction(
  context: Pinned<Context>,
  env: Pinned<Environment>,
  instr: Pinned<Instruction>,
  effects: Pinned<Vec<AliasingEffect>>,
): void {
  const { lvalue, value } = instr;
  let object: Pinned<Place>;
  let object2: Pinned<Place>;
  let loweredFunc: LoweredFunction;
  let pfLvalue: Pinned<Place>;
  arm4: {
    arm3: {
      arm2: {
        switch (value.kind) {
          case InstructionValueKind.ArrayExpression: {
            const elements = value.elements;
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Mutable,
              reason: ValueReason.Other,
            });
            for (const element of elements.all()) {
              switch (element.kind) {
                case ArrayElementKind.Place:
                  effects.push({ kind: AliasingEffectKind.Capture, from: pinned(element.value.clone()), into: pinned(lvalue.clone()) });
                  break;
                case ArrayElementKind.Spread: {
                  const s = element.value;
                  const ty = env.types.room[env.identifiers.room[s.place.identifier].type_];
                  const mutateIter = conditionallyMutateIterator(s.place, ty);
                  if (mutateIter !== null) effects.push(mutateIter);
                  effects.push({ kind: AliasingEffectKind.Capture, from: pinned(s.place.clone()), into: pinned(lvalue.clone()) });
                  break;
                }
                case ArrayElementKind.Hole:
                  break;
              }
            }
            return;
          }
          case InstructionValueKind.ObjectExpression: {
            const properties = value.properties;
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Mutable,
              reason: ValueReason.Other,
            });
            for (const property of properties.all()) {
              if (property.kind === ObjectPropertyOrSpreadKind.Property) {
                effects.push({
                  kind: AliasingEffectKind.Capture,
                  from: pinned(property.value.place.clone()),
                  into: pinned(lvalue.clone()),
                });
              } else {
                effects.push({
                  kind: AliasingEffectKind.Capture,
                  from: pinned(property.value.place.clone()),
                  into: pinned(lvalue.clone()),
                });
              }
            }
            return;
          }
          case InstructionValueKind.Await: {
            const awaitValue = value.value;
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Mutable,
              reason: ValueReason.Other,
            });
            effects.push({ kind: AliasingEffectKind.MutateTransitiveConditionally, value: pinned(awaitValue.clone()) });
            effects.push({ kind: AliasingEffectKind.Capture, from: pinned(awaitValue.clone()), into: pinned(lvalue.clone()) });
            return;
          }
          case InstructionValueKind.NewExpression: {
            const { callee, args, loc } = value;
            let result: Pinned<FunctionSignature> | null | undefined;
            try {
              result = getFunctionCallSignature(env, callee.identifier);
            } catch (e) {
              if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
              result = undefined;
            }
            const sig = result !== undefined ? result : null;
            const x = pinned(callee.clone());
            const calleeX = pinned(callee.clone());
            const list = mappedList<PlaceOrSpread, PlaceOrSpreadOrHole>(args.all(), item => placeOrSpreadToHole(item));
            effects.push({
              kind: AliasingEffectKind.Apply,
              value: Rc.of<Pinned<ApplyEffect>, Pinned<ApplyEffect>>(
                new ApplyEffect(
                  /* receiver */ x.moved(),
                  /* function_ */ calleeX.moved(),
                  /* mutatesFunction */ false,
                  /* args */ list.moved(),
                  /* into */ lvalue.clone(),
                  sig,
                  loc,
                ),
              ),
            });
            return;
          }
          case InstructionValueKind.CallExpression: {
            const { callee, args, loc } = value;
            let result: Pinned<FunctionSignature> | null | undefined;
            try {
              result = getFunctionCallSignature(env, callee.identifier);
            } catch (e) {
              if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
              result = undefined;
            }
            const sig = result !== undefined ? result : null;
            const x = pinned(callee.clone());
            const calleeX = pinned(callee.clone());
            const list = mappedList<PlaceOrSpread, PlaceOrSpreadOrHole>(args.all(), item => placeOrSpreadToHole(item));
            effects.push({
              kind: AliasingEffectKind.Apply,
              value: Rc.of<Pinned<ApplyEffect>, Pinned<ApplyEffect>>(
                new ApplyEffect(
                  /* receiver */ x.moved(),
                  /* function_ */ calleeX.moved(),
                  /* mutatesFunction */ true,
                  /* args */ list.moved(),
                  /* into */ lvalue.clone(),
                  sig,
                  loc,
                ),
              ),
            });
            return;
          }
          case InstructionValueKind.MethodCall: {
            const { receiver, property, args, loc } = value;
            let result: Pinned<FunctionSignature> | null | undefined;
            try {
              result = getFunctionCallSignature(env, property.identifier);
            } catch (e) {
              if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
              result = undefined;
            }
            const sig = result !== undefined ? result : null;
            const x = pinned(receiver.clone());
            const propertyX = pinned(property.clone());
            const list = mappedList<PlaceOrSpread, PlaceOrSpreadOrHole>(args.all(), item => placeOrSpreadToHole(item));
            effects.push({
              kind: AliasingEffectKind.Apply,
              value: Rc.of<Pinned<ApplyEffect>, Pinned<ApplyEffect>>(
                new ApplyEffect(
                  /* receiver */ x.moved(),
                  /* function_ */ propertyX.moved(),
                  /* mutatesFunction */ false,
                  /* args */ list.moved(),
                  /* into */ lvalue.clone(),
                  sig,
                  loc,
                ),
              ),
            });
            return;
          }
          case InstructionValueKind.PropertyDelete:
            object = value.object;
            break;
          case InstructionValueKind.ComputedDelete:
            object = value.object;
            break;
          case InstructionValueKind.PropertyLoad:
            object2 = value.object;
            break arm2;
          case InstructionValueKind.ComputedLoad:
            object2 = value.object;
            break arm2;
          case InstructionValueKind.PropertyStore: {
            const { object: object2, property, value: storeValue } = value;
            const objTy = env.types.room[env.identifiers.room[object2.identifier].type_];
            let mutationReason: true | null;
            if (property.kind === PropertyLiteralKind.String) {
              const propName = property.value;
              if (isText(propName, "current") && objTy.kind === TypeCase.TypeVar) mutationReason = true;
              else mutationReason = null;
            } else {
              mutationReason = null;
            }
            effects.push({ kind: AliasingEffectKind.Mutate, value: pinned(object2.clone()), reason: mutationReason });
            effects.push({ kind: AliasingEffectKind.Capture, from: pinned(storeValue.clone()), into: pinned(object2.clone()) });
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Primitive,
              reason: ValueReason.Other,
            });
            return;
          }
          case InstructionValueKind.ComputedStore: {
            const { object: object2, value: storeValue } = value;
            effects.push({ kind: AliasingEffectKind.Mutate, value: pinned(object2.clone()), reason: null });
            effects.push({ kind: AliasingEffectKind.Capture, from: pinned(storeValue.clone()), into: pinned(object2.clone()) });
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Primitive,
              reason: ValueReason.Other,
            });
            return;
          }
          case InstructionValueKind.FunctionExpression:
            loweredFunc = value.loweredFunc;
            break arm3;
          case InstructionValueKind.ObjectMethod:
            loweredFunc = value.loweredFunc;
            break arm3;
          case InstructionValueKind.GetIterator: {
            const collection = value.collection;
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Mutable,
              reason: ValueReason.Other,
            });
            const ty = env.types.room[env.identifiers.room[collection.identifier].type_];
            if (isBuiltinCollectionType(ty)) {
              effects.push({ kind: AliasingEffectKind.Capture, from: pinned(collection.clone()), into: pinned(lvalue.clone()) });
              return;
            }
            effects.push({ kind: AliasingEffectKind.Alias, from: pinned(collection.clone()), into: pinned(lvalue.clone()) });
            effects.push({ kind: AliasingEffectKind.MutateTransitiveConditionally, value: pinned(collection.clone()) });
            return;
          }
          case InstructionValueKind.IteratorNext: {
            const { iterator, collection } = value;
            effects.push({ kind: AliasingEffectKind.MutateConditionally, value: pinned(iterator.clone()) });
            effects.push({ kind: AliasingEffectKind.CreateFrom, from: pinned(collection.clone()), into: pinned(lvalue.clone()) });
            return;
          }
          case InstructionValueKind.NextPropertyOf:
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Primitive,
              reason: ValueReason.Other,
            });
            return;
          case InstructionValueKind.JsxExpression: {
            const { tag, props, children } = value;
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Frozen,
              reason: ValueReason.JsxCaptured,
            });
            const iterator = pinned(operands(value, env.functions.all()));
            for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
              effects.push({ kind: AliasingEffectKind.Freeze, value: pinned(operand.clone()), reason: ValueReason.JsxCaptured });
              effects.push({ kind: AliasingEffectKind.Capture, from: pinned(operand.clone()), into: pinned(lvalue.clone()) });
            }
            if (tag.kind === JsxTagKind.Place) {
              const tagPlace = tag.value;
              effects.push({ kind: AliasingEffectKind.Render, place: pinned(tagPlace.clone()) });
            }
            if (children !== null) {
              for (const item of children.all()) effects.push({ kind: AliasingEffectKind.Render, place: pinned(item.clone()) });
            }
            for (const prop of props.all()) {
              if (prop.kind === JsxAttributeKind.Attribute) {
                const propPlace = prop.place;
                const propTy = env.types.room[env.identifiers.room[propPlace.identifier].type_];
                if (propTy.kind === TypeCase.Function) {
                  const returnType = propTy.returnType;
                  if (isJsxType(returnType.value) || isPhiWithJsx(returnType.value)) {
                    effects.push({ kind: AliasingEffectKind.Render, place: pinned(propPlace.clone()) });
                  }
                }
              }
            }
            return;
          }
          case InstructionValueKind.JsxFragment: {
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Frozen,
              reason: ValueReason.JsxCaptured,
            });
            const iterator = pinned(operands(value, env.functions.all()));
            for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
              effects.push({ kind: AliasingEffectKind.Freeze, value: pinned(operand.clone()), reason: ValueReason.JsxCaptured });
              effects.push({ kind: AliasingEffectKind.Capture, from: pinned(operand.clone()), into: pinned(lvalue.clone()) });
            }
            return;
          }
          case InstructionValueKind.DeclareLocal:
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(value.lvalue.place.clone()),
              value: ValueKind.Primitive,
              reason: ValueReason.Other,
            });
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Primitive,
              reason: ValueReason.Other,
            });
            return;
          case InstructionValueKind.Destructure: {
            const { lvalue: dl, value: destValue } = value;
            for (const patItem of eachPatternItems(dl.pattern).all()) {
              if (patItem.kind === PatternItemKind.Place) {
                const place = patItem.value;
                const ty = env.types.room[env.identifiers.room[place.identifier].type_];
                if (isPrimitiveType(ty)) {
                  effects.push({
                    kind: AliasingEffectKind.Create,
                    into: pinned(place.clone()),
                    value: ValueKind.Primitive,
                    reason: ValueReason.Other,
                  });
                } else {
                  effects.push({ kind: AliasingEffectKind.CreateFrom, from: pinned(destValue.clone()), into: pinned(place.clone()) });
                }
              } else {
                const place = patItem.value;
                const valueKind = context.nonMutatingSpreads.has(place.identifier) ? ValueKind.Frozen : ValueKind.Mutable;
                effects.push({
                  kind: AliasingEffectKind.Create,
                  into: pinned(place.clone()),
                  value: valueKind,
                  reason: ValueReason.Other,
                });
                effects.push({ kind: AliasingEffectKind.Capture, from: pinned(destValue.clone()), into: pinned(place.clone()) });
              }
            }
            effects.push({ kind: AliasingEffectKind.Assign, from: pinned(destValue.clone()), into: pinned(lvalue.clone()) });
            return;
          }
          case InstructionValueKind.LoadContext:
            effects.push({ kind: AliasingEffectKind.CreateFrom, from: pinned(value.place.clone()), into: pinned(lvalue.clone()) });
            return;
          case InstructionValueKind.DeclareContext: {
            const dcl = value.lvalue;
            const declId = env.identifiers.room[dcl.place.identifier].declarationId;
            const kind = dcl.kind;
            if (
              !context.hoistedContextDeclarations.has(declId) ||
              kind === InstructionKind.HoistedConst ||
              (kind as InstructionKind) === InstructionKind.HoistedFunction ||
              (kind as InstructionKind) === InstructionKind.HoistedLet
            ) {
              effects.push({
                kind: AliasingEffectKind.Create,
                into: pinned(dcl.place.clone()),
                value: ValueKind.Mutable,
                reason: ValueReason.Other,
              });
            } else {
              effects.push({ kind: AliasingEffectKind.Mutate, value: pinned(dcl.place.clone()), reason: null });
            }
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Primitive,
              reason: ValueReason.Other,
            });
            return;
          }
          case InstructionValueKind.StoreContext: {
            const { lvalue: scl, value: scValue } = value;
            const declId = env.identifiers.room[scl.place.identifier].declarationId;
            let holds = scl.kind === InstructionKind.Reassign;
            if (!holds) {
              holds = context.hoistedContextDeclarations.has(declId);
            }
            if (holds) {
              effects.push({ kind: AliasingEffectKind.Mutate, value: pinned(scl.place.clone()), reason: null });
            } else {
              effects.push({
                kind: AliasingEffectKind.Create,
                into: pinned(scl.place.clone()),
                value: ValueKind.Mutable,
                reason: ValueReason.Other,
              });
            }
            effects.push({ kind: AliasingEffectKind.Capture, from: pinned(scValue.clone()), into: pinned(scl.place.clone()) });
            effects.push({ kind: AliasingEffectKind.Assign, from: pinned(scValue.clone()), into: pinned(lvalue.clone()) });
            return;
          }
          case InstructionValueKind.LoadLocal:
            effects.push({ kind: AliasingEffectKind.Assign, from: pinned(value.place.clone()), into: pinned(lvalue.clone()) });
            return;
          case InstructionValueKind.StoreLocal: {
            const { lvalue: sl, value: slValue } = value;
            effects.push({ kind: AliasingEffectKind.Assign, from: pinned(slValue.clone()), into: pinned(sl.place.clone()) });
            effects.push({ kind: AliasingEffectKind.Assign, from: pinned(slValue.clone()), into: pinned(lvalue.clone()) });
            return;
          }
          case InstructionValueKind.PostfixUpdate:
            pfLvalue = value.lvalue;
            break arm4;
          case InstructionValueKind.PrefixUpdate:
            pfLvalue = value.lvalue;
            break arm4;
          case InstructionValueKind.StoreGlobal: {
            const { name, value: sgValue } = value;
            const variable = `\`${asUtf8(name)}\``;
            const diagnostic = pinned(
              CompilerDiagnostic.new(
                ErrorCategory.Globals,
                "Cannot reassign variables declared outside of the component/hook",
                `Variable ${variable} is declared outside of the component/hook. Reassigning this value during render is a form of side effect, which can cause unpredictable behavior depending on when the component happens to re-render. If this variable is used in rendering, use useState instead. Otherwise, consider updating it in an effect. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#side-effects-must-run-outside-of-render)`,
              ),
            );
            diagnostic.details.push({
              kind: CompilerDiagnosticDetailKind.Error,
              loc: instr.loc,
              message: `${variable} cannot be reassigned`,
            });
            effects.push({
              kind: AliasingEffectKind.MutateGlobal,
              place: pinned(sgValue.clone()),
              error: Rc.of<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>(diagnostic),
            });
            effects.push({ kind: AliasingEffectKind.Assign, from: pinned(sgValue.clone()), into: pinned(lvalue.clone()) });
            return;
          }
          case InstructionValueKind.TypeCastExpression: {
            const tcValue = value.value;
            effects.push({ kind: AliasingEffectKind.Assign, from: pinned(tcValue.clone()), into: pinned(lvalue.clone()) });
            return;
          }
          case InstructionValueKind.LoadGlobal:
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Global,
              reason: ValueReason.Global,
            });
            return;
          case InstructionValueKind.StartMemoize:
          case InstructionValueKind.FinishMemoize:
            if (env.config.enablePreserveExistingMemoizationGuarantees) {
              const iterator = pinned(operands(value, env.functions.all()));
              for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
                effects.push({ kind: AliasingEffectKind.Freeze, value: pinned(operand.clone()), reason: ValueReason.HookCaptured });
              }
            }
            // All primitive-creating instructions
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Primitive,
              reason: ValueReason.Other,
            });
            return;
          case InstructionValueKind.TaggedTemplateExpression:
          case InstructionValueKind.BinaryExpression:
          case InstructionValueKind.Debugger:
          case InstructionValueKind.JSXText:
          case InstructionValueKind.MetaProperty:
          case InstructionValueKind.Primitive:
          case InstructionValueKind.RegExpLiteral:
          case InstructionValueKind.TemplateLiteral:
          case InstructionValueKind.UnaryExpression:
          case InstructionValueKind.UnsupportedNode:
            effects.push({
              kind: AliasingEffectKind.Create,
              into: pinned(lvalue.clone()),
              value: ValueKind.Primitive,
              reason: ValueReason.Other,
            });
            return;
        }
        effects.push({
          kind: AliasingEffectKind.Create,
          into: pinned(lvalue.clone()),
          value: ValueKind.Primitive,
          reason: ValueReason.Other,
        });
        effects.push({ kind: AliasingEffectKind.Mutate, value: pinned(object.clone()), reason: null });
        return;
      }
      const ty = env.types.room[env.identifiers.room[lvalue.identifier].type_];
      if (isPrimitiveType(ty)) {
        effects.push({
          kind: AliasingEffectKind.Create,
          into: pinned(lvalue.clone()),
          value: ValueKind.Primitive,
          reason: ValueReason.Other,
        });
        return;
      }
      effects.push({ kind: AliasingEffectKind.CreateFrom, from: pinned(object2.clone()), into: pinned(lvalue.clone()) });
      return;
    }
    const innerFunc = env.functions.room[loweredFunc.func];
    const all = innerFunc.context.all();
    const captures = pinned(new Records<Place>());
    for (const item of all) {
      if (item.effect !== Effect.Capture) continue;
      captures.push(item.clone());
    }
    effects.push({ kind: AliasingEffectKind.CreateFunction, captures, functionId: loweredFunc.func, into: pinned(lvalue.clone()) });
    return;
  }
  effects.push({ kind: AliasingEffectKind.Create, into: pinned(lvalue.clone()), value: ValueKind.Primitive, reason: ValueReason.Other });
  effects.push({
    kind: AliasingEffectKind.Create,
    into: pinned(pfLvalue.clone()),
    value: ValueKind.Primitive,
    reason: ValueReason.Other,
  });
}

function computeEffectsForLegacySignature(
  state: Pinned<InferenceState>,
  signature: Pinned<FunctionSignature>,
  lvalue: Pinned<Place>,
  receiver: Pinned<Place>,
  args: Lasting<PlaceOrSpreadOrHole[]>,
  loc: SourceLocation | null,
  env: Pinned<Environment>,
  functionValues: Lasting<(FunctionId | null)[]>,
  todoErrors: Pinned<Vec<CompilerErrorDetail>>,
): Vec<AliasingEffect> {
  const returnValueReason = signature.returnValueReason ?? ValueReason.Other;
  const effects = pinned(new Vec<AliasingEffect>());
  effects.push({
    kind: AliasingEffectKind.Create,
    into: pinned(lvalue.clone()),
    value: signature.returnValueKind,
    reason: returnValueReason,
  });
  if (signature.impure && env.config.validateNoImpureFunctionsInRender) {
    const name = signature.canonicalName;
    const diagnostic = pinned(
      CompilerDiagnostic.new(
        ErrorCategory.Purity,
        "Cannot call impure function during render",
        `${name !== null ? `\`${name}\` is an impure function. ` : ""}Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent)`,
      ),
    );
    diagnostic.details.push({ kind: CompilerDiagnosticDetailKind.Error, loc: loc, message: "Cannot call impure function" });
    effects.push({
      kind: AliasingEffectKind.Impure,
      place: pinned(receiver.clone()),
      error: Rc.of<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>(diagnostic),
    });
  }
  // TODO: check signature.known_incompatible and throw (TS line 2351-2370)
  // This requires threading Result through apply_effect/apply_signature.
  // If the function is mutable only if operands are mutable, and all
  // arguments are immutable/non-mutating, short-circuit with simple aliasing.
  if (signature.mutableOnlyIfOperandsAreMutable && areArgumentsImmutableAndNonMutating(state, args, env, functionValues)) {
    effects.push({ kind: AliasingEffectKind.Alias, from: pinned(receiver.clone()), into: pinned(lvalue.clone()) });
    for (const arg of args) {
      if (arg.kind === PlaceOrSpreadOrHoleKind.Hole) continue;
      const place =
        arg.kind === PlaceOrSpreadOrHoleKind.Place
          ? arg.value
          : arg.kind === PlaceOrSpreadOrHoleKind.Spread
            ? arg.value.place
            : unreachable();
      effects.push({ kind: AliasingEffectKind.ImmutableCapture, from: pinned(place.clone()), into: pinned(lvalue.clone()) });
    }
    return effects.moved();
  }
  const stores = pinned(new Records<Place>());
  const captures = pinned(new Records<Place>());
  const visit = (place: Pinned<Place>, effect: Effect, effects: Pinned<Vec<AliasingEffect>>): void => {
    switch (effect) {
      case Effect.Store:
        effects.push({ kind: AliasingEffectKind.Mutate, value: pinned(place.clone()), reason: null });
        stores.push(place.clone());
        return;
      case Effect.Capture:
        captures.push(place.clone());
        return;
      case Effect.ConditionallyMutate:
        effects.push({ kind: AliasingEffectKind.MutateTransitiveConditionally, value: pinned(place.clone()) });
        return;
      case Effect.ConditionallyMutateIterator: {
        const ty = env.types.room[env.identifiers.room[place.identifier].type_];
        const mutateIter = conditionallyMutateIterator(place, ty);
        if (mutateIter !== null) effects.push(mutateIter);
        effects.push({ kind: AliasingEffectKind.Capture, from: pinned(place.clone()), into: pinned(lvalue.clone()) });
        return;
      }
      case Effect.Freeze:
        effects.push({ kind: AliasingEffectKind.Freeze, value: pinned(place.clone()), reason: returnValueReason });
        return;
      case Effect.Mutate:
        effects.push({ kind: AliasingEffectKind.MutateTransitive, value: pinned(place.clone()) });
        return;
      case Effect.Read:
        effects.push({ kind: AliasingEffectKind.ImmutableCapture, from: pinned(place.clone()), into: pinned(lvalue.clone()) });
        return;
      default:
        return;
    }
  };
  if (signature.calleeEffect !== Effect.Capture) {
    effects.push({ kind: AliasingEffectKind.Alias, from: pinned(receiver.clone()), into: pinned(lvalue.clone()) });
  }
  visit(receiver, signature.calleeEffect, effects);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.kind === PlaceOrSpreadOrHoleKind.Hole) continue;
    const place =
      arg.kind === PlaceOrSpreadOrHoleKind.Place
        ? arg.value
        : arg.kind === PlaceOrSpreadOrHoleKind.Spread
          ? arg.value.place
          : unreachable();
    const isSpread = arg.kind === PlaceOrSpreadOrHoleKind.Spread;
    const sigEffect =
      !isSpread && i < signature.positionalParams.length
        ? signature.positionalParams.room[i]
        : (signature.restParam ?? Effect.ConditionallyMutate);
    const [effect, errDetail] = getArgumentEffect(sigEffect, isSpread, place.loc);
    if (errDetail !== null) todoErrors.push(errDetail);
    visit(place, effect, effects);
  }
  if (captures.length !== 0) {
    if (stores.length === 0) {
      for (const capture of captures.all()) {
        effects.push({ kind: AliasingEffectKind.Alias, from: pinned(capture.clone()), into: pinned(lvalue.clone()) });
      }
    } else {
      for (const capture of captures.all()) {
        for (const store of stores.all()) {
          effects.push({ kind: AliasingEffectKind.Capture, from: pinned(capture.clone()), into: pinned(store.clone()) });
        }
      }
    }
  }
  return effects.moved();
}

function getArgumentEffect(sigEffect: Effect, isSpread: boolean, spreadLoc: SourceLocation | null): [Effect, CompilerErrorDetail | null] {
  if (!isSpread) return [sigEffect, null];
  if (sigEffect === Effect.Mutate || (sigEffect as Effect) === Effect.ConditionallyMutate) return [sigEffect, null];
  // Spread with Freeze effect is unsupported for hook arguments
  // (matches TS CompilerError.throwTodo)
  const detail =
    (sigEffect as Effect) === Effect.Freeze
      ? new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ "Support spread syntax for hook arguments",
          /* description */ null,
          spreadLoc,
          /* suggestions */ null,
        )
      : null;
  return [Effect.ConditionallyMutateIterator, detail];
}

/**
 * Returns true if all of the arguments are both non-mutable (immutable or frozen)
 * _and_ are not functions which might mutate their arguments.
 *
 * Corresponds to TS `areArgumentsImmutableAndNonMutating`.
 */
function areArgumentsImmutableAndNonMutating(
  state: Pinned<InferenceState>,
  args: Lasting<PlaceOrSpreadOrHole[]>,
  env: Pinned<Environment>,
  functionValues: Lasting<(FunctionId | null)[]>,
): boolean {
  for (const arg of args) {
    if (arg.kind === PlaceOrSpreadOrHoleKind.Hole) continue;
    const place =
      arg.kind === PlaceOrSpreadOrHoleKind.Place
        ? arg.value
        : arg.kind === PlaceOrSpreadOrHoleKind.Spread
          ? arg.value.place
          : unreachable();
    const isPlace = (arg as PlaceOrSpreadOrHole).kind === PlaceOrSpreadOrHoleKind.Place;
    // Check if it's a function type with a known signature
    if (isPlace) {
      const ty = env.types.room[env.identifiers.room[place.identifier].type_];
      if (ty.kind === TypeCase.Function) {
        let result: Pinned<FunctionSignature> | null | undefined;
        try {
          result = env.getFunctionSignature(ty);
        } catch (e) {
          if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
          result = undefined;
        }
        const fnShape = result !== undefined ? result : null;
        if (fnShape !== null) {
          const hasMutableParam = fnShape.positionalParams.all().some(x => isKnownMutableEffect(x));
          const effect = fnShape.restParam;
          const hasMutableRest = effect !== null && isKnownMutableEffect(effect);
          return !hasMutableParam && !hasMutableRest;
        }
      }
    }
    const kind = state.kind(place.identifier);
    // Immutable values are ok, continue checking
    const kind2 = kind.kind;
    if (!(kind2 === ValueKind.Primitive || kind2 === ValueKind.Frozen)) return false;
    // Check if any value for this place is a function expression
    // that mutates its parameters (TS lines 2545-2557)
    const valueIds = pinned(state.valuesFor(place.identifier));
    for (const vid of valueIds.all()) {
      const funcId = inferMutationAliasingEffectsFunctionOf(functionValues, vid);
      if (funcId !== null) {
        const innerFunc = env.functions.room[funcId];
        const mutatesParams = innerFunc.params.all().some(x => {
          const paramId = paramPatternPlace(x).identifier;
          const ident = env.identifiers.room[paramId];
          return ident.mutableRange.end > (ident.mutableRange.start + 1) >>> 0;
        });
        if (mutatesParams) return false;
      }
    }
  }
  return true;
}

function isKnownMutableEffect(effect: Effect): boolean {
  "use inline";
  if (
    effect === Effect.Store ||
    effect === Effect.Mutate ||
    effect === Effect.ConditionallyMutate ||
    effect === Effect.ConditionallyMutateIterator
  )
    return true;
  return false;
}

function computeEffectsForAliasingSignatureConfig(
  env: Pinned<Environment>,
  config: AliasingSignatureConfig,
  lvalue: Pinned<Place>,
  receiver: Pinned<Place>,
  args: Lasting<PlaceOrSpreadOrHole[]>,
  context: Lasting<Place[]>,
  loc: SourceLocation | null,
  tempCache: Pinned<HashMap<[IdentifierId, u32], Pinned<Place>, typeof OfIdentifierIdAndU32, Records<Place>>>,
): Pinned<Vec<AliasingEffect>> | null {
  // Build substitutions from config strings to places
  const substitutions = pinned(HashMap.default2<string, Pinned<Records<Place>>, typeof OfString2>(OfString2));
  substitutions.insert(config.receiver, recordsOver(recordsOf([receiver.clone()])));
  substitutions.insert(config.returns, recordsOver(recordsOf([lvalue.clone()])));
  const mutableSpreads = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.kind === PlaceOrSpreadOrHoleKind.Hole) continue;
    const place =
      arg.kind === PlaceOrSpreadOrHoleKind.Place
        ? arg.value
        : arg.kind === PlaceOrSpreadOrHoleKind.Spread
          ? arg.value.place
          : unreachable();
    if (i < config.params.length && (arg as PlaceOrSpreadOrHole).kind !== PlaceOrSpreadOrHoleKind.Spread) {
      substitutions.insert(config.params.room[i], recordsOver(recordsOf([place.clone()])));
    } else {
      const rest = config.rest;
      if (rest !== null) {
        const places = substitutions.getOrInsertWith(rest, () => new Records<Place>());
        places.push(place.clone());
      } else {
        return null;
      }
    }
    if ((arg as PlaceOrSpreadOrHole).kind === PlaceOrSpreadOrHoleKind.Spread) {
      const ty = env.types.room[env.identifiers.room[place.identifier].type_];
      const mutateIterator = conditionallyMutateIterator(place, ty);
      if (mutateIterator !== null) mutableSpreads.insert(place.identifier);
    }
  }
  // Create temporaries (cached by lvalue + index to be stable across fixpoint iterations)
  const all = config.temporaries.all();
  for (let tempIdx = 0; tempIdx < all.length; tempIdx++) {
    const tempName = all[tempIdx];
    const cacheKey = lvalue.identifier;
    const cacheKey2 = tempIdx >>> 0;
    const place = tempCache.getOrInsertWith([cacheKey, cacheKey2], () => createTempPlace(env, receiver.loc));
    const tempPlace = pinned(place.clone());
    substitutions.insert(tempName, recordsOver(recordsOf([tempPlace])));
  }
  const effects = pinned(new Vec<AliasingEffect>());
  for (const effConfig of config.effects.all()) {
    switch (effConfig.kind) {
      case AliasingEffectConfigKind.Freeze: {
        const { value, reason } = effConfig;
        const finish = substitutions.lookUp(value);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) {
          if (mutableSpreads.has(value.identifier))
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.todo("Support spread syntax for hook arguments", value.loc));
          effects.push({ kind: AliasingEffectKind.Freeze, value, reason });
        }
        break;
      }
      case AliasingEffectConfigKind.Create: {
        const { into, value, reason } = effConfig;
        const finish = substitutions.lookUp(into);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const intos = places ?? pinned(new Records<Place>());
        for (const into of intos.all()) effects.push({ kind: AliasingEffectKind.Create, into, value, reason });
        break;
      }
      case AliasingEffectConfigKind.CreateFrom: {
        const { from, into } = effConfig;
        const finish = substitutions.lookUp(from);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const froms = places ?? pinned(new Records<Place>());
        const substitutionsFinish = substitutions.lookUp(into);
        let places2: Pinned<Records<Place>> | null;
        if (substitutionsFinish !== undefined) {
          const value = substitutionsFinish;
          places2 = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places2 = null;
        }
        const intos = places2 ?? pinned(new Records<Place>());
        for (const from2 of froms.all()) {
          for (const into of intos.all()) {
            effects.push({ kind: AliasingEffectKind.CreateFrom, from: pinned(from2.clone()), into: pinned(into.clone()) });
          }
        }
        break;
      }
      case AliasingEffectConfigKind.Assign: {
        const { from, into } = effConfig;
        const finish = substitutions.lookUp(from);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const froms = places ?? pinned(new Records<Place>());
        const substitutionsFinish = substitutions.lookUp(into);
        let places2: Pinned<Records<Place>> | null;
        if (substitutionsFinish !== undefined) {
          const value = substitutionsFinish;
          places2 = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places2 = null;
        }
        const intos = places2 ?? pinned(new Records<Place>());
        for (const from2 of froms.all()) {
          for (const into of intos.all()) {
            effects.push({ kind: AliasingEffectKind.Assign, from: pinned(from2.clone()), into: pinned(into.clone()) });
          }
        }
        break;
      }
      case AliasingEffectConfigKind.Alias: {
        const { from, into } = effConfig;
        const finish = substitutions.lookUp(from);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const froms = places ?? pinned(new Records<Place>());
        const substitutionsFinish = substitutions.lookUp(into);
        let places2: Pinned<Records<Place>> | null;
        if (substitutionsFinish !== undefined) {
          const value = substitutionsFinish;
          places2 = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places2 = null;
        }
        const intos = places2 ?? pinned(new Records<Place>());
        for (const from2 of froms.all()) {
          for (const into of intos.all()) {
            effects.push({ kind: AliasingEffectKind.Alias, from: pinned(from2.clone()), into: pinned(into.clone()) });
          }
        }
        break;
      }
      case AliasingEffectConfigKind.Capture: {
        const { from, into } = effConfig;
        const finish = substitutions.lookUp(from);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const froms = places ?? pinned(new Records<Place>());
        const substitutionsFinish = substitutions.lookUp(into);
        let places2: Pinned<Records<Place>> | null;
        if (substitutionsFinish !== undefined) {
          const value = substitutionsFinish;
          places2 = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places2 = null;
        }
        const intos = places2 ?? pinned(new Records<Place>());
        for (const from2 of froms.all()) {
          for (const into of intos.all()) {
            effects.push({ kind: AliasingEffectKind.Capture, from: pinned(from2.clone()), into: pinned(into.clone()) });
          }
        }
        break;
      }
      case AliasingEffectConfigKind.ImmutableCapture: {
        const { from, into } = effConfig;
        const finish = substitutions.lookUp(from);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const froms = places ?? pinned(new Records<Place>());
        const substitutionsFinish = substitutions.lookUp(into);
        let places2: Pinned<Records<Place>> | null;
        if (substitutionsFinish !== undefined) {
          const value = substitutionsFinish;
          places2 = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places2 = null;
        }
        const intos = places2 ?? pinned(new Records<Place>());
        for (const from2 of froms.all()) {
          for (const into of intos.all()) {
            effects.push({ kind: AliasingEffectKind.ImmutableCapture, from: pinned(from2.clone()), into: pinned(into.clone()) });
          }
        }
        break;
      }
      case AliasingEffectConfigKind.Impure: {
        const place = effConfig.place;
        const finish = substitutions.lookUp(place);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) {
          effects.push({
            kind: AliasingEffectKind.Impure,
            place: value,
            error: Rc.of<Pinned<CompilerDiagnostic>, Pinned<CompilerDiagnostic>>(
              CompilerDiagnostic.new(ErrorCategory.Purity, "Impure function call", null),
            ),
          });
        }
        break;
      }
      case AliasingEffectConfigKind.Mutate: {
        const value = effConfig.value;
        const finish = substitutions.lookUp(value);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) effects.push({ kind: AliasingEffectKind.Mutate, value, reason: null });
        break;
      }
      case AliasingEffectConfigKind.MutateTransitiveConditionally: {
        const value = effConfig.value;
        const finish = substitutions.lookUp(value);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) effects.push({ kind: AliasingEffectKind.MutateTransitiveConditionally, value });
        break;
      }
      case AliasingEffectConfigKind.Apply: {
        const { receiver: r, function_: f, mutatesFunction, args: a, into: i } = effConfig;
        const finish = substitutions.find(r);
        let place: Pinned<Place> | null;
        if (finish !== null) {
          const value = substitutions.rows.values.room[finish];
          place = value.length > 0 ? value.room[0] : null;
        } else {
          place = null;
        }
        const recv: Pinned<Place> | null = place !== null ? place.clone() : null;
        const substitutionsFinish = substitutions.lookUp(f);
        let place2: Pinned<Place> | null;
        if (substitutionsFinish !== undefined) {
          const value = substitutionsFinish;
          place2 = value.length > 0 ? value.room[0] : null;
        } else {
          place2 = null;
        }
        const func: Pinned<Place> | null = place2 !== null ? place2.clone() : null;
        const finish2 = substitutions.lookUp(i);
        let place3: Pinned<Place> | null;
        if (finish2 !== undefined) {
          const value = finish2;
          place3 = value.length > 0 ? value.room[0] : null;
        } else {
          place3 = null;
        }
        const into: Pinned<Place> | null = place3 !== null ? place3.clone() : null;
        if (recv !== null && func !== null && into !== null) {
          const applyArgs = pinned(astAllocVec<PlaceOrSpreadOrHole>());
          for (const arg of a.all()) {
            switch (arg.kind) {
              case ApplyArgConfigKind.Hole:
                applyArgs.push({ kind: PlaceOrSpreadOrHoleKind.Hole });
                break;
              case ApplyArgConfigKind.Place: {
                const name = arg.value;
                const places = substitutions.lookUp(name);
                if (places !== undefined) {
                  if (places.length > 0) {
                    const p = places.room[0];
                    applyArgs.push({ kind: PlaceOrSpreadOrHoleKind.Place, value: pinned(p.clone()) });
                  }
                }
                break;
              }
              case ApplyArgConfigKind.Spread: {
                const name = arg.place;
                const places = substitutions.lookUp(name);
                if (places !== undefined) {
                  if (places.length > 0) {
                    const p = places.room[0];
                    applyArgs.push({ kind: PlaceOrSpreadOrHoleKind.Spread, value: new SpreadPattern(p.clone()) });
                  }
                }
                break;
              }
            }
          }
          effects.push({
            kind: AliasingEffectKind.Apply,
            value: Rc.of<Pinned<ApplyEffect>, Pinned<ApplyEffect>>(
              new ApplyEffect(
                /* receiver */ recv.moved(),
                func.moved(),
                mutatesFunction,
                applyArgs.moved(),
                into.moved(),
                /* signature */ null,
                loc,
              ),
            ),
          });
        } else {
          return null;
        }
        break;
      }
    }
  }
  return effects;
}

/**
 * Build an AliasingSignature from a function expression's params/returns/aliasing effects.
 * Corresponds to TS `buildSignatureFromFunctionExpression`.
 */
function buildSignatureFromFunctionExpression(env: Pinned<Environment>, funcId: FunctionId): AliasingSignature {
  const innerFunc = env.functions.room[funcId];
  const params = pinned(astAllocVec<IdentifierId>());
  let rest: IdentifierId | null = null;
  for (const param of innerFunc.params.all()) {
    if (param.kind === ParamPatternKind.Place) params.push(param.value.identifier);
    else rest = param.value.place.identifier;
  }
  const returns = innerFunc.returns.identifier;
  const innerFuncAliasingEffects = innerFunc.aliasingEffects;
  const aliasingEffects2: Pinned<Vec<AliasingEffect>> | null =
    innerFuncAliasingEffects !== null ? vecOf(innerFuncAliasingEffects.all().map(x => cloneAliasingEffect(x))) : null;
  const aliasingEffects = aliasingEffects2 ?? pinned(astAllocVec<AliasingEffect>());
  const loc = innerFunc.loc;
  if (rest === null) {
    const temp = pinned(createTempPlace(env, loc));
    rest = temp.identifier;
  }
  return new AliasingSignature(/* receiver */ 0, params, rest, returns, aliasingEffects, /* temporaries */ astAllocVec2<Pinned<Place>>());
}

/**
 * Compute effects by substituting an AliasingSignature (IdentifierId-based)
 * with actual arguments. Corresponds to TS `computeEffectsForSignature`.
 */
function computeEffectsForAliasingSignature(
  env: Pinned<Environment>,
  signature: AliasingSignature,
  lvalue: Pinned<Place>,
  receiver: Pinned<Place>,
  args: Lasting<PlaceOrSpreadOrHole[]>,
  context: Lasting<Place[]>,
  loc: SourceLocation | null,
): Pinned<Vec<AliasingEffect>> | null {
  if (signature.params.length > args.length || (args.length > signature.params.length && signature.rest === null)) return null;
  const mutableSpreads = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
  const substitutions = pinned(HashMap.default2<IdentifierId, Pinned<Records<Place>>, typeof OfIdentifierId>(OfIdentifierId));
  substitutions.insert(signature.receiver, recordsOver(recordsOf([receiver.clone()])));
  substitutions.insert(signature.returns, recordsOver(recordsOf([lvalue.clone()])));
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.kind === PlaceOrSpreadOrHoleKind.Hole) continue;
    const place =
      arg.kind === PlaceOrSpreadOrHoleKind.Place
        ? arg.value
        : arg.kind === PlaceOrSpreadOrHoleKind.Spread
          ? arg.value.place
          : unreachable();
    const isSpread = (arg as PlaceOrSpreadOrHole).kind === PlaceOrSpreadOrHoleKind.Spread;
    if (!isSpread && i < signature.params.length) {
      substitutions.insert(signature.params.room[i], recordsOver(recordsOf([place.clone()])));
    } else {
      const restId = signature.rest;
      if (restId !== null) {
        const places = substitutions.getOrInsertWith(restId, () => new Records<Place>());
        places.push(place.clone());
      } else {
        return null;
      }
    }
    if (isSpread) {
      const ty = env.types.room[env.identifiers.room[place.identifier].type_];
      const mutateIterator = conditionallyMutateIterator(place, ty);
      if (mutateIterator !== null) mutableSpreads.insert(place.identifier);
    }
  }
  // Add context variable substitutions (identity mapping)
  for (const item of context) substitutions.insert(item.identifier, recordsOver(recordsOf([item.clone()])));
  // Create temporaries
  for (const temporary of signature.temporaries.all()) {
    const tempPlace = pinned(createTempPlace(env, receiver.loc));
    substitutions.insert(temporary.identifier, recordsOver(recordsOf([tempPlace])));
  }
  const effects = pinned(new Vec<AliasingEffect>());
  for (const eff of signature.effects.all()) {
    let from: Pinned<Place>;
    let into: Pinned<Place>;
    switch (eff.kind) {
      case AliasingEffectKind.MaybeAlias: {
        const { from: from2, into: into2 } = eff;
        from = from2;
        into = into2;
        break;
      }
      case AliasingEffectKind.Assign: {
        const { from: from2, into: into2 } = eff;
        from = from2;
        into = into2;
        break;
      }
      case AliasingEffectKind.ImmutableCapture: {
        const { from: from2, into: into2 } = eff;
        from = from2;
        into = into2;
        break;
      }
      case AliasingEffectKind.Alias: {
        const { from: from2, into: into2 } = eff;
        from = from2;
        into = into2;
        break;
      }
      case AliasingEffectKind.CreateFrom: {
        const { from: from2, into: into2 } = eff;
        from = from2;
        into = into2;
        break;
      }
      case AliasingEffectKind.Capture: {
        const { from: from2, into: into2 } = eff;
        from = from2;
        into = into2;
        break;
      }
      case AliasingEffectKind.Impure: {
        const { place, error } = eff;
        const finish = substitutions.lookUp(place.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) effects.push({ kind: AliasingEffectKind.Impure, place: value, error: Rc.another(error.it) });
        continue;
      }
      case AliasingEffectKind.MutateFrozen: {
        const { place, error } = eff;
        const finish = substitutions.lookUp(place.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) {
          effects.push({ kind: AliasingEffectKind.MutateFrozen, place: value, error: Rc.another(error.it) });
        }
        continue;
      }
      case AliasingEffectKind.MutateGlobal: {
        const { place, error } = eff;
        const finish = substitutions.lookUp(place.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) {
          effects.push({ kind: AliasingEffectKind.MutateGlobal, place: value, error: Rc.another(error.it) });
        }
        continue;
      }
      case AliasingEffectKind.Render: {
        const place = eff.place;
        const finish = substitutions.lookUp(place.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) effects.push({ kind: AliasingEffectKind.Render, place: value });
        continue;
      }
      case AliasingEffectKind.Mutate: {
        const { value, reason } = eff;
        const finish = substitutions.lookUp(value.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) effects.push({ kind: AliasingEffectKind.Mutate, value, reason });
        continue;
      }
      case AliasingEffectKind.MutateConditionally: {
        const value = eff.value;
        const finish = substitutions.lookUp(value.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) effects.push({ kind: AliasingEffectKind.MutateConditionally, value });
        continue;
      }
      case AliasingEffectKind.MutateTransitive: {
        const value = eff.value;
        const finish = substitutions.lookUp(value.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) effects.push({ kind: AliasingEffectKind.MutateTransitive, value });
        continue;
      }
      case AliasingEffectKind.MutateTransitiveConditionally: {
        const value = eff.value;
        const finish = substitutions.lookUp(value.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) effects.push({ kind: AliasingEffectKind.MutateTransitiveConditionally, value });
        continue;
      }
      case AliasingEffectKind.Freeze: {
        const { value, reason } = eff;
        const finish = substitutions.lookUp(value.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const values = places ?? pinned(new Records<Place>());
        for (const value of values.all()) {
          if (mutableSpreads.has(value.identifier))
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.todo("Support spread syntax for hook arguments", value.loc));
          effects.push({ kind: AliasingEffectKind.Freeze, value, reason });
        }
        continue;
      }
      case AliasingEffectKind.Create: {
        const { into, value, reason } = eff;
        const finish = substitutions.lookUp(into.identifier);
        let places: Pinned<Records<Place>> | null;
        if (finish !== undefined) {
          const value = finish;
          places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
        } else {
          places = null;
        }
        const intos = places ?? pinned(new Records<Place>());
        for (const into of intos.all()) effects.push({ kind: AliasingEffectKind.Create, into, value, reason });
        continue;
      }
      case AliasingEffectKind.Apply: {
        const apply = eff.value;
        const { receiver: r, function_: f, mutatesFunction: mf, args: a, into: i, signature: s } = apply.it.value;
        const finish = substitutions.find(r.identifier);
        let place: Pinned<Place> | null;
        if (finish !== null) {
          const value = substitutions.rows.values.room[finish];
          place = value.length > 0 ? value.room[0] : null;
        } else {
          place = null;
        }
        const recv: Pinned<Place> | null = place !== null ? place.clone() : null;
        const substitutionsFinish = substitutions.lookUp(f.identifier);
        let place2: Pinned<Place> | null;
        if (substitutionsFinish !== undefined) {
          const value = substitutionsFinish;
          place2 = value.length > 0 ? value.room[0] : null;
        } else {
          place2 = null;
        }
        const func: Pinned<Place> | null = place2 !== null ? place2.clone() : null;
        const finish2 = substitutions.lookUp(i.identifier);
        let place3: Pinned<Place> | null;
        if (finish2 !== undefined) {
          const value = finish2;
          place3 = value.length > 0 ? value.room[0] : null;
        } else {
          place3 = null;
        }
        const applyInto: Pinned<Place> | null = place3 !== null ? place3.clone() : null;
        if (recv !== null && func !== null && applyInto !== null) {
          const applyArgs = pinned(astAllocVec<PlaceOrSpreadOrHole>());
          for (const arg of a.all()) {
            switch (arg.kind) {
              case PlaceOrSpreadOrHoleKind.Hole:
                applyArgs.push({ kind: PlaceOrSpreadOrHoleKind.Hole });
                break;
              case PlaceOrSpreadOrHoleKind.Place: {
                const p = arg.value;
                const places = substitutions.lookUp(p.identifier);
                if (places !== undefined) {
                  if (places.length > 0) {
                    const place = places.room[0];
                    applyArgs.push({ kind: PlaceOrSpreadOrHoleKind.Place, value: pinned(place.clone()) });
                  }
                }
                break;
              }
              case PlaceOrSpreadOrHoleKind.Spread: {
                const sp = arg.value;
                const places = substitutions.lookUp(sp.place.identifier);
                if (places !== undefined) {
                  if (places.length > 0) {
                    const place = places.room[0];
                    applyArgs.push({ kind: PlaceOrSpreadOrHoleKind.Spread, value: new SpreadPattern(place.clone()) });
                  }
                }
                break;
              }
            }
          }
          effects.push({
            kind: AliasingEffectKind.Apply,
            value: Rc.of<Pinned<ApplyEffect>, Pinned<ApplyEffect>>(
              new ApplyEffect(
                /* receiver */ recv.moved(),
                func.moved(),
                /* mutatesFunction */ mf,
                applyArgs.moved(),
                applyInto.moved(),
                /* signature */ s !== null ? s.clone() : null,
                loc,
              ),
            ),
          });
        } else {
          // Not supported in signature substitution
          return null;
        }
        continue;
      }
      case AliasingEffectKind.CreateFunction:
        return null;
    }
    const from2 = from;
    const into2 = into;
    const finish = substitutions.lookUp(from2.identifier);
    let places: Pinned<Records<Place>> | null;
    if (finish !== undefined) {
      const value = finish;
      places = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
    } else {
      places = null;
    }
    const fromPlaces = places ?? pinned(new Records<Place>());
    const substitutionsFinish = substitutions.lookUp(into2.identifier);
    let places2: Pinned<Records<Place>> | null;
    if (substitutionsFinish !== undefined) {
      const value = substitutionsFinish;
      places2 = recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone())));
    } else {
      places2 = null;
    }
    const toPlaces = places2 ?? pinned(new Records<Place>());
    for (const fromPlace of fromPlaces.all()) {
      for (const toPlace of toPlaces.all()) {
        const aliasingEffect = eff as AliasingEffect;
        let aliasingEffect2: AliasingEffect;
        switch (aliasingEffect.kind) {
          case AliasingEffectKind.MaybeAlias:
            aliasingEffect2 = { kind: AliasingEffectKind.MaybeAlias, from: pinned(fromPlace.clone()), into: pinned(toPlace.clone()) };
            break;
          case AliasingEffectKind.Assign:
            aliasingEffect2 = { kind: AliasingEffectKind.Assign, from: pinned(fromPlace.clone()), into: pinned(toPlace.clone()) };
            break;
          case AliasingEffectKind.ImmutableCapture:
            aliasingEffect2 = {
              kind: AliasingEffectKind.ImmutableCapture,
              from: pinned(fromPlace.clone()),
              into: pinned(toPlace.clone()),
            };
            break;
          case AliasingEffectKind.Alias:
            aliasingEffect2 = { kind: AliasingEffectKind.Alias, from: pinned(fromPlace.clone()), into: pinned(toPlace.clone()) };
            break;
          case AliasingEffectKind.CreateFrom:
            aliasingEffect2 = { kind: AliasingEffectKind.CreateFrom, from: pinned(fromPlace.clone()), into: pinned(toPlace.clone()) };
            break;
          case AliasingEffectKind.Capture:
            aliasingEffect2 = { kind: AliasingEffectKind.Capture, from: pinned(fromPlace.clone()), into: pinned(toPlace.clone()) };
            break;
          default:
            unreachable();
        }
        effects.push(aliasingEffect2);
      }
    }
  }
  return effects;
}

/**
 * TS has `[...set][0]`, the reason that was inserted first, which a set of bits does not know.
 * It is for the `Create` among the effects of an instruction, whose reason nothing reads: the
 * value itself has the whole set, and `getWriteErrorReason` chooses from that.
 */
function primaryReason(reasons: u16): ValueReason {
  "use inline";
  for (const r of bitsIn(u64(reasons)).map(x => x as ValueReason)) if (r !== ValueReason.Other) return r;
  return ValueReason.Other;
}

function getWriteErrorReason(abstractValue: AbstractValue): string {
  if ((abstractValue.reason & (1 << ValueReason.Global)) !== 0)
    return "Modifying a variable defined outside a component or hook is not allowed. Consider using an effect";
  if ((abstractValue.reason & (1 << ValueReason.JsxCaptured)) !== 0)
    return "Modifying a value used previously in JSX is not allowed. Consider moving the modification before the JSX";
  if ((abstractValue.reason & (1 << ValueReason.Context)) !== 0) return "Modifying a value returned from 'useContext()' is not allowed.";
  if ((abstractValue.reason & (1 << ValueReason.KnownReturnSignature)) !== 0)
    return "Modifying a value returned from a function whose return value should not be mutated";
  if ((abstractValue.reason & (1 << ValueReason.ReactiveFunctionArgument)) !== 0)
    return "Modifying component props or hook arguments is not allowed. Consider using a local variable instead";
  if ((abstractValue.reason & (1 << ValueReason.State)) !== 0)
    return "Modifying a value returned from 'useState()', which should not be modified directly. Use the setter function to update instead";
  if ((abstractValue.reason & (1 << ValueReason.ReducerState)) !== 0)
    return "Modifying a value returned from 'useReducer()', which should not be modified directly. Use the dispatch function to update instead";
  if ((abstractValue.reason & (1 << ValueReason.Effect)) !== 0)
    return "Modifying a value used previously in an effect function or as an effect dependency is not allowed. Consider moving the modification before calling useEffect()";
  if ((abstractValue.reason & (1 << ValueReason.HookCaptured)) !== 0)
    return "Modifying a value previously passed as an argument to a hook is not allowed. Consider moving the modification before calling the hook";
  if ((abstractValue.reason & (1 << ValueReason.HookReturn)) !== 0)
    return "Modifying a value returned from a hook is not allowed. Consider moving the modification into the hook where the value is constructed";
  return "This modifies a variable that React considers immutable";
}

function conditionallyMutateIterator(place: Pinned<Place>, ty: Type): AliasingEffect | null {
  if (!isBuiltinCollectionType(ty)) return { kind: AliasingEffectKind.MutateTransitiveConditionally, value: pinned(place.clone()) };
  return null;
}

function isBuiltinCollectionType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Object && ty.shapeId !== null) {
    const id = ty.shapeId;
    if (id === BUILT_IN_ARRAY_ID || id === BUILT_IN_SET_ID || id === BUILT_IN_MAP_ID) return true;
  }
  return false;
}

function getFunctionCallSignature(env: Pinned<Environment>, calleeId: IdentifierId): Pinned<FunctionSignature> | null {
  "use inline";
  const ty = env.types.room[env.identifiers.room[calleeId].type_];
  const functionSignature = env.getFunctionSignature(ty);
  return functionSignature !== null ? functionSignature.clone() : null;
}

function isRefOrRefValueForId(env: Pinned<Environment>, id: IdentifierId): boolean {
  "use inline";
  const ty = env.types.room[env.identifiers.room[id].type_];
  return isRefOrRefValue(ty);
}

function getHookKindForType(env: Pinned<Environment>, ty: Type): HookKind | null {
  return env.getHookKindForType(ty);
}

/** Format a Type for printPlace-style output, matching TS's `printType()`. */
function formatTypeForPrint(ty: Type): string {
  if (!threadHasStack()) return "";
  switch (ty.kind) {
    case TypeCase.Primitive:
      return "";
    case TypeCase.Function: {
      const { shapeId, returnType } = ty;
      if (shapeId !== null) {
        const ret = formatTypeForPrint(returnType.value);
        if (ret === "") {
          return `:TFunction<${shapeId}>()`;
        }
        return `:TFunction<${shapeId}>():  ${ret}`;
      }
      return ":TFunction";
    }
    case TypeCase.Object: {
      const shapeId = ty.shapeId;
      if (shapeId !== null) {
        return `:TObject<${shapeId}>`;
      }
      return ":TObject";
    }
    case TypeCase.Poly:
      return ":TPoly";
    case TypeCase.Phi:
      return ":TPhi";
    case TypeCase.Property:
      return ":TProperty";
    case TypeCase.TypeVar:
      return "";
    case TypeCase.ObjectMethod:
      return ":TObjectMethod";
  }
}

function isPhiWithJsx(ty: Type): boolean {
  if (ty.kind === TypeCase.Phi) {
    const operands = ty.operands;
    return operands.some(x => isJsxType(x));
  }
  return false;
}

function placeOrSpreadToHole(pos: PlaceOrSpread): PlaceOrSpreadOrHole {
  "use inline";
  if (pos.kind === PlaceOrSpreadKind.Place) return { kind: PlaceOrSpreadOrHoleKind.Place, value: pinned(pos.value.clone()) };
  return { kind: PlaceOrSpreadOrHoleKind.Spread, value: pinned(pos.value.clone()) };
}

/** Each with whether it is spread. */
function buildApplyOperands(
  receiver: Pinned<Place>,
  function_: Pinned<Place>,
  args: Lasting<PlaceOrSpreadOrHole[]>,
): Vec<[Pinned<Place>, boolean]> {
  const result = pinned(new Vec<[Pinned<Place>, boolean]>(96));
  result.push([receiver, false]);
  result.push([function_, false]);
  for (const arg of args) {
    switch (arg.kind) {
      case PlaceOrSpreadOrHoleKind.Hole:
        continue;
      case PlaceOrSpreadOrHoleKind.Place: {
        const p = arg.value;
        result.push([p, false]);
        break;
      }
      case PlaceOrSpreadOrHoleKind.Spread: {
        const s = arg.value;
        result.push([s.place, true]);
        break;
      }
    }
  }
  return result.moved();
}

function createTempPlace(env: Pinned<Environment>, loc: SourceLocation | null): Place {
  "use inline";
  const id = env.nextIdentifierId();
  env.identifiers.room[id].loc = loc;
  return new Place(/* identifier */ id, Effect.Unknown, /* reactive */ false, loc);
}

/**
 * Pattern item helper for Destructure.
 *
 * NOTE: This cannot use `visitors::each_pattern_operand` because callers need
 * to distinguish Place from Spread elements — Spread elements get different
 * aliasing effects (Create + Capture) vs Place elements (Create or CreateFrom).
 */
const enum PatternItemKind {
  Place,
  Spread,
}
type PatternItem =
  | { readonly kind: PatternItemKind.Place; readonly value: Pinned<Place> }
  | { readonly kind: PatternItemKind.Spread; readonly value: Pinned<Place> };

function eachPatternItems(pattern: Pattern): Vec<PatternItem> {
  const items = pinned(new Vec<PatternItem>());
  if (pattern.kind === PatternKind.Array) {
    const arr = pattern.value;
    for (const el of arr.items.all()) {
      switch (el.kind) {
        case ArrayPatternElementKind.Place:
          items.push({ kind: PatternItemKind.Place, value: el.value });
          break;
        case ArrayPatternElementKind.Spread:
          items.push({ kind: PatternItemKind.Spread, value: el.value.place });
          break;
        case ArrayPatternElementKind.Hole:
          break;
      }
    }
  } else {
    const obj = pattern.value;
    for (const prop of obj.properties.all()) {
      if (prop.kind === ObjectPropertyOrSpreadKind.Property) items.push({ kind: PatternItemKind.Place, value: prop.value.place });
      else items.push({ kind: PatternItemKind.Spread, value: prop.value.place });
    }
  }
  return items.moved();
}

class OfValueKey {
  static hashOne(self: ValueKey): u64 {
    "use inline";
    return partsHashOne<ValueKey>(self, valueKeyHash_992);
  }

  static eq(self: ValueKey, other: ValueKey): boolean {
    "use inline";
    return valueKeyEq(self, other);
  }
}

class OfValueId {
  static hashOne(self: ValueId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

// From src/react_compiler/inference/infer_mutation_aliasing_effects.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
