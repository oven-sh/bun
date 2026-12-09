"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { failsWith } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import { allocErrorFmt } from "../bun-alloc/index.ts";
import { type JSONFormatterUTF8, formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault } from "../bun-core/fmt.ts";
import { append } from "./index.ts";
import { type ZlibErrorError, errorFmt as zlibErrorErrorFmt } from "../zlib/error.ts";
import { type ZstdDecoderErrorError, errorFmt as decoderErrorErrorFmt } from "../zstd/decoder/error.ts";

const KIND_TABLE: Inline<Lasting<Kind[]>, 53> = [
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  0 as Kind,
  1 as Kind,
  1 as Kind,
  1 as Kind,
  1 as Kind,
  1 as Kind,
  1 as Kind,
  2 as Kind,
  3 as Kind,
  4 as Kind,
  5 as Kind,
  5 as Kind,
  5 as Kind,
  5 as Kind,
  5 as Kind,
  5 as Kind,
  5 as Kind,
  5 as Kind,
  5 as Kind,
  5 as Kind,
  6 as Kind,
  6 as Kind,
  6 as Kind,
  7 as Kind,
  7 as Kind,
  0 as Kind,
  5 as Kind,
  8 as Kind,
];

function problemFmt(self: Problem, formatter: Formatter): true | null {
  switch (self.kind) {
    case ProblemKind.NoEnd:
      formatter.add("no end of central directory record found");
      return true;
    case ProblemKind.AmbiguousEnd:
      formatter.add("ambiguous end of central directory records");
      return true;
    case ProblemKind.NoZip64End:
      formatter.add("Zip64 end of central directory record not found");
      return true;
    case ProblemKind.EndsDisagree:
      formatter.add("Zip64 and classic end-of-central-directory records disagree");
      return true;
    case ProblemKind.DirectoryDoesNotFit:
      formatter.add("central directory does not fit inside the archive");
      return true;
    case ProblemKind.WrongCount:
      formatter.add("central directory record count is inconsistent with its size");
      return true;
    case ProblemKind.CentralSignature:
      formatter.add("central directory header signature is invalid");
      return true;
    case ProblemKind.CentralOutOfBounds:
      formatter.add("central directory header is out of bounds");
      return true;
    case ProblemKind.UnsafeInteger:
      formatter.add("64-bit field exceeds the safe integer range");
      return true;
    case ProblemKind.MalformedExtra:
      formatter.add("extra field is malformed");
      return true;
    case ProblemKind.TruncatedZip64Extra:
      formatter.add("the Zip64 extended information extra field is truncated");
      return true;
    case ProblemKind.AmbiguousZip64Extra:
      formatter.add("the Zip64 extended information extra field is ambiguous");
      return true;
    case ProblemKind.UnexpectedEnd:
      formatter.add("unexpected end of file");
      return true;
    case ProblemKind.Overlap:
      formatter.add("overlaps the next entry or the central directory (possible zip bomb)");
      return true;
    case ProblemKind.OutOfBounds:
      formatter.add("data is out of bounds");
      return true;
    case ProblemKind.InvalidLocalHeader:
      formatter.add("has an invalid local file header");
      return true;
    case ProblemKind.AmbiguousName:
      formatter.add("has more than one name");
      return true;
    case ProblemKind.AmbiguousType:
      formatter.add("has more than one type");
      return true;
    case ProblemKind.NulInName:
      formatter.add("has a null byte in its name");
      return true;
    case ProblemKind.NameTurnsBack:
      formatter.add('has ".." behind another part of its name');
      return true;
    case ProblemKind.ContentsWithoutFile:
      formatter.add("has contents, and does not name a file");
      return true;
    case ProblemKind.SharedPath:
      formatter.add("has the path of an entry with another name or type");
      return true;
    case ProblemKind.MethodsDisagree:
      formatter.add("local and central compression methods disagree");
      return true;
    case ProblemKind.EncryptionDisagrees:
      formatter.add("local and central encryption flags disagree");
      return true;
    case ProblemKind.SizesDisagree:
      formatter.add("local and central header crc-32 or sizes disagree");
      return true;
    case ProblemKind.NamesDisagree:
      formatter.add("local and central file names disagree");
      return true;
    case ProblemKind.MultiDisk:
      formatter.add("multi-disk archives are not supported");
      return true;
    case ProblemKind.Encrypted:
      formatter.add("is encrypted");
      return true;
    case ProblemKind.UnknownEncryption:
      formatter.add("uses another encryption method than ZipCrypto or that of WinZip");
      return true;
    case ProblemKind.PatchData:
      formatter.add("is patch data");
      return true;
    case ProblemKind.CutSize:
      formatter.add("has a size that was cut to 32 bits");
      return true;
    case ProblemKind.UnknownMethod:
      formatter.add(`uses compression method ${self.value}`);
      return true;
    case ProblemKind.MissingPassword:
      formatter.add("is encrypted");
      return true;
    case ProblemKind.WrongPassword:
      formatter.add("has another password");
      return true;
    case ProblemKind.OtherEncoding:
      formatter.add("has a path in another encoding");
      return true;
    case ProblemKind.InflatesBeyond:
      formatter.add(`inflates beyond its declared size of ${self.value} bytes`);
      return true;
    case ProblemKind.DecompressesBeyond:
      formatter.add(`decompresses beyond its declared size of ${self.value} bytes`);
      return true;
    case ProblemKind.WrongSize:
      formatter.add(`produced ${self.produced} bytes, expected ${self.expected}`);
      return true;
    case ProblemKind.Truncated:
      formatter.add(`is truncated: got ${self.produced} of ${self.expected} bytes`);
      return true;
    case ProblemKind.WrongCrc32:
      formatter.add("failed CRC-32 verification");
      return true;
    case ProblemKind.DamagedOrWrongPassword:
      formatter.add("is damaged, or has another password");
      return true;
    case ProblemKind.Inflate: {
      const v = self.value;
      formatter.add(`failed to inflate: ${formatted(f => zlibErrorErrorFmt(v, f))}`);
      return true;
    }
    case ProblemKind.Decompress: {
      const v = self.value;
      formatter.add(`failed to decompress: ${formatted(f => decoderErrorErrorFmt(v, f))}`);
      return true;
    }
    case ProblemKind.IncompleteStream:
      formatter.add("failed to decompress: unexpected end of file");
      return true;
    case ProblemKind.DataBehindStream:
      formatter.add("has data behind the end of its compressed stream");
      return true;
    case ProblemKind.NameTooLong:
      formatter.add("the entry name must not exceed 65535 bytes when encoded as UTF-8");
      return true;
    case ProblemKind.EntryCommentTooLong:
      formatter.add("the entry comment must not exceed 65535 bytes when encoded as UTF-8");
      return true;
    case ProblemKind.ExtraTooLong:
      formatter.add("the entry extra fields must not exceed 65535 bytes");
      return true;
    case ProblemKind.CommentTooLong:
      formatter.add("the archive comment must not exceed 65535 bytes when encoded as UTF-8");
      return true;
    case ProblemKind.ContentsTooLarge:
      formatter.add(`the entries add up to more than ${self.value} bytes, the most that is read from an archive of this size`);
      return true;
    case ProblemKind.EndInComment:
      formatter.add("the archive comment must not contain an end of central directory record or locator");
      return true;
    case ProblemKind.Compress:
      formatter.add("failed to compress");
      return true;
    case ProblemKind.Alloc:
      return allocErrorFmt(formatter);
  }
}

