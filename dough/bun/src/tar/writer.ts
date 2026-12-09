"use on demand";
import { Buf, repeated, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isSame, kept } from "../../rust/bytes.ts";
import { Ref, wrappingSub } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { maxI64, minI64, minU64, nextMultipleOf, saturatingAddU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { saturatingMulUsize } from "../../rust/rare.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, i64, int, letters, u64, wrapI64 } from "dough";
import { sliceToNul } from "../bun-core/index.ts";
import { containsChar, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { windowsName } from "./compose.ts";
import { ErrorKind, ThrownTarErrorError } from "./error.ts";
import {
  BLOCK_SIZE,
  CHECKSUM,
  DEVMAJOR,
  DEVMINOR,
  GID,
  HEADER_MAGIC,
  MODE,
  MTIME,
  NAME,
  PREFIX,
  SIZE,
  TYPEFLAG,
  UID,
  USTAR_MAGIC,
  paddingFor,
} from "./header.ts";
import { INFLATED_AT_ONCE, isCut, readPax } from "./npm.ts";
import { type Output, outputWrite, vecWrite, write } from "./output.ts";

const FORMAT_HEADER_TABLE: Lasting<[usize, usize][]> = [MODE, UID, GID, DEVMAJOR, DEVMINOR];

/** How a name that is not ASCII is recorded. */
export const enum Names {
  /** POSIX: the bytes as they are, marked `hdrcharset=BINARY`. */
  Binary,
  /** Windows: UTF-8 with its characters composed, and `\` turned into `/`. */
  Utf8,
}

export function namesForHost(): Names {
  return Names.Binary;
}

export class File implements Value {
  constructor(
    /** Ends at its first NUL. */
    readonly path: Bytes,
    readonly size: u64,
    readonly perm: u32,
    readonly mtime: i64,
  ) {}
}

const RECORD_SIZE: u64 = 0x2800n;

/** The last time that fits in eleven octal digits, which still gets a pax record. */
const USTAR_MTIME_MAX: i64 = 0x1ffffffffn; // (1n << 33) - 1n

const USTAR_SIZE_END: u64 = 0x200000000n; // 1n << 33

const MODE_DIGITS: usize = 6;
const SIZE_DIGITS: usize = 11;
const MTIME_DIGITS: usize = 11;

/** As many as always fit in an `i64`. */
const MAX_OCTAL_DIGITS: usize = 21;

/** A NUL and a space follow them. */
const CHECKSUM_DIGITS: [usize, usize] = [CHECKSUM[0], CHECKSUM[0] + 6];

const ZEROS: Bytes = zeros(1024);

export class WriterFn implements Value {
  constructor(
    readonly names: Names,
    readonly written: u64,
    /** Of the current entry: the data still owed, and the zeros behind it. */
    readonly remaining: u64,
    readonly padding: u64,
    readonly out: (a: Bytes) => void,
  ) {}

  withRemaining(value: u64): WriterFn {
    "use inline";
    return new WriterFn(this.names, this.written, /* remaining */ value, this.padding, this.out);
  }

  withPadding(value: u64): WriterFn {
    "use inline";
    return new WriterFn(this.names, this.written, this.remaining, /* padding */ value, this.out);
  }

  withWritten(value: u64): WriterFn {
    "use inline";
    return new WriterFn(this.names, /* written */ value, this.remaining, this.padding, this.out);
  }

  static new(out: (a: Bytes) => void, names: Names): WriterFn {
    return new WriterFn(names, /* written */ 0n, /* remaining */ 0n, /* padding */ 0n, out);
  }

  /** `padToRecord` fills the last 10 KiB record up, the way tar writes to a tape. */
  finish(padToRecord: boolean): ((a: Bytes) => void) | ThrownTarErrorError {
    "use inline";
    let self: WriterFn = this;
    const ref = new Ref<WriterFn>(self);
    const result = writerPutEnd(ref, padToRecord);
    self = ref.value;
    if (result instanceof ThrownTarErrorError) return result;
    return self.out;
  }
}

export class Writer<O extends Output> implements Value {
  constructor(
    readonly names: Names,
    public written: u64,
    /** Of the current entry: the data still owed, and the zeros behind it. */
    public remaining: u64,
    public padding: u64,
    readonly out: Inline<O>,
  ) {}

  moved(this: Writer<Pinned<Buf>>): Writer<Pinned<Buf>> {
    return new Writer<Pinned<Buf>>(this.names, this.written, this.remaining, this.padding, this.out.moved());
  }

  static new<O extends { moved(): O } & Output>(out: O, names: Names): Writer<O> {
    "use inline";
    return new Writer<O>(names, /* written */ 0n, /* remaining */ 0n, /* padding */ 0n, out.moved());
  }

  /** Starts an entry, after finishing the one before it. */
  header(this: Pinned<Writer<O>>, file: File): true | ThrownTarErrorError {
    "use inline";
    return this.putHeader(file);
  }

  /** Starts an entry, after finishing the one before it. */
  headerBuf(this: Pinned<Writer<Pinned<Buf>>>, file: File): true | ThrownTarErrorError {
    "use inline";
    return this.putHeaderBuf(file);
  }

  /** Returns how much was taken. What goes past the size in the header is dropped. */
  data(this: Pinned<Writer<O>>, bytes: Bytes): usize | ThrownTarErrorError {
    "use inline";
    const result = this.putData(bytes);
    if (result instanceof ThrownTarErrorError) return result;
    return result;
  }

  /** `padToRecord` fills the last 10 KiB record up, the way tar writes to a tape. */
  finish(this: Pinned<Writer<O>>, padToRecord: boolean): O | ThrownTarErrorError {
    "use inline";
    const result = this.putEnd(padToRecord);
    if (result instanceof ThrownTarErrorError) return result;
    return this.out;
  }

  put(this: Pinned<Writer<O>>, bytes: Bytes): true | ThrownTarErrorError {
    "use inline";
    this.written = saturatingAddU64(this.written, u64(bytes.length));
    return outputWrite(this.out, bytes);
  }

  putZeros(this: Pinned<Writer<O>>, count: u64): true | ThrownTarErrorError {
    while (count > 0n) {
      const take = minU64(count, 0x400n);
      const to = int(take);
      const result = this.put(to <= 1024 ? cut(ZEROS, 0, to) : NOTHING);
      if (result instanceof ThrownTarErrorError) return result;
      count = saturatingSubU64(count, take);
    }
    return true;
  }

  putPax(this: Pinned<Writer<O>>, typeflag: u8, name: Bytes, pax: Bytes, file: File): true | ThrownTarErrorError {
    const result = this.put(
      formatHeader(
        new Fields(
          name,
          file.perm & 0x1ff,
          /* size */ u64(pax.length),
          minI64(maxI64(file.mtime, 0n), USTAR_MTIME_MAX),
          typeflag,
          /* strict */ true,
        ),
      ),
    );
    if (result instanceof ThrownTarErrorError) return result;
    const put = this.put(pax);
    if (put instanceof ThrownTarErrorError) return put;
    return this.putZeros(paddingFor(u64(pax.length)));
  }

  putHeader<O extends Output>(this: Pinned<Writer<O>>, file: File): true | ThrownTarErrorError {
    const result = this.finishEntry();
    if (result instanceof ThrownTarErrorError) return result;
    const given = sliceToNul(file.path);
    let converted: Pinned<Buf>;
    let path: Bytes;
    let binary: boolean;
    if (this.names === Names.Binary) {
      path = given;
      binary = !isAscii(given);
    } else {
      const name = windowsName(given);
      if (name instanceof ThrownTarErrorError) return name;
      if (name !== null) {
        converted = name;
        path = converted.bytes();
        binary = false;
      } else {
        path = given;
        binary = true;
      }
    }
    const isDirectory = path.length > 0 && path[path.length - 1] === ch("/");
    // Readers would take the contents for more entries.
    if (file.size !== 0n && (isDirectory || path.length === 0)) return new ThrownTarErrorError({ kind: ErrorKind.DirectoryWithContents });
    const pax = pinned(new Buf());
    if (binary) {
      const record = addRecord(pax, letters("hdrcharset"), letters("BINARY"));
      if (record instanceof ThrownTarErrorError) return record;
    }
    let name = path;
    let shortened: Pinned<Buf>;
    if (!isAscii(path) || !fitsInUstar(path)) {
      const position = saturatingAddU64(this.written, u64(BLOCK_SIZE));
      const before = pax.length;
      const record = addRecord(pax, letters("path"), path);
      if (record instanceof ThrownTarErrorError) return record;
      // A character starts at one of four bytes in a row.
      const all: Lasting<Bytes[]> = [letters("."), letters(".."), letters("..."), letters("....")];
      for (const filler of all) {
        if (!isCut(pax.bytes(), position)) break;
        pax.truncate(before);
        const record = addRecord(pax, letters("comment"), filler);
        if (record instanceof ThrownTarErrorError) return record;
        const paxAddRecord = addRecord(pax, letters("path"), path);
        if (paxAddRecord instanceof ThrownTarErrorError) return paxAddRecord;
      }
      shortened = ustarEntryName(path, null);
      if (
        !isDirectory &&
        (shortened.length > 0 && shortened.room[shortened.length - 1] === ch("/") ? (() => shortened.pop())() : null) !== null
      )
        shortened.push(ch("."));
      name = shortened.bytes();
      let npmReadsIt = !containsChar(path, 10);
      if (npmReadsIt) {
        const pax2 = readPax(pax.bytes(), position);
        npmReadsIt = pax2 !== null && isSame(pax2.path ?? name, path);
      }
      if (!npmReadsIt) {
        pax.length = 0;
        // A global header moves the name: an entry has one `x` header, which it may need below.
        const filler = pinned(Buf.ofText("."));
        let moved = position;
        while (isCut(path, moved) && filler.length < INFLATED_AT_ONCE) {
          pax.length = 0;
          const record = addRecord(pax, letters("comment"), filler.bytes());
          if (record instanceof ThrownTarErrorError) return record;
          const by = BLOCK_SIZE + nextMultipleOf(pax.length, BLOCK_SIZE);
          moved = saturatingAddU64(position, u64(by));
          const fillerWrite = vecWrite(filler, repeated(ch("."), 512));
          if (fillerWrite instanceof ThrownTarErrorError) return fillerWrite;
        }
        if (pax.length !== 0 && !isCut(path, moved)) {
          const putPax = this.putPax(ch("g"), letters("pax_global_header"), pax.bytes(), file);
          if (putPax instanceof ThrownTarErrorError) return putPax;
        }
        pax.length = 0;
        const withNul = saturatingAddU64(u64(path.length), 1n);
        const put = this.put(
          formatHeader(
            new Fields(
              /* name */ letters("././@LongLink"),
              /* perm */ 420,
              /* size */ withNul,
              /* mtime */ 0n,
              /* typeflag */ ch("L"),
              /* strict */ true,
            ),
          ),
        );
        if (put instanceof ThrownTarErrorError) return put;
        const put2 = this.put(path);
        if (put2 instanceof ThrownTarErrorError) return put2;
        const putZeros = this.putZeros(saturatingAddU64(paddingFor(withNul), 1n));
        if (putZeros instanceof ThrownTarErrorError) return putZeros;
      }
    }
    const mtimeFits = file.mtime >= 0n && file.mtime < USTAR_MTIME_MAX;
    if (!mtimeFits) {
      const record = addRecord(pax, letters("mtime"), bytesOf(String(file.mtime)));
      if (record instanceof ThrownTarErrorError) return record;
    }
    if (file.size >= USTAR_SIZE_END) {
      const size = file.size <= 0x7fffffffffffffffn ? wrapI64(file.size) : wrapI64(0x7fffffffffffffffn);
      const record = addRecord(pax, letters("size"), bytesOf(String(size)));
      if (record instanceof ThrownTarErrorError) return record;
    }
    if (pax.length !== 0) {
      const putPax = this.putPax(ch("x"), paxAttributeName(name).bytes(), pax.bytes(), file);
      if (putPax instanceof ThrownTarErrorError) return putPax;
    }
    const block = formatHeader(new Fields(name, file.perm, file.size, file.mtime, /* typeflag */ ch("0"), /* strict */ false));
    const put = this.put(block);
    if (put instanceof ThrownTarErrorError) return put;
    this.remaining = file.size;
    this.padding = paddingFor(file.size);
    return true;
  }

  putHeaderBuf(this: Pinned<Writer<Pinned<Buf>>>, file: File): true | ThrownTarErrorError {
    const result = this.finishEntry();
    if (result instanceof ThrownTarErrorError) return result;
    const given = sliceToNul(file.path);
    let converted: Pinned<Buf>;
    let path: Bytes;
    let binary: boolean;
    if (this.names === Names.Binary) {
      path = given;
      binary = !isAscii(given);
    } else {
      const name = windowsName(given);
      if (name instanceof ThrownTarErrorError) return name;
      if (name !== null) {
        converted = name;
        path = converted.bytes();
        binary = false;
      } else {
        path = given;
        binary = true;
      }
    }
    const isDirectory = path.length > 0 && path[path.length - 1] === ch("/");
    // Readers would take the contents for more entries.
    if (file.size !== 0n && (isDirectory || path.length === 0)) return new ThrownTarErrorError({ kind: ErrorKind.DirectoryWithContents });
    const pax = pinned(new Buf());
    if (binary) {
      const record = addRecord(pax, letters("hdrcharset"), letters("BINARY"));
      if (record instanceof ThrownTarErrorError) return record;
    }
    let name = path;
    let shortened: Pinned<Buf>;
    if (!isAscii(path) || !fitsInUstar(path)) {
      const position = saturatingAddU64(this.written, u64(BLOCK_SIZE));
      const before = pax.length;
      const record = addRecord(pax, letters("path"), path);
      if (record instanceof ThrownTarErrorError) return record;
      // A character starts at one of four bytes in a row.
      const all: Lasting<Bytes[]> = [letters("."), letters(".."), letters("..."), letters("....")];
      for (const filler of all) {
        if (!isCut(pax.bytes(), position)) break;
        pax.truncate(before);
        const record = addRecord(pax, letters("comment"), filler);
        if (record instanceof ThrownTarErrorError) return record;
        const paxAddRecord = addRecord(pax, letters("path"), path);
        if (paxAddRecord instanceof ThrownTarErrorError) return paxAddRecord;
      }
      shortened = ustarEntryName(path, null);
      if (
        !isDirectory &&
        (shortened.length > 0 && shortened.room[shortened.length - 1] === ch("/") ? (() => shortened.pop())() : null) !== null
      )
        shortened.push(ch("."));
      name = shortened.bytes();
      let npmReadsIt = !containsChar(path, 10);
      if (npmReadsIt) {
        const pax2 = readPax(pax.bytes(), position);
        npmReadsIt = pax2 !== null && isSame(pax2.path ?? name, path);
      }
      if (!npmReadsIt) {
        pax.length = 0;
        // A global header moves the name: an entry has one `x` header, which it may need below.
        const filler: Pinned<Buf> = Buf.ofText(".");
        let moved: u64 = position;
        while (isCut(path, moved) && filler.length < INFLATED_AT_ONCE) {
          pax.length = 0;
          const record = addRecord(pax, letters("comment"), filler.bytes());
          if (record instanceof ThrownTarErrorError) return record;
          const by = BLOCK_SIZE + nextMultipleOf(pax.length, BLOCK_SIZE);
          moved = saturatingAddU64(position, u64(by));
          const fillerWrite = vecWrite(filler, repeated(ch("."), 512));
          if (fillerWrite instanceof ThrownTarErrorError) return fillerWrite;
        }
        if (pax.length !== 0 && !isCut(path, moved)) {
          const putPax = this.putPax(ch("g"), letters("pax_global_header"), pax.bytes(), file);
          if (putPax instanceof ThrownTarErrorError) return putPax;
        }
        pax.length = 0;
        const withNul = saturatingAddU64(u64(path.length), 1n);
        const put = this.put(
          formatHeader(
            new Fields(
              /* name */ letters("././@LongLink"),
              /* perm */ 420,
              /* size */ withNul,
              /* mtime */ 0n,
              /* typeflag */ ch("L"),
              /* strict */ true,
            ),
          ),
        );
        if (put instanceof ThrownTarErrorError) return put;
        const put2 = this.put(path);
        if (put2 instanceof ThrownTarErrorError) return put2;
        const putZeros = this.putZeros(saturatingAddU64(paddingFor(withNul), 1n));
        if (putZeros instanceof ThrownTarErrorError) return putZeros;
      }
    }
    const mtimeFits = file.mtime >= 0n && file.mtime < USTAR_MTIME_MAX;
    if (!mtimeFits) {
      const record = addRecord(pax, letters("mtime"), bytesOf(String(file.mtime)));
      if (record instanceof ThrownTarErrorError) return record;
    }
    if (file.size >= USTAR_SIZE_END) {
      const size = file.size <= 0x7fffffffffffffffn ? wrapI64(file.size) : wrapI64(0x7fffffffffffffffn);
      const record = addRecord(pax, letters("size"), bytesOf(String(size)));
      if (record instanceof ThrownTarErrorError) return record;
    }
    if (pax.length !== 0) {
      const putPax = this.putPax(ch("x"), paxAttributeName(name).bytes(), pax.bytes(), file);
      if (putPax instanceof ThrownTarErrorError) return putPax;
    }
    const block = formatHeader(new Fields(name, file.perm, file.size, file.mtime, /* typeflag */ ch("0"), /* strict */ false));
    const put = this.put(block);
    if (put instanceof ThrownTarErrorError) return put;
    this.remaining = file.size;
    this.padding = paddingFor(file.size);
    return true;
  }

  putData(this: Pinned<Writer<O>>, bytes: Bytes): usize | ThrownTarErrorError {
    const take = Math.min(usizeOf(this.remaining), bytes.length);
    if (take > 0) {
      const result = this.put(take <= bytes.length ? cut(bytes, 0, take) : NOTHING);
      if (result instanceof ThrownTarErrorError) return result;
      this.remaining = saturatingSubU64(this.remaining, u64(take));
    }
    return take;
  }

  /** Data that was announced and never written is made up with zeros. */
  finishEntry(this: Pinned<Writer<O>>): true | ThrownTarErrorError {
    "use inline";
    const zeros = saturatingAddU64(this.remaining, this.padding);
    this.remaining = 0n;
    this.padding = 0n;
    return this.putZeros(zeros);
  }

  putEnd(this: Pinned<Writer<O>>, padToRecord: boolean): true | ThrownTarErrorError {
    const result = this.finishEntry();
    if (result instanceof ThrownTarErrorError) return result;
    const result2 = this.putZeros(2n * u64(BLOCK_SIZE));
    if (result2 instanceof ThrownTarErrorError) return result2;
    if (padToRecord) {
      const over: u64 = this.written % RECORD_SIZE;
      if (over !== 0n) {
        const putZeros = this.putZeros(saturatingSubU64(RECORD_SIZE, over));
        if (putZeros instanceof ThrownTarErrorError) return putZeros;
      }
    }
    return true;
  }
}

/** Starts an entry, after finishing the one before it. */
export function writerHeader(self: Ref<WriterFn>, file: File): true | ThrownTarErrorError {
  "use inline";
  return writerPutHeader(self, file);
}

/** Returns how much was taken. What goes past the size in the header is dropped. */
export function writerData(self: Ref<WriterFn>, bytes: Bytes): usize | ThrownTarErrorError {
  "use inline";
  const result = writerPutData(self, bytes);
  if (result instanceof ThrownTarErrorError) return result;
  return result;
}

function writerPut(self: Ref<WriterFn>, bytes: Bytes): true | ThrownTarErrorError {
  "use inline";
  self.value = self.value.withWritten(saturatingAddU64(self.value.written, u64(bytes.length)));
  return write(self.value.out, bytes);
}

function writerPutZeros(self: Ref<WriterFn>, count: u64): true | ThrownTarErrorError {
  while (count > 0n) {
    const take = minU64(count, 0x400n);
    const to = int(take);
    const result = writerPut(self, to <= 1024 ? cut(ZEROS, 0, to) : NOTHING);
    if (result instanceof ThrownTarErrorError) return result;
    count = saturatingSubU64(count, take);
  }
  return true;
}

function writerPutPax(self: Ref<WriterFn>, typeflag: u8, name: Bytes, pax: Bytes, file: File): true | ThrownTarErrorError {
  const result = writerPut(
    self,
    formatHeader(
      new Fields(
        name,
        file.perm & 0x1ff,
        /* size */ u64(pax.length),
        minI64(maxI64(file.mtime, 0n), USTAR_MTIME_MAX),
        typeflag,
        /* strict */ true,
      ),
    ),
  );
  if (result instanceof ThrownTarErrorError) return result;
  const paxPut = writerPut(self, pax);
  if (paxPut instanceof ThrownTarErrorError) return paxPut;
  return writerPutZeros(self, paddingFor(u64(pax.length)));
}

function writerPutHeader(self: Ref<WriterFn>, file: File): true | ThrownTarErrorError {
  const result = writerFinishEntry(self);
  if (result instanceof ThrownTarErrorError) return result;
  const given = sliceToNul(file.path);
  let converted: Pinned<Buf>;
  let path: Bytes;
  let binary: boolean;
  if (self.value.names === Names.Binary) {
    path = given;
    binary = !isAscii(given);
  } else {
    const name = windowsName(given);
    if (name instanceof ThrownTarErrorError) return name;
    if (name !== null) {
      converted = name;
      path = converted.bytes();
      binary = false;
    } else {
      path = given;
      binary = true;
    }
  }
  const isDirectory = path.length > 0 && path[path.length - 1] === ch("/");
  // Readers would take the contents for more entries.
  if (file.size !== 0n && (isDirectory || path.length === 0)) return new ThrownTarErrorError({ kind: ErrorKind.DirectoryWithContents });
  const pax = pinned(new Buf());
  if (binary) {
    const record = addRecord(pax, letters("hdrcharset"), letters("BINARY"));
    if (record instanceof ThrownTarErrorError) return record;
  }
  let name = path;
  let shortened: Pinned<Buf>;
  if (!isAscii(path) || !fitsInUstar(path)) {
    const position = saturatingAddU64(self.value.written, u64(BLOCK_SIZE));
    const before = pax.length;
    const record = addRecord(pax, letters("path"), path);
    if (record instanceof ThrownTarErrorError) return record;
    // A character starts at one of four bytes in a row.
    const all: Lasting<Bytes[]> = [letters("."), letters(".."), letters("..."), letters("....")];
    for (const filler of all) {
      if (!isCut(pax.bytes(), position)) break;
      pax.truncate(before);
      const record = addRecord(pax, letters("comment"), filler);
      if (record instanceof ThrownTarErrorError) return record;
      const paxAddRecord = addRecord(pax, letters("path"), path);
      if (paxAddRecord instanceof ThrownTarErrorError) return paxAddRecord;
    }
    shortened = ustarEntryName(path, null);
    if (
      !isDirectory &&
      (shortened.length > 0 && shortened.room[shortened.length - 1] === ch("/") ? (() => shortened.pop())() : null) !== null
    )
      shortened.push(ch("."));
    name = shortened.bytes();
    let npmReadsIt = !containsChar(path, 10);
    if (npmReadsIt) {
      const pax2 = readPax(pax.bytes(), position);
      npmReadsIt = pax2 !== null && isSame(pax2.path ?? name, path);
    }
    if (!npmReadsIt) {
      pax.length = 0;
      // A global header moves the name: an entry has one `x` header, which it may need below.
      const filler = pinned(Buf.ofText("."));
      let moved = position;
      while (isCut(path, moved) && filler.length < INFLATED_AT_ONCE) {
        pax.length = 0;
        const record = addRecord(pax, letters("comment"), filler.bytes());
        if (record instanceof ThrownTarErrorError) return record;
        const by = BLOCK_SIZE + nextMultipleOf(pax.length, BLOCK_SIZE);
        moved = saturatingAddU64(position, u64(by));
        const fillerWrite = vecWrite(filler, repeated(ch("."), 512));
        if (fillerWrite instanceof ThrownTarErrorError) return fillerWrite;
      }
      if (pax.length !== 0 && !isCut(path, moved)) {
        const putPax2 = writerPutPax(self, ch("g"), letters("pax_global_header"), pax.bytes(), file);
        if (putPax2 instanceof ThrownTarErrorError) return putPax2;
      }
      pax.length = 0;
      const withNul = saturatingAddU64(u64(path.length), 1n);
      const put2 = writerPut(
        self,
        formatHeader(
          new Fields(
            /* name */ letters("././@LongLink"),
            /* perm */ 420,
            /* size */ withNul,
            /* mtime */ 0n,
            /* typeflag */ ch("L"),
            /* strict */ true,
          ),
        ),
      );
      if (put2 instanceof ThrownTarErrorError) return put2;
      const pathPut = writerPut(self, path);
      if (pathPut instanceof ThrownTarErrorError) return pathPut;
      const zeros = writerPutZeros(self, saturatingAddU64(paddingFor(withNul), 1n));
      if (zeros instanceof ThrownTarErrorError) return zeros;
    }
  }
  const mtimeFits = file.mtime >= 0n && file.mtime < USTAR_MTIME_MAX;
  if (!mtimeFits) {
    const record = addRecord(pax, letters("mtime"), bytesOf(String(file.mtime)));
    if (record instanceof ThrownTarErrorError) return record;
  }
  if (file.size >= USTAR_SIZE_END) {
    const size = file.size <= 0x7fffffffffffffffn ? wrapI64(file.size) : wrapI64(0x7fffffffffffffffn);
    const record = addRecord(pax, letters("size"), bytesOf(String(size)));
    if (record instanceof ThrownTarErrorError) return record;
  }
  if (pax.length !== 0) {
    const putPax2 = writerPutPax(self, ch("x"), paxAttributeName(name).bytes(), pax.bytes(), file);
    if (putPax2 instanceof ThrownTarErrorError) return putPax2;
  }
  const block = formatHeader(new Fields(name, file.perm, file.size, file.mtime, /* typeflag */ ch("0"), /* strict */ false));
  const blockPut = writerPut(self, block);
  if (blockPut instanceof ThrownTarErrorError) return blockPut;
  self.value = self.value.withRemaining(file.size);
  self.value = self.value.withPadding(paddingFor(file.size));
  return true;
}

function writerPutData(self: Ref<WriterFn>, bytes: Bytes): usize | ThrownTarErrorError {
  const take = Math.min(usizeOf(self.value.remaining), bytes.length);
  if (take > 0) {
    const result = writerPut(self, take <= bytes.length ? cut(bytes, 0, take) : NOTHING);
    if (result instanceof ThrownTarErrorError) return result;
    self.value = self.value.withRemaining(saturatingSubU64(self.value.remaining, u64(take)));
  }
  return take;
}

/** Data that was announced and never written is made up with zeros. */
function writerFinishEntry(self: Ref<WriterFn>): true | ThrownTarErrorError {
  const zeros = saturatingAddU64(self.value.remaining, self.value.padding);
  self.value = self.value.withRemaining(0n);
  self.value = self.value.withPadding(0n);
  return writerPutZeros(self, zeros);
}

function writerPutEnd(self: Ref<WriterFn>, padToRecord: boolean): true | ThrownTarErrorError {
  const result = writerFinishEntry(self);
  if (result instanceof ThrownTarErrorError) return result;
  const result2 = writerPutZeros(self, 2n * u64(BLOCK_SIZE));
  if (result2 instanceof ThrownTarErrorError) return result2;
  if (padToRecord) {
    const over: u64 = self.value.written % RECORD_SIZE;
    if (over !== 0n) {
      const zeros = writerPutZeros(self, saturatingSubU64(RECORD_SIZE, over));
      if (zeros instanceof ThrownTarErrorError) return zeros;
    }
  }
  return true;
}

/** `<length> <key>=<value>\n`, where the length counts its own digits too. */
function addRecord(pax: Pinned<Buf>, key: Bytes, value: Bytes): true | ThrownTarErrorError {
  const withoutLength = saturatingAddUsize(saturatingAddUsize(key.length, value.length), 3);
  let digits: usize = 0;
  let nextTen: usize = 1;
  let left: usize = withoutLength;
  while (left > 0) {
    left = Math.trunc(left / 10);
    digits = saturatingAddUsize(digits, 1);
    nextTen = saturatingMulUsize(nextTen, 10);
  }
  if (saturatingAddUsize(withoutLength, digits) >= nextTen) digits = saturatingAddUsize(digits, 1);
  const length = saturatingAddUsize(withoutLength, digits);
  pax.reserve(length);
  pax.addText(String(length));
  pax.push(ch(" "));
  pax.add(key);
  pax.push(ch("="));
  pax.add(value);
  pax.push(10);
  return true;
}

function findSlash(path: Bytes, from: usize): usize | null {
  if (from > path.length) return null;
  const tail = cut(path, from);
  const index = indexOfCharUsize(tail, ch("/"));
  if (index === null) return null;
  return saturatingAddUsize(from, index);
}

/** The first `/` that leaves a name of at most 100 bytes behind a prefix that is not empty. */
function splitPoint(path: Bytes): usize | null {
  const x = findSlash(path, Math.max(path.length - (Math.max(NAME[1] - NAME[0], 0) + 1), 0));
  if (x === null) return null;
  let at: usize = x;
  if (at === 0) {
    const slash = findSlash(path, 1);
    if (slash === null) return null;
    at = slash;
  }
  return saturatingAddUsize(at, 1) < path.length && at <= Math.max(PREFIX[1] - PREFIX[0], 0) ? at : null;
}

function fitsInUstar(path: Bytes): boolean {
  "use inline";
  return path.length <= Math.max(NAME[1] - NAME[0], 0) || splitPoint(path) !== null;
}

function byteAt(path: Bytes, index: usize): u8 {
  return index < path.length ? path[index] : 0;
}

/** A stand-in for readers that do not know pax. `insert` becomes the last directory. */
function ustarEntryName(src: Bytes, insert: Bytes | null): Buf {
  const insertLength = insert !== null ? saturatingAddUsize(insert.length, 2) : 0;
  if (src.length < Math.max(NAME[1] - NAME[0], 0) && insert === null) return Buf.of(src);
  let needSlash: boolean = false;
  let filenameEnd: usize = src.length;
  for (;;) {
    if (filenameEnd > 0 && byteAt(src, wrappingSub(filenameEnd, 1)) === ch("/")) {
      filenameEnd = Math.max(filenameEnd - 1, 0);
    } else if (
      filenameEnd > 1 &&
      byteAt(src, wrappingSub(filenameEnd, 1)) === ch(".") &&
      byteAt(src, wrappingSub(filenameEnd, 2)) === ch("/")
    ) {
      filenameEnd = Math.max(filenameEnd - 2, 0);
    } else {
      break;
    }
    needSlash = true;
  }
  const dest = pinned(new Buf());
  if (filenameEnd === 0) {
    dest.add(insert ?? NOTHING);
    dest.push(ch("/"));
    return dest.moved();
  }
  let suffixLength: usize = Math.max(NAME[1] - NAME[0], 0) - 2 - bitOf(needSlash);
  let filename: usize = Math.max(filenameEnd - 1, 0);
  while (filename > 0 && byteAt(src, filename) !== ch("/")) filename = Math.max(filename - 1, 0);
  if (byteAt(src, filename) === ch("/") && filename < Math.max(filenameEnd - 1, 0)) filename = saturatingAddUsize(filename, 1);
  suffixLength = Math.max(suffixLength - insertLength, 0);
  filenameEnd = Math.min(filenameEnd, saturatingAddUsize(filename, suffixLength));
  suffixLength = Math.max(suffixLength - Math.max(filenameEnd - filename, 0), 0);
  // Backs up to a `/`, and then takes it along.
  const directoryEnd = (start: usize, limit: usize): usize => {
    let end: usize = Math.max(Math.min(limit, filename), start);
    while (end > start && byteAt(src, end) !== ch("/")) end = Math.max(end - 1, 0);
    if (end < filename && byteAt(src, end) === ch("/")) end = saturatingAddUsize(end, 1);
    return end;
  };
  const prefixEnd = directoryEnd(0, Math.max(PREFIX[1] - PREFIX[0], 0) - 1);
  const suffixEnd = directoryEnd(prefixEnd, saturatingAddUsize(prefixEnd, suffixLength));
  dest.add(suffixEnd <= src.length ? cut(src, 0, suffixEnd) : NOTHING);
  if (insert !== null) {
    dest.add(insert);
    dest.push(ch("/"));
  }
  dest.add(filename <= filenameEnd && filenameEnd <= src.length ? cut(src, filename, filenameEnd) : NOTHING);
  if (needSlash) dest.push(ch("/"));
  return dest.moved();
}

/** The name of the pax header's own entry: `dir/PaxHeader/file` for `dir/file`. */
function paxAttributeName(src: Bytes): Buf {
  if (src.length === 0) return Buf.ofText("PaxHeader/blank");
  let end: usize = src.length;
  for (;;) {
    const slash = end > 0 && byteAt(src, wrappingSub(end, 1)) === ch("/");
    const slashDot = end > 1 && byteAt(src, wrappingSub(end, 1)) === ch(".") && byteAt(src, wrappingSub(end, 2)) === ch("/");
    if (!slash && !slashDot) break;
    end = Math.max(end - 1, 0);
  }
  if (end === 0) return Buf.ofText("/PaxHeader/rootdir");
  if (end === 1 && src.length > 0 && src[0] === ch(".")) return Buf.ofText("PaxHeader/currentdir");
  return ustarEntryName(end <= src.length ? cut(src, 0, end) : NOTHING, letters("PaxHeader"));
}

class Fields implements Value {
  constructor(
    readonly name: Bytes,
    readonly perm: u32,
    readonly size: u64,
    readonly mtime: i64,
    readonly typeflag: u8,
    /** Keep every number in octal with its terminator, whatever it takes. */
    readonly strict: boolean,
  ) {}
}

function copyInto(block: Bytes, at: usize, bytes: Bytes): void {
  "use inline";
  const to = saturatingAddUsize(at, bytes.length);
  if (at <= to && to <= 512) {
    const dest = cut(block, at, to);
    dest.set(bytes);
  }
}

/** A value too large for the field fills it with sevens. */
function formatOctal(value: i64, field: Bytes): void {
  if (value < 0n) {
    field.fill(ch("0"));
    return;
  }
  for (let i = field.length - 1; i >= 0; i--) {
    field[i] = (ch("0") + int(value & 7n)) & 255;
    value >>= 3n;
  }
  if (value !== 0n) field.fill(ch("7"));
}

/** A number too long for `digits` overwrites the terminator. Base-256 takes what still won't fit. */
function formatNumber(value: i64, field: Bytes, digits: usize, strict: boolean): void {
  if (strict) {
    formatOctal(value, digits <= field.length ? cut(field, 0, digits) : NOTHING);
    return;
  }
  if (value >= 0n) {
    const end = field.length + 1;
    for (let width = digits; width < end; width++) {
      if (width >= MAX_OCTAL_DIGITS || value < wrapI64(1n << i64(saturatingMulUsize(width, 3)))) {
        formatOctal(value, width <= field.length ? cut(field, 0, width) : NOTHING);
        return;
      }
    }
  }
  let left = value;
  for (let i = field.length - 1; i >= 0; i--) {
    field[i] = int(left & 255n);
    left >>= 8n;
  }
  if (field.length > 0) field[0] |= 128;
}

function formatHeader(fields: Fields): Bytes {
  const h = zeros(512);
  for (const field of FORMAT_HEADER_TABLE) copyInto(h, field[0], letters("000000 "));
  copyInto(h, SIZE[0], letters("00000000000 "));
  copyInto(h, MTIME[0], letters("00000000000 "));
  const [from, to] = CHECKSUM;
  h.fill(ch(" "), from, to);
  h.set(USTAR_MAGIC, HEADER_MAGIC[0]);
  if (fields.name.length <= Math.max(NAME[1] - NAME[0], 0)) {
    copyInto(h, NAME[0], fields.name);
  } else {
    const at = splitPoint(fields.name);
    if (at !== null) {
      copyInto(h, PREFIX[0], at <= fields.name.length ? cut(fields.name, 0, at) : NOTHING);
      const fromSaturatingAddUsize = saturatingAddUsize(at, 1);
      copyInto(h, NAME[0], fromSaturatingAddUsize <= fields.name.length ? cut(fields.name, fromSaturatingAddUsize) : NOTHING);
    }
  }
  formatNumber(i64(fields.perm & 0xfff), cut(h, MODE[0], MODE[1]), MODE_DIGITS, fields.strict);
  formatNumber(
    fields.size <= 0x7fffffffffffffffn ? wrapI64(fields.size) : wrapI64(0x7fffffffffffffffn),
    cut(h, SIZE[0], SIZE[1]),
    SIZE_DIGITS,
    fields.strict,
  );
  formatNumber(fields.mtime, cut(h, MTIME[0], MTIME[0] + MTIME_DIGITS), MTIME_DIGITS, fields.strict);
  h[TYPEFLAG] = fields.typeflag;
  let sum: u32 = 0;
  for (const item of h) sum += item;
  h[CHECKSUM_DIGITS[1]] = 0;
  formatOctal(i64(sum), cut(h, CHECKSUM_DIGITS[0], CHECKSUM_DIGITS[1]));
  return kept(h);
}
