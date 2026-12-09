"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { minU64, saturatingAddU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { int, subarray, u64, wrapU64 } from "dough";
import { lastIndexOf } from "../bun-core/string/immutable.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";
import { type Problem, ProblemKind, ThrownErrorProblem, ThrownZipErrorError, ZipErrorError } from "./error.ts";
import {
  CENTRAL_RECORD_LEN,
  CENTRAL_RECORD_SIGNATURE,
  END64_RECORD_LEN,
  END64_RECORD_SIGNATURE,
  END64_RECORD_START_LEN,
  END_RECORD_LEN,
  END_RECORD_SIGNATURE,
  End64Record,
  EndRecord,
  LOCAL_RECORD_SIGNATURE,
  LOCATOR_LEN,
  LOCATOR_SIGNATURE,
  Locator,
  SEE_ZIP64_16,
  SEE_ZIP64_32,
  WRAP,
  recordAt,
  safeInteger,
} from "./format.ts";
import { AnySource, readAt, readInto } from "./source.ts";

/** With the longest comment, and what a writer of whole blocks adds. As much as `node:zlib` searches. */
export const TAIL_LEN: usize = END64_RECORD_LEN + LOCATOR_LEN + END_RECORD_LEN + 0xffff + 0x1000;

/** The end of the input. */
export class EndTail implements Value {
  constructor(
    readonly start: u64,
    readonly bytes: Bytes,
  ) {}

  static read(source: AnySource, buffer: Pinned<Buf>): EndTail {
    "use inline";
    // Each record that is found has what could be its locator in front of it.
    const start = saturatingSubU64(source.size, u64(LOCATOR_LEN + TAIL_LEN));
    const bytes = readAt(source, start, usizeOf(wrapU64(source.size - start)), buffer);
    return new EndTail(start, bytes);
  }

  /** From `offset` of the input on. */
  from(offset: u64): Bytes | null {
    "use inline";
    if (!(offset >= this.start)) return null;
    const from = usizeOf(offset - this.start);
    return from <= this.bytes.length ? this.bytes.subarray(from) : null;
  }

  end(): u64 {
    return wrapU64(this.start + u64(this.bytes.length));
  }
}

const enum CountKind {
  Exact,
  /** Writers that do not know Zip64 go on counting at 0, or stop counting. */
  Low16,
}
type Count = { readonly kind: CountKind.Exact; readonly value: u64 } | { readonly kind: CountKind.Low16; readonly value: u16 };

export function countMatches(self: Count, count: usize): boolean {
  switch (self.kind) {
    case CountKind.Exact: {
      const exact = self.value;
      return exact === u64(count);
    }
    case CountKind.Low16: {
      if (self.value === 0xffff) return count >= 0xffff;
      const low = self.value;
      return low === (count & 0xffff);
    }
  }
}

/** The least that it can stand for. */
export function countLeast(self: Count, directoryLen: u64): u64 {
  switch (self.kind) {
    case CountKind.Low16: {
      if (self.value === 0 && directoryLen !== 0n) return 0x10000n;
      const low = self.value;
      return u64(low);
    }
    case CountKind.Exact: {
      const exact = self.value;
      return exact;
    }
  }
}

export class End implements Value {
  constructor(
    readonly directory: [u64, u64],
    /** Where the first of the records behind the directory is. */
    public start: u64,
    /** How much is in front of the archive that its offsets do not count. */
    readonly shift: u64,
    /** How much the offset of the directory has lost by being cut to 32 bits. */
    readonly wrapped: u64,
    readonly count: Count,
    readonly comment: Bytes,
    readonly isFollowed: boolean,
    /** From where on those look for the directory who pass over the Zip64 record. */
    readonly startWithoutZip64: u64 | null,
    /** Some go on looking otherwise. */
    readonly hasRightLen: boolean,
    /** Whether another record can be followed by those who do not start with the last one. */
    public hasLoser: boolean,
    /** Where the first such record is that is in front of the directory. */
    public superseded: u64 | null,
    /** Where the directory ends for those who take the last locator. */
    public signpost: u64 | null,
  ) {}

  checkForWriting(this: Pinned<End>): void {
    "use inline";
    if (this.hasLoser) refuse_Unit({ kind: ProblemKind.AmbiguousEnd });
  }
}