export function problemFrom(): Problem {
  return { kind: ProblemKind.Alloc };
}

/** The messages that `node:zlib` has too are its own. */
export const enum ProblemKind {
  NoEnd,
  AmbiguousEnd,
  NoZip64End,
  EndsDisagree,
  DirectoryDoesNotFit,
  WrongCount,
  CentralSignature,
  CentralOutOfBounds,
  UnsafeInteger,
  MalformedExtra,
  TruncatedZip64Extra,
  AmbiguousZip64Extra,
  UnexpectedEnd,
  Overlap,
  OutOfBounds,
  InvalidLocalHeader,
  AmbiguousName,
  AmbiguousType,
  NulInName,
  NameTurnsBack,
  ContentsWithoutFile,
  SharedPath,
  MethodsDisagree,
  EncryptionDisagrees,
  SizesDisagree,
  NamesDisagree,
  MultiDisk,
  Encrypted,
  UnknownEncryption,
  PatchData,
  CutSize,
  UnknownMethod,
  MissingPassword,
  WrongPassword,
  OtherEncoding,
  InflatesBeyond,
  DecompressesBeyond,
  WrongSize,
  Truncated,
  WrongCrc32,
  DamagedOrWrongPassword,
  Inflate,
  Decompress,
  IncompleteStream,
  DataBehindStream,
  NameTooLong,
  EntryCommentTooLong,
  ExtraTooLong,
  CommentTooLong,
  ContentsTooLarge,
  EndInComment,
  Compress,
  Alloc,
}
export type Problem =
  | { readonly kind: ProblemKind.NoEnd }
  | { readonly kind: ProblemKind.AmbiguousEnd }
  | { readonly kind: ProblemKind.NoZip64End }
  | { readonly kind: ProblemKind.EndsDisagree }
  | { readonly kind: ProblemKind.DirectoryDoesNotFit }
  | { readonly kind: ProblemKind.WrongCount }
  | { readonly kind: ProblemKind.CentralSignature }
  | { readonly kind: ProblemKind.CentralOutOfBounds }
  | { readonly kind: ProblemKind.UnsafeInteger }
  | { readonly kind: ProblemKind.MalformedExtra }
  | { readonly kind: ProblemKind.TruncatedZip64Extra }
  | { readonly kind: ProblemKind.AmbiguousZip64Extra }
  | { readonly kind: ProblemKind.UnexpectedEnd }
  | { readonly kind: ProblemKind.Overlap }
  | { readonly kind: ProblemKind.OutOfBounds }
  | { readonly kind: ProblemKind.InvalidLocalHeader }
  | { readonly kind: ProblemKind.AmbiguousName }
  | { readonly kind: ProblemKind.AmbiguousType }
  | { readonly kind: ProblemKind.NulInName }
  | { readonly kind: ProblemKind.NameTurnsBack }
  | { readonly kind: ProblemKind.ContentsWithoutFile }
  | { readonly kind: ProblemKind.SharedPath }
  | { readonly kind: ProblemKind.MethodsDisagree }
  | { readonly kind: ProblemKind.EncryptionDisagrees }
  | { readonly kind: ProblemKind.SizesDisagree }
  | { readonly kind: ProblemKind.NamesDisagree }
  | { readonly kind: ProblemKind.MultiDisk }
  | { readonly kind: ProblemKind.Encrypted }
  | { readonly kind: ProblemKind.UnknownEncryption }
  | { readonly kind: ProblemKind.PatchData }
  | { readonly kind: ProblemKind.CutSize }
  | { readonly kind: ProblemKind.UnknownMethod; readonly value: u16 }
  | { readonly kind: ProblemKind.MissingPassword }
  | { readonly kind: ProblemKind.WrongPassword }
  | { readonly kind: ProblemKind.OtherEncoding }
  | { readonly kind: ProblemKind.InflatesBeyond; readonly value: u64 }
  | { readonly kind: ProblemKind.DecompressesBeyond; readonly value: u64 }
  | { readonly kind: ProblemKind.WrongSize; readonly produced: u64; readonly expected: u64 }
  | { readonly kind: ProblemKind.Truncated; readonly produced: u64; readonly expected: u64 }
  | { readonly kind: ProblemKind.WrongCrc32 }
  | { readonly kind: ProblemKind.DamagedOrWrongPassword }
  | { readonly kind: ProblemKind.Inflate; readonly value: ZlibErrorError }
  | { readonly kind: ProblemKind.Decompress; readonly value: ZstdDecoderErrorError }
  | { readonly kind: ProblemKind.IncompleteStream }
  | { readonly kind: ProblemKind.DataBehindStream }
  | { readonly kind: ProblemKind.NameTooLong }
  | { readonly kind: ProblemKind.EntryCommentTooLong }
  | { readonly kind: ProblemKind.ExtraTooLong }
  | { readonly kind: ProblemKind.CommentTooLong }
  | { readonly kind: ProblemKind.ContentsTooLarge; readonly value: u64 }
  | { readonly kind: ProblemKind.EndInComment }
  | { readonly kind: ProblemKind.Compress }
  | { readonly kind: ProblemKind.Alloc };

