// usage: fix-address.ts file   gives a host or an addition the address that nucleus/runtime.c (PLACE) wants it at, so that there can be images
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";

const path = process.argv[2];
const bytes = readFileSync(path);
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
const u16 = (at: number): number => view.getUint16(at, true);
const u32 = (at: number): number => view.getUint32(at, true);
const u64 = (at: number): bigint => view.getBigUint64(at, true);
const small = (at: number): number => Number(u64(at));
const set = (at: number, value: bigint): void => view.setBigUint64(at, value, true);
const rows = (from: number, count: number, size: number): number[] => Array.from({ length: count }, (_, i) => from + i * size);

const [LOAD, DYNAMIC, INTERPRETER, STACK] = [1, 2, 3, 0x6474e551];
const headers = rows(small(32), u16(56), 56);
const loads = headers.filter(h => u32(h) === LOAD);
const isProgram = headers.some(h => u32(h) === INTERPRETER);
if (u16(16) !== 3) throw new Error("It has to be independent of its position");
const by = (((u16(18) === 183 /* arm64 */ ? 0x620n : 0x420n) + (isProgram ? 0n : 1n)) << 36n) - u64(loads[0] + 16);
const move = (at: number): void => set(at, u64(at) + by);

function inFile(address: bigint): number {
  const h = loads.find(h => address >= u64(h + 16) && address < u64(h + 16) + u64(h + 32));
  if (h === undefined) throw new Error("There is nothing in the file for " + address.toString(16));
  return Number(address - u64(h + 16) + u64(h + 8));
}

const dynamic = headers.find(h => u32(h) === DYNAMIC)!;
const entries = new Map(rows(small(dynamic + 8), small(dynamic + 32) / 16, 16).map(at => [small(at), at + 8]));
const [RELA, RELASZ, JMPREL, PLTRELSZ, RELACOUNT, RELR, FLAGS_1] = [7, 8, 23, 2, 0x6ffffff9, 36, 0x6ffffffb];
const [JUMP_SLOT, RELATIVE, IRELATIVE] = u16(18) === 183 /* arm64 */ ? [1026, 1027, 1032] : [7, 8, 37];
if (entries.has(RELR)) throw new Error("Packed relocations are not supported");

function relocations(table: number, size: number): number[] {
  return entries.has(table) ? rows(inFile(u64(entries.get(table)!)), small(entries.get(size)!) / 24, 24) : [];
}

const all = relocations(RELA, RELASZ);
for (const r of [...all, ...relocations(JMPREL, PLTRELSZ)]) {
  const type = u32(r + 8);
  if (type === RELATIVE || type === IRELATIVE) move(r + 16);
  if (type === RELATIVE) set(inFile(u64(r)), u64(r + 16));
  if (type === JUMP_SLOT) move(inFile(u64(r)));
  move(r);
}
if (isProgram) {
  const done = all.findIndex(r => u32(r + 8) !== RELATIVE);
  const symbols = rows(small(40), u16(60), 64).find(s => u32(s + 4) === 11)!, room = small(symbols + 24) + small(symbols + 32), left = (all.length - done) * 24;
  const to = bytes.subarray(room, room + left).some(byte => byte !== 0) ? all[done] : room;
  bytes.copyWithin(to, all[done], all[done] + left).fill(0, all[0], to === room ? all[done] + left : all[done]);
  set(entries.get(RELA)!, u64(entries.get(RELA)!) + BigInt(to - all[0]));
  set(entries.get(RELASZ)!, BigInt((all.length - done) * 24));
  if (entries.has(RELACOUNT)) set(entries.get(RELACOUNT)!, 0n);
  if (entries.has(FLAGS_1)) set(entries.get(FLAGS_1)!, u64(entries.get(FLAGS_1)!) & ~0x08000000n);
  view.setUint16(16, 2, true);
  move(24);
}
for (const s of rows(small(40), u16(60), 64)) {
  const isTable = u32(s + 4) === 2 || u32(s + 4) === 11;
  for (const symbol of isTable ? rows(small(s + 24), small(s + 32) / 24, 24) : []) {
    const section = u16(symbol + 6);
    if (section !== 0 && section < 0xff00 && (bytes[symbol + 4] & 15) !== 6) move(symbol + 8);
  }
  if ((u64(s + 8) & 2n) !== 0n) move(s + 16);
}
for (const tag of [3, 4, 5, 6, RELA, 12, 13, JMPREL, 25, 26, 32, 0x6ffffef5, 0x6ffffff0, 0x6ffffffc, 0x6ffffffe]) if (entries.has(tag)) move(entries.get(tag)!);
for (const h of headers) {
  if (u32(h) === STACK) continue;
  move(h + 16);
  set(h + 24, u64(h + 16));
}

/** Of a symbol that is local, or 0 */
function addressOf(name: string): bigint {
  const sections = rows(small(40), u16(60), 64), table = sections.find(s => u32(s + 4) === 2);
  if (table === undefined) return 0n;
  const names = small(sections[u32(table + 40)] + 24), at = bytes.indexOf("\0" + name + "\0", names) + 1 - names;
  const found = rows(small(table + 24), small(table + 32) / 24, 24).find(symbol => u32(symbol) === at);
  return found === undefined ? 0n : u64(found + 8);
}

// That of the code says where it can be cut off: see "use tool" in LANGUAGE.md.
const code = loads.find(h => u32(h + 4) === 5)!, ends = addressOf("__end_ends");
if (isProgram && ends !== 0n && bytes.subarray(inFile(ends - 1n) + 1, small(code + 8) + small(code + 32)).every(byte => byte === 0)) set(code + 24, addressOf("__end_begins"));

