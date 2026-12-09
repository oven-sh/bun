// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, i64, int, store64, u64, wrapI64, wrapU64 } from "dough";
import { Ref, unreachable } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Buf, listed } from "../../rust/buf.ts";
import { Vec, filledFew, pinned } from "../../rust/vec.ts";
import { maxU64, minU64, usizeOf } from "../../rust/integers.ts";
import {
  BLOCK_LEN_MAX,
  FIRST_INDEX,
  FRAME_HEADER_LEN_MAX,
  FRAME_MAGIC,
  LITERALS_START,
  MIN_MATCH,
  STAGED_LEN_MIN,
  WINDOW_LOG_MIN,
  WINDOW_WORD_LEN,
  WORTH_TRYING_FROM,
} from "./constants.ts";
import { BlockType, BlockWriter, Content, DictionaryDictionary, Echo, Finder, FrameStage, FrameWriter } from "./records.ts";
import {
  Input,
  LongMatchesKind,
  Mark,
  MatchState,
  Output,
  Plan,
  PurposeKind,
  Reuse,
  Search,
  Sequences,
  Staged,
  StartKind,
  Strategy,
} from "./records-2.ts";
import type { LongMatches, Purpose, Start } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Window, ZstdDecoderErrorError } from "./records-3.ts";
import { CODES_CHOICE_PREDEFINED } from "./tables-2.ts";
import {
  blockAppend,
  blockHeader,
  blockWriteRaw,
  blockWriterDistrustOffsetTable,
  blockWriterWrite,
  blockWriterWriteUncompressed,
} from "./zstd-encoder-block.ts";
import { splitByBorders, splitByChunks } from "./zstd-encoder-pre-split.ts";
import { stagedLoad, stagedMemoryDefault, stagedSearch, stagedSkip } from "./zstd-encoder-matches-staged.ts";
import { looksRandom } from "./zstd-encoder-entropy-literals.ts";
import { postSplitPieces, postSplitWrite } from "./zstd-encoder-post-split.ts";
import { zstdEncoderSubBlocksSubBlocksWrite7922 } from "./zstd-encoder-sub-blocks.ts";
import { TREND_UNKNOWN } from "./zstd-model-bun-highway-zstd-stages.ts";
import {
  candidatesClearFor,
  candidatesDefault,
  candidatesSearch,
  finderFind_Fn,
  finderMakeRoomFor,
  newFinder,
  positionDefault,
} from "./zstd-encoder-matches-long-distance.ts";
import { newXxHash64, xxHash64Digest, xxHash64Update } from "./zstd-decoder-xxhash.ts";
import { ENTROPY_ENTROPY_EMPTY, entropyEntropyCopyFrom } from "./zstd-encoder-entropy.ts";
import { dictionaryDictionaryIsAttachedFor } from "./zstd-encoder-dictionary.ts";
import { codeTablesAccept } from "./zstd-encoder-entropy-codes.ts";
import { REPEATS_INITIAL, highestOffsetCode, sequencesClearFor } from "./zstd-encoder-sequences.ts";
import { windowAdmit, windowHistory } from "./zstd-encoder-window.ts";
import { longDistanceCompleted, planSplitsBlocks, planSplitsLike, strategyWorthItBelow, tuningFitted } from "./zstd-encoder-parameters.ts";
import {
  matchStateAdmit,
  matchStateAttach,
  matchStateCopyFrom,
  matchStateForget,
  matchStateFreeTables,
  matchStateLoad_FrameFn,
  matchStatePrepareFor,
  matchStateReserve,
  matchStateResetTables,
  matchStateResetWindow,
  matchStateResume,
  matchStateSearch,
  matchStateSkipIndexing,
  matchStateStartAt0,
  matchesTablesDefault,
} from "./zstd-encoder-matches.ts";
import { tablesLen } from "./zstd-model-bun-zstd-encoder-matches.ts";
import { literalCount, sequencesFinish } from "./zstd-model-bun-zstd-encoder-sequences.ts";

export function echoDefault(cpu: D): Pinned<Echo> {
  return pinned(new Echo(0, 0));
}

