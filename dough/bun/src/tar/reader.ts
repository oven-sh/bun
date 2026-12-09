"use on demand";
import { Buf, stripPrefix, stripSuffix } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  isAsciiDigit,
  isAsciiUpper,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf, unreachable } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import {
  castSignedU64,
  castUnsignedI64,
  checkedAddI64,
  maxI64,
  minI64,
  minU64,
  saturatingAddI64,
  saturatingAddU32,
  saturatingAddU64,
  saturatingMulI64,
  saturatingSubI64,
  saturatingSubU64,
  unsignedAbsI64,
  usizeOf,
} from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { ch, i64, int, latin1, letters, u64, wrapU64 } from "dough";
import { sliceToNul } from "../bun-core/index.ts";
import { indexOfCharUsize, split } from "../bun-core/string/immutable.ts";
import { type FileKind, IFBLK, IFCHR, IFDIR, IFIFO, IFLNK, IFMT, IFREG, kindFromMode } from "../bun-core/util.ts";
import { type Cow, CowKind, cowDeref2 } from "../model/alloc/borrow.ts";
import { Utf8Chunks } from "../model/core/str/lossy.ts";
import { converts } from "./compose.ts";
import { ErrorKind, type TarErrorError, ThrownTarErrorError } from "./error.ts";
import {
  BLOCK_SIZE,
  GNU_MAGIC,
  SPARSE_NUMBER_SIZE,
  USTAR_MAGIC,
  checksumOk,
  extensionIsExtended,
  extensionSparse,
  hasMagic,
  headerIsNull,
  isExtended,
  isPlausible,
  linkname,
  magic as tarHeaderMagic,
  mode,
  mtime,
  name,
  paddingFor as tarHeaderPaddingFor,
  prefix as tarHeaderPrefix,
  realSize,
  size as tarHeaderSize,
  sparse,
  typeflag as tarHeaderTypeflag,
} from "./header.ts";
import {
  BODY_LIMIT,
  Header,
  classify,
  endsAtNul,
  ignoresDamaged,
  isCut,
  looksCompressed,
  mayPointOutside,
  readPax,
  takesExtensions,
} from "./npm.ts";
import { parseDecimal, parseField, parsePaxTime } from "./num.ts";
import { vecWrite } from "./output.ts";

/** Whose answer to give where tar readers disagree. */
export const enum Dialect {
  /** Zero blocks never end the archive, so archives that were concatenated read as one. */
  General,
  /** What npm's own tar reader does with a package. What it reads unlike other readers is an error. */
  Npm,
}

/** Which pax strings convert. An entry with one that does not has its headers trusted less. */
export const enum Charset {
  /** POSIX in the "C" locale: only ASCII converts. */
  Ascii,
  /** Windows, where names become UTF-16: valid UTF-8 converts. */
  Utf8,
}

export class Options implements Value {
  constructor(
    readonly dialect: Dialect,
    readonly charset: Charset,
    /** macOS: an entry named `._name` is the AppleDouble metadata of the entry behind it, and dropped. Not for npm. */
    readonly macMetadata: boolean,
  ) {}

  /** What the platform this was compiled for has always done. */
  static forHost(dialect: Dialect): Options {
    return new Options(dialect, Charset.Ascii, false);
  }
}

export class Entry implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    public pathIsUtf8: boolean,
    public pathIsFinal: boolean,
    readonly link: Inline<Pinned<Buf>>,
    public isSymlink: boolean,
    public mode: u32,
    public size: i64,
    public mtime: i64 | null,
  ) {}

  moved(): Entry {
    return new Entry(
      this.path.moved(),
      this.pathIsUtf8,
      this.pathIsFinal,
      this.link.moved(),
      this.isSymlink,
      this.mode,
      this.size,
      this.mtime,
    );
  }

  become(this: Pinned<Entry>, other: Entry): void {
    this.path.become(other.path);
    this.pathIsUtf8 = other.pathIsUtf8;
    this.pathIsFinal = other.pathIsFinal;
    this.link.become(other.link);
    this.isSymlink = other.isSymlink;
    this.mode = other.mode;
    this.size = other.size;
    this.mtime = other.mtime;
  }

  static default(): Entry {
    "use inline";
    return new Entry(
      /* path */ new Buf(),
      /* pathIsUtf8 */ false,
      /* pathIsFinal */ false,
      /* link */ new Buf(),
      /* isSymlink */ false,
      /* mode */ 0,
      /* size */ 0n,
      /* mtime */ null,
    );
  }

  /** Never holds a NUL. */
  getPath(this: Pinned<Entry>): Bytes {
    return this.path.bytes();
  }

  symlink(this: Pinned<Entry>): Bytes | null {
    return this.isSymlink ? this.link.bytes() : null;
  }

  /** One of `S::IF*`, or what the mode field held for the few types that say nothing about it. */
  filetype(this: Pinned<Entry>): u32 {
    return this.mode & IFMT;
  }

  kind(this: Pinned<Entry>): FileKind {
    return kindFromMode(this.filetype());
  }

  /** Not masked to the permission bits: a base-256 mode field can hold more. */
  perm(this: Pinned<Entry>): u32 {
    return (this.mode & ~IFMT) >>> 0;
  }

  getMtime(this: Pinned<Entry>): i64 {
    return this.mtime ?? i64(0);
  }

  clear(this: Pinned<Entry>): void {
    this.path.length = 0;
    this.link.length = 0;
    const x = pinned(this.path.taken());
    const x2 = pinned(this.link.taken());
    this.become(
      new Entry(
        /* path */ x.moved(),
        /* pathIsUtf8 */ false,
        /* pathIsFinal */ false,
        /* link */ x2.moved(),
        /* isSymlink */ false,
        /* mode */ 0,
        /* size */ 0n,
        /* mtime */ null,
      ),
    );
  }

  setFiletype(this: Pinned<Entry>, filetype: u32): void {
    "use inline";
    this.mode = ((this.mode & ~IFMT) | filetype) >>> 0;
  }
}

export const enum EventKind {
  /** Everything given was consumed. Call again with more, or with `eof` set. */
  NeedInput,
  Entry,
  /** `offset` only jumps for a sparse entry. */
  Data,
  /** `size` is the length of the file, which may lie past the last `Data`. */
  EndOfEntry,
  EndOfArchive,
}
export type Event =
  | { readonly kind: EventKind.NeedInput }
  | { readonly kind: EventKind.Entry; readonly value: Pinned<Entry> }
  | { readonly kind: EventKind.Data; readonly offset: i64; readonly bytes: Bytes }
  | { readonly kind: EventKind.EndOfEntry; readonly size: i64 }
  | { readonly kind: EventKind.EndOfArchive };

function statusCmp(self: Status, other: Status): int {
  return orderOf(self, other);
}

/** Ordered so that the worse of two is the smaller one. */
const enum Status {
  /** Becomes an error once the entry's own header has been read. */
  Failed,
  Warn,
  Ok,
}

function statusWarnUnless(ok: boolean): Status {
  "use inline";
  if (ok) return Status.Ok;
  return Status.Warn;
}

/** Sticks across entries. It decides whether the size of a hardlink entry is believed. */
const enum Format {
  Old,
  Ustar,
  Pax,
  Gnu,
}

class SparseBlock implements Value {
  constructor(
    readonly offset: i64,
    readonly remaining: i64,
    readonly hole: boolean,
  ) {}

  withRemaining(value: i64): SparseBlock {
    "use inline";
    return new SparseBlock(this.offset, value, this.hole);
  }

  withOffset(value: i64): SparseBlock {
    "use inline";
    return new SparseBlock(value, this.remaining, this.hole);
  }
}

const SOLARIS_ACL: u32 = 1;
const PAX_GLOBAL: u32 = 2;
const LONG_LINK: u32 = 4;
const LONG_NAME: u32 = 8;
const VOLUME: u32 = 16;
const PAX: u32 = 32;
const MAC_METADATA: u32 = 0x200;
const GNU_SPARSE_REALSIZE: u8 = 1;
const GNU_SPARSE_SIZE: u8 = 2;
const SCHILY_REALSIZE: u8 = 4;
const PAX_SIZE: u8 = 8;

const PATHNAME_LIMIT: i64 = 0x100000n; // 0x400n * 0x400n

const USER_NAME_LIMIT: i64 = 0x10000n;

const SPARSE_MAP_LIMIT: i64 = 0x800000n; // 8n * 0x400n * 0x400n

const XATTR_LIMIT: i64 = 0x1000000n; // 16n * 0x400n * 0x400n

const FFLAGS_LIMIT: i64 = 0x200n;
const ENTRY_LIMIT: i64 = 0xfffffffffffffffn;

const PAX_BODY_LIMIT: i64 = 0x40000000n; // 0x400n * 0x400n * 0x400n

const PAX_LINE_LIMIT: i64 = 0x5f5e0ffn;
const NUMBER_LIMIT: i64 = 64n;
const TIME_LIMIT: i64 = 128n;
const SYMLINK_TYPE_LIMIT: i64 = 16n;
const CHARSET_LIMIT: i64 = 64n;
const XATTR_NAME_LIMIT: usize = 128;
const SPARSE_VERSION_LIMIT: i64 = 10n;
const SPARSE_MAP_LINE_LIMIT: usize = 100;
const LIBARCHIVE_XATTR: Bytes = bytesOf("LIBARCHIVE.xattr.");
const SCHILY_XATTR: Bytes = bytesOf("SCHILY.xattr.");

/** Longer than every key that is matched in full. */
const KEY_CAPACITY: usize = 32;

function paddingFor(size: i64): i64 {
  "use inline";
  return castSignedU64(tarHeaderPaddingFor(castUnsignedI64(size)));
}

function assign(dest: Pinned<Buf>, bytes: Bytes): true | ThrownTarErrorError {
  "use inline";
  dest.length = 0;
  return vecWrite(dest, bytes);
}

const enum AfterSkipKind {
  /** The body of a header that says something about the entry behind it. */
  BetweenHeaders,
  PaxNewline,
  EndOfPax,
  MacMetadata,
  SparseMap,
  EndOfEntry,
  NextEntry,
}
type AfterSkip =
  | { readonly kind: AfterSkipKind.BetweenHeaders; readonly value: Status }
  | { readonly kind: AfterSkipKind.PaxNewline; readonly value: Status }
  | { readonly kind: AfterSkipKind.EndOfPax }
  | { readonly kind: AfterSkipKind.MacMetadata }
  | { readonly kind: AfterSkipKind.SparseMap }
  | { readonly kind: AfterSkipKind.EndOfEntry }
  | { readonly kind: AfterSkipKind.NextEntry };