/** Bytes that look like an end of central directory record. */
export class Candidate implements Value {
  constructor(
    public position: u64,
    readonly record: EndRecord,
    readonly locator: Locator | null,
  ) {}

  commentStart(this: Pinned<Candidate>): u64 {
    return wrapU64(this.position + u64(END_RECORD_LEN));
  }

  end(this: Pinned<Candidate>): u64 {
    "use inline";
    return wrapU64(this.commentStart() + u64(this.record.commentLen));
  }

  /** Where the directory starts if it ends at this record. */
  adjoiningDirectory(this: Pinned<Candidate>): u64 | null {
    "use inline";
    const y = u64(this.record.directoryLen);
    return this.position >= y ? this.position - y : null;
  }

  /** Whether any way to follow it stays inside an input of `size` bytes. */
  leadsSomewhere(this: Pinned<Candidate>, size: u64): boolean {
    "use inline";
    return this.locator !== null || this.hasZeros() || this.adjoiningDirectory() !== null || u64(this.record.directoryOffset) < size;
  }

  /** Text makes for large numbers, which fit a large input but only lead to a signature by chance. */
  mayBeText(this: Pinned<Candidate>, size: u64): boolean {
    const least = Math.min(this.record.directoryLen, this.record.directoryOffset);
    return this.locator === null && !this.hasZeros() && least >= 0x1000000 && this.end() !== size;
  }

  shortFields(this: Pinned<Candidate>): [u16, u16, u16, u16] {
    "use inline";
    const record = this.record;
    return [record.disk, record.directoryDisk, record.countOnDisk, record.count];
  }

  /** Text has none, and readers that make sure of one disk stop at a record that has. */
  hasZeros(this: Pinned<Candidate>): boolean {
    const parts = this.shortFields();
    return 0 === parts[0] || 0 === parts[1] || 0 === parts[2] || 0 === parts[3];
  }

  needsZip64(this: Pinned<Candidate>): boolean {
    const record = this.record;
    const parts = this.shortFields();
    return (
      SEE_ZIP64_16 === parts[0] ||
      SEE_ZIP64_16 === parts[1] ||
      SEE_ZIP64_16 === parts[2] ||
      SEE_ZIP64_16 === parts[3] ||
      SEE_ZIP64_32 === record.directoryLen ||
      SEE_ZIP64_32 === record.directoryOffset
    );
  }
}

export function has(source: AnySource, offset: u64, signature: Bytes): boolean {
  const len = signature.length;
  return saturatingAddU64(offset, u64(len)) <= source.size && isSame(readAt(source, offset, len, pinned(new Buf())), signature);
}

function refuse<T>(problem: Problem): T {
  throw new ThrownZipErrorError(ZipErrorError.from(problem));
}

function refuse_Unit(problem: Problem): void {
  throw new ThrownZipErrorError(ZipErrorError.from(problem));
}

/** Of the last directory, with those who compare it to others: libzip before 1.11 takes the one that spans most of what it approves of. */
export const enum Standing {
  /** To a reader. */
  Unknown,
  Preferred,
  Doubtful,
}

