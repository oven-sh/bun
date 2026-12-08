// The `@begin name … @end` blocks of a source file, as JavaScriptCore's static hash tables (runtime/Lookup.h).
//
// Ported from Source/JavaScriptCore/create_hash_table:
//
// (c) 2000-2002 by Harri Porten <porten@kde.org> and
//                  David Faure <faure@kde.org>
// Modified (c) 2004 by Nikolas Zimmermann <wildfox@kde.org>
// Copyright (C) 2007-2023 Apple Inc. All rights reserved.
//
// This library is free software; you can redistribute it and/or
// modify it under the terms of the GNU Lesser General Public
// License as published by the Free Software Foundation; either
// version 2 of the License, or (at your option) any later version.
//
// This library is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
// Lesser General Public License for more details.
//
// You should have received a copy of the GNU Lesser General Public
// License along with this library; if not, write to the Free Software
// Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301  USA

import { readFileSync } from "node:fs";
import { BuildError } from "../../scripts/build/error.ts";
import { fail, readOptions, writeOutputs } from "./generator.ts";

const secret = [3257665815644502181n, 10067880064238660809n, 5418857496715711651n] as const;

function multiply(a: bigint, b: bigint): [low: bigint, high: bigint] {
  const product = a * b;
  return [BigInt.asUintN(64, product), product >> 64n];
}

function mix(a: bigint, b: bigint): bigint {
  const [low, high] = multiply(a, b);
  return low ^ high;
}

/** What `StringImpl::hash()` answers: wtf/text/RapidHash.h. */
export function hashOf(key: string): number {
  const bytes = Buffer.from(key, "latin1");
  const length = bytes.length;
  const read64 = (at: number) => bytes.readBigUInt64LE(at);
  const read32 = (at: number) => BigInt(bytes.readUInt32LE(at));
  let seed = mix(secret[0], secret[1]) ^ BigInt(length);
  let a = 0n;
  let b = 0n;
  if (length > 16) {
    let left = length;
    let at = 0;
    if (left > 48) {
      let [second, third] = [seed, seed];
      for (; left >= 48; at += 48, left -= 48) {
        seed = mix(read64(at) ^ secret[0], read64(at + 8) ^ seed);
        second = mix(read64(at + 16) ^ secret[1], read64(at + 24) ^ second);
        third = mix(read64(at + 32) ^ secret[2], read64(at + 40) ^ third);
      }
      seed ^= second ^ third;
    }
    if (left > 16) seed = mix(read64(at) ^ secret[2], read64(at + 8) ^ seed ^ secret[1]);
    if (left > 32) seed = mix(read64(at + 16) ^ secret[2], read64(at + 24) ^ seed);
    a = read64(length - 16);
    b = read64(length - 8);
  } else if (length >= 4) {
    const delta = length >= 8 ? 4 : 0;
    a = (read32(0) << 32n) | read32(length - 4);
    b = (read32(delta) << 32n) | read32(length - 4 - delta);
  } else if (length > 0) {
    a = (BigInt(bytes[0]) << 56n) | (BigInt(bytes[length >> 1]) << 32n) | BigInt(bytes[length - 1]);
  }
  [a, b] = multiply(a ^ secret[1], b ^ seed);
  // The top 8 bits of 32 are StringImpl's flags, and 0 means that it has not been computed.
  return Number(BigInt.asUintN(24, mix(a ^ secret[0] ^ BigInt(length), b ^ secret[1]))) || 0x800000;
}

interface Row {
  key: string;
  value: string;
  attributes: string;
  length: string | undefined;
  intrinsic: string | undefined;
}

const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1);
/** For `seenPropertyAttributes`. The engine's script writes this too, though `true` is the bit of no attribute. */
const isAccessor = ({ attributes }: Row) =>
  !/Function|CellProperty|ClassStructure|PropertyCallback|ConstantInteger/.test(attributes);

function offsetOf(member: string): string {
  const [, owner, name] = /^(\w+)::(.*)$/.exec(member) ?? [];
  if (!owner) throw new Error(`${member} is not Class::member`);
  return `OBJECT_OFFSETOF(${owner}, ${name})`;
}

