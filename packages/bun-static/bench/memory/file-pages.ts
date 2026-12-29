// Says how many MiB of each section of a running executable in parts are in the page cache, mapped, and copied. It only reads.
//   bun bench/memory/file-pages.ts <pid> [directory of --keep]
// The directory splits the data further. With --map-by-page, what is mapped is what has been touched, except on huge pages.

import { dlopen } from "bun:ffi";
import * as fs from "node:fs";

const [pid, keep] = process.argv.slice(2);
const [IMAGE, CODE, PAGE, SEGMENT, HEADER_OFFSET] = [0x30000000, 0x38000000, 4096, 65536, 4096];
const text = (path: string) => fs.readFileSync(path, "utf8");
const proc = (name: string) => "/proc/" + pid + "/" + name;
const [path, fd, pagemap] = [
  fs.readlinkSync(proc("exe")),
  fs.openSync(proc("exe"), "r"),
  fs.openSync(proc("pagemap"), "r"),
];
const { size } = fs.fstatSync(fd);
const { mmap, mincore, posix_fadvise } = dlopen("libc.so.6", {
  mmap: { args: ["i64", "i64", "int", "int", "int", "i64"], returns: "i64" },
  mincore: { args: ["i64", "i64", "ptr"] },
  posix_fadvise: { args: ["int", "i64", "i64", "int"] },
}).symbols;
const [cached, mapped, copied] = [0, 1, 2].map(() => new Uint8Array(Math.ceil(size / PAGE)));
mincore(mmap(0, size, 1, 1, fd, 0), size, cached);
// Its own reads should add little to the cache.
posix_fadvise(fd, 0, 0, 1);
function read(from: number, at: number, length: number) {
  const bytes = Buffer.alloc(length);
  return (fs.readSync(from, bytes, 0, length, at), bytes);
}
const word = (at: number) => read(fd, at, 4).readUInt32LE();

let [data, libraries, mappings] = [0, 0, 0];
for (const [, first, last, at, name] of text(proc("maps")).matchAll(/^(\w+)-(\w+) .... (\w+) \S+ \d+ +(\/.*)/gm)) {
  if (name !== path && !/\.so\b/.test(name)) continue;
  const [from, to, offset] = [first, last, at].map(digits => parseInt(digits, 16));
  const entries = read(pagemap, (8 * from) / PAGE, (8 * (to - from)) / PAGE);
  mappings++;
  if (from === IMAGE) data = offset;
  for (let n = 0; 8 * n < entries.length; n++)
    if (!(entries[8 * n + 7] & 128)) continue;
    else if (name !== path) libraries++;
    else (entries[8 * n + 7] & 32 ? mapped : copied)[offset / PAGE + n]++;
}

const layout = text(import.meta.dir + "/../../../../src/jsc/bindings/static_tier/layout.h");
const fields: string[] = /define PROGRAM_FIELDS\(X\)([^]*?)\n\n/.exec(layout)![1].match(/(?<=X\()\w+/g)!;
const image = data - SEGMENT;
const field = (name: string) => word(image + HEADER_OFFSET + 4 * fields.indexOf(name));
const code = data + field("data_size");
const notes = code + field("code_size");
const starts: [offset: number, name: string][] = [
  [image, "data.prelude"],
  [code, "code.prelude"],
  [notes, "notes.calls"],
];
const addCode = (at: number, name: string) => starts.push([code + word(at) - CODE, "code." + name]);
for (let [n, at] = [word(56) & 0xffff, word(32)]; n--; at += 56)
  if (word(at) === 1 && word(at + 8) < image && word(at + 32))
    starts.push([word(at + 8), "bun." + ["constants", "text", "variables"][word(at + 4) - 4]]);
for (const line of keep
  ? text(keep + "/data.map")
      .trim()
      .split("\n")
  : [])
  starts.push([data + parseInt(line) - IMAGE, "data." + line.split(" ")[1]]);
addCode(data + field("parts") - IMAGE, "parts");
for (let at = data + field("reads") - IMAGE; field("reads") && word(at); at += 12)
  if (word(at + 8) === 1) (addCode(at, "common-prelude"), addCode(at + 4, "rare"));
  else if (word(at + 8) === 2) addCode(at, "unused");
for (const name of ["word_kinds", "live_words", "source", "frames"])
  starts.push([notes + field(name), "notes." + name]);
starts.push([notes + field("notes_size"), "notes.kept"]);
if (field("heap_size"))
  starts.push(
    [image + field("heap_offset"), "heap.cells"],
    [image + field("heap_offset") + field("heap_size"), "heap.shapes"],
  );

const rows: Record<string, number[]> = {};
for (const [n, [from, name]] of starts.sort((a, b) => a[0] - b[0]).entries())
  for (let page = Math.ceil(from / PAGE); page * PAGE < (starts[n + 1]?.[0] ?? size); page++)
    for (const key of [name, "~" + name.split(".")[0], "~~all"])
      [1, cached[page] & 1, mapped[page], copied[page]].forEach(
        (count, column) => ((rows[key] ??= [0, 0, 0, 0])[column] += count),
      );
const inMiB = (pages: number) => ((pages * PAGE) / 2 ** 20).toFixed(1);
console.log("section size cached mapped copied");
for (const key of Object.keys(rows).sort()) if (rows[key][1] > 50) console.log(key, ...rows[key].map(inMiB));
const huge = /FilePmdMapped: *(.*)/.exec(text(proc("smaps_rollup")))?.[1];
console.log("libraries", inMiB(libraries), "mappings", mappings, "huge", huge);