const enum ReaderNumber {
  SparseOffset,
  SparseNumBytes,
  SparseSize,
  SparseMajor,
  SparseMinor,
  SparseRealSize,
  SchilyRealSize,
  Size,
  /** Only whether it parses matters. */
  Unused,
}

const enum Text {
  Path,
  PathOverride,
  LinkPath,
  UserName,
  GroupName,
}

const enum CollectKind {
  LongName,
  LongLink,
  PaxGlobal,
  Number,
  /** `true` for `mtime`. Of the others only whether they parse matters. */
  Time,
  Text,
  HeaderCharset,
  SymlinkType,
  SparseMap,
  HolesData,
}
type Collect =
  | { readonly kind: CollectKind.LongName }
  | { readonly kind: CollectKind.LongLink }
  | { readonly kind: CollectKind.PaxGlobal }
  | { readonly kind: CollectKind.Number; readonly value: ReaderNumber }
  | { readonly kind: CollectKind.Time; readonly value: boolean }
  | { readonly kind: CollectKind.Text; readonly value: Text }
  | { readonly kind: CollectKind.HeaderCharset }
  | { readonly kind: CollectKind.SymlinkType }
  | { readonly kind: CollectKind.SparseMap }
  | { readonly kind: CollectKind.HolesData };

const enum SparseMapField {
  Count,
  Offset,
  Size,
}

const enum StateKind {
  NextEntry,
  Header,
  Skip,
  Collect,
  PaxLength,
  PaxKey,
  PaxNewline,
  EndOfPax,
  OldSparseExtension,
  SparseMapLine,
  Emit,
  Data,
  /** Behind the end of an npm archive, which is still read to its end so that all of it is checked. */
  Drain,
  Done,
  Failed,
}
type State =
  | { readonly kind: StateKind.NextEntry }
  | { readonly kind: StateKind.Header }
  | { readonly kind: StateKind.Skip; readonly first: i64; readonly second: AfterSkip }
  | { readonly kind: StateKind.Collect; readonly first: usize; readonly second: Collect }
  | { readonly kind: StateKind.PaxLength }
  | { readonly kind: StateKind.PaxKey }
  | { readonly kind: StateKind.PaxNewline; readonly value: Status }
  | { readonly kind: StateKind.EndOfPax }
  | { readonly kind: StateKind.OldSparseExtension }
  | { readonly kind: StateKind.SparseMapLine; readonly value: SparseMapField }
  | { readonly kind: StateKind.Emit }
  | { readonly kind: StateKind.Data }
  | { readonly kind: StateKind.Drain }
  | { readonly kind: StateKind.Done }
  | { readonly kind: StateKind.Failed; readonly value: TarErrorError };

const enum StepKind {
  Continue,
  NeedInput,
  Entry,
  Data,
  EndOfEntry,
  EndOfArchive,
}
type Step =
  | { readonly kind: StepKind.Continue }
  | { readonly kind: StepKind.NeedInput }
  | { readonly kind: StepKind.Entry }
  | { readonly kind: StepKind.Data; readonly offset: i64; readonly len: usize }
  | { readonly kind: StepKind.EndOfEntry }
  | { readonly kind: StepKind.EndOfArchive };

/** `Event` without the borrows. `Data` is `input[start..start + len]`. */
export const enum PollKind {
  NeedInput,
  Entry,
  Data,
  EndOfEntry,
  EndOfArchive,
}
export type Poll =
  | { readonly kind: PollKind.NeedInput }
  | { readonly kind: PollKind.Entry }
  | { readonly kind: PollKind.Data; readonly offset: i64; readonly start: usize; readonly len: usize }
  | { readonly kind: PollKind.EndOfEntry; readonly size: i64 }
  | { readonly kind: PollKind.EndOfArchive };

export function pollEvent(self: Poll, entry: Pinned<Entry>, input: Bytes): Event {
  switch (self.kind) {
    case PollKind.NeedInput:
      return { kind: EventKind.NeedInput };
    case PollKind.Entry:
      return { kind: EventKind.Entry, value: entry };
    case PollKind.Data: {
      const { offset, start } = self;
      const to = saturatingAddUsize(start, self.len);
      return { kind: EventKind.Data, offset, bytes: start <= to && to <= input.length ? cut(input, start, to) : NOTHING };
    }
    case PollKind.EndOfEntry:
      return { kind: EventKind.EndOfEntry, size: self.size };
    case PollKind.EndOfArchive:
      return { kind: EventKind.EndOfArchive };
  }
}

export class Reader implements Value {
  constructor(
    readonly options: Options,
    public state: State,
    readonly block: Inline<Bytes, 512>,
    public blockLen: usize,
    /** The entry's own header, kept while the sparse extension blocks behind it are read. */
    readonly mainHeader: Inline<Bytes, 512>,
    readonly collected: Inline<Pinned<Buf>>,
    public status: Status,
    public eofIsFatal: boolean,
    /** Of the last header that npm passes over. */
    public ignoredBodyLeft: u64,
    /** An extension header outlasts its entry, and npm does not parse the fields that it replaces. */
    public fieldsAreReplaced: boolean,
    /** Until npm has an entry to apply it to. */
    public linkMayPointOutside: boolean,
    /** See `npm::Header.PaxOfLink`. `paxBody` then has the padding too. */
    public paxIsOfLink: boolean,
    public seen: u32,
    public paxIsUtf8: boolean,
    public sparseAttributesSeen: boolean,
    readonly paxPath: Inline<Pinned<Buf>>,
    readonly paxPathOverride: Inline<Pinned<Buf>>,
    readonly paxLink: Inline<Pinned<Buf>>,
    public userNameConverts: boolean,
    public groupNameConverts: boolean,
    public paxStatus: Status,
    public paxLeft: i64,
    public paxPadding: i64,
    public paxLineLength: i64,
    public paxLinePos: i64,
    readonly paxKey: Inline<Bytes, 32>,
    /** Up to the first NUL, and possibly more than `paxKey` holds. */
    public paxKeyLen: usize,
    public paxKeyEnded: boolean,
    public paxKeyStarted: boolean,
    /** A copy of the body, for npm's reading of it, and how much of it is still to come. */
    readonly paxBody: Inline<Pinned<Buf>>,
    public paxBodyLeft: usize,
    public position: u64,
    /** Of the last extension header. `u64::MAX` until all of the header is counted. */
    public bodyPosition: u64,
    /** Either npm or everyone else goes by the size in the header. */
    public paxSizeIsDisputed: boolean,
    readonly entry: Inline<Pinned<Entry>>,
    public sizeFields: u8,
    readonly sparse: Inline<Pinned<Vec<SparseBlock>>>,
    public sparseHead: usize,
    public sparseMapLeft: i64,
    public sparseMapEntries: i64,
    public sparseMapOffset: i64,
    readonly line: Inline<Bytes, 100>,
    public lineLen: usize,
    public format: Format,
    public typeflag: u8,
    public sparseMajor: i64,
    public sparseMinor: i64,
    public sparseOffset: i64,
    public sparseNumBytes: i64,
    public gnuSparseSize: i64,
    public gnuSparseRealSize: i64,
    public schilyRealSize: i64,
    public paxSize: i64,
    public diskSize: i64,
    public bytesRemaining: i64,
    /** How much of the current `State.Skip` is behind us. */
    public skipped: i64,
    public padding: i64,
    public nullBlocks: u32,
    /** Not every block that npm passes over starts its count of zero blocks again. */
    public nullBlocksAreDisputed: boolean,
    public foundBlock: boolean,
    public skippedHeader: boolean,
  ) {}

  moved(): Reader {
    return new Reader(
      this.options,
      this.state,
      this.block.slice(),
      this.blockLen,
      this.mainHeader.slice(),
      this.collected.moved(),
      this.status,
      this.eofIsFatal,
      this.ignoredBodyLeft,
      this.fieldsAreReplaced,
      this.linkMayPointOutside,
      this.paxIsOfLink,
      this.seen,
      this.paxIsUtf8,
      this.sparseAttributesSeen,
      this.paxPath.moved(),
      this.paxPathOverride.moved(),
      this.paxLink.moved(),
      this.userNameConverts,
      this.groupNameConverts,
      this.paxStatus,
      this.paxLeft,
      this.paxPadding,
      this.paxLineLength,
      this.paxLinePos,
      this.paxKey.slice(),
      this.paxKeyLen,
      this.paxKeyEnded,
      this.paxKeyStarted,
      this.paxBody.moved(),
      this.paxBodyLeft,
      this.position,
      this.bodyPosition,
      this.paxSizeIsDisputed,
      this.entry.moved(),
      this.sizeFields,
      this.sparse.moved(),
      this.sparseHead,
      this.sparseMapLeft,
      this.sparseMapEntries,
      this.sparseMapOffset,
      this.line.slice(),
      this.lineLen,
      this.format,
      this.typeflag,
      this.sparseMajor,
      this.sparseMinor,
      this.sparseOffset,
      this.sparseNumBytes,
      this.gnuSparseSize,
      this.gnuSparseRealSize,
      this.schilyRealSize,
      this.paxSize,
      this.diskSize,
      this.bytesRemaining,
      this.skipped,
      this.padding,
      this.nullBlocks,
      this.nullBlocksAreDisputed,
      this.foundBlock,
      this.skippedHeader,
    );
  }