function entryOf(table: string, row: Row): string {
  const { key, value, attributes, length } = row;
  let flags = `static_cast<unsigned>(${attributes.replace(/^|(?<=\|)/g, "PropertyAttribute::")})`;
  let intrinsic = "NoIntrinsic";
  let content: string;
  if (attributes.includes("Function")) {
    if (length === undefined) throw new Error(`${table}: the function ${key} has no length`);
    intrinsic = row.intrinsic ?? intrinsic;
    if (value === "JSBuiltin") {
      flags = `((${flags}) & ~PropertyAttribute::Function) | PropertyAttribute::Builtin`;
      content = `BuiltinGeneratorType, ${table.replace(/Table$/, "")}${capitalized(key)}CodeGenerator, ${length}`;
    } else {
      content = `NativeFunctionType, ${value.startsWith("&") ? "" : "&"}${value}, ${length}`;
    }
  } else if (attributes.includes("CellProperty")) content = `LazyCellPropertyType, ${offsetOf(value)}`;
  else if (attributes.includes("ClassStructure")) content = `LazyClassStructureType, ${offsetOf(value)}`;
  else if (attributes.includes("PropertyCallback")) content = `LazyPropertyType, ${value}`;
  else if (attributes.includes("ConstantInteger")) content = `ConstantType, ${value}`;
  else {
    const setter = `set${value.includes("js") ? value.replace("js", "JS") : capitalized(value)}`;
    content = `GetterSetterType, ${value}, ${attributes.includes("ReadOnly") ? "0" : setter}`;
  }
  return `   { "${key}"_s, ${flags}, ${intrinsic}, { HashTableValue::${content} } },\n`;
}

function tableOf(name: string, rows: Row[]): string {
  let buckets = 1;
  while (buckets < 2 * rows.length) buckets *= 2;
  // A key whose bucket is taken goes behind the buckets, at the end of the chain.
  const index = Array.from({ length: buckets }, () => ({ row: -1, next: -1 }));
  rows.forEach(({ key }, row) => {
    let slot = index[hashOf(key) % buckets];
    if (slot.row !== -1) {
      while (slot.next !== -1) slot = index[slot.next];
      slot.next = index.length;
      index.push((slot = { row, next: -1 }));
    }
    slot.row = row;
  });
  return (
    `static constinit const struct CompactHashIndex ${name}Index[${index.length}] = {\n` +
    index.map(({ row, next }) => `    { ${row}, ${next} },\n`).join("") +
    `};\n\nstatic constinit const struct HashTableValue ${name}Values[${rows.length}] = {\n` +
    rows.map(row => entryOf(name, row)).join("") +
    `};\n\nstatic constinit const struct HashTable ${name} =\n` +
    `    { ${rows.length}, ${buckets - 1}, ${rows.some(isAccessor)}, nullptr, ${name}Values, ${name}Index };`
  );
}

/** As the engine's reader of these tables has them (aot/builtins/generator/collect-static-tables.ts). */
const platformsOf = { WINDOWS: ["win32"], DARWIN: ["darwin"], LINUX: ["linux", "android"] };

function rowsOf(table: string, body: string, platform: string): Row[] {
  const rows: Row[] = [];
  let holds: boolean | undefined;
  let isElse = false;
  for (const line of body.split("\n").map(line => line.trim())) {
    const condition = /^#if\s+(!?)OS\((WINDOWS|DARWIN|LINUX)\)$/.exec(line);
    const columns = /^([\w$][\w$./:-]*)\s+(\S+)\s+([A-Z]\w*(?:\|[A-Z]\w*)*)(?:\s+(\d+)(?:\s+(\w+))?)?$/.exec(line);
    if (columns) {
      const [, key, value, attributes, length, intrinsic] = columns;
      if (holds === false) continue;
      if (rows.some(row => row.key === key)) throw new Error(`${table}: ${key} is there twice`);
      rows.push({ key, value, attributes, length, intrinsic });
    } else if (condition && holds === undefined) {
      holds = platformsOf[condition[2] as keyof typeof platformsOf].includes(platform) === (condition[1] === "");
    } else if (line === "#else" && holds !== undefined && !isElse) [holds, isElse] = [!holds, true];
    else if (line === "#endif" && holds !== undefined) [holds, isElse] = [undefined, false];
    else if (line !== "") throw new Error(`${table}: cannot read \`${line}\``);
  }
  if (holds !== undefined) throw new Error(`${table}: #if without #endif`);
  return rows;
}

export function createHashTables(source: string, platform: string): string {
  const tables = Array.from(source.matchAll(/^\s*@begin\s+(\w+)\s*?\n(.*?)^\s*@end\s*?$/gms), ([, name, body]) =>
    tableOf(name, rowsOf(name, body, platform)),
  );
  if (tables.length === 0 || tables.length !== source.split("@begin").length - 1) {
    throw new Error("a table is `@begin name`, rows and `@end`");
  }
  return `#pragma once\n// File generated via \`create-hash-table.ts\`\n${tables.join("\n\n")}\n`;
}

if (import.meta.main) {
  const { input, output, platform } = readOptions({ input: "path", output: "path", platform: "text" });
  try {
    writeOutputs(new Map([[output, createHashTables(readFileSync(input, "utf8"), platform)]]));
  } catch (error) {
    fail(new BuildError((error as Error).message, { file: input }));
  }
}
