// Copyright (C) 2011 Apple Inc. All rights reserved.
// Copyright (C) 2026 Anthropic PBC.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.

import { readFileSync } from "node:fs";
import { ConstExpr, Immediate, Sizeof, StructOffset, type ExtractedConstant } from "./ast.ts";

export const OFFSET_HEADER_MAGIC_NUMBERS = [0x2e43fd66, 0x4379bfba];
export const OFFSET_MAGIC_NUMBERS = [0x5c577ac7, 0x0ff5e755];

export function cppMagicNumbers(numbers: readonly number[]): string {
  return numbers.map(number => `unsigned(${number}),\n`).join("");
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** In the order in which LLIntOffsetsExtractor holds their values. */
export function sortConstants(constants: ReadonlySet<ExtractedConstant>): {
  offsets: StructOffset[];
  sizes: Sizeof[];
  consts: ConstExpr[];
} {
  const all = [...constants];
  return {
    offsets: all.filter(node => node instanceof StructOffset).sort((a, b) => compare(a.struct, b.struct) || compare(a.field, b.field)),
    sizes: all.filter(node => node instanceof Sizeof).sort((a, b) => compare(a.name, b.name)),
    consts: all.filter(node => node instanceof ConstExpr).sort((a, b) => compare(a.name, b.name)),
  };
}

type Endianness = "little" | "big";

function readInt(endianness: Endianness, bytes: Buffer): bigint {
  return endianness === "little" ? bytes.readBigInt64LE() : bytes.readBigInt64BE();
}

/** What lies between each occurrence of the magic numbers and the next. */
function slicesAfterMagic(bytes: Buffer, endianness: Endianness, numbers: readonly number[]): Buffer[] {
  const magic = Buffer.alloc(numbers.length * 8);
  numbers.forEach((number, index) => magic.writeBigInt64LE(BigInt(number), index * 8));
  if (endianness === "big") magic.swap64();

  const slices: Buffer[] = [];
  for (let found = bytes.indexOf(magic); found >= 0;) {
    const start = found + magic.length;
    found = bytes.indexOf(magic, start);
    slices.push(bytes.subarray(start, found < 0 ? bytes.length : found));
  }
  return slices;
}

/** A universal binary has more than one. */
function readTables(file: string, variant: string): { endianness: Endianness; table: Buffer }[] {
  const fileName = variant === "normal" ? file : `${file}_${variant}`;
  const bytes = readFileSync(fileName);
  const tables = (["little", "big"] as const).flatMap(endianness =>
    slicesAfterMagic(bytes, endianness, OFFSET_HEADER_MAGIC_NUMBERS).map(table => ({ endianness, table })),
  );
  if (!tables.length) throw new Error(`No magic values found in ${fileName}`);
  return tables;
}

/** The configurations that LLIntOffsetsExtractor and its variants were compiled for, with the values of their constants. */
export function offsetsAndConfigurationIndexForVariants(file: string, variants: readonly string[]): { index: number; offsets: bigint[] }[] {
  return variants.flatMap(variant => {
    const configurations = new Map<number, bigint[]>();
    for (const { endianness, table } of readTables(file, variant)) {
      const [index, ...offsets] = slicesAfterMagic(table, endianness, OFFSET_MAGIC_NUMBERS).map(bytes => readInt(endianness, bytes));
      if (index === undefined) throw new Error(`No offsets found in ${file}`);
      configurations.set(Number(index), offsets);
    }
    return [...configurations].map(([index, offsets]) => ({ index, offsets }));
  });
}

/** The configurations that LLIntSettingsExtractor and its variants were compiled for. */
export function configurationIndicesForVariants(file: string, variants: readonly string[]): number[] {
  const tables = variants.flatMap(variant => readTables(file, variant));
  return [...new Set(tables.map(({ endianness, table }) => Number(readInt(endianness, table))))];
}

export function buildOffsetsMap(constants: ReadonlySet<ExtractedConstant>, values: readonly bigint[]): Map<ExtractedConstant, Immediate> {
  if (constants.size !== values.length)
    throw new Error(`Expected ${constants.size} constants but got ${values.length}: the extractor is out of date`);
  const { offsets, sizes, consts } = sortConstants(constants);
  return new Map([...offsets, ...sizes, ...consts].map((node, index) => [node, new Immediate(node.codeOrigin, values[index])]));
}