/** Has to be [`start`](Self::start)ed. */
export function newFrameWriter(cpu: D, plan: Pinned<Plan>): Pinned<FrameWriter> {
  return pinned(
    new FrameWriter(
      plan.copy(),
      null,
      0,
      false,
      0,
      FrameStage.BeforeHeader,
      0n,
      0n,
      echoDefault(cpu).moved(),
      newXxHash64(cpu).moved(),
      new MatchState(
        plan.tuning,
        new Window(FIRST_INDEX, FIRST_INDEX, FIRST_INDEX),
        0,
        FIRST_INDEX,
        matchesTablesDefault(cpu).moved(),
        null,
      ),
      null,
      0n,
      0n,
      stagedMemoryDefault(cpu).moved(),
      new Sequences(new Vec<u32>(), new Buf(), 0, false, filledFew<u32>(256, 0), new Vec<Pinned<Mark>>()),
      new BlockWriter(ENTROPY_ENTROPY_EMPTY(cpu).moved(), REPEATS_INITIAL(cpu).slice(), true),
      null,
      candidatesDefault(cpu).moved(),
    ),
  );
}

export function frameWriterStart(cpu: D, frameWriter: Pinned<FrameWriter>, plan: Pinned<Plan>, inputLen: u64 | null, start: Start): void {
  const plan2 = pinned(plan.copy());
  let dictionary: Pinned<DictionaryDictionary> | null;
  if (start.kind === StartKind.Frame) {
    const dictionary2 = start.value;
    dictionary = dictionary2;
  } else {
    dictionary = null;
  }
  const isAttached = dictionary !== null && dictionaryDictionaryIsAttachedFor(cpu, dictionary, inputLen);
  if (dictionary !== null) {
    const state = dictionary.state;
    const windowLog = plan2.tuning.windowLog;
    plan2.tuning = state.tuning;
    if (isAttached) {
      const purpose: Purpose = { kind: PurposeKind.Frame, dictionaryLen: 0 } as Purpose;
      plan2.tuning = tuningFitted(cpu, plan2.tuning, inputLen, purpose);
    }
    plan2.tuning = plan2.tuning.withWindowLog(windowLog);
    plan2.stagedLevel = null as i8 | null;
  }
  const x: i8 | null = plan2.stagedLevel;
  let x2: boolean;
  if (x !== null) {
    const x4: u64 = inputLen ?? 0xffffffffffffffffn;
    x2 = !(!(x4 < 0x100n || (x === 5 && x4 >= 0x801n && x4 <= 0x4000n)) && ((x >= 1 && x <= 5) || (x >= 6 && x <= 10 && x4 <= 0x800n)));
  } else {
    x2 = false;
  }
  let x3: i8 | null;
  if (x2) {
    const old = plan2.stagedLevel;
    plan2.stagedLevel = null as i8 | null;
    x3 = old;
  } else {
    x3 = null;
  }
  const tuning = plan2.tuning;
  frameWriter.plan.become(plan2.copy());
  frameWriter.inputLen = inputLen;
  frameWriter.blockLenMax = Math.min(frameWriterWindowLen(cpu, frameWriter), BLOCK_LEN_MAX);
  const next = echoDefault(cpu);
  frameWriter.consumed = 0n;
  frameWriter.produced = 0n;
  frameWriter.echo.become(next);
  frameWriter.smallBlocks = 0n;
  frameWriter.smallBlocksMax = 8n;
  frameWriter.hash.become(newXxHash64(cpu));
  frameWriter.stage = FrameStage.BeforeHeader as FrameStage;
  frameWriter.dictionaryId = dictionary !== null ? dictionary.id : 0;
  frameWriter.isDictionaryAttached = false as boolean;
  const x4 = start as Start;
  let loadedLen: usize;
  if (x4.kind === StartKind.Frame) {
    loadedLen = 0;
  } else {
    const earlier = x4.value;
    loadedLen = earlier.length;
  }
  const x5: i8 | null = plan2.stagedLevel;
  frameWriter.staged = x5 !== null ? pinned(new Staged(x5, tuning.windowLog, [0, 0], 0, TREND_UNKNOWN(cpu).slice())) : null;
  if (frameWriter.staged !== null) {
    const isLoaded = loadedLen >= WINDOW_WORD_LEN;
    matchStateResetWindow(cpu, frameWriter.state, tuning, isLoaded ? loadedLen : 0);
  } else {
    matchStateForget(cpu, frameWriter.state, tuning, loadedLen);
    matchStateResetTables(cpu, frameWriter.state);
  }
  frameWriter.blocks.isAtStart = true as boolean;
  frameWriter.longFinder = null as Pinned<Finder> | null;
  frameWriter.longMatches.list.length = 0;
  frameWriter.longMatches.position = positionDefault(cpu);
  const x6 = plan2.longMatches;
  if (x6.kind === LongMatchesKind.Own) {
    const parameters = x6.value;
    const parameters2 = longDistanceCompleted(cpu, parameters, tuning);
    frameWriter.longFinder = newFinder(cpu, parameters2, tuning.windowLog);
    candidatesClearFor(cpu, frameWriter.longMatches, frameWriter.blockLenMax, parameters2);
  }
  const x7 = start as Start;
  switch (x7.kind) {
    case StartKind.Frame: {
      if (!(x7.value !== null)) {
        frameWriter.blocks.entropy.literals.reuse = Reuse.Never as Reuse;
        codeTablesAccept(cpu, frameWriter.blocks.entropy.codes, CODES_CHOICE_PREDEFINED);
        copyOver(frameWriter.blocks.repeats, 0, REPEATS_INITIAL(cpu));
        const x8 = plan2.longMatches as LongMatches;
        const x9 = plan2.stagedLevel;
        if (x8.kind === LongMatchesKind.None && x9 === null) matchStateStartAt0(cpu, frameWriter.state, inputLen);
        break;
      }
      if (x7.value !== null) {
        const dictionary2 = x7.value;
        entropyEntropyCopyFrom(cpu, frameWriter.blocks.entropy, dictionary2.entropy);
        copyOver(frameWriter.blocks.repeats, 0, dictionary2.repeats);
        if (!isAttached) {
          matchStateCopyFrom(cpu, frameWriter.state, dictionary2.state);
        } else {
          const from = dictionary2.content[0];
          const to = dictionary2.content[1];
          if (!((from <= to && to <= dictionary2.bytes.length ? dictionary2.bytes.room.subarray(from, to) : NOTHING).length === 0)) {
            matchStateAttach(cpu, frameWriter.state, dictionary2.state);
            frameWriter.isDictionaryAttached = true as boolean;
          }
        }
        break;
      }
      unreachable();
    }
    case StartKind.Part: {
      const earlier = x7.value;
      frameWriter.blocks.entropy.literals.reuse = Reuse.Never as Reuse;
      codeTablesAccept(cpu, frameWriter.blocks.entropy.codes, CODES_CHOICE_PREDEFINED);
      copyOver(frameWriter.blocks.repeats, 0, [0, 0, 0]);
      frameWriter.stage = FrameStage.InBlocks as FrameStage;
      const staged = frameWriter.staged;
      if (staged !== null) {
        stagedLoad(cpu, staged, frameWriter.memory, earlier);
      } else if (earlier.length >= WINDOW_WORD_LEN) {
        const isLost = (): boolean => {
          let result: true | ThrownZstdDecoderErrorError;
          try {
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
            result = e;
          }
          const result2: true | ThrownZstdDecoderErrorError = result;
          return result2 instanceof ThrownZstdDecoderErrorError;
        };
        matchStateLoad_FrameFn(cpu, frameWriter.state, earlier, isLost);
      }
      break;
    }
  }
}