  static new(options: Options): Reader {
    "use inline";
    return new Reader(
      options,
      { kind: StateKind.NextEntry },
      /* block */ new Uint8Array(512),
      /* blockLen */ 0,
      /* mainHeader */ new Uint8Array(512),
      /* collected */ new Buf(),
      Status.Ok,
      /* eofIsFatal */ false,
      /* ignoredBodyLeft */ 0n,
      /* fieldsAreReplaced */ false,
      /* linkMayPointOutside */ false,
      /* paxIsOfLink */ false,
      /* seen */ 0,
      /* paxIsUtf8 */ true,
      /* sparseAttributesSeen */ false,
      /* paxPath */ new Buf(),
      /* paxPathOverride */ new Buf(),
      /* paxLink */ new Buf(),
      /* userNameConverts */ true,
      /* groupNameConverts */ true,
      /* paxStatus */ Status.Ok,
      /* paxLeft */ 0n,
      /* paxPadding */ 0n,
      /* paxLineLength */ 0n,
      /* paxLinePos */ 0n,
      /* paxKey */ new Uint8Array(32),
      /* paxKeyLen */ 0,
      /* paxKeyEnded */ false,
      /* paxKeyStarted */ false,
      /* paxBody */ new Buf(),
      /* paxBodyLeft */ 0,
      /* position */ 0n,
      /* bodyPosition */ 0n,
      /* paxSizeIsDisputed */ false,
      Entry.default(),
      /* sizeFields */ 0,
      new Vec<SparseBlock>(),
      /* sparseHead */ 0,
      /* sparseMapLeft */ 0n,
      /* sparseMapEntries */ 0n,
      /* sparseMapOffset */ 0n,
      /* line */ new Uint8Array(100),
      /* lineLen */ 0,
      Format.Old,
      /* typeflag */ 0,
      /* sparseMajor */ 0n,
      /* sparseMinor */ 0n,
      /* sparseOffset */ 0n,
      /* sparseNumBytes */ 0n,
      /* gnuSparseSize */ 0n,
      /* gnuSparseRealSize */ 0n,
      /* schilyRealSize */ 0n,
      /* paxSize */ 0n,
      /* diskSize */ 0n,
      /* bytesRemaining */ 0n,
      /* skipped */ 0n,
      /* padding */ 0n,
      /* nullBlocks */ 0,
      /* nullBlocksAreDisputed */ false,
      /* foundBlock */ false,
      /* skippedHeader */ false,
    );
  }

  isNpm(this: Pinned<Reader>): boolean {
    return this.options.dialect === Dialect.Npm;
  }

  /** Returns how much of `input` was consumed. `eof`: nothing follows it. An error is final. */
  next(this: Pinned<Reader>, input: Bytes, eof: boolean): [usize, Event] | ThrownTarErrorError {
    "use inline";
    const result = this.poll(input, eof);
    if (result instanceof ThrownTarErrorError) return result;
    const [used, poll] = result;
    return [used, pollEvent(poll, this.entry, input)];
  }

  foundEndMarker(this: Pinned<Reader>): boolean {
    return this.nullBlocks === 2;
  }

  endArchive(this: Pinned<Reader>): Step | ThrownTarErrorError {
    "use inline";
    if (this.paxIsOfLink) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
    this.state = { kind: StateKind.Done } as State;
    return { kind: StepKind.EndOfArchive };
  }

  /** Refuses input that does not start like tar, given its first block if there is that much. */
  detect(this: Pinned<Reader>, start: Bytes): usize | ThrownTarErrorError {
    let used: usize = 0;
    const ref = new Ref<usize>(used);
    const result = this.fillBlock(start, ref);
    used = ref.value;
    if (result === null || !(headerIsNull(this.block) || isPlausible(this.block))) {
      this.state = { kind: StateKind.Failed, value: { kind: ErrorKind.UnrecognizedFormat } } as State;
      return new ThrownTarErrorError({ kind: ErrorKind.UnrecognizedFormat });
    }
    // `block` stays full, so `Header` takes it from here.
    this.position = u64(used);
    return used;
  }

  poll(this: Pinned<Reader>, input: Bytes, eof: boolean): [usize, Poll] | ThrownTarErrorError {
    let pos: usize = 0;
    for (;;) {
      const rest = pos <= input.length ? cut(input, pos) : NOTHING;
      let used: usize = 0;
      const bodyLeft = this.paxBodyLeft;
      let e: ThrownTarErrorError;
      let step2: Step | ThrownTarErrorError;
      tried: {
        failed: {
          const ref = new Ref<usize>(used);
          const step = this.step(rest, eof, ref);
          used = ref.value;
          if (step instanceof ThrownTarErrorError) {
            e = step;
            break failed;
          }
          if (bodyLeft > 0) {
            const to = Math.min(used, bodyLeft);
            const copied = to <= rest.length ? cut(rest, 0, to) : NOTHING;
            const write2 = vecWrite(this.paxBody, copied);
            if (write2 instanceof ThrownTarErrorError) {
              e = write2;
              break failed;
            }
            this.paxBodyLeft = Math.max(bodyLeft - copied.length, 0);
          }
          step2 = step;
          break tried;
        }
        step2 = e;
      }
      if (step2 instanceof ThrownTarErrorError) {
        const error = step2.error;
        this.state = { kind: StateKind.Failed, value: error } as State;
        return new ThrownTarErrorError(error);
      }
      const step = step2;
      const start = pos;
      pos = saturatingAddUsize(pos, used);
      this.position = saturatingAddU64(this.position, u64(used));
      this.bodyPosition = minU64(this.bodyPosition, this.position);
      let poll: Poll;
      switch (step.kind) {
        case StepKind.Continue:
          continue;
        case StepKind.NeedInput:
          poll = { kind: PollKind.NeedInput };
          break;
        case StepKind.Entry:
          poll = { kind: PollKind.Entry };
          break;
        case StepKind.Data:
          poll = { kind: PollKind.Data, offset: step.offset, start, len: step.len };
          break;
        case StepKind.EndOfEntry:
          poll = { kind: PollKind.EndOfEntry, size: this.diskSize };
          break;
        case StepKind.EndOfArchive:
          poll = { kind: PollKind.EndOfArchive };
          break;
      }
      return [pos, poll];
    }
  }

  /** Drops what is left of the current entry's data. No `EndOfEntry` follows. */
  skipEntry(this: Pinned<Reader>): void {
    "use inline";
    if (this.state.kind === StateKind.Data) this.state = { kind: StateKind.NextEntry } as State;
  }

  /** `null` when `input` ran out first. */
  fillBlock(this: Pinned<Reader>, input: Bytes, used: Ref<usize>): true | null {
    const want = Math.max(0x200 - this.blockLen, 0);
    const take = Math.min(want, input.length);
    const to = saturatingAddUsize(this.blockLen, take);
    if (this.blockLen <= to && to <= 512 && take <= input.length) {
      const dest = cut(this.block, this.blockLen, to);
      const src = cut(input, 0, take);
      dest.set(src);
    }
    this.blockLen = saturatingAddUsize(this.blockLen, take);
    used.value = take;
    return this.blockLen === 0x200 ? true : null;
  }

  /** Like `fillBlock`, but a block that `input` holds all of is not copied. */
  takeBlock(this: Pinned<Reader>, input: Bytes, used: Ref<usize>): Cow<Bytes, Bytes> | null {
    if (this.blockLen === 0 && input.length >= 512) {
      const block = cut(input, 0, 512);
      used.value = 0x200;
      return { kind: CowKind.Borrowed, value: block };
    }
    if (this.fillBlock(input, used) === null) return null;
    this.blockLen = 0;
    return { kind: CowKind.Owned, value: kept(this.block) };
  }

