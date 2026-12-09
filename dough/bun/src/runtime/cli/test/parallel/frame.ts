"use on demand";
import { Buf, bytesOf32, zeros } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, kept } from "../../../../../rust/bytes.ts";
import { Ref } from "../../../../../rust/core.ts";
import type { Aim } from "../../../../../rust/pointers.ts";
import { load32, load64, u64 } from "dough";
import {
  ToExpectationsOfSummary,
  ToFailOfSummary,
  ToFilesOfSummary,
  ToPassOfSummary,
  ToShuffledOfSummary,
  ToSkipOfSummary,
  ToSkippedBecauseLabelOfSummary,
  ToTodoOfSummary,
} from "../../../../ahead.ts";
import { takeFirst } from "../../../../model/core/slice.ts";
import type { Summary } from "../../../test-runner/jest.ts";

const Ready_DISCRIMINANT: u8 = 0;
const FileStart_DISCRIMINANT: u8 = Ready_DISCRIMINANT + 1;
const TestDone_DISCRIMINANT: u8 = FileStart_DISCRIMINANT + 1;
const FileDone_DISCRIMINANT: u8 = TestDone_DISCRIMINANT + 1;
const RepeatBufs_DISCRIMINANT: u8 = FileDone_DISCRIMINANT + 1;
const Run_DISCRIMINANT: u8 = RepeatBufs_DISCRIMINANT + 1;
const Shutdown_DISCRIMINANT: u8 = Run_DISCRIMINANT + 1;
const CoverageFile_DISCRIMINANT: u8 = Shutdown_DISCRIMINANT + 1;
const RefusedChange_DISCRIMINANT: u8 = CoverageFile_DISCRIMINANT + 1;

/** Try to create [Self] from the raw representation */
function kindFromRepr(discriminant: u8): Kind | null {
  switch (discriminant) {
    case Ready_DISCRIMINANT:
      return Kind.Ready;
    case FileStart_DISCRIMINANT:
      return Kind.FileStart;
    case TestDone_DISCRIMINANT:
      return Kind.TestDone;
    case FileDone_DISCRIMINANT:
      return Kind.FileDone;
    case RepeatBufs_DISCRIMINANT:
      return Kind.RepeatBufs;
    case Run_DISCRIMINANT:
      return Kind.Run;
    case Shutdown_DISCRIMINANT:
      return Kind.Shutdown;
    case CoverageFile_DISCRIMINANT:
      return Kind.CoverageFile;
    case RefusedChange_DISCRIMINANT:
      return Kind.RefusedChange;
  }
  return null;
}

export const enum Kind {
  /** (empty) */
  Ready,
  /** u32 file_idx */
  FileStart,
  /**
   * u32 file_idx, str formatted_line (ANSI included; printed verbatim);
   * then, only when the worker runs with `--reporter`, the structured
   * result (`runner::encodeTestCase`): u32 status, u32 assertions,
   * u64 elapsed_ns, u32 line, str name, u32 n × {str scope_name,
   * u32 scope_line}, u32 has_failure [, str name, str message, str body, u32 uncaught]
   */
  TestDone,
  /**
   * 10 × u32: file_idx, pass, fail, skip, todo, expectations, skipped_label,
   * files, shuffled, unhandled; u64 elapsed_ns; 3 × u32, 0 where nobody measures: the megabytes by which the worker grew at most, those of its largest child,
   * and the worker's peak RSS so far
   * then str: `runner::firstLoads`
   */
  FileDone,
  /** 3 × str: failures, skips, todos (verbatim repeat-buffer bytes) */
  RepeatBufs,
  /** u32 file_idx, str path, str: what the last FileDone of the worker's slot said of first loads, u32: 1 where growth is written */
  Run,
  /** (empty) */
  Shutdown,
  /**
   * str report — one source file's coverage from this worker, sent at exit
   * as `codeCoverage::wire`. The coordinator merges
   * every worker's per file and writes the one report.
   */
  CoverageFile,
  /** str line — one write to a read-only built-in that failed in a file that ran compiled, sent ahead of the file's FileDone */
  RefusedChange,
}

export function kindTryFrom(v: u8): Kind | null {
  return kindFromRepr(v);
}