export function frameWriterWindowLen(cpu: D, frameWriter: Pinned<FrameWriter>): usize {
  const len: u64 = wrapU64(1n << u64(frameWriter.plan.tuning.windowLog));
  return usizeOf(maxU64(minU64(len, frameWriter.inputLen ?? 0xffffffffffffffffn), 1n));
}

/** How large a buffer for input has to be, and how much of it moves to the front once it is full. With 0, it is a ring. */
export function frameWriterBufferLens(cpu: D, frameWriter: Pinned<FrameWriter>): [usize, usize] {
  const windowLen = frameWriterWindowLen(cpu, frameWriter);
  const blockLen2 = frameWriter.blockLenMax;
  const isQuick = frameWriter.staged !== null || frameWriter.plan.tuning.strategy <= Strategy.DoubleFast;
  if (frameWriter.longFinder !== null || !isQuick || frameWriter.plan.tuning.windowLog >= 24) return [windowLen + blockLen2, 0];
  return [windowLen + (0 + Math.trunc(windowLen / 2)) + blockLen2, windowLen];
}

/** See [`MatchState::tables_len`]. */
export function frameWriterTablesLen(cpu: D, frameWriter: Pinned<FrameWriter>): [usize, usize] {
  const x: [usize, usize] = tablesLen(cpu, frameWriter.state);
  const held = x[0];
  const needed = x[1];
  const x2: Pinned<Staged> | null = frameWriter.staged;
  let x3: usize;
  if (x2 !== null) {
    const all: Lasting<u32[]> = [x2.logs[0], x2.logs[1]];
    let sum: usize = 0;
    for (const item of all) {
      sum = sum + int(wrapU64(4n << u64(item)));
    }
    x3 = sum;
  } else {
    x3 = 0;
  }
  return [held + frameWriter.memory.entries.capacity() * 4, needed + x3];
}

