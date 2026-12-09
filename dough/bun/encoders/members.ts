// Made by tools/from-rust/bun.sh.
import { unreachable } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Alphabet, ChecksumKind, DistanceParams } from "./records.ts";
import type { Checksum } from "./records.ts";
import { OneShotOutputOutputKind, ParserPrices } from "./records-2.ts";
import type { OneShotOutputOutput } from "./records-2.ts";

export function equalsAlphabet(cpu: D, x: Alphabet, y: Alphabet): boolean {
  return x.size === y.size && x.symbolBits === y.symbolBits;
}

export function equalsDistanceParams(cpu: D, x: DistanceParams, y: DistanceParams): boolean {
  return (
    x.postfixBits === y.postfixBits &&
    x.directCodes === y.directCodes &&
    equalsAlphabet(cpu, x.alphabet, y.alphabet) &&
    x.maxDistance === y.maxDistance
  );
}

export function equalsParserPrices(cpu: D, x: ParserPrices, y: ParserPrices): boolean {
  return x.ofLiteral === y.ofLiteral && x.ofMatch === y.ofMatch;
}

export function getCrcOfChecksum(cpu: D, x: Checksum): u32 {
  switch (x.kind) {
    case ChecksumKind.Crc32:
      return x.crc;
    default:
      unreachable();
  }
}

export function getLenOfChecksum(cpu: D, x: Checksum): u32 {
  switch (x.kind) {
    case ChecksumKind.Crc32:
      return x.len;
    default:
      unreachable();
  }
}

export function getLimitOfOneShotOutputOutput(cpu: D, x: OneShotOutputOutput): usize {
  switch (x.kind) {
    case OneShotOutputOutputKind.Vec:
      return x.limit;
    default:
      unreachable();
  }
}

export function getValueOfChecksum(cpu: D, x: Checksum): u32 {
  switch (x.kind) {
    case ChecksumKind.Adler32:
      return x.value;
    default:
      unreachable();
  }
}

export function getValueOfOneShotOutputOutput(cpu: D, x: OneShotOutputOutput): Bytes {
  switch (x.kind) {
    case OneShotOutputOutputKind.Slice:
      return x.value;
    default:
      unreachable();
  }
}

export function withCrcOfChecksum(cpu: D, x: Checksum, value: u32): Checksum {
  switch (x.kind) {
    case ChecksumKind.Crc32:
      return { kind: ChecksumKind.Crc32, crc: value, len: x.len };
    default:
      unreachable();
  }
}

export function withLenOfChecksum(cpu: D, x: Checksum, value: u32): Checksum {
  switch (x.kind) {
    case ChecksumKind.Crc32:
      return { kind: ChecksumKind.Crc32, crc: x.crc, len: value };
    default:
      unreachable();
  }
}

export function withValueOfChecksum(cpu: D, x: Checksum, value: u32): Checksum {
  switch (x.kind) {
    case ChecksumKind.Adler32:
      return { kind: ChecksumKind.Adler32, value: value };
    default:
      unreachable();
  }
}