  step(this: Pinned<Reader>, input: Bytes, eof: boolean, used: Ref<usize>): Step | ThrownTarErrorError {
    const state = this.state;
    switch (state.kind) {
      case StateKind.Failed: {
        const error = state.value;
        return new ThrownTarErrorError(error);
      }
      case StateKind.Done:
        return { kind: StepKind.EndOfArchive };
      case StateKind.NextEntry: {
        const left = saturatingAddI64(this.bytesRemaining, this.padding);
        this.bytesRemaining = 0n;
        this.padding = 0n;
        this.state = { kind: StateKind.Skip, first: left, second: { kind: AfterSkipKind.NextEntry } } as State;
        return { kind: StepKind.Continue };
      }
      case StateKind.Header: {
        const block = this.takeBlock(input, used);
        if (block === null) {
          if (!eof) return { kind: StepKind.NeedInput };
          if (this.blockLen !== 0) return new ThrownTarErrorError({ kind: ErrorKind.TruncatedHeader });
          if (this.eofIsFatal && !this.isNpm()) return new ThrownTarErrorError({ kind: ErrorKind.EndWithinHeaders });
          const result = this.endArchive();
          if (result instanceof ThrownTarErrorError) return result;
          return result;
        }
        const result = this.onHeader(cowDeref2(block));
        if (result instanceof ThrownTarErrorError) return result;
        return { kind: StepKind.Continue };
      }
      case StateKind.Skip: {
        const { first: left, second: after } = state;
        const take = Math.min(left >= 0n ? usizeOf(wrapU64(left)) : USIZE_MAX, input.length);
        used.value = take;
        const taken = i64(take);
        const left2 = saturatingSubI64(left, taken);
        this.skipped = saturatingAddI64(this.skipped, taken);
        if (left2 > 0n) {
          this.state = { kind: StateKind.Skip, first: left2, second: after } as State;
          if (!eof) return { kind: StepKind.NeedInput };
          return new ThrownTarErrorError(
            after.kind === AfterSkipKind.EndOfEntry || after.kind === AfterSkipKind.NextEntry
              ? { kind: ErrorKind.TruncatedSkip }
              : after.kind === AfterSkipKind.MacMetadata
                ? { kind: ErrorKind.TruncatedMacMetadata }
                : { kind: ErrorKind.TruncatedInput, needed: saturatingAddI64(left2, this.skipped), available: this.skipped },
          );
        }
        this.skipped = 0n;
        const result = this.afterSkip(after);
        if (result instanceof ThrownTarErrorError) return result;
        return result;
      }
      case StateKind.Collect: {
        const { first: left, second: what } = state;
        const take = Math.min(left, input.length);
        const result = vecWrite(this.collected, take <= input.length ? cut(input, 0, take) : NOTHING);
        if (result instanceof ThrownTarErrorError) return result;
        used.value = take;
        const left2 = Math.max(left - take, 0);
        if (left2 > 0) {
          this.state = { kind: StateKind.Collect, first: left2, second: what } as State;
          if (!eof) return { kind: StepKind.NeedInput };
          return new ThrownTarErrorError({ kind: ErrorKind.TruncatedMetadata });
        }
        const onCollected = this.onCollected(what);
        if (onCollected instanceof ThrownTarErrorError) return onCollected;
        return { kind: StepKind.Continue };
      }
      case StateKind.PaxLength: {
        for (const c of input) {
          if (this.paxLinePos >= this.paxLeft) break;
          used.value = saturatingAddUsize(used.value, 1);
          this.paxLinePos = saturatingAddI64(this.paxLinePos, 1n);
          switch (c) {
            case ch(" "):
              if (this.paxLineLength > this.paxLeft) {
                this.ignoreRestOfPax();
              } else {
                this.paxKeyLen = 0;
                this.paxKeyEnded = false;
                this.state = { kind: StateKind.PaxKey } as State;
              }
              return { kind: StepKind.Continue };
            case ch("0"):
            case ch("1"):
            case ch("2"):
            case ch("3"):
            case ch("4"):
            case ch("5"):
            case ch("6"):
            case ch("7"):
            case ch("8"):
            case ch("9"):
              this.paxLineLength = saturatingAddI64(saturatingMulI64(this.paxLineLength, 10n), i64((c - ch("0")) & 255));
              if (this.paxLineLength > PAX_LINE_LIMIT) {
                this.ignoreRestOfPax();
                return { kind: StepKind.Continue };
              }
              break;
            default:
              this.ignoreRestOfPax();
              return { kind: StepKind.Continue };
          }
        }
        const result = this.paxPrologueRanOut(eof);
        if (result instanceof ThrownTarErrorError) return result;
        return result;
      }
      case StateKind.PaxKey: {
        for (const c of input) {
          if (this.paxLinePos >= this.paxLeft || this.paxLinePos >= this.paxLineLength) break;
          used.value = saturatingAddUsize(used.value, 1);
          this.paxLinePos = saturatingAddI64(this.paxLinePos, 1n);
          if (c !== ch("=")) {
            if (c === 0) this.paxKeyEnded = true;
            if (!this.paxKeyEnded) {
              const at = this.paxKeyLen;
              if (at < 32) this.paxKey[at] = c;
              this.paxKeyLen = saturatingAddUsize(this.paxKeyLen, 1);
            }
            // A key that starts with a NUL is still a key.
            this.paxKeyStarted = true;
            continue;
          }
          if (!this.paxKeyStarted) {
            this.ignoreRestOfPax();
            return { kind: StepKind.Continue };
          }
          const result = this.onPaxKey();
          if (result instanceof ThrownTarErrorError) return result;
          return { kind: StepKind.Continue };
        }
        const result = this.paxPrologueRanOut(eof);
        if (result instanceof ThrownTarErrorError) return result;
        return result;
      }
      case StateKind.PaxNewline: {
        const status = state.value;
        this.paxLinePos = 0n;
        if (status === Status.Failed) {
          this.skipRestOfPax(Status.Failed);
          return { kind: StepKind.Continue };
        }
        if (input.length === 0) {
          if (!eof) return { kind: StepKind.NeedInput };
          return new ThrownTarErrorError({ kind: ErrorKind.TruncatedMetadata });
        }
        const c = input[0];
        const other = this.paxStatus;
        this.paxStatus = statusCmp(status, other) < 0 ? status : other;
        if (c !== 10) {
          this.ignoreRestOfPax();
          return { kind: StepKind.Continue };
        }
        used.value = 1;
        this.paxLeft = saturatingSubI64(this.paxLeft, 1n);
        if (this.paxLeft > 0n) this.beginPaxLine();
        else this.state = { kind: StateKind.EndOfPax } as State;
        return { kind: StepKind.Continue };
      }
      case StateKind.EndOfPax: {
        if (this.isNpm()) {
          const result = this.readPaxLikeNpm();
          if (result instanceof ThrownTarErrorError) return result;
        }
        const result = this.finishPax();
        if (result instanceof ThrownTarErrorError) return result;
        return { kind: StepKind.Continue };
      }
      case StateKind.OldSparseExtension: {
        const block = this.takeBlock(input, used);
        if (block === null) {
          if (!eof) return { kind: StepKind.NeedInput };
          return new ThrownTarErrorError({ kind: ErrorKind.TruncatedSparse });
        }
        const result = this.addOldSparseEntries(extensionSparse(cowDeref2(block)));
        if (result instanceof ThrownTarErrorError) return result;
        if (!extensionIsExtended(cowDeref2(block))) {
          const h = kept(this.mainHeader);
          const headerCommon = this.headerCommon(h);
          if (headerCommon instanceof ThrownTarErrorError) return headerCommon;
        }
        return { kind: StepKind.Continue };
      }
      case StateKind.SparseMapLine: {
        const field = state.value;
        const limit = minI64(this.sparseMapLeft, i64(SPARSE_MAP_LINE_LIMIT));
        const limit2 = limit >= 0n ? int(limit) : 0;
        for (const c of input) {
          used.value = saturatingAddUsize(used.value, 1);
          if (this.lineLen >= limit2) return new ThrownTarErrorError({ kind: ErrorKind.LineTooLong });
          const at = this.lineLen;
          if (at < 100) this.line[at] = c;
          this.lineLen = saturatingAddUsize(this.lineLen, 1);
          if (c === 10) {
            const result = this.onSparseMapLine(field);
            if (result instanceof ThrownTarErrorError) return result;
            return { kind: StepKind.Continue };
          }
        }
        if (!eof) return { kind: StepKind.NeedInput };
        return new ThrownTarErrorError({ kind: ErrorKind.MalformedSparseMap });
      }
      case StateKind.Emit:
        this.state = { kind: StateKind.Data } as State;
        return { kind: StepKind.Entry };
      case StateKind.Data: {
        for (;;) {
          const at = this.sparseHead;
          if (!(at < this.sparse.length && this.sparse.room[at].remaining === 0n)) break;
          this.sparseHead = saturatingAddUsize(this.sparseHead, 1);
        }
        const at = this.sparseHead;
        if (!(at < this.sparse.length && this.bytesRemaining !== 0n)) {
          const left = saturatingAddI64(this.bytesRemaining, this.padding);
          this.bytesRemaining = 0n;
          this.padding = 0n;
          this.state = { kind: StateKind.Skip, first: left, second: { kind: AfterSkipKind.EndOfEntry } } as State;
          return { kind: StepKind.Continue };
        }
        if (input.length === 0) {
          if (!eof) return { kind: StepKind.NeedInput };
          return new ThrownTarErrorError({ kind: ErrorKind.TruncatedData });
        }
        const len = minI64(minI64(i64(input.length), this.bytesRemaining), this.sparse.room[at].remaining);
        const offset = this.sparse.room[at].offset;
        this.sparse.room[at] = this.sparse.room[at].withRemaining(saturatingSubI64(this.sparse.room[at].remaining, len));
        this.sparse.room[at] = this.sparse.room[at].withOffset(saturatingAddI64(this.sparse.room[at].offset, len));
        this.bytesRemaining = saturatingSubI64(this.bytesRemaining, len);
        const len2 = len >= 0n ? usizeOf(wrapU64(len)) : 0;
        used.value = len2;
        if (this.sparse.room[at].hole) return { kind: StepKind.Continue };
        return { kind: StepKind.Data, offset, len: len2 };
      }
      case StateKind.Drain: {
        used.value = input.length;
        if (!eof) return { kind: StepKind.NeedInput };
        const result = this.endArchive();
        if (result instanceof ThrownTarErrorError) return result;
        return result;
      }
    }
    unreachable();
  }

  afterSkip(this: Pinned<Reader>, after: AfterSkip): Step | ThrownTarErrorError {
    switch (after.kind) {
      case AfterSkipKind.BetweenHeaders: {
        const status = after.value;
        this.betweenHeaders(status);
        break;
      }
      case AfterSkipKind.PaxNewline: {
        const status = after.value;
        this.state = { kind: StateKind.PaxNewline, value: status } as State;
        break;
      }
      case AfterSkipKind.EndOfPax:
        this.state = { kind: StateKind.EndOfPax } as State;
        break;
      case AfterSkipKind.MacMetadata:
        this.entry.clear();
        this.sparse.length = 0;
        this.sizeFields = 0;
        this.seen = MAC_METADATA;
        this.resetHeaderState();
        this.betweenHeaders(Status.Ok);
        break;
      case AfterSkipKind.SparseMap: {
        const result = this.finishHeader(this.status);
        if (result instanceof ThrownTarErrorError) return result;
        break;
      }
      case AfterSkipKind.EndOfEntry:
        this.state = { kind: StateKind.NextEntry } as State;
        return { kind: StepKind.EndOfEntry };
      case AfterSkipKind.NextEntry:
        this.entry.clear();
        this.sparse.length = 0;
        this.sparseHead = 0;
        this.sizeFields = 0;
        this.status = Status.Ok;
        this.eofIsFatal = false;
        this.seen = 0;
        this.resetHeaderState();
        this.state = { kind: StateKind.Header } as State;
        break;
    }
    return { kind: StepKind.Continue };
  }

  resetHeaderState(this: Pinned<Reader>): void {
    this.paxIsUtf8 = true;
    this.sparseAttributesSeen = false;
    this.paxPath.length = 0;
    this.paxPathOverride.length = 0;
    this.paxLink.length = 0;
    this.userNameConverts = true;
    this.groupNameConverts = true;
  }

  betweenHeaders(this: Pinned<Reader>, status: Status): void {
    const other = this.status;
    this.status = statusCmp(status, other) < 0 ? status : other;
    if ((this.seen & ~(VOLUME | PAX_GLOBAL)) !== 0) this.eofIsFatal = true;
    this.state = { kind: StateKind.Header } as State;
  }

  markSeen(this: Pinned<Reader>, bit: u32): boolean {
    "use inline";
    const before = (this.seen & bit) !== 0;
    this.seen = (this.seen | bit) >>> 0;
    return before;
  }