export function find(source: AnySource, tail: EndTail, standing: Standing): Pinned<End> {
  const first = saturatingSubU64(tail.end(), u64(TAIL_LEN));
  const all = (): Lasting<Pinned<Candidate>[]> => {
    const start = tail.start;
    const fieldsLen = END_RECORD_LEN - 4;
    let searched: usize = Math.max(tail.bytes.length - fieldsLen, 0);
    const next = (): Pinned<Candidate> | null => {
      if (searched > tail.bytes.length) return null;
      const lastIndex = lastIndexOf(tail.bytes.subarray(0, searched), END_RECORD_SIGNATURE);
      if (lastIndex === null) return null;
      searched = lastIndex;
      const locatorAt: usize | null = searched >= LOCATOR_LEN ? searched - LOCATOR_LEN : null;
      const record = recordAt<EndRecord, typeof EndRecord>(tail.bytes, searched, EndRecord);
      if (record === null) return null;
      return new Candidate(
        wrapU64(start + u64(searched)),
        record,
        locatorAt !== null ? recordAt<Locator, typeof Locator>(tail.bytes, locatorAt, Locator) : null,
      );
    };
    const vec = pinned(new Vec<Pinned<Candidate>>());
    for (let item = next(); item !== null; item = next()) {
      if (!(item.position >= first)) break;
      vec.push(item);
    }
    return vec.all();
  };
  const longestComment = pinned(
    new LazyLock<Pinned<Candidate> | null, Pinned<Candidate> | null | undefined, Pinned<Candidate> | null>(undefined, () => {
      const left = all();
      let found: Pinned<Candidate> | null = null;
      for (let i = left.length - 1; i >= 0; i--) {
        const item = left[i];
        if (item.end() !== tail.end()) continue;
        found = item;
        break;
      }
      return found;
    }),
  );
  const isTextInComment = (it: Pinned<Candidate>): boolean => {
    let mayBeText = it.mayBeText(tail.end());
    if (mayBeText) {
      const candidate = longestComment.deref_3();
      mayBeText = candidate !== null && candidate.commentStart() <= it.position;
    }
    return mayBeText && !(leadsToSignature(source, it) || endsPartOfIt(source, it));
  };
  const candidates = all();
  let candidates2 = candidates;
  let passedOver: Pinned<Candidate> | null = null;
  let last: Pinned<Candidate>;
  for (;;) {
    const left = candidates2;
    if (left.length > 0) candidates2 = subarray(left, 1);
    if (left.length > 0) {
      const it = left[0];
      if (it.leadsSomewhere(tail.end()) && !isTextInComment(it)) {
        last = it;
        break;
      }
    }
    if (left.length > 0) {
      const candidate = left[0];
      passedOver = passedOver ?? candidate;
    } else {
      // It has the more telling error.
      try {
        if (passedOver === null) throw new ThrownErrorProblem({ kind: ProblemKind.NoEnd });
        last = passedOver;
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(ZipErrorError.from(e.error));
      }
      break;
    }
  }
  const last2 = last;
  const end = follow(source, tail, last2);
  // Some take the last locator, wherever it is.
  const at = lastIndexOf(tail.bytes, LOCATOR_SIGNATURE);
  if (at !== null && wrapU64(tail.start + u64(at + LOCATOR_LEN)) !== last2.position) {
    const stray = recordAt<Locator, typeof Locator>(tail.bytes, at, Locator);
    if (stray !== null && has(source, stray.offset, END64_RECORD_SIGNATURE)) {
      if (!isFor(end, source, stray.offset)) return refuse<Pinned<End>>({ kind: ProblemKind.AmbiguousEnd });
      end.signpost = stray.offset;
    }
  }
  const isExact = last2.end() === tail.end() && end.directory[1] === end.start && end.hasRightLen;
  let isConvincing = isExact;
  const [start, stop] = end.directory;
  // Firefox has the directory in front of the entries, and the record behind both.
  const isCopy = (it: Pinned<Candidate>): boolean => it.position === stop && it.record.equals(last2.record);
  for (const earlier of candidates2) {
    if (isCopy(earlier)) continue;
    // Readers that distrust a record with anything but its directory and its comment around it look for these.
    isConvincing =
      isConvincing || (start !== stop && stop === last2.position && end.hasRightLen && has(source, end.shift, LOCAL_RECORD_SIGNATURE));
    // An archive that is stored in an entry can have been cut off, and a name can end with the signature.
    const overruns = earlier.end() > tail.end();
    const reach = overruns || (isExact && earlier.end() !== tail.end()) ? earlier.position : earlier.end();
    const isContent = earlier.position >= end.shift && reach <= end.start;
    // SQLite only ever appends.
    const isSuperseded = isContent && earlier.position !== 0n && earlier.end() <= start;
    if (isSuperseded && standing === Standing.Preferred) continue;
    const x = isContent && (isConvincing || overruns);
    const isRival =
      earlier.position === 0n
        ? earlier.hasZeros()
        : x
          ? (standing === Standing.Doubtful && canStandIn(source, earlier)) || endsThisInput(source, earlier)
          : leadsToSignature(source, earlier) || endsPartOfIt(source, earlier);
    if (!isRival) continue;
    // The lengths and offsets in the Zip64 records can spell the signature.
    const isInLast = (len: u64, end: u64): boolean => earlier.position >= saturatingSubU64(end, len) && earlier.position < end;
    const isNumber =
      reach === earlier.position &&
      reach >= end.start &&
      (isInLast(16n, wrapU64(end.start + u64(END64_RECORD_LEN))) || isInLast(12n, last2.position));
    if (!(isExact && (isSuperseded || isNumber))) return refuse<Pinned<End>>({ kind: ProblemKind.AmbiguousEnd });
    end.hasLoser = true;
    if (isSuperseded) end.superseded = earlier.position;
  }
  return end;
}