/** How many of the last `len` bytes have all that is in them. */
export function frameWriterWorthKeeping(cpu: D, frameWriter: Pinned<FrameWriter>, len: usize): usize {
  if (frameWriter.echo.len < len) return len;
  return Math.min(len, Math.max(frameWriter.echo.reach, 0 + Math.trunc(frameWriter.blockLenMax / 4)));
}

export function frameWriterWriteHeader(cpu: D, frameWriter: Pinned<FrameWriter>, out: Pinned<Output>): void {
  const flags = frameWriter.plan.header;
  const windowLog = frameWriter.plan.tuning.windowLog;
  if (out.bytes.length - out.position < FRAME_HEADER_LEN_MAX) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  let idCode: u8;
  let idLen: usize;
  if (!flags.hasDictionaryId) {
    idCode = 0;
    idLen = 0;
  } else if ((frameWriter.dictionaryId as u32) === 0) {
    idCode = 0;
    idLen = 0;
  } else if (frameWriter.dictionaryId >= 1 && frameWriter.dictionaryId < 0x100) {
    idCode = 1;
    idLen = 1;
  } else if (frameWriter.dictionaryId >= 0x100 && frameWriter.dictionaryId < 0x10000) {
    idCode = 2;
    idLen = 2;
  } else {
    idCode = 3;
    idLen = 4;
  }
  const x: u64 | null = frameWriter.inputLen;
  const size: u64 | null = x !== null && flags.hasContentSize ? x : null;
  const isSingleSegment = size !== null && size <= wrapU64(1n << u64(windowLog));
  let sizeCode: u8;
  let sizeLen: usize;
  let size2: u64;
  if (size === null) {
    sizeCode = 0;
    sizeLen = 0;
    size2 = 0n;
  } else if (size !== null && size < 0x100n) {
    sizeCode = 0;
    sizeLen = bitOf(isSingleSegment);
    size2 = size;
  } else if (size !== null && size < 0x10100n) {
    sizeCode = 1;
    sizeLen = 2;
    size2 = wrapU64(size - 0x100n);
  } else if (size !== null && size < 0xffffffffn) {
    sizeCode = 2;
    sizeLen = 4;
    size2 = size;
  } else {
    sizeCode = 3;
    sizeLen = 8;
    size2 = size;
  }
  const descriptor = idCode | (bitOf(flags.hasChecksum) << 2) | (bitOf(isSingleSegment) << 5) | ((sizeCode << 6) & 255);
  const window = ((windowLog - WINDOW_LOG_MIN) << 3) & 255;
  const x2 = frameWriter.dictionaryId;
  const put = (value: u64, len: usize): void => {
    store64(out.bytes, out.position, value);
    out.position += len;
  };
  put(u64(FRAME_MAGIC), 4 * bitOf(flags.hasMagic));
  put(u64(descriptor), 1);
  put(u64(window), bitOf(!isSingleSegment));
  put(u64(x2), idLen);
  put(size2, sizeLen);
}