/** One for each error code that the format itself can cause. */
export const enum Kind {
  InvalidArchive,
  UnsupportedFeature,
  MissingPassword,
  InvalidPassword,
  InvalidEncodedData,
  CorruptEntry,
  EntryTooLarge,
  ArchiveTooLarge,
  OutOfMemory,
}

export function problemKind(self: Problem): Kind {
  return KIND_TABLE[self.kind];
}

/** Whether the message is the rest of a sentence that starts with the entry. */
function problemFollowsName_179(self: Problem): boolean {
  switch (problemKind(self)) {
    case Kind.InvalidArchive:
      switch (self.kind) {
        case ProblemKind.Overlap:
        case ProblemKind.OutOfBounds:
        case ProblemKind.InvalidLocalHeader:
        case ProblemKind.AmbiguousName:
        case ProblemKind.AmbiguousType:
        case ProblemKind.NulInName:
        case ProblemKind.NameTurnsBack:
        case ProblemKind.ContentsWithoutFile:
        case ProblemKind.SharedPath:
          return true;
        default:
          return false;
      }
      break;
    case Kind.UnsupportedFeature:
      return self.kind !== ProblemKind.MultiDisk;
    case Kind.MissingPassword:
    case Kind.InvalidPassword:
    case Kind.InvalidEncodedData:
    case Kind.CorruptEntry:
      return true;
    default:
      return false;
  }
}

