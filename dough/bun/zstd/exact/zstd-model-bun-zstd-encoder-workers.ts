// Made by tools/from-rust/bun.sh.
import { int, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { both } from "../../rust/lists.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Buf } from "../../rust/buf.ts";
import { pinned } from "../../rust/vec.ts";
import { BLOCK_LEN_MAX, CHECKSUM_LEN, FRAME_HEADER_LEN_MAX, WORKERS_CHUNK_LEN } from "./constants.ts";
import { BlockType, DictionaryDictionary, EndDirective } from "./records.ts";
import { Input, LongMatcher, LongMatchesKind, Output, Plan, Request, StartKind, Status } from "./records-2.ts";
import type { LongMatches } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Workers, ZstdDecoderErrorError } from "./records-3.ts";
import { outputAppend, outputResumeRing } from "./zstd-model-bun-zstd-decoder-output.ts";
import { blockHeader } from "./zstd-encoder-block.ts";
import { newFinder } from "./zstd-encoder-matches-long-distance.ts";
import { longMatcherFind, sectionAndOverlapLen } from "./zstd-encoder-workers.ts";
import { newXxHash64, xxHash64Digest, xxHash64Update } from "./zstd-decoder-xxhash.ts";
import { worstCaseLen } from "./zstd-encoder.ts";
import { longDistanceCompleted } from "./zstd-encoder-parameters.ts";
import { frameWriterStart, frameWriterWrite, newFrameWriter } from "./zstd-encoder-frame.ts";
import { makeRoom_U8, withRoom_U8 } from "./zstd-model-bun-zstd-encoder-vec.ts";

export function newWorkers(
  cpu: D,
  plan: Pinned<Plan>,
  request: Pinned<Request>,
  inputLen: u64 | null,
  dictionary: Pinned<DictionaryDictionary> | null,
): Pinned<Workers> {
  const plan2 = pinned(plan.copy());
  const x: [usize, usize] = sectionAndOverlapLen(cpu, plan2, request);
  const sectionLen = x[0];
  const overlapLen = x[1];
  const windowLog = plan2.tuning.windowLog;
  const x2 = plan2.longMatches;
  let longMatcher: Pinned<LongMatcher> | null;
  if (x2.kind === LongMatchesKind.Own) {
    const parameters = x2.value;
    plan2.longMatches = { kind: LongMatchesKind.Given } as LongMatches;
    const parameters2 = longDistanceCompleted(cpu, parameters, plan2.tuning);
    const finder = newFinder(cpu, parameters2, windowLog);
    const buffer = withRoom_U8(cpu, int(wrapU64(1n << u64(windowLog))) + 2 * sectionLen);
    longMatcher = pinned(new LongMatcher(parameters2, finder.moved(), buffer.moved(), 0, 0, sectionLen));
  } else {
    longMatcher = null;
  }
  return pinned(
    new Workers(
      plan2.copy(),
      true,
      inputLen,
      dictionary !== null ? dictionary : null,
      inputLen,
      sectionLen,
      overlapLen,
      new Buf(),
      0,
      newXxHash64(cpu).moved(),
      longMatcher,
      newFrameWriter(cpu, plan2).moved(),
      new Buf(),
      new Buf(),
      0,
      false,
      false,
    ),
  );
}

