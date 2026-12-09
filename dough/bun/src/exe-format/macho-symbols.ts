"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { checkedAddU64, checkedAddUsize } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import { writeStruct, writeStruct2, writeStruct4, writeStruct_SegmentCommand64 } from "./index.ts";
import type { DysymtabCommand, LinkeditDataCommand, SymtabCommand } from "./macho-types.ts";
import type { SegmentCommand64 } from "../sys/index.ts";

export const SYMBOL_ENTRY_SIZE: usize = 16;
const INDIRECT_ENTRY_SIZE: usize = 4;
const STRINGS_ALIGNMENT: usize = 8;
export const SIGNATURE_ALIGNMENT: usize = 16;

export const SEGMENT_ALIGNMENT: u64 = 0x4000n; // 16n * 0x400n

export class SymbolCommands implements Value {
  constructor(
    readonly symtab: [usize, Pinned<SymtabCommand>],
    readonly dysymtab: [usize, Pinned<DysymtabCommand>],
    readonly signature: [usize, LinkeditDataCommand] | null,
    readonly linkedit: [usize, Pinned<SegmentCommand64>],
    public bunOrdinal: u8,
    readonly bunAddress: u64,
  ) {}
}

export class LinkeditLayout implements Value {
  constructor(
    readonly symbolsAt: usize,
    readonly indirectAt: usize,
    readonly indirectEnd: usize,
    readonly stringsAt: usize,
    readonly stringsEnd: usize,
    readonly afterStrings: usize,
  ) {}
}

export function writeCommand(data: Bytes, at: usize, command: Pinned<DysymtabCommand>): void {
  "use inline";
  writeStruct2(data.subarray(at, at + 80), command);
}

export function writeCommand_LinkeditDataCommand(data: Bytes, at: usize, command: LinkeditDataCommand): void {
  "use inline";
  writeStruct4(data.subarray(at, at + 16), command);
}

export function writeCommand_SegmentCommand64(data: Bytes, at: usize, command: Pinned<SegmentCommand64>): void {
  "use inline";
  writeStruct_SegmentCommand64(data.subarray(at, at + 72), command);
}

export function writeCommand_SymtabCommand(data: Bytes, at: usize, command: Pinned<SymtabCommand>): void {
  "use inline";
  writeStruct(data.subarray(at, at + 24), command);
}

export function findLdLayout(commands: Pinned<SymbolCommands>, length: usize): LinkeditLayout | null {
  const symtab = pinned(commands.symtab[1].copy());
  const dysymtab = pinned(commands.dysymtab[1].copy());
  const linkedit = pinned(commands.linkedit[1].copy());
  const signature = commands.signature;
  const { symoff: symbolsAt, stroff: stringsAt } = symtab;
  const stringsEnd = checkedAddUsize(stringsAt, symtab.strsize);
  if (stringsEnd === null) return null;
  const indirectAt = dysymtab.nindirectsyms === 0 ? stringsAt : dysymtab.indirectsymoff;
  const indirectEnd = checkedAddUsize(indirectAt, INDIRECT_ENTRY_SIZE * dysymtab.nindirectsyms);
  if (indirectEnd === null) return null;
  const afterStrings = signature !== null ? signature[1].dataoff : length;
  let holds: boolean =
    dysymtab.ilocalsym === 0 &&
    dysymtab.iextdefsym === dysymtab.nlocalsym &&
    u64(dysymtab.iundefsym) === u64(dysymtab.iextdefsym) + u64(dysymtab.nextdefsym) &&
    u64(symtab.nsyms) === u64(dysymtab.iundefsym) + u64(dysymtab.nundefsym) &&
    dysymtab.nextrel === 0 &&
    dysymtab.nlocrel === 0 &&
    dysymtab.ntoc === 0 &&
    dysymtab.nmodtab === 0 &&
    dysymtab.nextrefsyms === 0;
  if (holds) {
    const x = checkedAddUsize(symbolsAt, SYMBOL_ENTRY_SIZE * symtab.nsyms);
    if (x === null) return null;
    holds = x === indirectAt;
  }
  const holds2 =
    holds &&
    indirectEnd <= stringsAt &&
    stringsAt - indirectEnd < STRINGS_ALIGNMENT &&
    stringsEnd <= afterStrings &&
    afterStrings - stringsEnd < SIGNATURE_ALIGNMENT &&
    afterStrings <= length &&
    (signature === null || u64(signature[1].dataoff) + u64(signature[1].datasize) === u64(length));
  let matchesLdLayout = holds2;
  if (matchesLdLayout) {
    const checkedAddU642 = checkedAddU64(linkedit.fileoff, linkedit.filesize);
    if (checkedAddU642 === null) return null;
    matchesLdLayout = checkedAddU642 === u64(length);
  }
  if (!matchesLdLayout) return null;
  return new LinkeditLayout(symbolsAt, indirectAt, indirectEnd, stringsAt, stringsEnd, afterStrings);
}
