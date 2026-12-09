"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { usizeOf } from "../../rust/integers.ts";
import { u64 } from "dough";
import { ThrownErrorFailure, failureFromZipErrorError, viaZipError, viewInMemory, viewReadInto, viewSize } from "../ahead.ts";
import type { Failure } from "../archive/error.ts";
import type { InputView } from "../archive/input.ts";
import type { Archive } from "./archive.ts";
import { ProblemKind, ThrownErrorProblem, ThrownZipErrorError, ZipErrorError } from "./error.ts";
import { append } from "./index.ts";

function sourcePart(bytes: Bytes, offset: u64, len: usize): Bytes {
  const from = usizeOf(offset);
  const rest = from <= bytes.length ? bytes.subarray(from) : null;
  const part = rest !== null ? (len <= rest.length ? rest.subarray(0, len) : null) : null;
  try {
    if (part === null) throw new ThrownErrorProblem({ kind: ProblemKind.UnexpectedEnd });
    return part;
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ZipErrorError.from(e.error));
  }
}

export function readInto(self: Bytes, offset: u64, len: usize, out: Pinned<Buf>): void {
  "use inline";
  try {
    append(out, sourcePart(self, offset, len));
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ZipErrorError.from(e.error));
  }
}

/** What reads the headers is compiled once, for this one. */
export class AnySource implements Value {
  constructor(
    readonly size: u64,
    readonly inMemory: Bytes | null,
    readonly readInto: (a: u64, b: usize, c: Pinned<Buf>) => void,
  ) {}

  sourceInMemory(): Bytes | null {
    return this.inMemory;
  }

  sourceReadInto(offset: u64, len: usize, out: Pinned<Buf>): void {
    this.readInto(offset, len, out);
  }
}

/** `run` has to give up at the first error in reading. */
export function withAny(source: InputView, run: (a: AnySource) => Archive): Archive {
  let failure: Failure | null = null as Failure | null;
  let result: Archive | ThrownZipErrorError;
  try {
    result = run(
      new AnySource(viewSize(source), viewInMemory(source), (offset, len, out) => {
        try {
          viewReadInto(source, offset, len, out);
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          failure = e.error;
          throw new ThrownZipErrorError(ZipErrorError.from({ kind: ProblemKind.UnexpectedEnd }));
        }
      }),
    );
  } catch (e) {
    if (!(e instanceof ThrownZipErrorError)) throw e;
    result = e;
  }
  const failure2 = failure;
  failure = null;
  try {
    if (result instanceof ThrownZipErrorError) throw result;
    return result;
  } catch (e) {
    if (!(e instanceof ThrownZipErrorError)) throw e;
    const error = e.error;
    throw new ThrownErrorFailure(failure2 !== null ? failure2 : failureFromZipErrorError(error));
  }
}

/** `run` has to give up at the first error in reading. */
export function withAny_InputViewUnitFn(source: InputView, run: (a: AnySource) => void): void {
  let failure: Failure | null = null as Failure | null;
  let result: true | ThrownZipErrorError;
  try {
    run(
      new AnySource(viewSize(source), viewInMemory(source), (offset, len, out) => {
        try {
          viewReadInto(source, offset, len, out);
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          failure = e.error;
          throw new ThrownZipErrorError(ZipErrorError.from({ kind: ProblemKind.UnexpectedEnd }));
        }
      }),
    );
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownZipErrorError)) throw e;
    result = e;
  }
  const failure2 = failure;
  failure = null;
  try {
    if (result instanceof ThrownZipErrorError) throw result;
  } catch (e) {
    if (!(e instanceof ThrownZipErrorError)) throw e;
    const error = e.error;
    throw new ThrownErrorFailure(failure2 !== null ? failure2 : failureFromZipErrorError(error));
  }
}

/** The `len` bytes at `offset`, in `buffer` unless they are in memory already. */
export function readAt(source: AnySource, offset: u64, len: usize, buffer: Pinned<Buf>): Bytes {
  const bytes = source.sourceInMemory();
  if (bytes !== null) return sourcePart(bytes, offset, len);
  buffer.length = 0;
  source.sourceReadInto(offset, len, buffer);
  return buffer.bytes();
}

/** The `len` bytes at `offset`, in `buffer` unless they are in memory already. */
export function readAt_InputView(source: InputView, offset: u64, len: usize, buffer: Pinned<Buf>): Bytes {
  const bytes = viewInMemory(source);
  if (bytes !== null) return viaZipError(() => sourcePart(bytes, offset, len));
  buffer.length = 0;
  viewReadInto(source, offset, len, buffer);
  return buffer.bytes();
}