export function workersCompress(cpu: D, workers: Pinned<Workers>, plan: Pinned<Plan>, isFirst: boolean, isLast: boolean): void {
  const at = workers.start;
  const earlier = workers.input.room.subarray(0, at);
  const section = workers.input.room.subarray(at, workers.input.length);
  const earlier2 = earlier;
  const section2 = section;
  const x: Pinned<DictionaryDictionary> | null = workers.dictionary;
  const dictionary: Pinned<DictionaryDictionary> | null = x !== null && isFirst ? x : null;
  if (isFirst) {
    frameWriterStart(cpu, workers.writer, plan, workers.inputLen, { kind: StartKind.Frame, value: dictionary });
  } else {
    frameWriterStart(cpu, workers.writer, plan, u64(section2.length), { kind: StartKind.Part, value: earlier2 });
  }
  const matcher = workers.longMatcher;
  if (matcher !== null) longMatcherFind(cpu, matcher, section2, workers.writer.longMatches);
  if (workers.plan.header.hasChecksum) xxHash64Update(cpu, workers.hash, section2);
  const forChunk = worstCaseLen(cpu, Math.min(WORKERS_CHUNK_LEN, section2.length));
  const forBlock = worstCaseLen(cpu, Math.min(BLOCK_LEN_MAX, section2.length));
  const room = FRAME_HEADER_LEN_MAX + forChunk + 2 * forBlock + CHECKSUM_LEN;
  makeRoom_U8(cpu, workers.room, room);
  let start: usize = workers.start;
  for (;;) {
    const end = Math.min(workers.input.length, start + WORKERS_CHUNK_LEN);
    let x2: Bytes | null;
    if (dictionary !== null) {
      const from = dictionary.content[0];
      const to = dictionary.content[1];
      x2 = from <= to && to <= dictionary.bytes.length ? dictionary.bytes.room.subarray(from, to) : NOTHING;
    } else {
      x2 = null;
    }
    const older: Bytes = x2 ?? NOTHING;
    const input: Input = new Input(workers.input.room.subarray(0, end), end - start, start !== 0, older);
    const out = outputResumeRing(cpu, workers.room, 0, room);
    frameWriterWrite(cpu, workers.writer, input, dictionary, isLast && end === workers.input.length, out);
    const written = out.position;
    const all = workers.out.length + written;
    makeRoom_U8(cpu, workers.out, all);
    workers.out.add(workers.room.room.subarray(0, written));
    if (end === workers.input.length) return;
    start = end;
  }
}

export function workersPost(cpu: D, workers: Pinned<Workers>, isLast: boolean): void {
  let holds: boolean = isLast;
  if (holds) {
    const x: u64 | null = workers.inputLeft;
    holds = x !== null && x !== 0n;
  }
  if (holds) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.SrcSizeWrong);
  const old = workers.isFirst;
  workers.isFirst = false as boolean;
  const plan = pinned(workers.plan.copy());
  workers.hasPostedLast = isLast;
  workers.isFollowed = false as boolean;
  plan.header = plan.header.withHasChecksum(both(plan.header.hasChecksum, old));
  workers.out.length = 0;
  workers.handedOut = 0;
  if (!old && workers.input.length - workers.start === 0) {
    workers.out.add(blockHeader(cpu, BlockType.Raw, 0, true));
  } else {
    workersCompress(cpu, workers, plan, old, isLast);
    const kept2 = isLast ? 0 : Math.min(workers.overlapLen, workers.input.length - workers.start);
    const from = workers.input.length - kept2;
    workers.input.room.copyWithin(0, from, workers.input.length);
    workers.input.truncate(kept2);
    workers.start = kept2;
  }
  if (isLast && !old && workers.plan.header.hasChecksum) {
    const x = int(xxHash64Digest(cpu, workers.hash) & 0xffffffffn);
    workers.out.pushAll((x >>> 0) & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255);
  }
}

export function workersStep(cpu: D, workers: Pinned<Workers>, input: Ref<Bytes>, out: Pinned<Output>, directive: EndDirective): Status {
  if (workers.hasPostedLast && (directive === EndDirective.Continue || input.value.length !== 0))
    throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.StageWrong);
  for (;;) {
    const len = Math.min(input.value.length, workers.sectionLen - (workers.input.length - workers.start));
    const left = workers.inputLeft;
    if (left !== null) {
      const x = workers.inputLeft!;
      const y = u64(len);
      if (!(x >= y)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.SrcSizeWrong);
      workers.inputLeft = x - y;
    }
    const all = workers.input.length + len;
    makeRoom_U8(cpu, workers.input, all);
    workers.input.add(input.value.subarray(0, len));
    input.value = input.value.subarray(len);
    const more = outputAppend(cpu, out, workers.out.room.subarray(workers.handedOut, workers.out.length));
    workers.handedOut += more;
    if (workers.handedOut < workers.out.length) return Status.Pending;
    const isFull = workers.input.length - workers.start === workers.sectionLen;
    workers.isFollowed ||= isFull && !((directive as EndDirective) === EndDirective.End);
    const isLast = (directive as EndDirective) === EndDirective.End && input.value.length === 0 && !workers.isFollowed;
    if (!(
      isFull ||
      (!((directive as EndDirective) === EndDirective.Continue) && workers.input.length - workers.start !== 0) ||
      (isLast && !workers.hasPostedLast)
    ))
      return workers.input.length - workers.start === 0 ? Status.Complete : Status.Pending;
    workersPost(cpu, workers, isLast);
  }
}