  onHeader(this: Pinned<Reader>, block: Bytes): true | ThrownTarErrorError {
    const npm = this.isNpm();
    if (npm) {
      const old = this.foundBlock;
      this.foundBlock = true;
      if (!old && looksCompressed(block)) return new ThrownTarErrorError({ kind: ErrorKind.UnrecognizedFormat });
    }
    const inIgnoredBody = this.ignoredBodyLeft > 0n;
    this.ignoredBodyLeft = saturatingSubU64(this.ignoredBodyLeft, u64(BLOCK_SIZE));
    if (headerIsNull(block)) {
      if (npm) {
        this.nullBlocks = saturatingAddU32(this.nullBlocks, 1);
        if (this.nullBlocks === 2) {
          if (inIgnoredBody) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
          this.state = { kind: StateKind.Drain } as State;
        }
      }
      return true;
    }
    const old = this.nullBlocks;
    this.nullBlocks = 0;
    const followsNullBlock = old !== 0;
    if (!checksumOk(block)) {
      if (this.eofIsFatal || (npm && !ignoresDamaged(block))) return new ThrownTarErrorError({ kind: ErrorKind.BadChecksum });
      this.nullBlocksAreDisputed ||= followsNullBlock;
      // Look for a header one block further on, with nothing carried over.
      this.state = { kind: StateKind.NextEntry } as State;
      return true;
    }
    const size = tarHeaderSize(block);
    const typeflag = tarHeaderTypeflag(block);
    if (npm) {
      const sized = (this.sizeFields & PAX_SIZE) !== 0;
      const old = this.paxIsOfLink;
      this.paxIsOfLink = false;
      if (old) {
        const ignored = (h: Bytes): boolean => !checksumOk(h) && ignoresDamaged(h);
        const length = this.paxBody.length;
        const units = this.paxBody.bytes();
        const count = Math.trunc(length / 512);
        const bodyIsIgnored = allFrom(0, count, i => ignored(units.subarray(i * 512, (i + 1) * 512)));
        if (sized || !(typeflag === 49 || typeflag === 50) || !bodyIsIgnored) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
      }
      const blockClassify = classify(block, this.entry.path.length !== 0);
      matched: {
        arm: {
          if (inIgnoredBody || this.nullBlocksAreDisputed) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
          switch (blockClassify) {
            case Header.Plain:
              if (!sized || takesExtensions(typeflag)) break matched;
              break;
            case Header.PaxOfLink:
              if (!sized && size <= BODY_LIMIT) {
                this.paxIsOfLink = true;
                break matched;
              }
              break;
            case Header.LinkWithoutTarget:
              if (
                this.entry.link.length !== 0 &&
                !sized &&
                size === 0n &&
                !this.linkMayPointOutside &&
                !(this.entry.path.length > 0 && this.entry.path.room[this.entry.path.length - 1] === ch("/"))
              ) {
                // npm applies the extension headers to the next entry, where these only rename it.
                this.fieldsAreReplaced = true;
                break matched;
              }
              if (!this.eofIsFatal && !this.fieldsAreReplaced) break arm;
              break;
            case Header.Ignored:
              if (!this.eofIsFatal && !this.fieldsAreReplaced) break arm;
              break;
          }
          return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
        }
        this.nullBlocksAreDisputed = followsNullBlock;
        this.ignoredBodyLeft = unsignedAbsI64(size);
        this.skippedHeader = true;
        this.state = { kind: StateKind.NextEntry } as State;
        return true;
      }
    }
    switch (typeflag) {
      case ch("A"):
        if (!npm) {
          if (this.markSeen(SOLARIS_ACL)) return new ThrownTarErrorError({ kind: ErrorKind.RedundantHeader, value: "A" });
          this.format = Format.Pax;
          // A Solaris ACL. As in GNU tar and node-tar, permissions come from the header's mode alone.
          return this.beginBody(size, null);
        }
        break;
      case ch("g"):
        if (this.markSeen(PAX_GLOBAL)) return new ThrownTarErrorError({ kind: ErrorKind.RedundantHeader, value: "g" });
        this.format = Format.Pax;
        if (!(size >= 0n && size <= ENTRY_LIMIT)) return new ThrownTarErrorError({ kind: ErrorKind.InvalidSpecialHeaderSize, value: size });
        if (size === 0n) return new ThrownTarErrorError({ kind: ErrorKind.EmptyPaxGlobalHeader });
        if (npm && size <= BODY_LIMIT) return this.beginBody(size, { kind: CollectKind.PaxGlobal });
        this.skipBody(size, Status.Ok);
        return true;
      case ch("K"):
        if (this.markSeen(LONG_LINK)) {
          const other = this.status;
          this.status = statusCmp(Status.Warn, other) < 0 ? Status.Warn : other;
        }
        this.format = Format.Gnu;
        return this.beginBody(size, { kind: CollectKind.LongLink });
      case ch("L"):
        if (this.markSeen(LONG_NAME)) {
          const other = this.status;
          this.status = statusCmp(Status.Warn, other) < 0 ? Status.Warn : other;
        }
        this.format = Format.Gnu;
        return this.beginBody(size, { kind: CollectKind.LongName });
      case ch("V"):
        if (!npm) {
          if (this.markSeen(VOLUME)) {
            const other = this.status;
            this.status = statusCmp(Status.Warn, other) < 0 ? Status.Warn : other;
          }
          this.format = Format.Gnu;
          if (!(size >= 0n && size <= PATHNAME_LIMIT)) {
            return new ThrownTarErrorError({ kind: ErrorKind.InvalidSpecialHeaderSize, value: size });
          }
          this.skipBody(size, Status.Ok);
          return true;
        }
        break;
      case ch("x"):
      case ch("X"):
        if (this.markSeen(PAX)) {
          return new ThrownTarErrorError({ kind: ErrorKind.RedundantHeader, value: typeflag === ch("x") ? "x" : "X'/'x" });
        }
        this.format = Format.Pax;
        return this.beginPax(size);
    }
    return this.onMainHeader(block);
  }

  skipBody(this: Pinned<Reader>, size: i64, status: Status): void {
    "use inline";
    this.state = {
      kind: StateKind.Skip,
      first: saturatingAddI64(size, paddingFor(size)),
      second: { kind: AfterSkipKind.BetweenHeaders, value: status },
    } as State;
  }

  /** The body of a header whose size is not trusted past `PATHNAME_LIMIT`. */
  beginBody(this: Pinned<Reader>, size: i64, collect: Collect | null): true | ThrownTarErrorError {
    if (!(size >= 0n && size <= ENTRY_LIMIT)) return new ThrownTarErrorError({ kind: ErrorKind.InvalidSpecialHeaderSize, value: size });
    if (size > PATHNAME_LIMIT) {
      this.skipBody(size, Status.Warn);
      return true;
    }
    if (collect === null) {
      this.skipBody(size, Status.Ok);
      return true;
    }
    this.collected.length = 0;
    this.bodyPosition = 0xffffffffffffffffn;
    this.state = { kind: StateKind.Collect, first: size >= 0n ? usizeOf(wrapU64(size)) : 0, second: collect } as State;
    return true;
  }

  beginPax(this: Pinned<Reader>, size: i64): true | ThrownTarErrorError {
    if (!(size >= 0n && size <= ENTRY_LIMIT)) return new ThrownTarErrorError({ kind: ErrorKind.InvalidPaxHeaderSize, value: size });
    if (size === 0n) return new ThrownTarErrorError({ kind: ErrorKind.EmptyPaxHeader });
    if (size > PAX_BODY_LIMIT) {
      this.skipBody(size, Status.Warn);
      return true;
    }
    this.paxStatus = Status.Ok;
    this.paxLeft = size;
    this.paxPadding = paddingFor(size);
    this.paxBody.length = 0;
    this.bodyPosition = 0xffffffffffffffffn;
    if (this.isNpm() && size <= BODY_LIMIT) {
      const padding = this.paxIsOfLink ? this.paxPadding : i64(0);
      const saturatingAddI642 = saturatingAddI64(size, padding);
      this.paxBodyLeft = saturatingAddI642 >= 0n ? usizeOf(wrapU64(saturatingAddI642)) : 0;
    }
    this.beginPaxLine();
    return true;
  }

  beginPaxLine(this: Pinned<Reader>): void {
    "use inline";
    this.paxLineLength = 0n;
    this.paxLinePos = 0n;
    this.paxKeyStarted = false;
    this.state = { kind: StateKind.PaxLength } as State;
  }

  /** One malformed record makes the rest of the header unreadable. What came before it counts. */
  ignoreRestOfPax(this: Pinned<Reader>): void {
    if (this.isNpm()) {
      const old = this.paxLeft;
      this.paxLeft = 0n;
      this.state = {
        kind: StateKind.Skip,
        first: saturatingSubI64(old, this.paxLinePos),
        second: { kind: AfterSkipKind.EndOfPax },
      } as State;
      return;
    }
    this.skipRestOfPax(Status.Warn);
  }

  readPaxLikeNpm(this: Pinned<Reader>): true | ThrownTarErrorError {
    const pax = readPax(this.paxBody.bytes(), this.bodyPosition);
    if (pax === null) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
    const result = assign(this.paxPath, pax.path ?? NOTHING);
    if (result instanceof ThrownTarErrorError) return result;
    this.linkMayPointOutside ||= pax.linkMayPointOutside;
    const ours = (this.sizeFields & PAX_SIZE) !== 0 ? this.paxSize : null;
    const size = pax.size;
    if (!(size === null && ours === null)) {
      if (size !== null && ours !== null && size === ours) {
        // npm 10 and older ignore a zero.
        this.paxSizeIsDisputed = size === 0n;
      } else {
        if (size !== null && ours !== null) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
        if (!((size !== null && ours === null) || (size === null && ours !== null))) unreachable();
        const size2 = size !== null && ours === null ? size : size === null && ours !== null ? ours : unreachable();
        this.paxSize = size2;
        this.sizeFields |= PAX_SIZE;
        this.paxSizeIsDisputed = true;
      }
    }
    return true;
  }

  skipRestOfPax(this: Pinned<Reader>, status: Status): void {
    "use inline";
    const left = saturatingAddI64(saturatingSubI64(this.paxLeft, this.paxLinePos), this.paxPadding);
    this.state = { kind: StateKind.Skip, first: left, second: { kind: AfterSkipKind.BetweenHeaders, value: status } } as State;
  }

  paxPrologueRanOut(this: Pinned<Reader>, eof: boolean): Step | ThrownTarErrorError {
    const atEnd = this.paxLinePos >= this.paxLeft || (this.state.kind === StateKind.PaxKey && this.paxLinePos >= this.paxLineLength);
    if (atEnd) {
      this.ignoreRestOfPax();
      return { kind: StepKind.Continue };
    }
    if (!eof) return { kind: StepKind.NeedInput };
    return new ThrownTarErrorError({ kind: ErrorKind.TruncatedPaxName });
  }