/** Fails if `find` can fail for an input whose last `bytes` are at `start`. */
export function endCheck(start: u64, bytes: Bytes, standing: Standing): void {
  const tail = new EndTail(start, bytes);
  const known = new AnySource(tail.end(), null, (offset, len, out) => {
    // In front of it can be whatever is looked for.
    let bytes: Bytes;
    try {
      const tailBytes = tail.from(offset);
      if (tailBytes === null) throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousEnd });
      bytes = tailBytes;
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ZipErrorError.from(e.error));
    }
    readInto(bytes, 0n, len, out);
  });
  let checked: true | ThrownZipErrorError;
  try {
    find(known, tail, standing).checkForWriting();
    checked = true;
  } catch (e) {
    if (!(e instanceof ThrownZipErrorError)) throw e;
    checked = e;
  }
  try {
    if (checked instanceof ThrownZipErrorError) throw checked;
  } catch (e) {
    if (!(e instanceof ThrownZipErrorError)) throw e;
    throw new ThrownErrorProblem(e.error.problem);
  }
}

/** Whether the Zip64 record at `offset` leads to the directory of `end`, also for those who take it to be in front of the record. */
function isFor(end: Pinned<End>, source: AnySource, offset: u64): boolean {
  const [start, stop] = end.directory;
  const len = wrapU64(source.size - offset);
  const buffer = pinned(new Buf());
  const bytes = readAt(source, offset, int(minU64(len, u64(END64_RECORD_LEN))), buffer);
  const record = recordAt<Pinned<End64Record>, typeof End64Record>(bytes, 0, End64Record);
  return (
    record !== null &&
    record.count === countLeast(end.count, wrapU64(stop - start)) &&
    record.directoryOffset === start &&
    end.shift === 0n &&
    end.wrapped === 0n &&
    offset >= record.directoryLen &&
    offset - record.directoryLen === start
  );
}

/** Among archives that are stored in entries, that happens by chance. */
function leadsToSignature(source: AnySource, earlier: Pinned<Candidate>): boolean {
  "use inline";
  const offset = earlier.record.directoryOffset;
  return has(source, u64(offset), CENTRAL_RECORD_SIGNATURE);
}

/** See `Standing.Doubtful`. */
function canStandIn(source: AnySource, earlier: Pinned<Candidate>): boolean {
  const holds =
    earlier.locator !== null ||
    (!(caught(() => claimOfClassic(earlier.record), ThrownErrorProblem) instanceof ThrownErrorProblem) &&
      (earlier.record.count === 0 || leadsToSignature(source, earlier)));
  return holds;
}

/** Whether it ends another archive that starts where the input does. */
function endsThisInput(source: AnySource, earlier: Pinned<Candidate>): boolean {
  const locator = earlier.locator;
  if (locator !== null) {
    const x = wrapU64(earlier.position - u64(LOCATOR_LEN));
    if (x >= locator.offset) {
      const len: u64 = x - locator.offset;
      if (len >= u64(END64_RECORD_LEN)) {
        const buffer = pinned(new Buf());
        const bytes = readAt(source, locator.offset, END64_RECORD_LEN, buffer);
        const record = recordAt<Pinned<End64Record>, typeof End64Record>(bytes, 0, End64Record);
        if (record !== null && record.restLen === wrapU64(len - u64(END64_RECORD_START_LEN))) return true;
      }
    }
  }
  return earlier.adjoiningDirectory() === u64(earlier.record.directoryOffset) && leadsToSignature(source, earlier);
}

/** Whether it ends an archive that starts further in, like one that is stored in an entry. */
function endsPartOfIt(source: AnySource, earlier: Pinned<Candidate>): boolean {
  const start = earlier.adjoiningDirectory();
  if (earlier.locator !== null) return true;
  if (start !== null && start === earlier.position) return true;
  if (start !== null) return has(source, start, CENTRAL_RECORD_SIGNATURE);
  return false;
}

