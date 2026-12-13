// The `@begin name … @end` tables of a C++ file, as the structs of JavaScriptCore's runtime/Lookup.h.
// A row is `key value Attribute|Attribute`; that of a function goes on with `length [intrinsic]`.
import { readFileSync } from "node:fs";
import { assert, BuildError } from "../../scripts/build/error.ts";
import { fail, readOptions, writeOutputs } from "./generator.ts";

const [secret0, secret1, secret2] = [0x2d358dccaa6c78a5n, 0x8bb84b93962eacc9n, 0x4b33a62ed433d4a3n];

function mix(a: bigint, b: bigint): bigint {
  const product = a * b;
  return BigInt.asUintN(64, product) ^ (product >> 64n);
}

/** `Bun.hash.rapidhash`, which node does not have. */
function rapidhash(bytes: Buffer): bigint {
  const { length } = bytes;
  const u8 = (at: number) => BigInt(bytes.readUInt8(at));
  const u32 = (at: number) => BigInt(bytes.readUInt32LE(at));
  const u64 = (at: number) => bytes.readBigUInt64LE(at);

  let state = mix(secret0, secret1) ^ BigInt(length);
  let a = 0n;
  let b = 0n;
  if (length > 16) {
    let at = 0;
    if (length > 48) {
      let [x, y, z] = [state, state, state];
      for (; length - at >= 48; at += 48) {
        x = mix(u64(at) ^ secret0, u64(at + 8) ^ x);
        y = mix(u64(at + 16) ^ secret1, u64(at + 24) ^ y);
        z = mix(u64(at + 32) ^ secret2, u64(at + 40) ^ z);
      }
      state = x ^ y ^ z;
    }
    if (length - at > 16) state = mix(u64(at) ^ secret2, u64(at + 8) ^ state ^ secret1);
    if (length - at > 32) state = mix(u64(at + 16) ^ secret2, u64(at + 24) ^ state);
    a = u64(length - 16);
    b = u64(length - 8);
  } else if (length >= 4) {
    const step = (length & 24) >> (length >> 3);
    a = (u32(0) << 32n) | u32(length - 4);
    b = (u32(step) << 32n) | u32(length - 4 - step);
  } else if (length > 0) {
    a = (u8(0) << 56n) | (u8(length >> 1) << 32n) | u8(length - 1);
  }
  const product = (a ^ secret1) * (b ^ state);
  return mix(BigInt.asUintN(64, product) ^ secret0 ^ BigInt(length), (product >> 64n) ^ secret1);
}

/** The hash that the engine has for the same string (wtf/text/RapidHash.h), where 0 is no hash. */
export function hashOf(key: string): number {
  return Number(BigInt.asUintN(24, rapidhash(Buffer.from(key)))) || 0x800000;
}

interface Row {
  key: string;
  attributes: string;
  intrinsic: string;
  /** The arguments of a constructor of `HashTableValue::ValueStorage`. */
  storage: string[];
}

function readRow(table: string, line: string): Row {
  const unreadable = `${table}: cannot read \`${line}\``;
  const [, key, value, list, length, intrinsic = "NoIntrinsic"] =
    /^([\w$][\w$./-]*)\s+(\S+)\s+(\w+(?:\|\w+)*)(?:\s+(0|[1-9]\d*)(?:\s+(\w+))?)?$/.exec(line) ?? [];
  assert(key && value && list, unreadable);

  const names = list.split("|");
  const has = (name: string) => names.includes(name);
  const isBuiltin = value === "JSBuiltin";
  assert(
    !["Accessor", "DOMJITAttribute", "DOMJITFunction"].some(has) && (isBuiltin || !has("Builtin")),
    `${table}: the engine takes ${key} for a kind of value that is not generated`,
  );
  const attributes = `static_cast<unsigned>(${names.map(name => `PropertyAttribute::${name}`).join("|")})`;
  const row = (...storage: string[]): Row => ({ key, attributes, intrinsic, storage });
  const offset = () => {
    const [, owner, member] = /^(.+)::(\w+)$/.exec(value) ?? [];
    assert(owner && member, `${table}: ${value} is not Class::member`);
    return `OBJECT_OFFSETOF(${owner}, ${member})`;
  };

  if (isBuiltin || has("Function")) {
    assert(length, `${table}: the function ${key} has no length`);
    if (!isBuiltin) return row("NativeFunctionType", value.replace(/^&?/, "&"), length);
    const generator = `${table.replace(/Table$/, "")}${key.charAt(0).toUpperCase()}${key.slice(1)}CodeGenerator`;
    return {
      ...row("BuiltinGeneratorType", generator, length),
      attributes: `((${attributes}) & ~PropertyAttribute::Function) | PropertyAttribute::Builtin`,
    };
  }
  assert(!length, unreadable);
  if (has("ConstantInteger")) return row("ConstantType", value);
  if (has("CellProperty")) return row("LazyCellPropertyType", offset());
  if (has("ClassStructure")) return row("LazyClassStructureType", offset());
  if (has("PropertyCallback")) return row("LazyPropertyType", value);
  if (has("ReadOnly")) return row("GetterSetterType", value, "0");
  // thing -> setThing, jsThing -> setJSThing
  const setter = value.replace(/\b(js(?=[A-Z])|\w)(?=\w*$)/, start => `set${start.toUpperCase()}`);
  assert(setter !== value, `${table}: ${value} gives no name for a setter`);
  return row("GetterSetterType", value, setter);
}

