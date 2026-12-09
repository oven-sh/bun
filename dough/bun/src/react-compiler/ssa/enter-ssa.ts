"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, filled, madeTimes, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { subarray, u64, wrapU64 } from "dough";
import { astAllocTake2, astAllocVec, astAllocVec2 } from "../../bun-alloc/index.ts";
import { OfU644 } from "../../common/manuals.ts";
import { ownPosition } from "../../common/traits.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { CompilerDiagnostic, ErrorCategory, ThrownCompilerDiagnostic, coldDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import {
  type IdMap,
  idMapBlockIdBasicBlockAstAllocDefault_Default,
  idMapBlockIdHirPlaceAstAllocDefault_Default,
  idMapEntriesInsert_BlockIdUnit,
  idMapEntriesValues_BlockIdBasicBlock,
  idMapInsert_BlockIdHirPlace,
} from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  Effect,
  type FunctionId,
  HIR,
  HirFunction,
  type IdentifierId,
  type Instruction,
  type InstructionValue,
  InstructionValueKind,
  OfIdentifierId,
  type ParamPattern,
  Phi,
  Place,
  ReactFunctionType,
  type Terminal,
  identifierIdCmp,
  identifierNameValue,
  paramPatternPlaceMut,
} from "../hir/index.ts";
import {
  eachTerminalSuccessor,
  forEachInstructionLvalueMut,
  forEachInstructionValueOperandMut,
  forEachTerminalOperandMut,
} from "../hir/visitors.ts";
import { indexMapGet, indexMapGetMut, indexSetClear, indexSetInsert, indexSetIsEmpty, newIndexMap } from "../index.ts";
import { nestedTooDeeply } from "../lowering/index.ts";

class IncompletePhi implements Value {
  constructor(
    readonly oldPlace: Inline<Pinned<Place>>,
    readonly newPlace: Inline<Pinned<Place>>,
  ) {}

  moved(): IncompletePhi {
    return new IncompletePhi(this.oldPlace.moved(), this.newPlace.moved());
  }

  become(this: Pinned<IncompletePhi>, other: IncompletePhi): void {
    this.oldPlace.become(other.oldPlace);
    this.newPlace.become(other.newPlace);
  }
}

const NO_BLOCK: BlockId = 0xffffffff;

class Newest implements Value {
  constructor(
    /** The block that the variable was last set for, and to what. */
    readonly set: [BlockId, IdentifierId],
    /** The block that last remembered it since, and as what. */
    readonly remembered: [BlockId, IdentifierId],
  ) {}

  withRemembered(value: [BlockId, IdentifierId]): Newest {
    "use inline";
    return new Newest(this.set, value);
  }
}

const DEFINITIONS_NOTHING: Newest = new Newest([NO_BLOCK, 0], [NO_BLOCK, 0]);

/** What each variable is at the end of each block. */
class Definitions implements Value {
  constructor(
    /** Indexed by the `IdentifierId.0` of the variable. */
    readonly newest: Inline<Pinned<Vec<Newest>>>,
    /** What it was last set to for the other blocks. */
    readonly others: Inline<Pinned<HashMap<u64, IdentifierId, typeof OfU644>>>,
    /** Indexed by `BlockId.0`: a bit for each variable, modulo 64, that `others` may have for the block. */
    readonly inOthers: Inline<Pinned<Vec<u64>>>,
    /** The phis whose operands are being looked up, by ascending id, and whether `get` has returned that id. */
    readonly phisInTheMaking: Inline<Pinned<Vec<[IdentifierId, boolean]>>>,
  ) {}

  static new(numBlocks: usize, numIdentifiers: usize): Definitions {
    "use inline";
    return new Definitions(
      vecOf(filled(numIdentifiers, DEFINITIONS_NOTHING)),
      /* others */ HashMap.default2(OfU644),
      /* inOthers */ vecOf<u64>(filled<u64>(numBlocks, 0n)),
      /* phisInTheMaking */ new Vec<[u32, boolean]>(),
    );
  }