/** In the order in which `FileDone` has them. */
export function counters(summary: Pinned<Summary>): Lasting<Aim<u32>[]> {
  "use inline";
  return [
    new ToPassOfSummary(summary),
    new ToFailOfSummary(summary),
    new ToSkipOfSummary(summary),
    new ToTodoOfSummary(summary),
    new ToExpectationsOfSummary(summary),
    new ToSkippedBecauseLabelOfSummary(summary),
    new ToFilesOfSummary(summary),
    new ToShuffledOfSummary(summary),
  ];
}

/** `payloadLen` and `kind`. */
export const HEADER_LEN: usize = 5;

/**
 * Upper bound on a single IPC frame payload. The protocol is internal but
 * fd 3 is reachable from test JS via `fs.writeSync(3, ...)`; rejecting
 * nonsensical lengths up-front prevents both a `HEADER_LEN + len` u32 overflow and
 * an unbounded allocation.
 */
export const MAX_PAYLOAD: u32 = 64 * 0x400 * 0x400;

/**
 * Minimal length-prefixed binary codec. Frames build into a reusable buffer
 * then flush in a single write so partial reads on the other side never see a
 * torn header.
 */
export class Frame implements Value {
  constructor(readonly buf: Inline<Pinned<Buf>>) {}

  moved(): Frame {
    return new Frame(this.buf.moved());
  }

  become(this: Pinned<Frame>, other: Frame): void {
    this.buf.become(other.buf);
  }

  static default(): Pinned<Frame> {
    return new Frame(new Buf());
  }

  begin(this: Pinned<Frame>, kind: Kind): void {
    "use inline";
    this.buf.length = 0;
    // reserve header; payload_len patched in send()
    this.buf.add(zeros(4));
    this.buf.push(kind);
  }

  u32(this: Pinned<Frame>, v: u32): void {
    this.buf.add32(v);
  }

  u64(this: Pinned<Frame>, v: u64): void {
    this.buf.add64(v);
  }

  str(this: Pinned<Frame>, s: Bytes): void {
    // Never let a single frame exceed `MAX_PAYLOAD` — the receiver treats that
    // as a corrupt-channel signal and closes, which would surface as a spurious
    // worker crash. Truncate the string in place instead. Leave headroom
    // so the fixed-size tail of the frame (u32s, short paths, and the
    // 4-byte prefixes of any further strings, which go empty) still fits.
    // current payload + str-len prefix
    const used = this.buf.length - HEADER_LEN + 4;
    const room = Math.max(MAX_PAYLOAD - HEADROOM - used, 0);
    let keep: usize;
    let marker: Bytes;
    if (s.length <= room) {
      keep = s.length;
      marker = NOTHING;
    } else if (room >= TRUNC.length) {
      keep = room - TRUNC.length;
      marker = TRUNC;
    } else {
      keep = 0;
      marker = NOTHING;
    }
    this.u32(keep + marker.length);
    this.buf.add(s.subarray(0, keep));
    this.buf.add(marker);
  }

  /**
   * Finalize the header and return the encoded bytes. Caller hands them to
   * `Channel.send`. Valid until the next `begin()`.
   */
  finish(this: Pinned<Frame>): Bytes {
    "use inline";
    const payloadLen = this.buf.length - HEADER_LEN;
    this.buf.room.set(bytesOf32(payloadLen));
    return this.buf.bytes();
  }
}

const TRUNC: Bytes = bytesOf("\n... [output truncated: would exceed --parallel IPC frame limit]\n");
const HEADROOM: usize = 0x1000;

/** Payload reader; bounds-checked, returns zero/empty on truncation. */
export class Reader implements Value {
  constructor(public p: Bytes) {}

  bytes(this: Pinned<Reader>): Bytes {
    "use inline";
    if (this.p.length < 4) return zeros(4);
    const bytes = this.p.subarray(0, 4);
    const rest = this.p.subarray(4);
    this.p = rest;
    return kept(bytes);
  }

  bytes8(this: Pinned<Reader>): Bytes {
    "use inline";
    if (this.p.length < 8) return zeros(8);
    const bytes = this.p.subarray(0, 8);
    const rest = this.p.subarray(8);
    this.p = rest;
    return kept(bytes);
  }

  u32(this: Pinned<Reader>): u32 {
    return load32(this.bytes(), 0);
  }

  u64(this: Pinned<Reader>): u64 {
    return load64(this.bytes8(), 0);
  }

  str(this: Pinned<Reader>): Bytes {
    "use inline";
    const n = this.u32();
    const ref = new Ref<Bytes>(this.p);
    const result = takeFirst(ref, n);
    this.p = ref.value;
    return result ?? NOTHING;
  }
}
