// Says what the buffers and strings of a running program in parts consist of: bun bench/memory/bytes.ts <pid> <bun-profile>
//
// It stops the program for some milliseconds, and prints only counts and sizes.
// "Live" is what the last collection has marked, which is only exact once the program has been idle for a while.

import { readFileSync } from "node:fs";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { PAGE, SYSTEM_PAGE, constant, presence, proc, read, variable, whileStopped } from "./process";

// The first of the large tables is "page_state".
const [HEAP, BINS, PAGES, SIZE_OF_PAGE, PAGE_STATE] = [
  "HEAP",
  "BINS",
  "&state.pages",
  "sizeof(Page)",
  "LARGE_TABLES",
].map(constant);
const [STRING_TAG, I8_TAG, WIDE, VIEW, BUFFER, PARCEL_MARK] = [8, 22, 1, 2, 4, 0xfd9cb51f];
const TYPES = "Int8 Uint8 Clamped Int16 Uint16 Int32 Uint32 Float32 Float64 Buffer ArrayBuffer".split(" ");

const [FIRST_PAGE, TOP_PAGE, MARKS] = ["first_own_page", "page_top", "live_bits"].map(variable);
const word = (at: number) => Number(read(at, 8).readBigUInt64LE());
/** Leaves absent pages absent. */
function readPresent(at: number, present: Uint8Array) {
  const bytes = Buffer.alloc(present.length * SYSTEM_PAGE + 64);
  for (let n = 0, from; (from = n) < present.length; n++) {
    while (present[n]) n++;
    if (n > from) read(at + from * SYSTEM_PAGE, (n - from) * SYSTEM_PAGE).copy(bytes, from * SYSTEM_PAGE);
  }
  return bytes;
}

function snapshot() {
  const [first, top] = [word(FIRST_PAGE) || HEAP / PAGE, word(TOP_PAGE)];
  const [start, end] = [first * PAGE, top * PAGE];
  const present = presence(start, end - start);
  const memories = [...readFileSync(proc("maps"), "utf8").matchAll(/^(\w+)-(\w+) rw-s .*\/dev\/zero/gm)].map(
    ([, from, to]) => {
      const present = presence(parseInt(from, 16), parseInt(to, 16) - parseInt(from, 16));
      return {
        name: from.length > 8 ? "as its code has it" : "as its buffer has it",
        present,
        bytes: readPresent(parseInt(from, 16), present),
      };
    },
  );
  return {
    start,
    end,
    present,
    memories,
    heap: readPresent(start, present),
    pages: read(PAGES + first * SIZE_OF_PAGE, (top - first) * SIZE_OF_PAGE),
    states: read(PAGE_STATE + first, top - first),
    marks: read(word(MARKS) + start / 128, (end - start) / 128),
    status: readFileSync(proc("status"), "utf8"),
  };
}
const { start, end, present, memories, heap, pages, states, marks, status } = whileStopped(snapshot);

const isInside = (at: number) => at >= start && at < end;
const u32 = (at: number) => (isInside(at) ? heap.readUInt32LE(at - start) : read(at, 4).readUInt32LE());
const bytesAt = (at: number, size: number) =>
  isInside(at) ? heap.subarray(at - start, at - start + size) : read(at, size);
const isMarked = (at: number) => !!((marks[(at - start) >>> 7] >> (((at - start) >>> 4) & 7)) & 1);
const packed = (bytes: Uint8Array, level = 1) =>
  zstdCompressSync(bytes, {
    params: {
      [constants.ZSTD_c_compressionLevel]: level,
      ...(level > 1 && { [constants.ZSTD_c_windowLog]: 26, [constants.ZSTD_c_enableLongDistanceMatching]: 1 }),
    },
  }).length;