/** If there is a row to spare, and nothing else lies among them */
function textsOfTools(): [bigint, bigint] {
  const [from, to] = [addressOf("texts_of_tools"), addressOf("after_texts_of_tools")];
  if (u64(code + 24) === u64(code + 16) || from === 0n || u32(headers[0]) !== 6 || small(headers[0] + 32) < 56 * (headers.length + 1)) return [0n, 0n];
  const sections = rows(small(40), u16(60), 64), table = sections.find(s => u32(s + 4) === 2)!, names = small(sections[u32(table + 40)] + 24);
  const within = rows(small(table + 24), small(table + 32) / 24, 24).filter(s => u64(s + 8) > from && u64(s + 8) < to).sort((a, b) => Number(u64(a + 8) - u64(b + 8)));
  let next = from + 4n;
  for (const symbol of within) {
    if (u64(symbol + 8) !== next || !/^str\d+\0/.test(bytes.toString("latin1", names + u32(symbol), names + u32(symbol) + 12))) return [0n, 0n];
    next += u64(symbol + 16);
  }
  return bytes.subarray(inFile(next), inFile(to)).some(byte => byte !== 0) ? [0n, 0n] : [from, to];
}
const [textsBegin, textsEnd] = textsOfTools();

/** What `bun build --compile` looks for, and moves by whole pages */
function withSections(): Buffer {
  const data = loads.at(-1)!, [from, end] = [small(data + 8), small(data + 8) + small(data + 32)];
  const mark = bytes.indexOf("--->.bun\0\0\0\0\0\0\0\0", from);
  if (!isProgram || mark < 0 || mark >= end) return bytes;
  const gap = Math.min(-end & (u16(18) === 183 ? 65535 : 4095), small(data + 40) - small(data + 32)), table = rows(small(40), u16(60), 64), names = table[u16(62)];
  const row = (name: number, type: number, address: bigint, offset: number, size: bigint): Buffer =>
    Buffer.from(BigUint64Array.of(BigInt(name) | (BigInt(type) << 32n), 3n, address, BigInt(offset), size, 0n, 8n, 0n).buffer);
  const [known, address] = [bytes.subarray(small(names + 24), small(names + 24) + small(names + 32)), u64(data + 16) - BigInt(from)];
  const more = [row(known.length, 1, address + BigInt(mark + 8), mark + 8, 8n)];
  if (!table.some(s => u32(s + 4) === 8)) more.push(row(known.length + 5, 8, address + BigInt(end + gap), end + gap, u64(data + 40) - u64(data + 32) - BigInt(gap)));
  const text = Buffer.concat([known, Buffer.from(".bun\0.bss\0"), Buffer.alloc(-(bytes.length + gap + known.length + 10) & 7)]), first = small(40);
  for (const s of table) if (u32(s + 4) !== 8 && small(s + 24) >= end) set(s + 24, u64(s + 24) + BigInt(gap));
  set(names + 24, BigInt(bytes.length + gap));
  set(names + 32, BigInt(known.length + 10));
  set(data + 32, u64(data + 32) + BigInt(gap));
  set(40, BigInt(bytes.length + gap + text.length));
  view.setUint16(60, table.length + more.length, true);
  return Buffer.concat([bytes.subarray(0, end), Buffer.alloc(gap), bytes.subarray(end), text, bytes.subarray(first, first + table.length * 64), ...more]);
}

/** So much is mapped around a page that is touched. If addresses and places in the file are not in step, it is twice as much. */
const AROUND = 65536;

/** The pages of the relocations that have been carried out, if their segment ends with them */
function withoutSpent(file: Buffer): Buffer {
  const number = (at: number): number => Number(file.readBigUInt64LE(at));
  const add = (at: number, more: number): void => void file.writeBigUInt64LE(file.readBigUInt64LE(at) + BigInt(more), at);
  const end = number(loads[0] + 8) + number(loads[0] + 32), size = (end - all[0]) & -AROUND, from = end - size;
  if (!isProgram || file.subarray(from, end).some(byte => byte !== 0)) return file;
  for (const at of [40, ...headers.map(h => h + 8), ...rows(number(40), file.readUInt16LE(60), 64).map(s => s + 24)]) if (number(at) >= end) add(at, -size);
  for (const at of [loads[0] + 32, loads[0] + 40]) add(at, -size);
  return Buffer.concat([file.subarray(0, from), file.subarray(end)]);
}

/** A kind of row that the system does not know. Bun would take an empty one for itself. */
const WAITS = 0x6fb00010;

/** What follows them gets a row of its own, which counts once they are cut off. That of the first segment says where they begin. */
function withTextsApart(file: Buffer): Buffer {
  if (textsBegin === textsEnd) return file;
  const first = loads[0], before = textsEnd - u64(first + 16), left = file.readBigUInt64LE(first + 32) - before, from = u64(first + 8) + before;
  file.copyWithin(first + 56, first, headers.at(-1)! + 56);
  for (const [at, value] of [[24, textsBegin], [64, from], [72, textsEnd], [80, textsEnd], [88, left], [96, left]] as const) file.writeBigUInt64LE(value, first + at);
  file.writeUInt32LE(WAITS, first + 56);
  file.writeUInt16LE(headers.length + 1, 56);
  return file;
}

// Nobody looks at physical addresses. The first one tells this file from all others.
set(headers[0] + 24, BigInt(Bun.hash(bytes)) | (1n << 63n));
writeFileSync(path + ".fixed", withTextsApart(withoutSpent(withSections())), { mode: statSync(path).mode });
renameSync(path + ".fixed", path);
