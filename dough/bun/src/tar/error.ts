"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { i64 } from "dough";
import { allocErrorFmt } from "../bun-alloc/index.ts";

export function errorFmt(self: TarErrorError, formatter: Formatter): true | null {
  switch (self.kind) {
    case ErrorKind.UnrecognizedFormat:
      formatter.add("Unrecognized archive format");
      return true;
    case ErrorKind.BadChecksum:
      formatter.add("Damaged tar archive (bad header checksum)");
      return true;
    case ErrorKind.EndWithinHeaders:
      formatter.add("Damaged tar archive (end-of-archive within a sequence of headers)");
      return true;
    case ErrorKind.TruncatedHeader:
      formatter.add("Truncated tar archive detected while reading next header");
      return true;
    case ErrorKind.TruncatedData:
      formatter.add("Truncated tar archive detected while reading data");
      return true;
    case ErrorKind.TruncatedMetadata:
      formatter.add("Truncated archive detected while reading metadata");
      return true;
    case ErrorKind.TruncatedPaxName:
      formatter.add("Truncated tar archive detected while reading pax attribute name");
      return true;
    case ErrorKind.TruncatedMacMetadata:
      formatter.add("Truncated archive detected while reading macOS metadata");
      return true;
    case ErrorKind.TruncatedSkip:
      formatter.add("Truncated tar archive detected while skipping data");
      return true;
    case ErrorKind.TruncatedInput:
      formatter.add(`Truncated input file (needed ${self.needed} bytes, only ${self.available} available)`);
      return true;
    case ErrorKind.TruncatedSparse:
      formatter.add("Truncated tar archive detected while reading sparse file data");
      return true;
    case ErrorKind.RedundantHeader:
      formatter.add(`Redundant '${self.value}' header`);
      return true;
    case ErrorKind.InvalidSpecialHeaderSize:
      formatter.add(`Special header has invalid size: ${self.value}`);
      return true;
    case ErrorKind.InvalidPaxHeaderSize:
      formatter.add(`pax extension header has invalid size: ${self.value}`);
      return true;
    case ErrorKind.EmptyPaxHeader:
      formatter.add("Invalid empty pax extended header");
      return true;
    case ErrorKind.EmptyPaxGlobalHeader:
      formatter.add("Invalid empty pax global extended header");
      return true;
    case ErrorKind.MalformedPaxAttribute:
      formatter.add("Malformed pax attribute");
      return true;
    case ErrorKind.PaxSizeOverflow:
      formatter.add("Tar size attribute overflow");
      return true;
    case ErrorKind.NegativeFileSize:
      formatter.add("Tar entry has negative file size");
      return true;
    case ErrorKind.NegativeSize:
      formatter.add("Tar entry has negative size");
      return true;
    case ErrorKind.SizeOverflow:
      formatter.add("Tar entry size overflow");
      return true;
    case ErrorKind.LineTooLong:
      formatter.add("Line too long");
      return true;
    case ErrorKind.MalformedSparseMap:
      formatter.add("Malformed sparse map data");
      return true;
    case ErrorKind.OutOfOrderSparse:
      formatter.add("Encountered out-of-order sparse blocks");
      return true;
    case ErrorKind.SparseMapTooLarge:
      formatter.add("Unreasonably large sparse map");
      return true;
    case ErrorKind.HolesTooLarge:
      formatter.add(
        `The holes of sparse files add up to more than ${self.limit} bytes, the most that is read into memory from an archive of this size`,
      );
      return true;
    case ErrorKind.Ambiguous:
      formatter.add("Ambiguous tar header");
      return true;
    case ErrorKind.OversizedMacMetadata:
      formatter.add("Oversized AppleDouble extension");
      return true;
    case ErrorKind.DirectoryWithContents:
      formatter.add("A directory cannot have contents");
      return true;
    case ErrorKind.TooManyLayers:
      formatter.add("Input requires too many filters for decoding");
      return true;
    case ErrorKind.InnerLayersTooLarge:
      formatter.add(
        `The gzip layers inside the first one decompress to more than ${self.limit} bytes, the most that is read from an archive of this size`,
      );
      return true;
    case ErrorKind.TruncatedGzip:
      formatter.add("truncated gzip input");
      return true;
    case ErrorKind.DataBehindGzip:
      formatter.add("gzip input is followed by other data");
      return true;
    case ErrorKind.GzipDecompressionFailed:
      formatter.add("gzip decompression failed");
      return true;
    case ErrorKind.GzipCompressionFailed:
      formatter.add("GZip compression failed");
      return true;
    case ErrorKind.GzipHeaderMismatch:
      formatter.add("gzip header mismatch: bad CRC16");
      return true;
    case ErrorKind.GzipTrailerMismatch:
      formatter.add("gzip trailer mismatch: bad CRC32 or uncompressed size");
      return true;
    case ErrorKind.Alloc:
      return allocErrorFmt(formatter);
  }
}