  onPaxKey(this: Pinned<Reader>): true | ThrownTarErrorError {
    this.paxLeft = saturatingSubI64(this.paxLeft, this.paxLinePos);
    const withNewline = saturatingSubI64(this.paxLineLength, this.paxLinePos);
    this.paxLinePos = 0n;
    if (withNewline === 0n) {
      this.ignoreRestOfPax();
      return true;
    }
    const length = saturatingSubI64(withNewline, 1n);
    this.paxLeft = saturatingSubI64(this.paxLeft, length);
    const number = (which: ReaderNumber): OnPaxKeyValue | ThrownTarErrorError => {
      if (length > NUMBER_LIMIT) return new ThrownTarErrorError({ kind: ErrorKind.MalformedPaxAttribute });
      return { kind: ValueKind.Collect, value: { kind: CollectKind.Number, value: which } };
    };
    const time = (isMtime: boolean): OnPaxKeyValue | ThrownTarErrorError => {
      if (length > TIME_LIMIT) return new ThrownTarErrorError({ kind: ErrorKind.MalformedPaxAttribute });
      return { kind: ValueKind.Collect, value: { kind: CollectKind.Time, value: isMtime } };
    };
    const warnUnless = (ok: boolean): OnPaxKeyValue => ({ kind: ValueKind.Skip, value: statusWarnUnless(ok) });
    const stored = Math.min(this.paxKeyLen, KEY_CAPACITY);
    const keyBuf = kept(this.paxKey);
    const key = stored <= 32 ? cut(keyBuf, 0, stored) : NOTHING;
    const whole = this.paxKeyLen <= KEY_CAPACITY;
    const is = (name: Bytes): boolean => whole && isSame(key, name);
    let value: OnPaxKeyValue;
    if (this.isNpm() && key.length > 0 && isAsciiUpper(key[0])) {
      value = { kind: ValueKind.Skip, value: Status.Ok };
    } else {
      const sparse = stripPrefix(key, "GNU.sparse");
      if (sparse !== null) {
        if (sparse.length === 0 || (sparse.length > 1 && sparse.length > 0 && sparse[0] === ch("."))) this.sparseAttributesSeen = true;
        if (!whole) {
          value = { kind: ValueKind.Skip, value: Status.Ok };
        } else if (isText(sparse, ".numblocks")) {
          this.sparseOffset = -1n;
          this.sparseNumBytes = -1n;
          this.sparseMajor = 0n;
          this.sparseMinor = 0n;
          value = { kind: ValueKind.Skip, value: Status.Ok };
        } else if (isText(sparse, ".offset")) {
          const result = number(ReaderNumber.SparseOffset);
          if (result instanceof ThrownTarErrorError) return result;
          value = result;
        } else if (isText(sparse, ".numbytes")) {
          const result = number(ReaderNumber.SparseNumBytes);
          if (result instanceof ThrownTarErrorError) return result;
          value = result;
        } else if (isText(sparse, ".size")) {
          const result = number(ReaderNumber.SparseSize);
          if (result instanceof ThrownTarErrorError) return result;
          value = result;
        } else if (isText(sparse, ".map")) {
          this.sparseMajor = 0n;
          this.sparseMinor = 1n;
          if (length > SPARSE_MAP_LIMIT) value = { kind: ValueKind.Skip, value: Status.Failed };
          else value = { kind: ValueKind.Collect, value: { kind: CollectKind.SparseMap } };
        } else if (isText(sparse, ".major")) {
          const result = number(ReaderNumber.SparseMajor);
          if (result instanceof ThrownTarErrorError) return result;
          value = result;
        } else if (isText(sparse, ".minor")) {
          const result = number(ReaderNumber.SparseMinor);
          if (result instanceof ThrownTarErrorError) return result;
          value = result;
        } else if (isText(sparse, ".name") && length > PATHNAME_LIMIT) {
          value = { kind: ValueKind.Skip, value: Status.Warn };
        } else if (isText(sparse, ".name")) {
          value = { kind: ValueKind.Collect, value: { kind: CollectKind.Text, value: Text.PathOverride } };
        } else if (isText(sparse, ".realsize")) {
          const result = number(ReaderNumber.SparseRealSize);
          if (result instanceof ThrownTarErrorError) return result;
          value = result;
        } else {
          value = { kind: ValueKind.Skip, value: Status.Ok };
        }
      } else if (is(letters("LIBARCHIVE.creationtime")) || is(letters("atime")) || is(letters("ctime"))) {
        const result = time(false);
        if (result instanceof ThrownTarErrorError) return result;
        value = result;
      } else if (is(letters("LIBARCHIVE.symlinktype"))) {
        if (length < SYMLINK_TYPE_LIMIT) value = { kind: ValueKind.Collect, value: { kind: CollectKind.SymlinkType } };
        else value = { kind: ValueKind.Skip, value: Status.Warn };
      } else if ((startsWith(key, LIBARCHIVE_XATTR) && this.paxKeyLen > LIBARCHIVE_XATTR.length) || is(letters("RHT.security.selinux"))) {
        value = warnUnless(length <= XATTR_LIMIT);
      } else if (
        is(letters("SCHILY.devmajor")) ||
        is(letters("SCHILY.devminor")) ||
        is(letters("SCHILY.dev")) ||
        is(letters("SCHILY.ino")) ||
        is(letters("SCHILY.nlink")) ||
        is(letters("gid")) ||
        is(letters("uid"))
      ) {
        const result = number(ReaderNumber.Unused);
        if (result instanceof ThrownTarErrorError) return result;
        value = result;
      } else if (is(letters("SCHILY.fflags"))) {
        value = warnUnless(length < FFLAGS_LIMIT);
      } else if (is(letters("SCHILY.realsize"))) {
        const result = number(ReaderNumber.SchilyRealSize);
        if (result instanceof ThrownTarErrorError) return result;
        value = result;
      } else if (startsWith(key, SCHILY_XATTR) && this.paxKeyLen > SCHILY_XATTR.length) {
        const nameLen = Math.max(this.paxKeyLen - SCHILY_XATTR.length, 0);
        value = warnUnless(length < XATTR_LIMIT && nameLen <= XATTR_NAME_LIMIT);
      } else if (is(letters("SUN.holesdata"))) {
        if (length < SPARSE_MAP_LIMIT) value = { kind: ValueKind.Collect, value: { kind: CollectKind.HolesData } };
        else value = { kind: ValueKind.Skip, value: Status.Failed };
      } else if (is(letters("gname")) || is(letters("uname"))) {
        if (length > USER_NAME_LIMIT) value = { kind: ValueKind.Skip, value: Status.Warn };
        else if (is(letters("gname"))) value = { kind: ValueKind.Collect, value: { kind: CollectKind.Text, value: Text.GroupName } };
        else value = { kind: ValueKind.Collect, value: { kind: CollectKind.Text, value: Text.UserName } };
      } else if (is(letters("hdrcharset"))) {
        if (length < CHARSET_LIMIT) value = { kind: ValueKind.Collect, value: { kind: CollectKind.HeaderCharset } };
        else value = { kind: ValueKind.Skip, value: Status.Warn };
      } else if (is(letters("linkpath")) || is(letters("path"))) {
        if (length > PATHNAME_LIMIT) value = { kind: ValueKind.Skip, value: Status.Warn };
        else if (is(letters("path"))) value = { kind: ValueKind.Collect, value: { kind: CollectKind.Text, value: Text.Path } };
        else value = { kind: ValueKind.Collect, value: { kind: CollectKind.Text, value: Text.LinkPath } };
      } else if (is(letters("mtime"))) {
        const result = time(true);
        if (result instanceof ThrownTarErrorError) return result;
        value = result;
      } else if (is(letters("size"))) {
        const result = number(ReaderNumber.Size);
        if (result instanceof ThrownTarErrorError) return result;
        value = result;
      } else {
        value = { kind: ValueKind.Skip, value: Status.Ok };
      }
    }
    if (value.kind === ValueKind.Skip) {
      const status = value.value;
      this.state = { kind: StateKind.Skip, first: length, second: { kind: AfterSkipKind.PaxNewline, value: status } } as State;
    } else {
      const what = value.value;
      this.collected.length = 0;
      this.state = { kind: StateKind.Collect, first: length >= 0n ? usizeOf(wrapU64(length)) : 0, second: what } as State;
    }
    return true;
  }

  converts(this: Pinned<Reader>, text: Bytes): boolean | ThrownTarErrorError {
    const text2 = sliceToNul(text);
    if (this.options.charset === Charset.Ascii) return isAscii(text2);
    const result = converts(text2);
    if (result instanceof ThrownTarErrorError) return result;
    return result;
  }

  finishPax(this: Pinned<Reader>): true | ThrownTarErrorError {
    let status = this.paxStatus;
    const utf82 = this.paxIsUtf8;
    const path = this.paxPathOverride.length === 0 ? this.paxPath : this.paxPathOverride;
    if (path.length !== 0) {
      let converts = !utf82;
      if (!converts) {
        const result = this.converts(path.bytes());
        if (result instanceof ThrownTarErrorError) return result;
        converts = result;
      }
      const result = assign(this.entry.path, sliceToNul(path.bytes()));
      if (result instanceof ThrownTarErrorError) return result;
      this.entry.pathIsUtf8 = utf82 && converts;
      if (!converts) status = Status.Warn as Status;
    }
    if (utf82 && !(this.userNameConverts && this.groupNameConverts)) status = Status.Warn as Status;
    if (this.paxLink.length !== 0) {
      let converts = !utf82;
      if (!converts) {
        const result = this.converts(this.paxLink.bytes());
        if (result instanceof ThrownTarErrorError) return result;
        converts = result;
      }
      const result = assign(this.entry.link, sliceToNul(this.paxLink.bytes()));
      if (result instanceof ThrownTarErrorError) return result;
      if (!converts) status = Status.Warn as Status;
    }
    this.state = {
      kind: StateKind.Skip,
      first: saturatingAddI64(this.paxLeft, this.paxPadding),
      second: { kind: AfterSkipKind.BetweenHeaders, value: status },
    } as State;
    return true;
  }

  onCollected(this: Pinned<Reader>, what: Collect): true | ThrownTarErrorError {
    const collected = pinned(this.collected.taken());
    const result = this.useCollected(what, collected.bytes());
    this.collected.become(collected);
    if (result instanceof ThrownTarErrorError) return result;
    return true;
  }