/** `dictionary` is the one that the frame started with. */
export function frameWriterWrite(
  cpu: D,
  frameWriter: Pinned<FrameWriter>,
  input: Input,
  dictionary: Pinned<DictionaryDictionary> | null,
  isLast: boolean,
  out: Pinned<Output>,
): void {
  const consumed: u64 = wrapU64(frameWriter.consumed + u64(input.len));
  const x: u64 | null = frameWriter.inputLen;
  if (x !== null && (consumed > x || (isLast && consumed < x))) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.SrcSizeWrong);
  const writtenBefore = out.position;
  if (frameWriter.stage === FrameStage.BeforeHeader) {
    frameWriterWriteHeader(cpu, frameWriter, out);
    frameWriter.stage = FrameStage.InBlocks as FrameStage;
  }
  if (isLast) frameWriter.inputLen = consumed;
  if (input.len !== 0) {
    let holds: boolean = frameWriter.consumed === 0n && consumed < STAGED_LEN_MIN;
    if (holds) {
      const x2: Pinned<Staged> | null = frameWriter.staged;
      let x3: Pinned<Staged> | null;
      if (x2 !== null && x2.seen === 0) {
        const old = frameWriter.staged;
        frameWriter.staged = null as Pinned<Staged> | null;
        x3 = old;
      } else {
        x3 = null;
      }
      holds = x3 !== null;
    }
    if (holds) {
      const purpose: Purpose = { kind: PurposeKind.Frame, dictionaryLen: 0 } as Purpose;
      matchStateForget(cpu, frameWriter.state, tuningFitted(cpu, frameWriter.plan.tuning, frameWriter.inputLen, purpose), 0);
      matchStateResetTables(cpu, frameWriter.state);
    }
    frameWriterWriteBlocks(cpu, frameWriter, input, dictionary, isLast, out);
    frameWriter.consumed = consumed;
    frameWriter.produced = wrapU64(frameWriter.produced + u64(out.position - writtenBefore));
  }
  if (isLast) {
    if (!((frameWriter.stage as FrameStage) === FrameStage.AfterLastBlock)) blockAppend(cpu, out, blockHeader(cpu, BlockType.Raw, 0, true));
    if (frameWriter.plan.header.hasChecksum) {
      const x2 = int(xxHash64Digest(cpu, frameWriter.hash) & 0xffffffffn);
      blockAppend(cpu, out, listed([(x2 >>> 0) & 255, (x2 >>> 8) & 255, (x2 >>> 16) & 255, (x2 >>> 24) & 255]));
    }
  }
}

export function frameWriterWriteBlocks(
  cpu: D,
  frameWriter: Pinned<FrameWriter>,
  input: Input,
  dictionary: Pinned<DictionaryDictionary> | null,
  isLast: boolean,
  out: Pinned<Output>,
): void {
  matchStateAdmit(cpu, frameWriter.state, input);
  const finder = frameWriter.longFinder;
  if (finder !== null) {
    const lent = new Ref<Window>(finder.window);
    windowAdmit(cpu, lent, input);
    finder.window = lent.value;
  }
  if (frameWriter.plan.header.hasChecksum) {
    const from = input.segment.length - input.len;
    xxHash64Update(cpu, frameWriter.hash, from <= input.segment.length ? input.segment.subarray(from) : NOTHING);
  }
  let saved: i64 = wrapI64(wrapI64(frameWriter.consumed) - wrapI64(frameWriter.produced));
  let start: usize = input.segment.length - input.len;
  while (start <= input.segment.length && input.segment.length - start >= 1) {
    const left: Bytes = input.segment.subarray(start);
    let len: usize;
    done: {
      if (left.length >= 131072) {
        const block: Bytes = left.subarray(0, 131072);
        if (frameWriter.blockLenMax === BLOCK_LEN_MAX && saved >= 3n) {
          const x2 = planSplitsLike(cpu, frameWriter.plan);
          len = x2 === Strategy.Fast ? splitByBorders(cpu, block) : splitByChunks(cpu, block);
          break done;
        }
      }
      len = Math.min(left.length, frameWriter.blockLenMax);
    }
    const writtenBefore = out.position;
    const isLast2 = isLast && len === left.length;
    frameWriterWriteBlock(cpu, frameWriter, input, dictionary, start, len, isLast2, out);
    const written = out.position - writtenBefore;
    saved = wrapI64(saved + (i64(len) - i64(written)));
    if (written <= 0 + Math.trunc(len / 0x100)) {
      frameWriter.echo.len += len;
      const recent = frameWriter.blocks.repeats[0];
      const reach = Math.max(int(wrapU64(2n << u64(highestOffsetCode(cpu, frameWriter.sequences.counts)))), recent);
      frameWriter.echo.reach = Math.max(frameWriter.echo.reach, reach);
    } else {
      frameWriter.echo.become(echoDefault(cpu));
    }
    start += len;
    frameWriter.blocks.isAtStart = false as boolean;
    blockWriterDistrustOffsetTable(cpu, frameWriter.blocks);
  }
  if (isLast) frameWriter.stage = FrameStage.AfterLastBlock as FrameStage;
}

