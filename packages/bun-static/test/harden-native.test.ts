// What test/harden/native.ts and a hostile reading of the routines for text and bytes have found.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const SEALED = ["--without", "inference", "--sealed"];
const MODES = { inferred: ["--without", "parts"], sealed: SEALED };

/** In little time, with Bun or with "out". */
async function agrees(text: string, flags = SEALED, out?: string, wrapper: string[] = []) {
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  await Bun.write(source, `const zero = Math.min(process.argv.length, 0);\n${text}`);
  const expected = out ? { out, errors: "", code: 0 } : await run([...wrapper, process.execPath, source], {}, 60);
  expect(expected).toMatchObject({ code: 0 });
  expect(
    await run([process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags], {}, 600),
  ).toMatchObject({ code: 0 });
  expect(await run([...wrapper, exe], {}, 10)).toEqual(expected);
}
const check = (name: string, ...args: Parameters<typeof agrees>) =>
  test.concurrent.skipIf(!hasTier)(name, () => agrees(...args), 900_000);

describe.each(Object.entries(MODES))("%s", (_, flags) => {
  check(
    "a long part that almost matches everywhere is found in linear time",
    `const wide = s => ("€" + s).slice(1), many = n => "a".repeat(n + zero);
    for (const [s, part] of [[wide(many(3e6)), many(1e5)], [many(3e6), wide(many(1e5))], [wide(many(3e6)), wide(many(1e5))]])
      for (const middle of ["", "b", "€"]) {
        const [all, sought] = [s + middle + s, part + "b" + part];
        console.log(all.lastIndexOf(sought), all.indexOf(sought), all.lastIndexOf(sought, 29e5 - 1), all.indexOf(sought, 29e5 + 1), all.indexOf(part + "€" + part));
      }`,
    flags,
    "-1 -1 -1 -1 -1\n2900000 2900000 -1 -1 -1\n-1 -1 -1 -1 2900000\n".repeat(3),
  );
  if (!isASAN)
    check(
      "a size that no buffer can have is a RangeError, wherever it comes from",
      `import { randomBytes } from "node:crypto";
      for (const make of [() => randomBytes(2 ** 31 + zero), () => Buffer.from({ length: 2 ** 33 + zero }), () => new Float64Array(new Uint8Array(6e8 + zero))])
        try {
          console.log(make().length);
        } catch (error) {
          console.log(error.name);
        }`,
      flags,
      "RangeError\n".repeat(3),
    );
  check(
    "searches in a Buffer take an end and an encoding behind it, and find nothing in one that is detached",
    `if (zero) fetch("http://localhost/");
    const bytes = Buffer.from("abcé6162".repeat(1 + zero), "latin1");
    console.log(bytes.indexOf("é", 0, undefined, "latin1"), bytes.includes("ab", 0, undefined, "utf16le"), bytes.lastIndexOf("6162", 9, undefined, "hex"));
    console.log(bytes.indexOf("c", "latin1", 2), bytes.lastIndexOf("6", "utf8", 5), bytes.indexOf("é", "latin1", "utf8"));
    const lost = Buffer.from(new ArrayBuffer(4));
    lost.buffer.transfer();
    console.log(lost.indexOf(""), lost.includes(""), lost.lastIndexOf(Buffer.alloc(0)));`,
    flags,
  );
});

check(
  "deeply nested data is cloned and compared in linear time",
  `if (zero) fetch("http://localhost/");
  const nested = depth => JSON.parse("[".repeat(depth + zero) + "]".repeat(depth));
  for (let n = 0; n < 300; n++) JSON.stringify(structuredClone(nested(9000)));
  for (const depth of [30000, 100000, 150000])
    for (const work of [() => structuredClone([nested(depth), Object(1)]).length, () => Bun.deepEquals(nested(depth), nested(depth))])
      try { console.log(work()); } catch (error) { console.log(error.name); }`,
);