  useCollected(this: Pinned<Reader>, what: Collect, value: Bytes): true | ThrownTarErrorError {
    let status: Status;
    switch (what.kind) {
      case CollectKind.LongName:
      case CollectKind.LongLink:
      case CollectKind.PaxGlobal: {
        if (what.kind === CollectKind.LongName) {
          const name = sliceToNul(value);
          if (this.isNpm() && (name.length === 0 || !endsAtNul(value) || isCut(value, this.bodyPosition))) {
            return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
          }
          const result = assign(this.entry.path, name);
          if (result instanceof ThrownTarErrorError) return result;
          this.entry.pathIsUtf8 = false;
        } else if (what.kind === CollectKind.LongLink) {
          const result = assign(this.entry.link, sliceToNul(value));
          if (result instanceof ThrownTarErrorError) return result;
          const more = mayPointOutside(value);
          this.linkMayPointOutside ||= more;
        } else {
          const pax2 = readPax(value, this.bodyPosition);
          const pax = pax2 !== null && pax2.size === null && !pax2.linkMayPointOutside ? pax2 : null;
          if (pax === null) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
          this.fieldsAreReplaced ||= pax.replacesNumbers;
        }
        const padding = paddingFor(i64(value.length));
        this.state = { kind: StateKind.Skip, first: padding, second: { kind: AfterSkipKind.BetweenHeaders, value: Status.Ok } } as State;
        return true;
      }
      case CollectKind.Number: {
        const which = what.value;
        const isSize = which === ReaderNumber.Size;
        if (isSize && this.isNpm() && (value.length === 0 || !value.every(x => isAsciiDigit(x)))) {
          return new ThrownTarErrorError({ kind: ErrorKind.MalformedPaxAttribute });
        }
        const parsed = parseDecimal(value);
        const valid = parsed >= 0n && parsed !== 0x7fffffffffffffffn;
        if (valid) {
          const result = this.onPaxNumber(which, parsed);
          if (result instanceof ThrownTarErrorError) return result;
        } else if (isSize) {
          return new ThrownTarErrorError({ kind: ErrorKind.PaxSizeOverflow });
        }
        status = statusWarnUnless(valid);
        break;
      }
      case CollectKind.Time: {
        const isMtime = what.value;
        const seconds = parsePaxTime(value);
        if (isMtime && seconds !== null) this.entry.mtime = seconds;
        status = statusWarnUnless(seconds !== null);
        break;
      }
      case CollectKind.Text: {
        const which = what.value;
        switch (which) {
          case Text.Path: {
            const result = assign(this.paxPath, value);
            if (result instanceof ThrownTarErrorError) return result;
            break;
          }
          case Text.PathOverride: {
            const result = assign(this.paxPathOverride, value);
            if (result instanceof ThrownTarErrorError) return result;
            break;
          }
          case Text.LinkPath: {
            const result = assign(this.paxLink, value);
            if (result instanceof ThrownTarErrorError) return result;
            break;
          }
          case Text.UserName: {
            const userNameConverts = this.converts(value);
            if (userNameConverts instanceof ThrownTarErrorError) return userNameConverts;
            this.userNameConverts = userNameConverts;
            break;
          }
          default: {
            const groupNameConverts = this.converts(value);
            if (groupNameConverts instanceof ThrownTarErrorError) return groupNameConverts;
            this.groupNameConverts = groupNameConverts;
            break;
          }
        }
        status = Status.Ok;
        break;
      }
      case CollectKind.HeaderCharset: {
        const utf82 = !isText(value, "BINARY") && (isText(value, "ISO-IR 10646 2000 UTF-8") || null);
        this.paxIsUtf8 = utf82 ?? this.paxIsUtf8;
        status = statusWarnUnless(utf82 !== null);
        break;
      }
      case CollectKind.SymlinkType:
        status = statusWarnUnless(isText(value, "file") || isText(value, "dir"));
        break;
      case CollectKind.SparseMap: {
        const ok = this.parseSparseMap01(value);
        if (ok instanceof ThrownTarErrorError) return ok;
        status = statusWarnUnless(ok);
        break;
      }
      case CollectKind.HolesData: {
        const ok = this.parseHolesData(value);
        if (ok instanceof ThrownTarErrorError) return ok;
        status = statusWarnUnless(ok);
        break;
      }
    }
    this.state = { kind: StateKind.PaxNewline, value: status } as State;
    return true;
  }

  onPaxNumber(this: Pinned<Reader>, which: ReaderNumber, value: i64): true | ThrownTarErrorError {
    switch (which) {
      case ReaderNumber.SparseOffset:
        this.sparseOffset = value;
        if (this.sparseNumBytes !== -1n) {
          const result = this.addPendingSparseBlock();
          if (result instanceof ThrownTarErrorError) return result;
        }
        break;
      case ReaderNumber.SparseNumBytes:
        this.sparseNumBytes = value;
        if (this.sparseOffset !== -1n) {
          const result = this.addPendingSparseBlock();
          if (result instanceof ThrownTarErrorError) return result;
        }
        break;
      case ReaderNumber.SparseSize:
        this.gnuSparseSize = value;
        this.sizeFields |= GNU_SPARSE_SIZE;
        break;
      case ReaderNumber.SparseMajor:
        if (value <= SPARSE_VERSION_LIMIT) {
          this.sparseMajor = value;
          break;
        }
        break;
      case ReaderNumber.SparseMinor:
        if (value <= SPARSE_VERSION_LIMIT) {
          this.sparseMinor = value;
          break;
        }
        break;
      case ReaderNumber.Unused:
        break;
      case ReaderNumber.SparseRealSize:
        this.gnuSparseRealSize = value;
        this.sizeFields |= GNU_SPARSE_REALSIZE;
        break;
      case ReaderNumber.SchilyRealSize:
        this.schilyRealSize = value;
        this.sizeFields |= SCHILY_REALSIZE;
        break;
      default:
        this.paxSize = value;
        this.sizeFields |= PAX_SIZE;
        break;
    }
    return true;
  }

  addPendingSparseBlock(this: Pinned<Reader>): true | ThrownTarErrorError {
    "use inline";
    const result = this.addSparseBlock(this.sparseOffset, this.sparseNumBytes, false);
    if (result instanceof ThrownTarErrorError) return result;
    this.sparseOffset = -1n;
    this.sparseNumBytes = -1n;
    return true;
  }

  addSparseBlock(this: Pinned<Reader>, offset: i64, remaining: i64, hole: boolean): true | ThrownTarErrorError {
    if (remaining < 0n || offset < 0n || checkedAddI64(offset, remaining) === null) {
      return new ThrownTarErrorError({ kind: ErrorKind.MalformedSparseMap });
    }
    this.sparse.reserve(1);
    this.sparse.push(new SparseBlock(offset, remaining, hole));
    return true;
  }

  /** `offset,size,offset,size,...` */
  parseSparseMap01(this: Pinned<Reader>, map: Bytes): boolean | ThrownTarErrorError {
    let offset: i64 | null = null;
    const iterator = split(map, letters(","));
    for (let field = iterator.iteratorNext(); field !== null; field = iterator.iteratorNext()) {
      if (!field.every(x => isAsciiDigit(x))) return false;
      const value = parseDecimal(field);
      const offset2 = offset;
      offset = null;
      if (offset2 === null) {
        offset = value;
      } else {
        const result = this.addSparseBlock(offset2, value, false);
        if (result instanceof ThrownTarErrorError) return result;
      }
    }
    return true;
  }

  /** ` end end end ...`, where the ranges between the ends alternate between hole and data. */
  parseHolesData(this: Pinned<Reader>, value: Bytes): boolean | ThrownTarErrorError {
    const rest = stripPrefix(value, " ");
    if (rest === null) return false;
    let rest2 = rest;
    let end: i64 = 0n;
    let hole: boolean = true;
    for (;;) {
      const len = indexOfCharUsize(rest2, ch(" ")) ?? rest2.length;
      const field = cut(rest2, 0, len);
      const tail = cut(rest2, len);
      if (!field.every(x => isAsciiDigit(x))) return false;
      const start = end;
      end = parseDecimal(field);
      if (start < end) {
        const result = this.addSparseBlock(start, saturatingSubI64(end, start), hole);
        if (result instanceof ThrownTarErrorError) return result;
      }
      const tail2 = stripPrefix(tail, " ");
      if (tail2 === null) return true;
      rest2 = tail2;
      hole = !hole;
    }
  }

  addOldSparseEntries(this: Pinned<Reader>, entries: Bytes): true | ThrownTarErrorError {
    const count = Math.trunc(entries.length / 24);
    for (let i = 0; i < count; i++) {
      const entry = entries.subarray(i * 24, (i + 1) * 24);
      const offset = cut(entry, 0, SPARSE_NUMBER_SIZE);
      const numBytes = cut(entry, SPARSE_NUMBER_SIZE, 24);
      if (offset.length > 0 && offset[0] === 0) break;
      const result = this.addSparseBlock(parseField(offset), parseField(numBytes), false);
      if (result instanceof ThrownTarErrorError) return result;
    }
    return true;
  }

  onMainHeader(this: Pinned<Reader>, h: Bytes): true | ThrownTarErrorError {
    const magic = tarHeaderMagic(h);
    const npm = this.isNpm();
    if (isSame(magic, GNU_MAGIC)) {
      this.format = Format.Gnu;
      if (this.entry.path.length === 0) {
        this.entry.pathIsUtf8 = false;
        const result = assign(this.entry.path, sliceToNul(name(h)));
        if (result instanceof ThrownTarErrorError) return result;
      }
      if (!npm && tarHeaderTypeflag(h) === ch("S")) {
        const all = realSize(h);
        if (!(all.length > 0 && all[0] === 0)) {
          this.gnuSparseRealSize = parseField(realSize(h));
          this.sizeFields |= GNU_SPARSE_REALSIZE;
        }
        const sparse2 = sparse(h);
        if (!(sparse2.length > 0 && sparse2[0] === 0)) {
          const result = this.addOldSparseEntries(sparse(h));
          if (result instanceof ThrownTarErrorError) return result;
          if (isExtended(h)) {
            this.mainHeader.set(h);
            this.state = { kind: StateKind.OldSparseExtension } as State;
            return true;
          }
        }
      }
    } else if (startsWithText(magic, "ustar") && (!npm || isSame(magic, USTAR_MAGIC))) {
      if (this.format !== Format.Pax) this.format = Format.Ustar as Format;
      if (this.entry.path.length === 0) {
        this.entry.pathIsUtf8 = false;
        const prefix = sliceToNul(tarHeaderPrefix(h));
        const result = assign(this.entry.path, prefix);
        if (result instanceof ThrownTarErrorError) return result;
        if (prefix.length !== 0 && (npm || !(prefix.length > 0 && prefix[prefix.length - 1] === ch("/")))) {
          const write2 = vecWrite(this.entry.path, letters("/"));
          if (write2 instanceof ThrownTarErrorError) return write2;
        }
        const write2 = vecWrite(this.entry.path, sliceToNul(name(h)));
        if (write2 instanceof ThrownTarErrorError) return write2;
      }
    } else {
      this.format = Format.Old;
      if (this.entry.path.length === 0) {
        this.entry.pathIsUtf8 = false;
        const result = assign(this.entry.path, sliceToNul(name(h)));
        if (result instanceof ThrownTarErrorError) return result;
      }
    }
    return this.headerCommon(h);
  }