export function frameWriterWriteBlock(
  cpu: D,
  frameWriter: Pinned<FrameWriter>,
  input: Input,
  dictionary: Pinned<DictionaryDictionary> | null,
  start: usize,
  len: usize,
  isLast: boolean,
  out: Pinned<Output>,
): void {
  const to = start + len;
  const bytes: Bytes | null = start <= to && to <= input.segment.length ? input.segment.subarray(start, to) : null;
  if (bytes === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  matchStatePrepareFor(cpu, frameWriter.state, len);
  if (len < WORTH_TRYING_FROM) {
    const finder = frameWriter.longFinder;
    if (finder !== null) {
      finderMakeRoomFor(cpu, finder, len);
      finder.window = finder.window.withNext((finder.window.next + (len >>> 0)) >>> 0);
    }
    const staged = frameWriter.staged;
    if (staged !== null) stagedSkip(cpu, staged, frameWriter.memory, len);
    frameWriter.state.window = frameWriter.state.window.withNext((frameWriter.state.window.next + (len >>> 0)) >>> 0);
    blockWriteRaw(cpu, bytes, isLast, out);
    return;
  }
  const x: [u32, Lasting<u32[]>] = frameWriterFindSequences(cpu, frameWriter, input, dictionary, start, len);
  const matchedLen = x[0];
  const repeats: Lasting<u32[]> = x[1].slice();
  const blocks = frameWriter.blocks;
  const tuning = frameWriter.plan.tuning;
  let isHopeless: boolean;
  if (tuning.strategy !== Strategy.Fast || tuning.targetLength === 0) {
    isHopeless = matchedLen === 0 && looksRandom(cpu, bytes);
  } else {
    const literalCount2: usize | null = literalCount(cpu, frameWriter.sequences, bytes);
    isHopeless = literalCount2 !== null && literalCount2 >= strategyWorthItBelow(cpu, tuning.strategy, len);
  }
  const x2 = planSplitsBlocks(cpu, frameWriter.plan);
  const pieces = x2 ? postSplitPieces(cpu, len, tuning.strategy) : 0;
  if (isHopeless && frameWriter.plan.targetBlockLen === 0 && pieces === 0) {
    frameWriter.sequences.counts.fill(0);
    blockWriterWriteUncompressed(cpu, blocks, bytes, isLast, out);
    return;
  }
  sequencesFinish(cpu, frameWriter.sequences, bytes, matchedLen, pieces);
  const content = pinned(
    new Content(
      bytes,
      frameWriter.sequences.list.all(),
      LITERALS_START <= frameWriter.sequences.literalsEnd && frameWriter.sequences.literalsEnd <= frameWriter.sequences.literals.length
        ? frameWriter.sequences.literals.room.subarray(LITERALS_START, frameWriter.sequences.literalsEnd)
        : NOTHING,
      frameWriter.sequences.counts,
      repeats.slice(),
    ),
  );
  if ((frameWriter.plan.targetBlockLen as usize) !== 0) {
    const targetLen = frameWriter.plan.targetBlockLen as usize;
    zstdEncoderSubBlocksSubBlocksWrite7922(cpu, blocks, content, tuning, targetLen, isLast, out);
    return;
  }
  if (pieces !== 0) {
    postSplitWrite(cpu, blocks, bytes, frameWriter.sequences, tuning, isLast, out);
    return;
  }
  blockWriterWrite(cpu, blocks, content, tuning, isLast, out);
}

/** Returns how far they go, and the recent offsets after them. */
export function frameWriterFindSequences(
  cpu: D,
  frameWriter: Pinned<FrameWriter>,
  input: Input,
  dictionary: Pinned<DictionaryDictionary> | null,
  start: usize,
  len: usize,
): [u32, Lasting<u32[]>] {
  const state = frameWriter.state;
  const sequences = frameWriter.sequences;
  const repeats: Lasting<u32[]> = frameWriter.blocks.repeats.slice();
  sequencesClearFor(cpu, sequences, len, state.tuning.strategy > Strategy.DoubleFast ? MIN_MATCH : state.tuning.minMatch);
  frameWriter.smallBlocks = wrapU64(frameWriter.smallBlocks + 1n) * u64(bitOf(u64(len) < STAGED_LEN_MIN / 2n));
  let holds: boolean = frameWriter.smallBlocks >= frameWriter.smallBlocksMax;
  if (holds) {
    const old = frameWriter.staged;
    frameWriter.staged = null as Pinned<Staged> | null;
    holds = old !== null;
  }
  if (holds) {
    frameWriter.smallBlocksMax = wrapU64(frameWriter.smallBlocksMax * 8n);
    matchStateResume(cpu, state, windowHistory(cpu, state.window, input, start, len));
  }
  const level = frameWriter.plan.stagedLevel;
  if (level !== null && (frameWriter.staged !== null || u64(len) >= 16n * STAGED_LEN_MIN)) {
    const history = windowHistory(cpu, state.window, input, start, len);
    const memory = frameWriter.memory;
    const staged2 = frameWriter.staged;
    let staged: Pinned<Staged>;
    if (staged2 !== null) {
      staged = staged2;
    } else {
      matchStateFreeTables(cpu, state);
      repeats[2] = 0;
      frameWriter.blocks.repeats[2] = 0;
      const staged3 = pinned(new Staged(level, state.tuning.windowLog, [0, 0], 0, TREND_UNKNOWN(cpu).slice()));
      const earlier: Bytes | null = history.start <= history.prefix.length ? history.prefix.subarray(0, history.start) : null;
      stagedLoad(cpu, staged3, memory, earlier ?? NOTHING);
      frameWriter.staged = staged3;
      staged = frameWriter.staged!;
    }
    state.window = state.window.withNext((state.window.next + (len >>> 0)) >>> 0);
    const end = stagedSearch(cpu, staged, memory, history, frameWriter.inputLen, sequences, repeats);
    return [end, repeats.slice()];
  }
  matchStateSkipIndexing(cpu, state, state.window.next, 0x180);
  const search = pinned(new Search(windowHistory(cpu, state.window, input, start, len).moved(), null, frameWriter.blocks.entropy, null));
  if (dictionary !== null && frameWriter.isDictionaryAttached && state.dictionaryEnd !== 0) {
    const from = dictionary.content[0];
    const to = dictionary.content[1];
    search.history.older = from <= to && to <= dictionary.bytes.length ? dictionary.bytes.room.subarray(from, to) : NOTHING;
    search.attached = dictionary.state;
  }
  const x2 = frameWriter.plan.longMatches;
  matchStateReserve(cpu, state, len, x2.kind !== LongMatchesKind.None);
  const finder = frameWriter.longFinder;
  if (finder !== null) {
    frameWriter.longMatches.list.length = 0;
    frameWriter.longMatches.position = positionDefault(cpu);
    finderFind_Fn(cpu, finder, input, start, len, frameWriter.longMatches, (): boolean => false);
  }
  let end: u32;
  if (frameWriter.longFinder !== null || !(frameWriter.longMatches.position.index >= frameWriter.longMatches.list.length)) {
    const areGiven = frameWriter.longFinder === null;
    end = candidatesSearch(cpu, frameWriter.longMatches, state, search, areGiven, sequences, repeats);
  } else {
    end = matchStateSearch(cpu, state, search, sequences, repeats);
  }
  state.window = state.window.withNext((state.window.next + (len >>> 0)) >>> 0);
  return [(end - search.history.start) >>> 0, repeats.slice()];
}