/** The record that `locator` is for, and where it is. */
function findZip64(source: AnySource, tail: EndTail, locator: Locator, locatorPosition: u64): [Pinned<End64Record>, u64] | null {
  const y = u64(END64_RECORD_LEN);
  if (!(locatorPosition >= y)) return null;
  const adjoining: u64 = locatorPosition - y;
  if (locator.offset <= adjoining) {
    const buffer = pinned(new Buf());
    const bytes = readAt(source, locator.offset, END64_RECORD_LEN, buffer);
    const record = recordAt<Pinned<End64Record>, typeof End64Record>(bytes, 0, End64Record);
    if (record !== null) {
      if (locator.offset !== adjoining && has(source, adjoining, END64_RECORD_SIGNATURE)) {
        return refuse<[Pinned<End64Record>, u64] | null>({ kind: ProblemKind.AmbiguousEnd });
      }
      return [record, locator.offset];
    }
  } else if (has(source, locator.offset, END64_RECORD_SIGNATURE)) {
    return refuse<[Pinned<End64Record>, u64] | null>({ kind: ProblemKind.AmbiguousEnd });
  }
  // The offset does not count what was put in front of the archive.
  const locatorAt = usizeOf(wrapU64(locatorPosition - tail.start));
  let before: Bytes = locatorAt <= tail.bytes.length ? tail.bytes.subarray(0, locatorAt) : NOTHING;
  const bytes = before;
  for (;;) {
    const at = lastIndexOf(before, END64_RECORD_SIGNATURE);
    if (at === null) break;
    const record = recordAt<Pinned<End64Record>, typeof End64Record>(bytes, at, End64Record);
    if (record !== null && record.restLen === u64(locatorAt - at - END64_RECORD_START_LEN)) return [record, wrapU64(tail.start + u64(at))];
    before = before.subarray(0, at);
  }
  return null;
}

class EndClaim implements Value {
  constructor(
    readonly count: Count,
    readonly directoryLen: u64,
    readonly directoryOffset: u64,
  ) {}
}

function claimOfZip64(last: Pinned<Candidate>, locator: Locator, record: Pinned<End64Record>): EndClaim {
  const classic = last.record;
  // Windows says that there are 0 disks.
  if (locator.disks > 1 || locator.disk !== 0 || record.disk !== 0 || record.directoryDisk !== 0 || record.countOnDisk !== record.count) {
    throw new ThrownErrorProblem({ kind: ProblemKind.MultiDisk });
  }
  const agrees = (classic: u32, wide: u64): boolean => classic === SEE_ZIP64_32 || u64(classic) === wide;
  const shortAgrees = ([classic, wide]: [u16, u64]): boolean => {
    return classic === SEE_ZIP64_16 || u64(classic) === wide;
  };
  const parts = last.shortFields();
  const all: Lasting<u16[]> = [parts[0], parts[1], parts[2], parts[3]];
  const all2: Lasting<u64[]> = [0n, 0n, record.count, record.count];
  if (
    !allFrom(0, 4, i => shortAgrees([all[i], all2[i]])) ||
    !agrees(classic.directoryLen, record.directoryLen) ||
    !agrees(classic.directoryOffset, record.directoryOffset)
  ) {
    throw new ThrownErrorProblem({ kind: ProblemKind.EndsDisagree });
  }
  return new EndClaim(
    { kind: CountKind.Exact, value: safeInteger(record.count) },
    safeInteger(record.directoryLen),
    safeInteger(record.directoryOffset),
  );
}

function claimOfClassic(record: EndRecord): EndClaim {
  if (record.disk !== 0 || record.directoryDisk !== 0 || record.countOnDisk !== record.count) {
    throw new ThrownErrorProblem({ kind: ProblemKind.MultiDisk });
  }
  return new EndClaim({ kind: CountKind.Low16, value: record.count }, u64(record.directoryLen), u64(record.directoryOffset));
}

