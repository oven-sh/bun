"use on demand";
import { Buf, bytesOf16, encodeUtf16, zeros } from "../../rust/buf.ts";
import { type Bytes, endsWithText, startsWithText } from "../../rust/bytes.ts";
import { useProgramFile } from "../../rust/compiling.ts";
import { caught, orNull } from "../../rust/core.ts";
import { isAscii } from "../../rust/highway.ts";
import { usizeOf } from "../../rust/integers.ts";
import { putProgramAhead } from "../../rust/script.ts";
import { pinned } from "../../rust/vec.ts";
import { int, load32, load64, readCarried, u64 } from "dough";
import type { StringBuilder } from "../bun-core/string/string-builder.ts";
import type { Fd, StringPointer } from "../bun-core/util.ts";
import { type OutputFile, valueAsSlice } from "../bundler/output-file.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { cowDeref2 } from "./alloc/borrow.ts";
import { fromUtf8Lossy } from "./alloc/string.ts";
import { borrow } from "./sys/file.ts";
import type { Format, WindowsOptions } from "../options-types/bundle-enums.ts";
import type { CompileTarget } from "../options-types/compile-target.ts";
import { basename } from "../paths/index.ts";
import { StandaloneModuleGraph } from "../standalone-graph/compiled-program.ts";
import { ErrorKind, ThrownStandaloneGraphErrorError } from "../standalone-graph/error.ts";
import type { ExecutableAdditions } from "../standalone-graph/executable-request.ts";
import {
  type CompileResult,
  CompileResultKind,
  Encoding,
  type Flags,
  type RuntimeOptions,
  exitTruncated,
  toExecutable as standaloneGraphStandaloneModuleGraphToExecutable,
} from "../standalone-graph/standalone-module-graph.ts";
import { ThrownSysErrorError } from "../sys/error.ts";

export function toExecutable(
  target: Pinned<CompileTarget>,
  files: Lasting<Pinned<OutputFile>[]>,
  root: Fd,
  prefix: Bytes,
  out: Bytes,
  env: Pinned<Loader>,
  format: Format,
  windows: Pinned<WindowsOptions>,
  argv: Bytes,
  own: Bytes | null,
  flags: Flags,
  runtime: RuntimeOptions,
  more: Pinned<ExecutableAdditions>,
): CompileResult {
  const result = standaloneGraphStandaloneModuleGraphToExecutable(
    target,
    files,
    root,
    prefix,
    out,
    env,
    format,
    windows,
    argv,
    own,
    flags,
    runtime,
    more,
  );
  if (result.kind === CompileResultKind.Success) {
    let program: Bytes | null = null;
    for (const file of files) {
      const bytes = valueAsSlice(file.value);
      if (endsWithText(bytes, "bun c 2")) {
        program = bytes;
        break;
      }
    }
    if (program !== null) putProgramAhead(root, basename(out), program);
  }
  return result;
}

export function encodeTextModule(into: Pinned<StringBuilder>, utf82: Bytes): [StringPointer, Encoding, u32] {
  if (isAscii(utf82)) return [into.appendCountZ(utf82), Encoding.Latin1, 0];
  const all = encodeUtf16(cowDeref2(fromUtf8Lossy(utf82)));
  const bytes = pinned(new Buf());
  for (const part of all) {
    for (const item of bytesOf16(part)) bytes.push(item);
  }
  return [into.appendCountZ(bytes.bytes()), Encoding.Utf16, 0];
}

function read(from: usize, into: Bytes): usize {
  "use inline";
  const carried = readCarried(from, into);
  if (carried >= 0 && carried <= 0x7fffffffffff) return carried;
  exitTruncated();
}

export function getData(): [Bytes | null, usize] | null {
  const first = zeros(8);
  const read2 = read(0, first);
  if (read2 < 8) return null;
  const room = read2 - 8;
  const load642 = load64(first, 0);
  if (!(usizeOf(load642) >= 8)) return null;
  const len = usizeOf(load642);
  const bytes = withoutTexts(len, room, (from, into) => {
    read(8 + from, into);
  });
  if (bytes === undefined) return null;
  return [bytes, len];
}

/** The engine reads the texts of the modules where they are. If they have been packed, some pages are missing. */
function withoutTexts(len: usize, room: usize, read: (a: usize, b: Bytes) => void): Bytes | null | undefined {
  const first = zeros(64);
  const head = Math.min(Math.min(len, room), 64);
  read(0, first.subarray(0, head));
  const number = (at: usize): usize => {
    const to = at + 4;
    return load32(first, at);
  };
  let from: usize;
  let to: usize;
  let missing: usize;
  if (head === 64 && startsWithText(first, "Dough\u0000\u0000\u0001")) {
    from = head + number(8);
    to = number(12);
    missing = int(u64(number(24)) >> 8n) * 0x1000;
  } else {
    from = head;
    to = head;
    missing = 0;
  }
  const from2 = Math.min(from, len);
  const to2 = Math.min(Math.max(to, Math.min(from, len)), len);
  if (len > room + missing || missing > to2) return undefined;
  const buffer = pinned(Buf.filled(len, 0));
  const bytes = buffer.bytes();
  read(0, bytes.subarray(0, from2));
  read(to2 - missing, bytes.subarray(to2));
  return bytes;
}

/** An image has it already. */
export function fromExecutable(): Pinned<StandaloneModuleGraph> | ThrownStandaloneGraphErrorError | null {
  const ref = StandaloneModuleGraph.getRef();
  let standaloneModuleGraph: Pinned<StandaloneModuleGraph> | ThrownStandaloneGraphErrorError | null;
  if (ref !== null) {
    try {
      standaloneModuleGraph = ref;
    } catch (e) {
      if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
      standaloneModuleGraph = e;
    }
  } else {
    standaloneModuleGraph = null;
  }
  return standaloneModuleGraph ?? StandaloneModuleGraph.fromExecutable();
}

export function fromDescriptorAt(descriptor: Fd, offset: usize): Pinned<StandaloneModuleGraph> | null {
  const file = borrow(descriptor);
  const first = zeros(8);
  const result: usize | null = orNull(() => file.getEndPos(), ThrownSysErrorError);
  let room: usize | null;
  if (result !== null) {
    const y = offset + 8;
    room = result >= y ? result - y : null;
  } else {
    room = null;
  }
  if (room === null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.CorruptedCompiledProgram });
  caught(() => file.preadAll(first, u64(offset)), ThrownSysErrorError);
  const load642 = load64(first, 0);
  if (!(usizeOf(load642) <= room)) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.CorruptedCompiledProgram });
  const len = usizeOf(load642);
  useProgramFile(descriptor, offset);
  const bytes = withoutTexts(len, room, (from, into) => {
    caught(() => file.preadAll(into, u64(offset + 8 + from)), ThrownSysErrorError);
  });
  if (bytes === undefined) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.CorruptedCompiledProgram });
  return StandaloneModuleGraph.fromPayload(bytes, len, null);
}
