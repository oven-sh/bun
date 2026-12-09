// usage: icu-data.ts executable [library]   puts the data of ICU that bun/icu needs behind the table of sections: see bun/rust/icu.ts
import { appendFileSync, closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";

const [executable, library = "/usr/lib/x86_64-linux-gnu/libicudata.so.74"] = process.argv.slice(2);
const NEEDLESS = /\.(cnv|spp|cfu)$|\/(translit\/|brkitr\/(line|char|title)\w*\.brk$|(cnvalias|unames)\.icu$|(uts46|nfkc_\w+)\.nrm$)/;

/** These are packed. English is not. */
const OF_ONE_LOCALE = /\/(?!en\.|en_US\.|res_)[a-z]{2,3}(_\w+)?\.res$/;

/** Nobody asks for the rules that tables of collation have been made from. */
function withoutRules(file: Buffer): Buffer {
  const header = file.readUInt16LE(0), all = Buffer.from(file.subarray(header));
  const units = 4 * all.readUInt32LE(8), rest = 4 * all.readUInt32LE(28);
  const kept: { at: number; isWord: boolean; type: number; offset: number }[] = [], cuts = new Map<number, number>();
  const isAmongUnits = (type: number) => type === 5 || type === 6 || type === 9;
  function visit(at: number, isWord: boolean, key: string): void {
    const word = isWord ? all.readUInt32LE(at) : 0x60000000 + all.readUInt16LE(at), type = word >>> 28, offset = word & 0xfffffff;
    const start = isAmongUnits(type) ? units + 2 * offset : 4 * offset, unit = (i: number) => all.readUInt16LE(start + 2 * i);
    if (type === 6 && (key === "Sequence" || key === "UCARules") && unit(0) >> 10 === 0x37) {
      cuts.set(offset, unit(0) < 0xdfef ? 2 + (unit(0) & 1023) : unit(0) < 0xdfff ? 3 + (unit(0) - 0xdfef) * 65536 + unit(1) : 4 + unit(1) * 65536 + unit(2));
      return void all.fill(0, at, at + (isWord ? 4 : 2));
    }
    if (type === 7 || offset === 0) return;
    kept.push({ at, isWord, type, offset });
    if (![2, 5, 8, 9].includes(type)) return;
    const hasKeys = type < 8, size = isAmongUnits(type) ? 2 : 4, values = (start + 2 + (hasKeys ? 2 * unit(0) : 0) + size - 1) & -size;
    for (let i = 0; i < unit(0); i++) visit(values + i * size, size === 4, hasKeys ? all.toString("latin1", unit(1 + i), all.indexOf(0, unit(1 + i))) : "");
  }
  visit(0, true, "");
  for (const { type, offset } of kept) for (const [at, size] of cuts) if (type === 6 && offset > at && offset < at + size) cuts.set(at, offset - at);
  const cutBefore = (offset: number) => [...cuts].reduce((sum, [at, size]) => (at < offset ? sum + size : sum), 0), words = (cutBefore(Infinity) >> 3) * 4;
  for (const { at, isWord, type, offset } of kept) {
    const moved = offset - (isAmongUnits(type) ? cutBefore(offset) : words);
    if (isWord) all.writeUInt32LE(type * 0x10000000 + moved, at);
    else all.writeUInt16LE(moved, at);
  }
  for (const at of [12, 16, 28]) all.writeUInt32LE(all.readUInt32LE(at) - words, at);
  const pieces = [file.subarray(0, header)];
  let next = 0;
  for (const [at, size] of [...cuts].sort(([a], [b]) => a - b)) pieces.push(all.subarray(next, units + 2 * at)), (next = units + 2 * (at + size));
  return Buffer.concat([...pieces, all.subarray(next, rest), Buffer.alloc(2 * cutBefore(Infinity) - 4 * words), all.subarray(rest)]);
}

const from = readFileSync(library);
const start = from.indexOf("CmnD", 0, "latin1") - 12, contents = start + from.readUInt16LE(start), count = from.readUInt32LE(contents);
const place = (i: number, of: number) => contents + from.readUInt32LE(contents + 4 + 8 * i + 4 * of);
const nameOf = (i: number) => from.toString("latin1", place(i, 0), from.indexOf(0, place(i, 0)));
const endOfBundle = (at: number) => (root => root + 4 * from.readUInt32LE(root + 16))(at + from.readUInt16LE(at));
const endOf = (i: number) => (i + 1 < count ? place(i + 1, 1) : endOfBundle(place(i, 1)));
const all = Array.from({ length: count }, (_, i) => ({ name: nameOf(i), bytes: from.subarray(place(i, 1), endOf(i)) }));
async function prepared(name: string, given: Buffer): Promise<Buffer> {
  const bytes = /\/coll\/.*\.res$/.test(name) ? withoutRules(given) : given;
  return OF_ONE_LOCALE.test(name) && bytes.length > 1024 ? await Bun.zstdCompress(bytes, { level: 19 }) : bytes;
}

const needed = [...all.filter(item => !NEEDLESS.test(item.name)), { name: "/~", bytes: Buffer.alloc(0) }];
const items = await Promise.all(needed.map(async ({ name, bytes }) => ({ name: name.slice(name.indexOf("/")), bytes: await prepared(name, bytes) })));

const names = Buffer.from(items.map(item => item.name + "\0").join(""), "latin1"), table = Buffer.alloc(4 + 8 * items.length);
const padding = Buffer.alloc(-(table.length + names.length) & 15);
let [name, data] = [table.length, table.length + names.length + padding.length];
table.writeUInt32LE(items.length, 0);
items.forEach((item, i) => {
  table.writeUInt32LE(name, 4 + 8 * i);
  table.writeUInt32LE(data, 8 + 8 * i);
  [name, data] = [name + item.name.length + 1, data + item.bytes.length];
});

const header = Buffer.alloc(64), fd = openSync(executable, "r"), size = statSync(executable).size;
readSync(fd, header, 0, 64, 0);
closeSync(fd);
if (Number(header.readBigUInt64LE(40)) + header.readUInt16LE(58) * header.readUInt16LE(60) !== size) throw new Error("There is something in the way");
appendFileSync(executable, Buffer.concat([from.subarray(start, contents), table, names, padding, ...items.map(item => item.bytes)]));