describe.each(Object.entries(MODES))("%s", (_, flags) => {
  check(
    "the text of a deeply nested array is refused before it takes long",
    `for (const depth of [1000, 100000])
      try { console.log(String(JSON.parse("[".repeat(depth + zero) + 1 + "]".repeat(depth)))); } catch (error) { console.log(error.name); }`,
    flags,
  );
});
check(
  "a search for emoji is quick about other characters",
  String.raw`if (zero) fetch("http://localhost/");
  const text = "plain 1 \u6f22 ".repeat(5e5 + zero) + "1\ufe0f\u20e3 \u{1f1ef}\u{1f1f5} \u{1f469}\u200d\u{1f467} \xa9 \xa9\ufe0f";
  for (const pattern of [/\p{RGI_Emoji}/gv, new RegExp("(\\p{RGI_Emoji})+" + "x".repeat(zero), "gv")]) console.log(pattern.source, text.match(pattern).join());`,
);
check(
  "what is written to a child is not printed",
  `import { runInNewContext } from "node:vm";
  const filled = buffer => (new Uint8Array(buffer).fill(97), buffer);
  const buffers = [new SharedArrayBuffer(3 + zero), runInNewContext("new ArrayBuffer(4)")].map(filled);
  for (const data of [...buffers, new String("b"), runInNewContext("new String('c')"), {}, [1], 1, null, undefined]) {
    const child = Bun.spawn(["cat"], { stdin: "pipe" });
    try { child.stdin.write(data); } catch (error) { console.log(error.code, error.message); }
    await child.stdin.end();
    console.log("child:", await new Response(child.stdout).text());
  }
  console.log(await new Response(new ReadableStream({ start: c => (buffers.forEach(x => c.enqueue(x)), c.close()) })).text());`,
);
check(
  "local time does not depend on a free descriptor",
  `import fs from "node:fs";
  const open = [], hours = () => new Date(1e12 + zero).getHours();
  try { while (open.length < 3000) open.push(fs.openSync("/dev/null")); } catch {}
  const first = hours();
  for (const fd of open) fs.closeSync(fd);
  console.log(first, hours());`,
  SEALED,
  "10 10\n",
  ["sh", "-c", 'ulimit -n 64; TZ=Asia/Tokyo exec "$@"', "sh"],
);
check(
  "local time needs no engine, wherever the kernel has put the break",
  `console.log("hour", new Date(1e12 + zero).getHours());`,
  [],
  "hour 10\n".repeat(20),
  [
    "sh",
    "-c",
    'unset TZDIR; for n in $(seq 20); do TZ=Asia/Tokyo BUN_STATIC_STATS=1 "$@"; done 2>&1 | grep -e ^hour -e "starting the engine"',
    "sh",
  ],
);
check(
  "records that span lines, or are torn, are read in linear time",
  String.raw`if (zero) fetch("http://localhost/");
  const record = JSON.stringify({ a: [1, 2], b: "x".repeat(200) }, null, 1) + "\n";
  console.log(Bun.JSONL.parseChunk(Buffer.from(record.repeat(60000 + zero))).values.length);
  const torn = Buffer.from(('{"a":1,\n' + JSON.stringify(["x".repeat(400)]) + "\n").repeat(30000 + zero));
  let count = 0;
  for (let at = 0, found; (found = Bun.JSONL.parseChunk(torn, at)).error; at = torn.indexOf(10, found.read + 1) + 1) count += found.values.length;
  const joined = '{"a":"12345678"}'.repeat(4e5 + zero);
  for (const all of [joined, Buffer.from(joined)]) for (let at = 0; at < all.length; at += 16) count += Bun.JSONL.parseChunk(all, at, at + 16).values.length;
  console.log(count, Bun.JSONL.parseChunk(joined, 1, -zero).read);`,
);
check(
  "a large array is sorted in place, whether the engine has seen it or another",
  `import fs from "node:fs";
  import { runInThisContext } from "node:vm";
  const [show, numbers] = [runInThisContext("x => (globalThis.kept = x).length"), new Float64Array(5e7 + zero)];
  for (const shown of [new Uint8Array(9), numbers]) {
    show(shown), numbers.fill(0);
    for (let n = 0; n < 1e7; n++) numbers[5 * n] = ((n * 7919) % 1e7) - 5e6;
    const isSorted = numbers.sort().every((x, n) => x === (n < 5e6 ? n - 5e6 : Math.max(n - 45e6, 0)));
    console.log(isSorted, /VmHWM:\\s*(\\d+)/.exec(fs.readFileSync("/proc/self/status", "latin1"))[1] < 7e5);
  }`,
  SEALED,
  "true true\ntrue true\n",
);
describe.each(Object.entries(MODES))("%s", (_, flags) => {
  check(
    "the engine takes an array of more than 512 MB",
    `import { runInThisContext } from "node:vm";
    const [large, size, result] = [new Float64Array(2 ** 26 + 1 + zero), runInThisContext("x => x.length"), runInThisContext("f => f().length")];
    for (const work of [() => size(large), () => size("abc"), () => result(() => large), () => result(() => new Uint8Array(4))])
      try { console.log(work()); } catch (error) { console.log(error.name); }`,
    flags,
    "67108865\n3\n67108865\n4\n",
  );
  if (!isASAN)
    check(
      "the largest arrays leave no half of a message, whether or not they can be made",
      `import { runInThisContext } from "node:vm";
      const [size, result] = [runInThisContext("(a, x, b) => a + x.length + b"), runInThisContext("f => f().length")];
      for (const length of [2 ** 28, 2 ** 29 - 1, 2 ** 29 + 1]) {
        const large = () => new Float64Array(length + zero);
        for (const work of [() => size("<", large(), ">"), () => size(1, "abc", 2), () => result(large), () => result(() => new Uint8Array(4))])
          try { console.log(work()); } catch (error) { console.log(error.name); }
      }`,
      flags,
    );
});