  /** The only way to read a definition for use. */
  get(this: Pinned<Definitions>, blockId: BlockId, old: IdentifierId): IdentifierId | null {
    "use inline";
    const new_ = this.peek(blockId, old);
    if (new_ === null) return null;
    if (this.phisInTheMaking.length !== 0) this.wasRead(new_);
    return new_;
  }

  peek(this: Pinned<Definitions>, blockId: BlockId, old: IdentifierId): IdentifierId | null {
    if (old < this.newest.length) {
      const newest = this.newest.room[old];
      if (newest.set[0] === blockId) return newest.set[1];
    }
    if (old < this.newest.length) {
      const newest = this.newest.room[old];
      if (newest.remembered[0] === blockId) return newest.remembered[1];
    }
    if ((this.inOthers.room[blockId] & wrapU64(1n << u64(old % 64))) === 0n) return null;
    const result = key(blockId, old);
    return this.others.get(result);
  }

  wasRead(this: Pinned<Definitions>, new_: IdentifierId): void {
    const phi = searchBy(this.phisInTheMaking.all(), x => identifierIdCmp(x[0], new_));
    if (!(phi instanceof ThrownUsize)) this.phisInTheMaking.room[phi] = [this.phisInTheMaking.room[phi][0], true];
  }

  set(this: Pinned<Definitions>, blockId: BlockId, old: IdentifierId, new_: IdentifierId): void {
    if (old >= this.newest.length) this.newest.resize(old + 1, DEFINITIONS_NOTHING);
    const old2 = this.newest.room[old];
    this.newest.room[old] = new Newest([blockId, new_], [NO_BLOCK, 0]);
    const [block, was]: [BlockId, IdentifierId] = old2.set;
    if (block !== blockId && block !== NO_BLOCK) {
      if (this.others.rows.keys.length === 0) this.others.reserve(this.inOthers.length);
      this.others.insert(key(block, old), was);
      this.inOthers.room[block] |= wrapU64(1n << u64(old % 64));
    }
  }

  /** `set`, of what can be found again: it is forgotten when another block remembers the variable. */
  remember(this: Pinned<Definitions>, blockId: BlockId, old: IdentifierId, new_: IdentifierId): void {
    "use inline";
    if (old < this.newest.length) this.newest.room[old] = this.newest.room[old].withRemembered([blockId, new_]);
  }

  /** `phi` is newer than all ids so far. */
  beginPhi(this: Pinned<Definitions>, phi: IdentifierId): void {
    this.phisInTheMaking.push([phi, false]);
  }

  /** Whether `get` has returned the id of the phi that was begun last. */
  endPhi(this: Pinned<Definitions>): boolean {
    "use inline";
    const identifierId = this.phisInTheMaking.length > 0 ? this.phisInTheMaking.pop() : null;
    return identifierId === null || identifierId[1];
  }
}

function key(blockId: BlockId, old: IdentifierId): u64 {
  "use inline";
  return wrapU64(u64(blockId) << 32n) | u64(old);
}

class State implements Value {
  constructor(readonly incompletePhis: Inline<Pinned<Records<IncompletePhi>>>) {}
}

/** A block whose predecessors `getIdAt` is looking in. */
const enum LookupKind {
  OnePredecessor,
  /** As `OnePredecessor`, but it is looking in its top. */
  Top,
  Phi,
}
type Lookup =
  | { readonly kind: LookupKind.OnePredecessor; readonly value: BlockId }
  | { readonly kind: LookupKind.Top; readonly value: BlockId }
  | {
      readonly kind: LookupKind.Phi;
      readonly blockId: BlockId;
      readonly newId: IdentifierId;
      readonly operands: Pinned<Vec<IdentifierId>>;
    };

/** The tops of the blocks, other than tops, that write a variable. */
const enum WrittenBelowKind {
  None,
  One,
  Many,
}
type WrittenBelow =
  | { readonly kind: WrittenBelowKind.None }
  | { readonly kind: WrittenBelowKind.One; readonly value: BlockId }
  | { readonly kind: WrittenBelowKind.Many };

