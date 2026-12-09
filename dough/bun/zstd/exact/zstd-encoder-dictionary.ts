// Made by tools/from-rust/bun.sh.
import { u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { allFrom } from "../../rust/lists.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Buf } from "../../rust/buf.ts";
import { pinned } from "../../rust/vec.ts";
import {
  BLOCK_LEN_MAX,
  DICTIONARY_MAGIC,
  FIRST_INDEX,
  LITERAL_LENGTH_TABLE_LOG_MAX,
  MATCH_LENGTH_TABLE_LOG_MAX,
  MAX_LITERAL_LENGTH_CODE,
  MAX_MATCH_LENGTH_CODE,
  MAX_OFFSET_CODE,
  OFFSET_TABLE_LOG_MAX,
  WINDOW_WORD_LEN,
} from "./constants.ts";
import { CodeKind, DictionaryDictionary, EntropyEntropy } from "./records.ts";
import { HuffmanWeights, MatchState, Normalized, PurposeKind, Request, Reuse } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Window, ZstdDecoderErrorError } from "./records-3.ts";
import { START_FRAME_TABLE } from "./tables.ts";
import { fnsN1At_I1664, fnsN1At_U3216 } from "./zstd-decoder-array.ts";
import { literalTablesLoad } from "./zstd-encoder-entropy-literals.ts";
import { normalizedRead } from "./zstd-encoder-entropy-fse.ts";
import { ENTROPY_ENTROPY_EMPTY } from "./zstd-encoder-entropy.ts";
import { codeTablesLoad } from "./zstd-encoder-entropy-codes.ts";
import { readHuffmanWeights } from "./zstd-decoder-huffman.ts";
import { REPEATS_INITIAL } from "./zstd-encoder-sequences.ts";
import { requestTuning } from "./zstd-encoder-parameters.ts";
import {
  matchStateForget,
  matchStateLoad_DictionaryFn,
  matchStateLoadable,
  matchStateResetTables,
  matchesTablesDefault,
} from "./zstd-encoder-matches.ts";
import { u32At } from "./zstd-model-bun-zstd-encoder-bytes.ts";