export function problemOf(self: Problem, entry: Bytes): Pinned<ZipErrorError> {
  "use cold";
  return ZipErrorError.from(self).of(entry);
}

export class ZipErrorError implements Value {
  constructor(
    readonly problem: Problem,
    /** The name of the entry that has it. */
    public entry: Pinned<Buf> | null,
  ) {}

  of(this: Pinned<ZipErrorError>, entry: Bytes): Pinned<ZipErrorError> {
    "use cold";
    const name = pinned(new Buf());
    this.entry = !failsWith(() => append(name, entry), ThrownErrorProblem) ? name : null;
    return this;
  }

  static from(problem: Problem): Pinned<ZipErrorError> {
    return new ZipErrorError(problem, null);
  }

  fmt(this: Pinned<ZipErrorError>, f: Formatter): true | null {
    const problem = this.problem;
    const entry = this.entry;
    let name: JSONFormatterUTF8 | null;
    if (entry !== null) {
      const entryName = entry.bytes();
      name = formatJsonStringUtf8(entryName, jsonFormatterUTF8OptionsDefault());
    } else {
      name = null;
    }
    const problemFollowsName = problemFollowsName_179(problem);
    if (name !== null && problemFollowsName) {
      const name2 = name;
      f.add(`entry ${formatted(f => name2.fmt2(f))} ${formatted(f => problemFmt(problem, f))}`);
      return true;
    }
    if (name !== null && !problemFollowsName) {
      const name2 = name;
      f.add(`${formatted(f => problemFmt(problem, f))} for entry ${formatted(f => name2.fmt2(f))}`);
      return true;
    }
    if (name === null && problemFollowsName) {
      f.add(`entry ${formatted(f => problemFmt(problem, f))}`);
      return true;
    }
    f.add(formatted(f => problemFmt(problem, f)));
    return true;
  }
}

export class ThrownErrorProblem {
  constructor(readonly error: Problem) {}
}

export class ThrownZipErrorError {
  constructor(readonly error: Pinned<ZipErrorError>) {}
}