class SSABuilder implements Value {
  constructor(
    /** Indexed by `BlockId.0`. `Some`: the block was started. */
    readonly states: Inline<Pinned<Vec<Pinned<State> | null>>>,
    readonly definitions: Inline<Pinned<Definitions>>,
    /** Not where the entry has a predecessor: then a variable can be a phi of nothing but phis. */
    public leavesOutTrivialPhis: boolean,
    public current: BlockId | null,
    /** Indexed by `BlockId.0`: `SSABuilder.top`, once it was asked for. */
    readonly tops: Inline<Pinned<Vec<BlockId | null>>>,
    /** Indexed by the `IdentifierId.0` of the variable. */
    readonly writtenBelow: Inline<Pinned<Vec<WrittenBelow>>>,
    /** Indexed by `BlockId.0`: how many, and the predecessor that was counted last. */
    readonly unsealedPreds: Inline<Pinned<Vec<[u32, BlockId] | null>>>,
    /** Indexed by `BlockId.0`: from where to where in `preds`. Empty = no preds / not registered. */
    readonly blockPreds: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly preds: Inline<Pinned<Vec<BlockId>>>,
    readonly unknown_: Inline<Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>>,
    /** Indexed by `BlockId.0`. */
    readonly pendingPhis: Inline<Pinned<Vec<Pinned<Records<Phi>>>>>,
    readonly processedFunctions: Inline<Pinned<Vec<FunctionId>>>,
    /** Empty between the calls of `getIdAt`. */
    readonly lookups: Inline<Pinned<Vec<Lookup>>>,
  ) {}

  static new(numBlocks: usize, numIdentifiers: usize): SSABuilder {
    const states = pinned(roomy<Pinned<State> | null>(numBlocks));
    states.resizeWith(numBlocks, () => null);
    const each = pinned(new Records<Phi>());
    return new SSABuilder(
      states.moved(),
      Definitions.new(numBlocks, numIdentifiers),
      /* leavesOutTrivialPhis */ false,
      /* current */ null,
      /* tops */ vecOf<u32 | null>(filled<u32 | null>(numBlocks, null)),
      vecOf(filled(numIdentifiers, { kind: WrittenBelowKind.None })),
      /* unsealedPreds */ vecOf<[u32, u32] | null>(filled<[u32, u32] | null>(numBlocks, null)),
      /* blockPreds */ vecOf<[u32, u32]>(filled<[u32, u32]>(numBlocks, [0, 0])),
      /* preds */ roomy<u32>(numBlocks),
      /* unknown_ */ HashSet.default2(OfIdentifierId),
      vecOf(madeTimes(numBlocks, () => recordsOver(recordsMade(each.length, i => each.room[i].clone())))),
      /* processedFunctions */ new Vec<u32>(),
      /* lookups */ new Vec<Lookup>(),
    );
  }

  defineFunction(this: Pinned<SSABuilder>, func: Pinned<HirFunction>): void {
    const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(all.length, entriesValues.length);
    for (let i = 0; i < count; i++) {
      const id = all[i];
      const block = entriesValues[i];
      const start = this.preds.length;
      for (const item of block.preds.keys<true, Vec<true>, true>()) this.preds.push(item);
      this.blockPreds.room[id] = [start, this.preds.length];
    }
  }

  withPreds(this: Pinned<SSABuilder>, blockId: BlockId): Lasting<BlockId[]> {
    "use inline";
    const [start, end] = this.blockPreds.room[blockId];
    return subarray(this.preds.room, start, end);
  }

  /**
   * Whether what a variable is at the end of the block, which does not write it, is what it is
   * at the end of its one predecessor.
   */
  passesOn(this: Pinned<SSABuilder>, blockId: BlockId): boolean {
    "use inline";
    if (this.withPreds(blockId).length !== 1) return false;
    const unsealedPred = this.unsealedPreds.room[blockId];
    return unsealedPred === null || unsealedPred[0] === 0;
  }

  /** The block itself, or the nearest above it that does not pass on. */
  top(this: Pinned<SSABuilder>, blockId: BlockId): BlockId {
    "use inline";
    const top = this.tops.room[blockId];
    if (top !== null) return top;
    return this.findTop(blockId);
  }