/** Reads what is between the ID and the content, and returns the content. */
export function readTables(cpu: D, bytes: Bytes, entropy: Pinned<EntropyEntropy>): [Lasting<u32[]>, Bytes] {
  let result: Pinned<HuffmanWeights>;
  try {
    result = readHuffmanWeights(cpu, bytes);
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DictionaryCorrupted);
  }
  if (!(result.len <= bytes.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  bytes = bytes.subarray(result.len);
  if (!(result.symbolCount <= 256)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const weights: Bytes = result.weights.subarray(0, result.symbolCount);
  const hasAll = weights.length === 0x100 && fnsN1At_U3216(cpu, result.rankCounts, 0) === 0;
  literalTablesLoad(cpu, entropy.literals, weights, result.tableLog, hasAll ? Reuse.Always : Reuse.IfComplete);
  const lent = new Ref<Bytes>(bytes);
  let given: Pinned<Normalized>;
  try {
    given = normalizedRead(cpu, lent, MAX_OFFSET_CODE, OFFSET_TABLE_LOG_MAX);
  } finally {
    bytes = lent.value;
  }
  const result2: Pinned<Normalized> = given;
  const lent2 = new Ref<Bytes>(bytes);
  let given2: Pinned<Normalized>;
  try {
    given2 = normalizedRead(cpu, lent2, MAX_MATCH_LENGTH_CODE, MATCH_LENGTH_TABLE_LOG_MAX);
  } finally {
    bytes = lent2.value;
  }
  const result3: Pinned<Normalized> = given2;
  const lent3 = new Ref<Bytes>(bytes);
  let given3: Pinned<Normalized>;
  try {
    given3 = normalizedRead(cpu, lent3, MAX_LITERAL_LENGTH_CODE, LITERAL_LENGTH_TABLE_LOG_MAX);
  } finally {
    bytes = lent3.value;
  }
  const result4: Pinned<Normalized> = given3;
  if (!(bytes.length >= 12)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DictionaryCorrupted);
  const repeats = bytes.subarray(0, 12);
  const content = bytes.subarray(12);
  const repeats2 = repeats;
  const content2 = content;
  const repeats3: Lasting<u32[]> = [u32At(cpu, repeats2, 0) ?? 0, u32At(cpu, repeats2, 4) ?? 0, u32At(cpu, repeats2, 8) ?? 0];
  const x = content2.length + BLOCK_LEN_MAX;
  const maxOffset = x <= 0xffffffff ? x : 0xffffffff;
  const all: Lasting<[CodeKind, Pinned<Normalized>, usize][]> = [
    [CodeKind.Offset, pinned(result2.copy()), Math.clz32(maxOffset) ^ 31],
    [CodeKind.MatchLength, pinned(result3.copy()), MAX_MATCH_LENGTH_CODE],
    [CodeKind.LiteralLength, pinned(result4.copy()), MAX_LITERAL_LENGTH_CODE],
  ];
  for (const item of all) {
    const kind = item[0];
    const counts = pinned(item[1].copy());
    const maxNeeded = item[2];
    const end = maxNeeded + 1;
    const hasAll2 = allFrom(0, end, i => fnsN1At_I1664(cpu, counts.counts, i) !== 0);
    codeTablesLoad(cpu, entropy.codes, kind, counts, hasAll2 ? Reuse.Always : Reuse.IfComplete);
  }
  return [repeats3.slice(), content2];
}

/** Without the magic number, it is all content. */
export function newDictionaryDictionary(cpu: D, bytes: Pinned<Buf>, request: Pinned<Request>): Pinned<DictionaryDictionary> {
  const tuning = requestTuning(cpu, request, null, { kind: PurposeKind.Dictionary, len: bytes.length });
  const state = pinned(
    new MatchState(tuning, new Window(FIRST_INDEX, FIRST_INDEX, FIRST_INDEX), 0, FIRST_INDEX, matchesTablesDefault(cpu).moved(), null),
  );
  matchStateForget(cpu, state, tuning, 0);
  matchStateResetTables(cpu, state);
  const entropy = ENTROPY_ENTROPY_EMPTY(cpu);
  const hasTables = bytes.length >= WINDOW_WORD_LEN && u32At(cpu, bytes.bytes(), 0) === DICTIONARY_MAGIC;
  let id: u32;
  let repeats: Lasting<u32[]>;
  let content: Bytes;
  if (!(WINDOW_WORD_LEN <= bytes.length)) {
    id = 0;
    repeats = REPEATS_INITIAL(cpu);
    content = START_FRAME_TABLE();
  } else {
    done2: {
      if (WINDOW_WORD_LEN <= bytes.length) {
        const rest: Bytes = bytes.room.subarray(WINDOW_WORD_LEN, bytes.length);
        if (hasTables) {
          const x: [Lasting<u32[]>, Bytes] = readTables(cpu, rest, entropy);
          const repeats2: Lasting<u32[]> = x[0].slice();
          const content2: Bytes = x[1];
          id = u32At(cpu, bytes.bytes(), 4) ?? 0;
          repeats = repeats2.slice();
          content = content2;
          break done2;
        }
      }
      id = 0;
      repeats = REPEATS_INITIAL(cpu);
      content = bytes.bytes();
    }
  }
  const content2: Bytes = matchStateLoadable(cpu, state, content);
  const isInContent = (offset: u32): boolean => offset >= 1 && offset <= content2.length;
  if (hasTables && !repeats.every(x => isInContent(x))) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DictionaryCorrupted);
  if (content2.length !== 0) matchStateLoad_DictionaryFn(cpu, state, content2, (): boolean => false);
  return pinned(
    new DictionaryDictionary(bytes, [bytes.length - content2.length, bytes.length], id, state.moved(), entropy.moved(), repeats.slice()),
  );
}

/** Whether a frame searches these tables. Copying them only pays off for large inputs. */
export function dictionaryDictionaryIsAttachedFor(
  cpu: D,
  dictionaryDictionary: Pinned<DictionaryDictionary>,
  inputLen: u64 | null,
): boolean {
  const limit: u64 = wrapU64(0x1000n << u64(Math.min(dictionaryDictionary.state.tuning.strategy, 3)));
  return inputLen === null || inputLen <= limit;
}