for (const without of ["parts", "closed,parts"])
  check(
    "the engine copies a long array in portions, without " + without,
    `const { port1, port2 } = new MessageChannel();
    for (const length of [2 ** 20, 2 ** 21 + 1, 7e6]) {
      const all = [];
      for (let n = zero; n < length; n++) all.push(n);
      port1.postMessage(all);
      const copy = await new Promise(resolve => void (port2.onmessage = event => resolve(event.data)));
      console.log(copy.length, copy[2 ** 20 - 1], copy[2 ** 20], copy[length - 1]);
    }
    console.log(${isASAN} || process.resourceUsage().maxRSS < 550e3);
    port2.close();`,
    ["--without", without],
  );

check(
  "what the engine has seen is read and sorted without a copy",
  `import fs from "node:fs";
  import { runInThisContext } from "node:vm";
  const bytes = Buffer.alloc(6e7 + zero, " "), peak = () => /VmHWM:\\s*(\\d+)/.exec(fs.readFileSync("/proc/self/status", "latin1"))[1] / 1e3;
  runInThisContext("x => (globalThis.kept = x).length")(bytes);
  const before = peak();
  console.log(Bun.JSONL.parseChunk(bytes.fill("1", 6e7 - 1)).values[0], peak() - before < 20);
  console.log(bytes.fill("ba").sort()[0], peak() - before < 20);
  console.log(bytes.fill("é").toString().length, peak() - before < 50);`,
  SEALED,
  "1 true\n97 true\n30000000 true\n",
);
describe.each(Object.entries(MODES))("%s", (_, flags) => {
  check(
    "any sequence is decoded at any border of a portion",
    `const sequences = "c2a9 c480 e282ac f09f9880 f48fbfbf ee8080 80 c0af c2 e282 e09fbf eda080 f09f98 f08fbfbf f4908080 e2808080 ff 5c6e".split(" ");
    for (const filler of ["a", "é", "漢", "😀"]) for (const hex of sequences) {
      let hash = 0;
      const add = text => { for (let n = 0; n < text.length; n++) hash = (hash * 31 + text.charCodeAt(n)) | 0; };
      for (const border of [6, 16, 32, 768, 4096, 8192, 20480]) for (let at = border - 6; at < border + 2; at++) for (const more of [zero, 1, 70]) {
        const size = Buffer.byteLength(filler), start = filler.repeat(at / size) + "b".repeat(at % size);
        const bytes = Buffer.concat([Buffer.from('"' + start), Buffer.from(hex, "hex"), Buffer.from(filler.repeat(more) + '"')]);
        add(bytes.toString("utf8", 1, bytes.length - 1)), add(Bun.JSONL.parseChunk(bytes).values.join());
      }
      console.log(filler, hex, hash);
    }`,
    flags,
  );
  check(
    "one byte that is not ASCII is seen at any place",
    `let missed = 0;
    for (let size = 1; size < 220 + zero; size++) for (let at = 0; at < size; at++) missed += Buffer.alloc(size, 97).fill(233, at, at + 1).toString().charCodeAt(at) !== 0xfffd;
    console.log(missed);`,
    flags,
  );
  check(
    "a short part is found at any place of a text of either width",
    `const widths = s => [s, ("€" + s + "b".repeat(30)).slice(1, -30)];
    for (const part of ["b", "ab", "ba", "aba", "b€", "a".repeat(15) + "b", "a".repeat(16) + "b"]) for (const filler of "acš") {
      let hash = 0;
      for (let at = zero; at < 40; at++) for (const more of [0, 1, 7, 8, 16, 100, 260, 500]) for (const middle of [part, part.slice(1)])
        for (const text of widths(filler.repeat(at * (more === 500 ? 9 : 1)) + middle + filler.repeat(more))) for (const from of [0, at - 1, at, at + 1, 9999])
          hash = (hash * 961 + 31 * text.lastIndexOf(part, from) + text.indexOf(part, from)) | 0;
      console.log(part, filler, hash);
    }`,
    flags,
  );
  check(
    "await using reads each of its two keys once",
    `const values = [undefined, null, 0, {}, () => (console.log("called"), { then: go => (console.log("awaited"), go()) })];
    const resources = values.flatMap(a => values.map(b => ({ get [Symbol.asyncDispose]() { return console.log("async"), a; }, get [Symbol.dispose]() { return console.log("sync"), b; } })));
    for (const resource of [...resources, null, undefined, zero])
      try { await using x = resource; } catch (error) { console.log(error.name); }`,
    flags,
  );
});
// A new version of Unicode might add a kind that "EMOJI_BY_KIND" lacks.
check(
  "each kind of emoji is found soon, and gives back what it can",
  String.raw`if (zero) fetch("http://localhost/");
  const all = Array.from({ length: 0x20000 + zero }, (_, n) => String.fromCodePoint(n)), starts = all.filter(x => /\p{Emoji}|\u24dc/u.test(x));
  const middles = ["", "\ufe0f", "\ufe0f\u20e3", "\u20e3", "\u{1f3fd}", "\u{1f1f5}", "\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}"];
  const ends = ["", "\u200d\u2640\ufe0f", "\u200d\u{1f525}", "\u200d\u{1f308}", "\u200d\u{1f467}\u200d\u{1f466}"];
  const text = all.join("\ufe0f ") + starts.flatMap(a => middles.flatMap(b => ends.map(c => a + b + c))).join(" ");
  for (const source of ["@", "@(?! )", "(?<name>@{2})", "[\\[]|@"])
    console.log(Bun.hash(text.replace(new RegExp(source.replace("@", "\\p{RGI_Emoji}"), "gv"), "<$&>")));
  console.log(Bun.hash(starts.join("\ufe0f").replace(/\p{RGI_Emoji}/giv, "<$&>")));
  for (const pattern of [/[\p{RGI_Emoji}--\q{\u{1f600}}]/gv, /(?<=\p{RGI_Emoji})./gv, /[[a]\p{RGI_Emoji}]\p{RGI_Emoji}/gv]) console.log("a\u{1f600}\u2764\ufe0fb".match(pattern));
  console.log("\u{1f600}".repeat(3e6).replace(/\p{RGI_Emoji}/gv, "").length);`,
);
check(
  "short chunks of a response are joined wherever a read ends",
  String.raw`import net from "node:net";
  const chunk = (size, line = size.toString(16)) => line + "\r\n" + "1\r\nabcd".repeat(size).slice(0, size) + "\r\n";
  const usual = [1, 2, 9, 8, 15, 16, 1].map(size => chunk(size + zero)).join("");
  const odd = [chunk(255, "Ff"), chunk(256), chunk(1, "01"), chunk(1, "1;a"), chunk(1, "g"), chunk(1, "1g"), chunk(1, "g1"), chunk(2, "1"), "1\rxa\r\n", "01x\na\r\n", "1\r\na\rx", "1\r\nax\n", "00\r\n\r\n"];
  const cases = [...odd.map(x => [usual + x + usual, 0]), ...Array.from(usual, (_, cut) => [usual, cut])];
  const server = net.createServer(socket => socket.on("error", () => {}).setNoDelay().once("data", () => {
    const [body, cut] = cases.shift();
    socket.write("HTTP/1.1 200 OK\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n" + body.slice(0, cut));
    setTimeout(() => socket.end(body.slice(cut) + "0\r\n\r\n"), 3);
  })).listen(0, "127.0.0.1", async () => {
    while (cases.length) console.log(await fetch("http://127.0.0.1:" + server.address().port).then(r => r.text()).then(JSON.stringify, error => error.code));
    server.close();
  });`,
);
if (!isASAN)
  check(
    "a codec that is compiled with the program fails before its output has filled the heap",
    `import zlib from "node:zlib";
    const ballast = Array.from({ length: 36 }, () => new Uint8Array(2 ** 26 + zero));
    const input = Buffer.concat(Array(1000).fill(zlib.gzipSync(Buffer.alloc(2 ** 20 + zero))));
    try {
      new zlib.Gunzip()._processChunk(input, zlib.constants.Z_FINISH);
    } catch (error) {
      console.log(error.code, ballast[zero].length);
    }`,
    ["--without", "closed"],
    "Z_MEM_ERROR 67108864\n",
    ["env", "BUN_STATIC_BYTES_INSIDE=1"],
  );
if (!isASAN)
  check(
    "a pattern fills a buffer of more than 1 GB",
    `import { readFileSync } from "node:fs";
    const bytes = Buffer.alloc(2 ** 30 + 3 + readFileSync("/dev/null").length, "ab");
    console.log(bytes.toString("latin1", 2 ** 30 - 2));`,
    [],
  );