  headerCommon(this: Pinned<Reader>, h: Bytes): true | ThrownTarErrorError {
    // Truncated the way a 32-bit `mode_t` is.
    this.entry.mode = int(mode(h) & 0xffffffffn);
    if (this.entry.mtime === null) this.entry.mtime = mtime(h);
    const headerSize2 = tarHeaderSize(h);
    const old = this.paxSizeIsDisputed;
    this.paxSizeIsDisputed = false;
    if (old && this.paxSize !== headerSize2) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
    const has = (field: u8): boolean => (this.sizeFields & field) !== 0;
    this.diskSize = has(GNU_SPARSE_REALSIZE)
      ? this.gnuSparseRealSize
      : has(GNU_SPARSE_SIZE) && this.sparseMajor === 0n
        ? this.gnuSparseSize
        : has(SCHILY_REALSIZE)
          ? this.schilyRealSize
          : has(PAX_SIZE)
            ? this.paxSize
            : headerSize2;
    if (this.diskSize < 0n) return new ThrownTarErrorError({ kind: ErrorKind.NegativeFileSize });
    if (this.diskSize > ENTRY_LIMIT) return new ThrownTarErrorError({ kind: ErrorKind.SizeOverflow });
    this.entry.size = this.diskSize;
    this.bytesRemaining = has(GNU_SPARSE_SIZE) && this.sparseMajor === 1n ? this.gnuSparseSize : has(PAX_SIZE) ? this.paxSize : headerSize2;
    if (this.bytesRemaining < 0n) {
      this.bytesRemaining = 0n;
      return new ThrownTarErrorError({ kind: ErrorKind.NegativeSize });
    }
    if (this.bytesRemaining > ENTRY_LIMIT) {
      this.bytesRemaining = 0n;
      return new ThrownTarErrorError({ kind: ErrorKind.SizeOverflow });
    }
    this.typeflag = tarHeaderTypeflag(h);
    const body = this.bytesRemaining;
    const noBody = (entry: Pinned<Entry>, filetype: u32): void => {
      entry.setFiletype(filetype);
      entry.size = 0n;
      this.bytesRemaining = 0n;
    };
    switch (this.typeflag) {
      case ch("1"):
        if (this.entry.size > 0n) {
          this.entry.setFiletype(IFREG);
          // Only pax lets a hardlink carry a body, and a ustar header does not say whether it is pax.
          const format = this.format;
          let ignoreSize: boolean;
          switch (format) {
            case Format.Pax:
              ignoreSize = false;
              break;
            case Format.Old:
            case Format.Gnu:
              ignoreSize = true;
              break;
            default:
              ignoreSize = hasMagic(h) && isPlausible(h);
              break;
          }
          if (ignoreSize) {
            this.entry.size = 0n;
            this.bytesRemaining = 0n;
          }
        }
        break;
      case ch("2"):
        this.entry.isSymlink = true;
        if (this.entry.link.length === 0) {
          const result = assign(this.entry.link, sliceToNul(linkname(h)));
          if (result instanceof ThrownTarErrorError) return result;
        }
        noBody(this.entry, IFLNK);
        break;
      case ch("3"):
        noBody(this.entry, IFCHR);
        break;
      case ch("4"):
        noBody(this.entry, IFBLK);
        break;
      case ch("5"):
        noBody(this.entry, IFDIR);
        break;
      case ch("6"):
        noBody(this.entry, IFIFO);
        break;
      case ch("D"):
        this.entry.setFiletype(IFDIR);
        break;
      case ch("M"):
        break;
      default:
        this.entry.setFiletype(IFREG);
    }
    // npm believes the size. Old writers repeat that of the file in the header of a hard link.
    const sized = (this.sizeFields & PAX_SIZE) !== 0;
    if (this.isNpm() && this.typeflag !== ch("5") && (this.typeflag !== ch("1") || sized)) this.bytesRemaining = body;
    this.padding = paddingFor(this.bytesRemaining);
    return this.afterMainHeader();
  }

  afterMainHeader(this: Pinned<Reader>): true | ThrownTarErrorError {
    if (this.status === Status.Failed) return new ThrownTarErrorError({ kind: ErrorKind.SparseMapTooLarge });
    if (this.options.macMetadata && !this.isNpm() && (this.seen & MAC_METADATA) === 0 && isMacMetadataName(this.entry.path.bytes())) {
      const size = this.bytesRemaining;
      if (size > XATTR_LIMIT) return new ThrownTarErrorError({ kind: ErrorKind.OversizedMacMetadata });
      this.state = {
        kind: StateKind.Skip,
        first: saturatingAddI64(size, paddingFor(size)),
        second: { kind: AfterSkipKind.MacMetadata },
      } as State;
      return true;
    }
    if (this.sparseAttributesSeen) {
      if (!(this.typeflag === 83 || this.typeflag === 48)) return this.finishHeader(Status.Warn);
      if (!(this.sparseMajor === 0n && (this.sparseMinor === 0n || this.sparseMinor === 1n))) {
        if (this.sparseMajor === 1n && this.sparseMinor === 0n) {
          this.sparse.length = 0;
          this.sparseHead = 0;
          this.sparseMapLeft = this.bytesRemaining;
          this.lineLen = 0;
          this.state = { kind: StateKind.SparseMapLine, value: SparseMapField.Count } as State;
          return true;
        }
        return this.finishHeader(Status.Warn);
      }
    }
    return this.finishHeader(this.status);
  }

  /** Format 1.0: a count, then pairs of offset and size, each on a line, in front of the data. */
  onSparseMapLine(this: Pinned<Reader>, field: SparseMapField): true | ThrownTarErrorError {
    const lineBuf = kept(this.line);
    const line = this.lineLen <= 100 ? cut(lineBuf, 0, this.lineLen) : NOTHING;
    this.sparseMapLeft = saturatingSubI64(this.sparseMapLeft, i64(line.length));
    this.lineLen = 0;
    if (line.length > 0 && line[0] === ch("#")) return true;
    const digits = stripSuffix(line, "\n") ?? line;
    if (!digits.every(x => isAsciiDigit(x))) return new ThrownTarErrorError({ kind: ErrorKind.MalformedSparseMap });
    const sparseMapEntries = parseDecimal(digits);
    switch (field) {
      case SparseMapField.Count:
        this.sparseMapEntries = sparseMapEntries;
        break;
      case SparseMapField.Offset:
        this.sparseMapOffset = sparseMapEntries;
        this.state = { kind: StateKind.SparseMapLine, value: SparseMapField.Size } as State;
        return true;
      default: {
        const result = this.addSparseBlock(this.sparseMapOffset, sparseMapEntries, false);
        if (result instanceof ThrownTarErrorError) return result;
        break;
      }
    }
    if (this.sparseMapEntries > 0n) {
      this.sparseMapEntries = saturatingSubI64(this.sparseMapEntries, 1n);
      this.state = { kind: StateKind.SparseMapLine, value: SparseMapField.Offset } as State;
      return true;
    }
    const read = saturatingSubI64(this.bytesRemaining, this.sparseMapLeft);
    const toSkip = paddingFor(read);
    if (toSkip > this.sparseMapLeft) return new ThrownTarErrorError({ kind: ErrorKind.MalformedSparseMap });
    this.bytesRemaining = saturatingSubI64(this.bytesRemaining, saturatingAddI64(read, toSkip));
    this.state = { kind: StateKind.Skip, first: toSkip, second: { kind: AfterSkipKind.SparseMap } } as State;
    return true;
  }

  finishHeader(this: Pinned<Reader>, status: Status): true | ThrownTarErrorError {
    if (this.bytesRemaining === 0n) this.sparse.length = 0;
    let end: i64 = 0n;
    for (const block of this.sparse.all()) {
      if (block.remaining === 0n) continue;
      if (block.offset < end) return new ThrownTarErrorError({ kind: ErrorKind.OutOfOrderSparse });
      end = saturatingAddI64(block.offset, block.remaining);
    }
    if (this.sparse.length === 0) {
      const result = this.addSparseBlock(0n, this.bytesRemaining, false);
      if (result instanceof ThrownTarErrorError) return result;
    }
    // A file can grow while it is archived.
    const sparseBlocks = this.sparse.all();
    for (let i = 0; i < sparseBlocks.length; i++) {
      const room = maxI64(saturatingSubI64(this.diskSize, sparseBlocks[i].offset), 0n);
      sparseBlocks[i] = sparseBlocks[i].withRemaining(minI64(sparseBlocks[i].remaining, room));
    }
    const plainFile = this.typeflag === 48 || this.typeflag === 0;
    const mayBeDirectory = this.isNpm() ? plainFile : status === Status.Ok;
    if (
      mayBeDirectory &&
      this.entry.filetype() === IFREG &&
      this.entry.path.length > 0 &&
      this.entry.path.room[this.entry.path.length - 1] === ch("/")
    ) {
      if (this.fieldsAreReplaced && this.bytesRemaining !== 0n) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
      this.entry.setFiletype(IFDIR);
      this.bytesRemaining = 0n;
      this.padding = 0n;
    }
    if (this.isNpm()) {
      if (this.entry.filetype() === IFREG && !(plainFile || this.typeflag === ch("7"))) this.entry.setFiletype(0);
      const old = this.linkMayPointOutside;
      this.linkMayPointOutside = false;
      if (old && this.entry.filetype() === IFREG) return new ThrownTarErrorError({ kind: ErrorKind.Ambiguous });
      const bytes = this.entry.path.bytes();
      if (!isUtf8(bytes)) {
        const raw = pinned(this.entry.path.taken());
        const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(raw.bytes());
        for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
          const parts: [string, string] = chunk.invalid.length === 0 ? [latin1(chunk.valid), ""] : [latin1(chunk.valid), "\xef\xbf\xbd"];
          for (const piece of [parts[0], parts[1]] as const) {
            const result = vecWrite(this.entry.path, bytesOf(piece));
            if (result instanceof ThrownTarErrorError) return result;
          }
        }
      }
      this.entry.pathIsUtf8 = true;
      this.entry.pathIsFinal = true;
    }
    this.state = { kind: StateKind.Emit } as State;
    return true;
  }
}

const enum ValueKind {
  Skip,
  Collect,
}
type OnPaxKeyValue =
  { readonly kind: ValueKind.Skip; readonly value: Status } | { readonly kind: ValueKind.Collect; readonly value: Collect };

/** The last component is `._` and at least one more character. */
function isMacMetadataName(path: Bytes): boolean {
  let name = path;
  let rest = path;
  for (;;) {
    const slash = indexOfCharUsize(rest, ch("/"));
    if (slash === null) break;
    const from = saturatingAddUsize(slash, 1);
    rest = from <= rest.length ? cut(rest, from) : NOTHING;
    if (rest.length !== 0) name = rest;
  }
  return name.length > 2 && startsWithText(name, "._");
}