type Cell = {
  at: number;
  size: number;
  kind: "object" | "storage" | "plain" | "string" | "bytes" | "numbers";
  isLive: boolean;
  types?: Set<string>;
  used?: number;
};
const cells: Cell[] = [];
let [usedPages, freeResident] = [0, 0];
for (let n = 0; n < states.length; n++) {
  const [page, at] = [pages.subarray(n * SIZE_OF_PAGE), start + n * PAGE];
  if (states[n] !== 2) {
    freeResident += (+(present[2 * n] === 2) + +(present[2 * n + 1] === 2)) * SYSTEM_PAGE;
    continue;
  }
  const [bin, flags, size, carved, next] = [
    page[0],
    page[1],
    page.readUInt16LE(2),
    page.readUInt32LE(8),
    page.readUInt32LE(12),
  ];
  usedPages++;
  if (size) {
    const kind = bin < BINS ? "plain" : bin < 2 * BINS ? "object" : bin < 4 * BINS ? "storage" : "numbers";
    const [from, to] = bin === BINS - 1 ? [(size - (next % size)) % size, PAGE] : [0, carved];
    for (let p = at + from; p < at + to; p += size) if (isMarked(p)) cells.push({ at: p, size, kind, isLive: true });
  } else if (carved === at / PAGE)
    cells.push({
      at,
      size: next * PAGE,
      kind: flags & 2 ? "string" : flags & 4 ? "bytes" : flags & 8 ? "numbers" : "storage",
      isLive: isMarked(at),
    });
}
function cellAt(at: number) {
  let [low, high] = [0, cells.length];
  while (high - low > 1) cells[(low + high) >> 1].at <= at ? (low = (low + high) >> 1) : (high = (low + high) >> 1);
  return at >= cells[low].at && at < cells[low].at + cells[low].size ? cells[low] : undefined;
}

class Table {
  rows = new Map<string, number[]>();
  constructor(
    readonly title: string,
    readonly columns: string[],
  ) {}
  add(name: string, ...sizes: number[]) {
    for (const key of [name, "total"]) {
      const row = this.rows.get(key) ?? [0, ...this.columns.map(() => 0)];
      (row[0]++, sizes.forEach((size, n) => (row[n + 1] += size)), this.rows.set(key, row));
    }
  }
  print(most = 22) {
    console.log("\n" + this.title.padEnd(52) + ["count", ...this.columns].map(name => name.padStart(12)).join(""));
    for (const [name, [count, ...sizes]] of [...this.rows].sort((a, b) => b[1][1] - a[1][1]).slice(0, most))
      console.log(
        name.padEnd(52) +
          [count, ...sizes.map(size => Math.round(size / 1024))].map(n => String(n).padStart(12)).join(""),
      );
  }
}
const rounded = (size: number) =>
  size < 1024 ? 2 ** Math.ceil(Math.log2(size)) + " B" : 2 ** Math.ceil(Math.log2(size / 1024)) + " KiB";

// What each cell is

const texts: Cell[] = [];
const ropes: Cell[] = [];
function noteArray(at: number) {
  const type = TYPES[(u32(at) & 0xffff) - I8_TAG];
  const cell = type && !u32(at + 12) && cellAt(u32(at + 8));
  if (!cell || cell.kind === "object") return;
  const used = u32(at + 8) - cell.at + u32(at + 4) * (+(type.match(/\d+/) ?? 8) / 8);
  if (used > cell.size || !used) return;
  ((cell.kind = "bytes"), (cell.types ??= new Set()).add(type), (cell.used = Math.max(cell.used ?? 0, used)));
}
for (const cell of cells)
  if (cell.kind === "object") (u32(cell.at) & 0xffff) === STRING_TAG ? ropes.push(cell) : noteArray(cell.at);
for (const cell of cells) {
  if (cell.kind === "plain")
    cell.kind =
      (u32(cell.at) & 0xffff) === STRING_TAG && (cell.size === 20 || (u32(cell.at + 8) - cell.at) >>> 0 <= cell.size)
        ? "string"
        : "numbers";
  if (cell.kind === "string" && cell.isLive) texts.push(cell);
}
console.log(
  "All sizes are in KiB. " +
    status
      .match(/^(Rss|VmHWM).*/gm)!
      .join(", ")
      .replace(/\s+/g, " "),
);
console.log("Pages in use: " + (usedPages * PAGE) / 1024 + ". Free but resident: " + freeResident / 1024 + ".");
const residentOf = ({ at, size }: Cell) =>
  at % PAGE || size % PAGE
    ? size
    : present.subarray((at - start) / SYSTEM_PAGE, (at - start + size) / SYSTEM_PAGE).filter(n => n === 2).length *
      SYSTEM_PAGE;
const all = new Table("Cells", ["size", "resident"]);
for (const cell of cells)
  all.add(
    (cell.isLive ? "live " : "new or dead ") + (cell.size > PAGE ? "large " : "small ") + cell.kind,
    cell.size,
    residentOf(cell),
  );
all.print();

// Buffers