  findTop(this: Pinned<SSABuilder>, blockId: BlockId): BlockId {
    let top: BlockId = blockId;
    for (;;) {
      const known = this.tops.room[top];
      if (known !== null) {
        top = known;
        break;
      }
      if (!this.passesOn(top)) break;
      top = this.withPreds(top)[0];
    }
    let below: BlockId = blockId;
    while (this.tops.room[below] === null) {
      this.tops.room[below] = top;
      if (below !== top) below = this.withPreds(below)[0];
    }
    return top;
  }

  isStarted(this: Pinned<SSABuilder>, blockId: BlockId): boolean {
    return this.states.room[blockId] !== null;
  }

  makeId(this: Pinned<SSABuilder>, oldId: IdentifierId, env: Pinned<Environment>): IdentifierId {
    const newId = env.nextIdentifierId();
    const old = env.identifiers.room[oldId];
    const declarationId = old.declarationId;
    const name = old.name;
    const loc = old.loc;
    const newIdent = env.identifiers.room[newId];
    newIdent.declarationId = declarationId;
    newIdent.name = name;
    newIdent.loc = loc;
    return newId;
  }

  /** The identifier that is to stand in `oldPlace`, which is written. */
  definePlace(this: Pinned<SSABuilder>, oldPlace: Pinned<Place>, env: Pinned<Environment>): IdentifierId {
    const oldId = oldPlace.identifier;
    if (this.unknown_.has(oldId)) {
      const ident = env.identifiers.room[oldId];
      const identName = ident.name;
      const name = identName !== null ? `${asUtf8(identifierNameValue(identName))}$${oldId}` : `$${oldId}`;
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.from(
          coldDiagnostic(
            ErrorCategory.Todo,
            "[hoisting] EnterSSA: Expected identifier to be defined before being used",
            `Identifier ${name} is undefined`,
            oldPlace.loc,
          ),
        ),
      );
    }
    const newId = this.makeId(oldId, env);
    const current = this.current!;
    this.definitions.set(current, oldId, newId);
    const top = this.top(current);
    if (top !== current) {
      if (oldId >= this.writtenBelow.length) this.writtenBelow.resize(oldId + 1, { kind: WrittenBelowKind.None });
      const item = this.writtenBelow.room[oldId];
      let writtenBelow: WrittenBelow;
      if (item.kind === WrittenBelowKind.None) {
        writtenBelow = { kind: WrittenBelowKind.One, value: top };
      } else {
        if (item.kind === WrittenBelowKind.One && item.value === top) writtenBelow = { kind: WrittenBelowKind.One, value: top };
        else writtenBelow = { kind: WrittenBelowKind.Many };
      }
      this.writtenBelow.room[oldId] = writtenBelow as WrittenBelow;
    }
    return newId;
  }

  /**
   * A function's context places capture a *binding*, not a value: the
   * variable is only read when the function is later called, so a context
   * place may reference a binding that is declared after the function
   * expression itself (eg `const colgroup = useMemo(() => <colgroup>...)`,
   * where the JSX tag name resolves to the variable being assigned). Unmark
   * such identifiers so the later declaration doesn't error; if the function
   * body actually *reads* the variable before it is defined, visiting the
   * body re-marks it and the hoisting bailout in define_place still applies.
   */
  unmarkUnknown(this: Pinned<SSABuilder>, id: IdentifierId): void {
    this.unknown_.remove(id);
  }

  /** The identifier that is to stand in `oldPlace`, which is read. */
  getPlace(this: Pinned<SSABuilder>, oldPlace: Pinned<Place>, env: Pinned<Environment>): IdentifierId {
    "use inline";
    const currentId = this.current!;
    const newId = this.definitions.get(currentId, oldPlace.identifier);
    if (newId !== null) return newId;
    return this.getIdAt(oldPlace, currentId, env);
  }

  getIdAt(this: Pinned<SSABuilder>, oldPlace: Pinned<Place>, blockId: BlockId, env: Pinned<Environment>): IdentifierId {
    const oldId = oldPlace.identifier;
    const lookups = pinned(this.lookups.taken());
    let blockId2: BlockId = blockId;
    for (;;) {
      let result: IdentifierId | ThrownEnterSsaLookup;
      try {
        result = this.lookIn(oldPlace, blockId2, env);
      } catch (e) {
        if (!(e instanceof ThrownEnterSsaLookup)) throw e;
        result = e;
      }
      let identifierId: IdentifierId;
      if (!(result instanceof ThrownEnterSsaLookup)) {
        identifierId = result;
      } else {
        const lookup = result.error;
        const below = blockId2;
        blockId2 = this.withPreds(below)[0];
        if (lookup.kind === LookupKind.Phi) {
          lookups.push(lookup);
          continue;
        }
        const found = this.definitions.get(blockId2, oldId);
        if (found !== null) {
          this.definitions.remember(below, oldId, found);
          identifierId = found;
        } else {
          const top = this.topToLookIn(blockId2, oldId);
          if (top !== null) {
            blockId2 = top;
            lookups.push({ kind: LookupKind.Top, value: below });
          } else {
            lookups.push(lookup);
          }
          continue;
        }
      }
      let found: IdentifierId = identifierId;
      // What was found is what the variable is at the end of a predecessor of the last of `lookups`.
      for (;;) {
        const lookup = lookups.length > 0 ? lookups.pop() : null;
        if (lookup === null) {
          this.lookups.become(lookups);
          return found;
        }
        if (lookup !== null && lookup.kind === LookupKind.OnePredecessor) {
          const blockId = lookup.value;
          this.definitions.set(blockId, oldId, found);
        } else if (lookup !== null && lookup.kind === LookupKind.Top) {
          const blockId = lookup.value;
          this.definitions.remember(blockId, oldId, found);
        } else {
          if (!(lookup !== null && lookup.kind === LookupKind.Phi)) unreachable();
          const { blockId: phiBlock, newId, operands } = lookup;
          operands.push(found);
          const all = this.withPreds(phiBlock);
          const at = operands.length;
          if (at < all.length) {
            blockId2 = all[at];
            lookups.push({ kind: LookupKind.Phi, blockId: phiBlock, newId, operands });
            break;
          }
          found = this.finishPhi(phiBlock, oldPlace, newId, operands.all());
        }
      }
    }
  }

  /**
   * The top of the block, if the variable is at the end of the block what it is at the end of
   * the top. Then none of the blocks between need remember it.
   */
  topToLookIn(this: Pinned<SSABuilder>, blockId: BlockId, oldId: IdentifierId): BlockId | null {
    const top = this.top(blockId);
    const writtenBelow = oldId < this.writtenBelow.length ? this.writtenBelow.room[oldId] : null;
    const isWrittenBetween =
      writtenBelow === null || (writtenBelow !== null && writtenBelow.kind === WrittenBelowKind.None)
        ? false
        : writtenBelow !== null && writtenBelow.kind === WrittenBelowKind.One
          ? writtenBelow.value === top
          : true;
    // A variable that is unknown is marked so once for all the blocks that have asked.
    if (isWrittenBetween || (this.withPreds(top).length === 0 && this.definitions.peek(top, oldId) === null)) return null;
    return top;
  }

  /** What `oldPlace` is at the end of the block, or that it depends on its predecessors. Then it has one at least. */
  lookIn(this: Pinned<SSABuilder>, oldPlace: Pinned<Place>, blockId: BlockId, env: Pinned<Environment>): IdentifierId {
    const newId = this.definitions.get(blockId, oldPlace.identifier);
    if (newId !== null) return newId;
    const predsLen = this.withPreds(blockId).length;
    if (predsLen === 0) {
      this.unknown_.insert(oldPlace.identifier);
      return oldPlace.identifier;
    }
    const unsealedPred = this.unsealedPreds.room[blockId];
    const unsealed = unsealedPred !== null ? unsealedPred[0] : 0;
    if (unsealed > 0) {
      const newId = this.makeId(oldPlace.identifier, env);
      const newPlace = pinned(new Place(/* identifier */ newId, oldPlace.effect, oldPlace.reactive, oldPlace.loc));
      const state = this.states.room[blockId]!;
      state.incompletePhis.push(new IncompletePhi(oldPlace.clone(), newPlace.moved()));
      this.definitions.set(blockId, oldPlace.identifier, newId);
      return newId;
    }
    if (predsLen === 1) throw new ThrownEnterSsaLookup({ kind: LookupKind.OnePredecessor, value: blockId });
    const newId2 = this.makeId(oldPlace.identifier, env);
    this.definitions.set(blockId, oldPlace.identifier, newId2);
    this.definitions.beginPhi(newId2);
    throw new ThrownEnterSsaLookup({ kind: LookupKind.Phi, blockId, newId: newId2, operands: new Vec<u32>(64) });
  }

  /** What `oldPlace` is at the end of the block, now that it is known for each predecessor. */
  finishPhi(
    this: Pinned<SSABuilder>,
    blockId: BlockId,
    oldPlace: Pinned<Place>,
    newId: IdentifierId,
    operands: Lasting<IdentifierId[]>,
  ): IdentifierId {
    const wasRead = this.definitions.endPhi();
    // Braun et al.'s trivial phi, where nothing has its id yet: EliminateRedundantPhi would put `same` for it.
    if (this.leavesOutTrivialPhis && !wasRead && operands.length > 0) {
      const same = operands[0];
      if (operands.every(x => x === same)) {
        this.definitions.set(blockId, oldPlace.identifier, same);
        return same;
      }
    }
    const newPlace = pinned(new Place(/* identifier */ newId, oldPlace.effect, oldPlace.reactive, oldPlace.loc));
    this.pushPhi(blockId, oldPlace, newPlace, operands);
    return newId;
  }

  /** What `oldPlace` is at the end of each predecessor of the block, in their order. */
  phiOperands(this: Pinned<SSABuilder>, blockId: BlockId, oldPlace: Pinned<Place>, env: Pinned<Environment>): Vec<IdentifierId> {
    const end = this.withPreds(blockId).length;
    const all = pinned(new Vec<u32>(64));
    all.reserve(end);
    for (let i = 0; i < end; i++) all.push(this.getIdAt(oldPlace, this.withPreds(blockId)[i], env));
    return all.moved();
  }

  addPhi(this: Pinned<SSABuilder>, blockId: BlockId, oldPlace: Pinned<Place>, newPlace: Pinned<Place>, env: Pinned<Environment>): void {
    "use inline";
    const operands = pinned(this.phiOperands(blockId, oldPlace, env));
    this.pushPhi(blockId, oldPlace, newPlace, operands.all());
  }

  pushPhi(
    this: Pinned<SSABuilder>,
    blockId: BlockId,
    oldPlace: Pinned<Place>,
    newPlace: Pinned<Place>,
    operands: Lasting<IdentifierId[]>,
  ): void {
    const preds = this.withPreds(blockId);
    const predDefs = pinned(newIndexMap(idMapBlockIdHirPlaceAstAllocDefault_Default));
    const count = Math.min(preds.length, operands.length);
    for (let i = 0; i < count; i++) {
      const predBlockId = preds[i];
      const predId = operands[i];
      idMapInsert_BlockIdHirPlace(
        predDefs,
        predBlockId,
        new Place(/* identifier */ predId, oldPlace.effect, oldPlace.reactive, oldPlace.loc),
      );
    }
    const phi = pinned(new Phi(newPlace.clone(), predDefs.moved()));
    this.pendingPhis.room[blockId].push(phi);
  }

  fixIncompletePhis(this: Pinned<SSABuilder>, blockId: BlockId, env: Pinned<Environment>): void {
    const incompletePhis = pinned(this.states.room[blockId]!.incompletePhis.moved());
    this.states.room[blockId]!.incompletePhis.become(new Records<IncompletePhi>());
    for (const incompletePhi of incompletePhis.all()) this.addPhi(blockId, incompletePhi.oldPlace, incompletePhi.newPlace, env);
  }

  startBlock(this: Pinned<SSABuilder>, blockId: BlockId): void {
    "use inline";
    this.current = blockId;
    this.states.room[blockId] = pinned(new State(new Records<IncompletePhi>()));
  }
}