function readRows(table: string, lines: string[], os: string): Row[] {
  const rows = new Map<string, Row>();
  let open: "#if" | "#else" | undefined;
  let holds = true;
  for (const line of lines) {
    const condition = /^#if\s+(!?)OS\((WINDOWS|DARWIN|LINUX)\)$/.exec(line);
    if (condition && !open) {
      open = "#if";
      holds = condition[1] ? condition[2] !== os : condition[2] === os;
    } else if (line === "#else" && open === "#if") {
      open = "#else";
      holds = !holds;
    } else if (line === "#endif" && open) {
      open = undefined;
      holds = true;
    } else if (line) {
      const row = readRow(table, line);
      if (!holds) continue;
      assert(!rows.has(row.key), `${table}: ${row.key} is there twice`);
      rows.set(row.key, row);
    }
  }
  assert(!open, `${table}: #if without #endif`);
  return [...rows.values()];
}

/** The `index` and the `indexMask` of a `HashTable`. */
export function indexOfTable(keys: readonly string[]) {
  let buckets = 1;
  while (buckets < keys.length * 2) buckets *= 2;
  const index = Array.from({ length: buckets }, () => ({ value: -1, next: -1 }));
  keys.forEach((key, value) => {
    let entry = index[hashOf(key) & (buckets - 1)]!;
    while (entry.next !== -1) entry = index[entry.next]!;
    if (entry.value === -1) entry.value = value;
    else entry.next = index.push({ value, next: -1 }) - 1;
  });
  return { index, mask: buckets - 1 };
}

function printTable(table: string, rows: Row[]): string {
  const { index, mask } = indexOfTable(rows.map(row => row.key));
  // `seenPropertyAttributes` is a mask in the engine. `true` is 1 there, which is the bit of no attribute.
  const seen = rows.some(row => row.storage[0] === "GetterSetterType");
  return [
    `static constinit const struct CompactHashIndex ${table}Index[${index.length}] = {`,
    ...index.map(({ value, next }) => `    { ${value}, ${next} },`),
    "};",
    "",
    `static constinit const struct HashTableValue ${table}Values[${rows.length}] = {`,
    ...rows.map(
      ({ key, attributes, intrinsic, storage }) =>
        `   { "${key}"_s, ${attributes}, ${intrinsic}, { HashTableValue::${storage.join(", ")} } },`,
    ),
    "};",
    "",
    `static constinit const struct HashTable ${table} =`,
    `    { ${rows.length}, ${mask}, ${seen}, nullptr, ${table}Values, ${table}Index };`,
    "",
  ].join("\n");
}

const osOfPlatform = new Map([
  ["win32", "WINDOWS"],
  ["darwin", "DARWIN"],
  ["linux", "LINUX"],
  ["android", "LINUX"],
  ["freebsd", "FREEBSD"],
]);

export function createHashTables(source: string, platform: string): string {
  const os = osOfPlatform.get(platform);
  assert(os, `${platform} is not one of ${[...osOfPlatform.keys()].join(", ")}`);
  const shape = "a table is `@begin name`, rows and `@end`, each on a line of its own";
  const [, ...tables] = source.split(/^[ \t]*@begin\b/m);
  assert(tables.length > 0, shape);
  const printed = tables.map(text => {
    const [table, ...lines] = text.split("\n").map(line => line.trim());
    const end = lines.indexOf("@end");
    assert(table && /^\w+$/.test(table) && end !== -1, shape);
    return printTable(table, readRows(table, lines.slice(0, end), os));
  });
  return `#pragma once\n// File generated via \`create-hash-table.ts\`\n${printed.join("\n")}`;
}

if (import.meta.main) {
  const { input, output, platform } = readOptions({ input: "path", output: "path", platform: "text" });
  let header: string;
  try {
    header = createHashTables(readFileSync(input, "utf8"), platform);
  } catch (error) {
    if (!(error instanceof BuildError)) throw error;
    fail(new BuildError(error.message, { file: input }));
  }
  writeOutputs(new Map([[output, header]]));
}
