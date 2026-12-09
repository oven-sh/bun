// usage: without-symbols.ts executable copy
import { readFileSync, writeFileSync } from "node:fs";

/** The names and their letters come right before the names of sections and their table, which are last. */
export function withoutSymbols(file: Buffer): Buffer {
  const number = (at: number): number => Number(file.readBigUInt64LE(at)), table = number(40);
  const sections = Array.from({ length: file.readUInt16LE(60) }, (_, i) => table + i * 64);
  const symbols = sections.find(at => file.readUInt32LE(at + 4) === 2);
  if (symbols === undefined) return file;
  const letters = sections[file.readUInt32LE(symbols + 40)], from = number(symbols + 24), to = number(letters + 24) + number(letters + 32), by = (to - from) & -8;
  if (from + number(symbols + 32) !== number(letters + 24)) throw new Error("The symbols are not where they are expected");
  for (const at of sections) if (number(at + 24) >= to) file.writeBigUInt64LE(BigInt(number(at + 24) - by), at + 24);
  for (const at of [symbols, letters]) file.fill(0, at, at + 64);
  file.writeBigUInt64LE(BigInt(table - by), 40);
  return Buffer.concat([file.subarray(0, from), file.subarray(from + by)]);
}

if (import.meta.main) writeFileSync(process.argv[3], withoutSymbols(readFileSync(process.argv[2])), { mode: 0o755 });