export function enterSsa(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const numBlocks = env.nextBlockIdCounter;
  const builder = pinned(SSABuilder.new(numBlocks, env.identifiers.length));
  builder.defineFunction(func);
  const rootEntry = func.body.entry;
  builder.leavesOutTrivialPhis = indexSetIsEmpty(
    indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      rootEntry,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!.preds,
  );
  enterSsaImpl(func, builder, env, rootEntry);
  if (!env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  // Apply all pending phis to the actual blocks
  applyPendingPhis(func, env, builder);
}

function applyPendingPhis(func: Pinned<HirFunction>, env: Pinned<Environment>, builder: Pinned<SSABuilder>): void {
  const mutSlices = func.body.blocks.asMutSlices<BasicBlock, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const [keys, values] = mutSlices;
  const count = Math.min(keys.length, values.length);
  for (let i = 0; i < count; i++) {
    const blockId = keys[i];
    const block = values[i];
    const phis = builder.pendingPhis.room[blockId];
    builder.pendingPhis.room[blockId] = new Records<Phi>();
    if (phis.length !== 0) block.phis.add(phis.all());
  }
  for (const fid of builder.processedFunctions.all()) {
    const innerFunc = env.functions.room[fid];
    const [keys, values] = innerFunc.body.blocks.asMutSlices<BasicBlock, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const blockId = keys[i];
      const block = values[i];
      const phis = builder.pendingPhis.room[blockId];
      builder.pendingPhis.room[blockId] = new Records<Phi>();
      if (phis.length !== 0) block.phis.add(phis.all());
    }
  }
}