function follow(source: AnySource, tail: EndTail, last: Pinned<Candidate>): Pinned<End> {
  const comment = tail.from(last.commentStart());
  const comment2 =
    comment !== null ? (last.record.commentLen <= comment.length ? comment.subarray(0, last.record.commentLen) : null) : null;
  if (comment2 === null) return refuse<Pinned<End>>({ kind: ProblemKind.NoEnd });
  let zip64: [Locator, [Pinned<End64Record>, u64]] | null = null;
  const locator = last.locator;
  if (locator !== null) {
    const found = findZip64(source, tail, locator, wrapU64(last.position - u64(LOCATOR_LEN)));
    // Otherwise it can be the end of the last entry's comment.
    const canBeFollowed = locator.disk === 0 && locator.disks <= 1 && locator.offset < tail.end();
    if (found === null && (last.needsZip64() || canBeFollowed)) return refuse<Pinned<End>>({ kind: ProblemKind.NoZip64End });
    zip64 = found !== null ? [locator, found] : null;
  }
  let claim: EndClaim | ThrownErrorProblem;
  let start: u64;
  if (zip64 !== null) {
    const locator = zip64[0];
    const record = zip64[1][0];
    const start2 = zip64[1][1];
    claim = caught((): EndClaim => claimOfZip64(last, locator, record), ThrownErrorProblem);
    start = start2;
  } else {
    claim = caught((): EndClaim => claimOfClassic(last.record), ThrownErrorProblem);
    start = last.position;
  }
  let claim2: EndClaim;
  try {
    if (claim instanceof ThrownErrorProblem) throw claim;
    claim2 = claim;
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ZipErrorError.from(e.error));
  }
  const count = claim2.count;
  let directoryLen = claim2.directoryLen;
  const directoryOffset = claim2.directoryOffset;
  // Adobe Animate counts too much.
  const hasRightLen = !(start >= directoryOffset && start < wrapU64(directoryOffset + directoryLen));
  if (!hasRightLen && has(source, directoryOffset, CENTRAL_RECORD_SIGNATURE)) {
    if (start >= directoryLen) {
      const adjoining: u64 = start - directoryLen;
      if (has(source, adjoining, CENTRAL_RECORD_SIGNATURE)) return refuse<Pinned<End>>({ kind: ProblemKind.AmbiguousEnd });
    }
    directoryLen = wrapU64(start - directoryOffset);
  }
  const y = wrapU64(directoryOffset + directoryLen);
  if (!(start >= y)) return refuse<Pinned<End>>({ kind: ProblemKind.DirectoryDoesNotFit });
  let shift: u64 = start - y;
  if (countLeast(count, directoryLen) > directoryLen / u64(CENTRAL_RECORD_LEN)) {
    return refuse<Pinned<End>>({ kind: ProblemKind.WrongCount });
  }
  if (shift !== 0n && has(source, directoryOffset, CENTRAL_RECORD_SIGNATURE)) {
    if (has(source, wrapU64(directoryOffset + shift), CENTRAL_RECORD_SIGNATURE)) {
      return refuse<Pinned<End>>({ kind: ProblemKind.AmbiguousEnd });
    }
    // The bytes too many are behind the directory.
    shift = 0n;
  }
  const directoryStart = wrapU64(directoryOffset + shift);
  let wrapped: u64 = 0n;
  if (shift !== 0n && has(source, 0n, LOCAL_RECORD_SIGNATURE)) {
    if (shift % WRAP !== 0n || zip64 !== null || directoryLen === 0n) return refuse<Pinned<End>>({ kind: ProblemKind.AmbiguousEnd });
    const old = shift;
    shift = 0n;
    wrapped = old;
  }
  let startWithoutZip64: u64 | null = null;
  if (zip64 !== null) {
    const record = zip64[1][0];
    const start = zip64[1][1];
    if (last.record.directoryLen !== SEE_ZIP64_32) {
      const restStart = wrapU64(start + u64(END64_RECORD_START_LEN));
      if (record.restLen !== wrapU64(wrapU64(last.position - u64(LOCATOR_LEN)) - restStart)) {
        return refuse<Pinned<End>>({ kind: ProblemKind.AmbiguousEnd });
      }
      startWithoutZip64 = last.adjoiningDirectory();
    }
  }
  return new End(
    [directoryStart, wrapU64(directoryStart + directoryLen)],
    start,
    shift,
    wrapped,
    count,
    comment2,
    /* isFollowed */ last.end() !== tail.end(),
    startWithoutZip64,
    hasRightLen,
    /* hasLoser */ false,
    /* superseded */ null,
    /* signpost */ null,
  );
}