const seenPages = new Set<number | bigint>();
const ZEROS = Buffer.alloc(SYSTEM_PAGE);
/** The bytes of resident pages that have only zeros, and of those that are like another. */
function spareBytes(bytes: Buffer, present: Uint8Array, least: number) {
  let [zeros, copies] = [0, 0];
  present.forEach((presence, n) => {
    const page = bytes.subarray(n * SYSTEM_PAGE, (n + 1) * SYSTEM_PAGE);
    if (presence < least) return;
    if (page.equals(ZEROS.subarray(0, page.length))) zeros += page.length;
    else if (seenPages.size === seenPages.add(Bun.hash(page)).size) copies += page.length;
  });
  return [zeros, copies];
}
function formatOf(bytes: Buffer) {
  const magic = (
    { 0x6d736100: "wasm", 0xfd2fb528: "zstd", 0x474e5089: "png", 0x00088b1f: "gzip" } as Record<number, string>
  )[bytes.readUInt32LE()];
  return (
    magic ??
    (bytes.subarray(0, 16).every(byte => byte >= 9) && /^[\s!-~\x1b]{4}/.test(bytes.toString("latin1", 0, 4))
      ? "text"
      : "other")
  );
}
const textAt = (at: number) =>
  u32(at + 8)
    ? bytesAt(u32(at + 8), u32(at + 4) << (u32(at + 12) & WIDE)).toString(u32(at + 12) & WIDE ? "utf16le" : "latin1")
    : "?";
const buffers = new Table("Live buffers, by arrays, contents and size", [
  "size",
  "unused",
  "resident",
  "zero pages",
  "copies",
  "zstd",
]);
for (const cell of cells) {
  if (!cell.isLive || (cell.kind !== "bytes" && cell.kind !== "numbers")) continue;
  const bytes = bytesAt(cell.at, cell.size);
  const pages =
    cell.at % PAGE || cell.size % PAGE
      ? new Uint8Array(Math.ceil(cell.size / SYSTEM_PAGE)).fill(2)
      : present.subarray((cell.at - start) / SYSTEM_PAGE, (cell.at - start + cell.size) / SYSTEM_PAGE);
  const name =
    (cell.types
      ? [...cell.types].sort().join("+") + ", " + formatOf(bytes)
      : cell.kind === "bytes"
        ? "no array"
        : "numbers") +
    ", to " +
    rounded(Math.max(cell.size, 256));
  buffers.add(
    name,
    cell.size,
    cell.size - (cell.used ?? cell.size),
    residentOf(cell),
    ...spareBytes(bytes, pages, 2),
    Math.min(cell.size, cell.size > 256 ? packed(bytes.subarray(0, cell.used)) : Infinity),
  );
}
buffers.print();
const fresh = new Table("New or dead large cells", ["size", "resident"]);
for (const cell of cells)
  if (!cell.isLive)
    fresh.add(
      cell.kind +
        (cell.kind === "bytes"
          ? ", " + formatOf(bytesAt(cell.at, 16))
          : cell.kind === "string" && u32(cell.at + 12) & WIDE
            ? ", wide"
            : "") +
        ", to " +
        rounded(cell.size),
      cell.size,
      residentOf(cell),
    );
fresh.print(10);
const wasm = new Table("Memories of WebAssembly", ["size", "resident", "zero pages", "copies", "zstd"]);
for (const { name, present, bytes } of memories)
  wasm.add(
    name,
    present.length * SYSTEM_PAGE,
    present.filter(Boolean).length * SYSTEM_PAGE,
    ...spareBytes(bytes, present, 1),
    packed(bytes),
  );
(wasm.rows.delete("total"), wasm.print());

// Strings