function enterSsaImpl(func: Pinned<HirFunction>, builder: Pinned<SSABuilder>, env: Pinned<Environment>, rootEntry: BlockId): void {
  if (!env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  const [keys, values] = func.body.blocks.asMutSlices<BasicBlock, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, values.length);
  for (let i = 0; i < count; i++) {
    const blockId = keys[i];
    const block = values[i];
    if (builder.isStarted(blockId)) {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.from(coldInvariant("EnterSSA: found a cycle visiting block", `bb${blockId}`, null)),
      );
    }
    builder.startBlock(blockId);
    // Handle params at the root entry
    if (blockId === rootEntry) {
      if (func.context.length !== 0)
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.from(coldInvariant("Expected function context to be empty for outer function declarations", null, null)),
        );
      const all = func.params.all();
      for (let i2 = 0; i2 < all.length; i2++) {
        const ref = new Ref<ParamPattern>(all[i2]);
        const place = paramPatternPlaceMut(ref);
        all[i2] = ref.value;
        place.identifier = builder.definePlace(place, env);
      }
    }
    // Process instructions
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      // For FunctionExpression/ObjectMethod, we need to handle context
      // mapping specially because env.functions is borrowed by the closure.
      // First, check if this is a FunctionExpression/ObjectMethod and handle
      // context mapping separately.
      const x = instr.value;
      const funcExprId: FunctionId | null =
        x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod ? x.loweredFunc.func : null;
      // Map context places for function expressions before other operands
      if (funcExprId !== null) {
        const context = pinned(astAllocTake2<Pinned<Place>>(env.functions.room[funcExprId].context));
        for (const item of context.all()) item.identifier = builder.getPlace(item, env);
        env.functions.room[funcExprId].context.become(context);
      }
      // Map non-context operands
      const ref = new Ref<InstructionValue>(instr.value);
      forEachInstructionValueOperandMut(ref, place => {
        place.identifier = builder.getPlace(place, env);
      });
      instr.value = ref.value;
      // Map lvalues (skip DeclareContext/StoreContext — context variables
      // don't participate in SSA renaming)
      let lvalueErr: Pinned<CompilerDiagnostic> | null = null as Pinned<CompilerDiagnostic> | null;
      forEachInstructionLvalueMut(instr, place => {
        if (lvalueErr === null) {
          const identifierId: IdentifierId | ThrownCompilerDiagnostic = caught(
            (): IdentifierId => builder.definePlace(place, env),
            ThrownCompilerDiagnostic,
          );
          if (!(identifierId instanceof ThrownCompilerDiagnostic)) {
            place.identifier = identifierId;
            return;
          }
          lvalueErr = identifierId.error;
          return;
        }
      });
      const e = lvalueErr;
      if (e !== null) throw new ThrownCompilerDiagnostic(e);
      // Handle inner function SSA
      if (funcExprId !== null) {
        for (const item of env.functions.room[funcExprId].context.all()) builder.unmarkUnknown(item.identifier);
        builder.processedFunctions.push(funcExprId);
        const innerFunc = env.functions.room[funcExprId];
        const innerEntry = innerFunc.body.entry;
        const entryBlock = indexMapGetMut(innerFunc.body.blocks, innerEntry)!;
        if (!indexSetIsEmpty(entryBlock.preds))
          throw new ThrownCompilerDiagnostic(
            CompilerDiagnostic.from(coldInvariant("Expected function expression entry block to have zero predecessors", null, null)),
          );
        indexSetInsert<BlockId, IdMap<BlockId, true>>(entryBlock.preds, blockId, idMapEntriesInsert_BlockIdUnit);
        builder.defineFunction(innerFunc);
        const savedCurrent = builder.current;
        // Take the inner function out of the arena to process it
        const envInnerFunc = env.functions.room[funcExprId];
        env.functions.room[funcExprId] = placeholderFunction();
        // Map inner function params
        const paramPatterns = envInnerFunc.params.all();
        for (let i2 = 0; i2 < paramPatterns.length; i2++) {
          const ref = new Ref<ParamPattern>(paramPatterns[i2]);
          const place = paramPatternPlaceMut(ref);
          paramPatterns[i2] = ref.value;
          place.identifier = builder.definePlace(place, env);
        }
        enterSsaImpl(envInnerFunc, builder, env, rootEntry);
        // Clear entry preds
        indexSetClear(indexMapGetMut(envInnerFunc.body.blocks, innerEntry)!.preds);
        // Put it back
        env.functions.room[funcExprId] = envInnerFunc;
        builder.current = savedCurrent;
        builder.blockPreds.room[innerEntry] = [0, 0];
      }
    }
    // Map terminal operands
    const ref = new Ref<Terminal>(block.terminal);
    forEachTerminalOperandMut(ref, place => {
      place.identifier = builder.getPlace(place, env);
    });
    block.terminal = ref.value;
    // Handle successors
    const successors = pinned(eachTerminalSuccessor(block.terminal));
    for (const outputId of successors.all()) {
      const outputPredsLen = builder.withPreds(outputId).length;
      // The predecessors are a set: this block is one of them, however often its
      // terminal names the other. Upstream counts it each time.
      const unsealedPred = builder.unsealedPreds.room[outputId];
      if (unsealedPred !== null) {
        const counted = unsealedPred[1];
        if (counted === blockId) continue;
      }
      const count: u32 | null =
        unsealedPred !== null ? (unsealedPred[0] >= 1 ? unsealedPred[0] - 1 : null) : outputPredsLen >= 1 ? outputPredsLen - 1 : null;
      // Upstream's count goes below zero, which it takes for sealed.
      if (count === null) continue;
      builder.unsealedPreds.room[outputId] = [count, blockId];
      if (count === 0 && builder.isStarted(outputId)) builder.fixIncompletePhis(outputId, env);
    }
  }
}

/**
 * Create a placeholder HirFunction for temporarily swapping an inner function
 * out of `env.functions` via `std::mem::replace`. The placeholder is never
 * read — the real function is swapped back immediately after processing.
 */
export function placeholderFunction(): HirFunction {
  "use inline";
  return new HirFunction(
    /* loc */ null,
    /* id */ null,
    /* nameHint */ null,
    /* fnType */ ReactFunctionType.Other,
    /* params */ astAllocVec<ParamPattern>(),
    /* returns */ new Place(/* identifier */ 0, Effect.Unknown, /* reactive */ false, /* loc */ null),
    /* context */ astAllocVec2<Pinned<Place>>(),
    /* body */ new HIR(0, newIndexMap<IdMap<BlockId, Pinned<BasicBlock>>>(idMapBlockIdBasicBlockAstAllocDefault_Default)),
    astAllocVec<Pinned<Instruction>>(),
    /* generator */ false,
    /* isAsync */ false,
    /* directives */ astAllocVec<Bytes>(),
    /* aliasingEffects */ null,
  );
}

class ThrownEnterSsaLookup {
  constructor(readonly error: Lookup) {}
}