export const enum ErrorKind {
  UnrecognizedFormat,
  BadChecksum,
  EndWithinHeaders,
  TruncatedHeader,
  TruncatedData,
  TruncatedMetadata,
  TruncatedPaxName,
  TruncatedMacMetadata,
  TruncatedSkip,
  TruncatedInput,
  TruncatedSparse,
  RedundantHeader,
  InvalidSpecialHeaderSize,
  InvalidPaxHeaderSize,
  EmptyPaxHeader,
  EmptyPaxGlobalHeader,
  MalformedPaxAttribute,
  PaxSizeOverflow,
  NegativeFileSize,
  NegativeSize,
  SizeOverflow,
  LineTooLong,
  MalformedSparseMap,
  OutOfOrderSparse,
  SparseMapTooLarge,
  HolesTooLarge,
  Ambiguous,
  OversizedMacMetadata,
  DirectoryWithContents,
  TooManyLayers,
  InnerLayersTooLarge,
  TruncatedGzip,
  DataBehindGzip,
  GzipDecompressionFailed,
  GzipCompressionFailed,
  GzipHeaderMismatch,
  GzipTrailerMismatch,
  Alloc,
}
export type TarErrorError =
  | { readonly kind: ErrorKind.UnrecognizedFormat }
  | { readonly kind: ErrorKind.BadChecksum }
  | { readonly kind: ErrorKind.EndWithinHeaders }
  | { readonly kind: ErrorKind.TruncatedHeader }
  | { readonly kind: ErrorKind.TruncatedData }
  | { readonly kind: ErrorKind.TruncatedMetadata }
  | { readonly kind: ErrorKind.TruncatedPaxName }
  | { readonly kind: ErrorKind.TruncatedMacMetadata }
  | { readonly kind: ErrorKind.TruncatedSkip }
  | { readonly kind: ErrorKind.TruncatedInput; readonly needed: i64; readonly available: i64 }
  | { readonly kind: ErrorKind.TruncatedSparse }
  | { readonly kind: ErrorKind.RedundantHeader; readonly value: string }
  | { readonly kind: ErrorKind.InvalidSpecialHeaderSize; readonly value: i64 }
  | { readonly kind: ErrorKind.InvalidPaxHeaderSize; readonly value: i64 }
  | { readonly kind: ErrorKind.EmptyPaxHeader }
  | { readonly kind: ErrorKind.EmptyPaxGlobalHeader }
  | { readonly kind: ErrorKind.MalformedPaxAttribute }
  | { readonly kind: ErrorKind.PaxSizeOverflow }
  | { readonly kind: ErrorKind.NegativeFileSize }
  | { readonly kind: ErrorKind.NegativeSize }
  | { readonly kind: ErrorKind.SizeOverflow }
  | { readonly kind: ErrorKind.LineTooLong }
  | { readonly kind: ErrorKind.MalformedSparseMap }
  | { readonly kind: ErrorKind.OutOfOrderSparse }
  | { readonly kind: ErrorKind.SparseMapTooLarge }
  | { readonly kind: ErrorKind.HolesTooLarge; readonly limit: usize }
  | { readonly kind: ErrorKind.Ambiguous }
  | { readonly kind: ErrorKind.OversizedMacMetadata }
  | { readonly kind: ErrorKind.DirectoryWithContents }
  | { readonly kind: ErrorKind.TooManyLayers }
  | { readonly kind: ErrorKind.InnerLayersTooLarge; readonly limit: usize }
  | { readonly kind: ErrorKind.TruncatedGzip }
  | { readonly kind: ErrorKind.DataBehindGzip }
  | { readonly kind: ErrorKind.GzipDecompressionFailed }
  | { readonly kind: ErrorKind.GzipCompressionFailed }
  | { readonly kind: ErrorKind.GzipHeaderMismatch }
  | { readonly kind: ErrorKind.GzipTrailerMismatch }
  | { readonly kind: ErrorKind.Alloc };

export class ThrownTarErrorError implements Value {
  constructor(readonly error: TarErrorError) {}
}