const strings = new Table("Live strings", [
  "size",
  "unused",
  "repeated",
  "narrowing",
  "as UTF-8",
  "viewed",
  "zstd each",
]);
const viewed = new Set(
  texts
    .filter(({ at }) => u32(at + 12) & VIEW)
    .concat(ropes.filter(({ at }) => u32(at + 8)))
    .map(({ at }) => u32(at + 16)),
);
const seenTexts = new Set<string>();
const groups: Record<string, Buffer[]> = { short: [], medium: [], long: [], compressed: [] };
for (const { at, size } of texts) {
  const [length, flags] = [u32(at + 4), u32(at + 12)];
  if (flags & VIEW) {
    strings.add("view", size);
    continue;
  }
  const bytes = bytesAt(u32(at + 8), length << (flags & WIDE));
  const unused = size - 16 - bytes.length;
  if (length >= 4 && bytes.readUInt32LE() === PARCEL_MARK) {
    strings.add("compressed", size, unused);
    continue;
  }
  const text = textAt(at);
  const most = [16, 48, 256, 767, 8191].find(most => length <= most);
  const name =
    (flags & WIDE ? "wide" : "Latin-1") +
    (flags & BUFFER ? " with room" : "") +
    ", " +
    (most ? "to " + most : "more") +
    " characters";
  const isRepeated = seenTexts.size === seenTexts.add(text).size;
  const saved =
    flags & WIDE ? [/[^\0-\xff]/.test(text) ? 0 : length, Math.max(bytes.length - Buffer.byteLength(text), 0)] : [0, 0];
  strings.add(
    name,
    size,
    unused,
    +isRepeated * size,
    ...saved,
    +viewed.has(at) * size,
    length > 256 ? Math.min(size, 16 + packed(bytes)) : size,
  );
  groups[length <= 48 ? "short" : length <= 256 ? "medium" : "long"].push(Buffer.from(text));
}
let wideCompressed = 0;
for (const { at, size } of ropes) {
  const isCompressed = !u32(at + 8) && u32(at + 28) >>> 16 === 0xffff;
  strings.add(u32(at + 8) ? "rope, flattened" : isCompressed ? "rope, compressed" : "rope", size);
  if (!isCompressed) continue;
  const [left, right, length, wide] = [u32(at + 16), u32(at + 20), u32(at + 4), u32(at + 12) & WIDE];
  const parcel = Buffer.concat([
    bytesAt(u32(left + 8), u32(left + 4)),
    right ? bytesAt(u32(right + 8) + 4, u32(right + 4) - 4) : Buffer.alloc(0),
  ]);
  let text = "";
  for (let n = 0; n * 32768 < length; n++) {
    const block = parcel.subarray(parcel.readUInt32LE(12 + 4 * n), parcel.readUInt32LE(16 + 4 * n));
    const bytes = block[0] ? Buffer.from(block.subarray(1).toString("base64")) : zstdDecompressSync(block.subarray(1));
    const half = bytes.length / 2;
    text += (
      wide
        ? Buffer.from(Uint16Array.from({ length: half }, (_, k) => bytes[k] | (bytes[half + k] << 8)).buffer).toString(
            "utf16le",
          )
        : bytes.toString("latin1")
    ).slice(0, 32768);
  }
  (groups.compressed.push(Buffer.from(text)), (wideCompressed += wide * length));
}
strings.print(30);
console.log('"narrowing" and "as UTF-8" are what those would save. "viewed" are the owners of views.');
/** Calls back with a hash of each STRETCH bytes, and where they end. */
function eachStretch(bytes: Uint8Array, visit: (hash: number, end: number) => void) {
  for (let n = 0, hash = 0; n < bytes.length;)
    visit((hash = ((hash << 1) + Math.imul(bytes[n] ** 2, 0x9e3779b1)) >>> 0), ++n);
}
const STRETCH = 32;
const executable = readFileSync(proc("exe"));
const placesInFile = new Uint32Array(1 << 26);
eachStretch(executable, (hash, end) => end % STRETCH || (placesInFile[Math.imul(hash, 0x9e3779b1) >>> 6] = end));
/** About how many of them the executable has too. */
function bytesInFile(bytes: Buffer) {
  let [count, last] = [0, 0];
  eachStretch(bytes, (hash, end) => {
    const place = placesInFile[Math.imul(hash, 0x9e3779b1) >>> 6];
    if (place && end >= last + STRETCH && !bytes.compare(executable, place - STRETCH, place, end - STRETCH, end))
      [count, last] = [count + STRETCH, end];
  });
  return count;
}
const together = new Table("Their text, compressed as a whole", [
  "UTF-8",
  "distinct",
  "in the file",
  "zstd each",
  "32K blocks",
  "zstd -9",
]);
for (const [name, list] of Object.entries({ ...groups, all: Object.values(groups).flat() })) {
  const whole = Buffer.concat(list);
  const sum = (sizes: number[]) => sizes.reduce((a, b) => a + b, 0);
  const blocks = Array.from({ length: Math.ceil(whole.length / 32768) }, (_, n) =>
    packed(whole.subarray(32768 * n, 32768 * (n + 1))),
  );
  const distinct = sum([...new Map(list.map(text => [Bun.hash(text), text.length])).values()]);
  together.add(
    name,
    whole.length,
    distinct,
    bytesInFile(whole),
    sum(list.map(text => (text.length > 256 ? packed(text) : text.length))),
    sum(blocks),
    packed(whole, 9),
  );
}
(together.rows.delete("total"), together.print());
console.log("Of the compressed characters, " + Math.round(wideCompressed / 1024) + " K are in wide strings.");
