// The source is compressed in blocks. The text of functions and of errors has to come out of them as it went in.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { PROGRAM_FIELDS, RUNTIME } from "../src/runtime";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

let seed = 1;
const below = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 8) % n;
const textOf = (length: number, next: () => number) =>
  Array.from({ length }, () => String.fromCodePoint(next())).join("");
// Between them, they need long runs of literals, matches short and long, near and far, and blocks with and without high bytes.
const COMMENTS = [
  "a",
  "é",
  "名",
  "𠮷",
  "a".repeat(200_000),
  "abc".repeat(20_000),
  textOf(40_000, () => 0x4e00 + below(0x5000)),
  textOf(40_000, () => 89 + Math.clz32(below(2 ** 24))),
  textOf(15_000, () => 97 + below(26)).repeat(3) + "Ā",
  ...Array.from({ length: 60 }, (_, n) => textOf(1 + below(2000), () => (n % 20 ? 97 : 0x3041) + below(26))),
];
// The bundler escapes wide characters anywhere else.
const QUOTES = COMMENTS.map(text => `o[(() => {\n/*! ${text} */\nreturn process.argv.length; })()]`);
const PROGRAM = `
const functions = [${QUOTES.map(quote => `function(o) { return ${quote}; }`)}];
function show(text) {
  let hash = 0;
  for (let at = 0; at < text.length; at++) if (text[at] > " ") hash = (31 * hash + text.charCodeAt(at)) | 0;
  console.log(hash);
}
function quote() {
  for (const f of functions)
    try {
      f(process.argv[9]);
    } catch (error) {
      show(error.message);
    }
}
quote();`;
const hashOf = (text: string) =>
  text
    .replace(/[ \n]/g, "")
    .split("")
    .reduce((hash, unit) => (31 * hash + unit.charCodeAt(0)) | 0, 0) + "\n";

test.concurrent.skipIf(!hasTier).each([
  ["closed", ["--strict"]],
  ["open", ["--without", "closed,parts"]],
  ["in parts", ["--without", "inference"]],
  ["sealed", ["--sealed", "--check"]],
])(
  "the source of a program that is %s",
  async (mode, flags) => {
    using directory = scratch();
    const [main, exe] = ["main.js", "exe"].map(directory.file);
    await Bun.write(main, PROGRAM + (mode === "closed" ? "" : "for (const f of functions) show(f.toString());"));
    const built = await run([process.execPath, join(import.meta.dir, "../cli.ts"), main, "-o", exe, ...flags], {}, 600);
    expect(built).toMatchObject({ code: 0 });
    const texts = QUOTES.map(quote => `undefined is not an object (evaluating '${quote}')`);
    if (mode !== "closed") texts.push(...QUOTES.map(quote => `function(o) { return ${quote}; }`));
    expect(await run([exe])).toMatchObject({ out: texts.map(hashOf).join(""), code: 0 });

    const [file, mark] = [Buffer.from(await Bun.file(exe).arrayBuffer()), "bun static tier image:\0\0"];
    const header = file.readUInt32LE(file.indexOf(mark) + mark.length) + RUNTIME.HEADER_OFFSET;
    const field = (name: string) => file.readUInt32LE(header + 4 * PROGRAM_FIELDS.indexOf(name));
    expect(field("frames") - field("source")).toBeLessThan(field("source_length"));
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "errors from all over a large source take little memory",
  async () => {
    using directory = scratch();
    const [main, exe] = ["main.js", "exe"].map(directory.file);
    // More than the cache holds, and for enough rounds that it starts anew.
    const comment = `\n/*! 名${"a".repeat(2000)} */\n`;
    const functions = Array.from({ length: 4000 }, (_, n) => `function(o) {${comment}return o.p${n}; }`);
    await Bun.write(
      main,
      `import { readFileSync } from "node:fs";
      const functions = [${functions}];
      function kilobytesAfter(count) {
        for (let n = 0; n < 100_000; n++)
          try {
            functions[n % count](process.argv[9]);
          } catch ({ message }) {
            if (!message.endsWith("'o.p" + (n % count) + "')")) throw new Error(n + ": " + message);
          }
        return readFileSync("/proc/self/status", "utf8").match(/RssAnon:(.*)kB/)[1];
      }
      const before = kilobytesAfter(1);
      console.log(kilobytesAfter(functions.length) - before);`,
    );
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts")];
    expect(await run([...cli, main, "-o", exe, "--without", "inference"], {}, 600)).toMatchObject({ code: 0 });
    const result = await run([exe]);
    expect(result).toMatchObject({ errors: "", code: 0 });
    expect(parseInt(result.out)).toBeLessThan(4000);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "a long excerpt is only expanded when it is needed, and not again for each use",
  async () => {
    using directory = scratch();
    const [main, exe] = ["main.js", "exe"].map(directory.file);
    const long = (letter: string, length: number) => `function() {\n/*! ${letter.repeat(length)} */\nreturn 1; }`;
    await Bun.write(
      main,
      `import { readFileSync } from "node:fs";
      const countFaults = () => readFileSync("/proc/self/stat", "utf8").split(" ")[9];
      function faultsOf(f) {
        const before = countFaults();
        return [f(), countFaults() - before];
      }
      const functions = [${long("x", 300_000)}, ${long("名", 150_000)}, ${long("y", 10)}];
      const makers = [n => new Set(n), n => new Set(n, ${long("名", 4_000_000)})];
      function message(make) {
        try {
          make(process.argv.length);
        } catch (error) {
          return error.message;
        }
      }
      function repeat() {
        let count = 0;
        for (let n = 0; n < 100; n++) count += functions[process.argv.length - 2].toString()[100] === "x";
        return count;
      }
      const lengths = [0, 0, 1, 1, 2, 1, 0].map(n => functions[n].toString().match(/x+|名+|y+/)[0].length);
      message(makers[0]), repeat();
      console.log(JSON.stringify([lengths, ...faultsOf(() => message(makers[1])), ...faultsOf(repeat)]));`,
    );
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts")];
    expect(await run([...cli, main, "-o", exe, "--without", "inference"], {}, 600)).toMatchObject({ code: 0 });
    const result = await run([exe]);
    expect(result).toMatchObject({ errors: "", code: 0 });
    const [lengths, message, faultsOfError, count, faultsOfText] = JSON.parse(result.out);
    expect(lengths).toEqual([300_000, 300_000, 150_000, 150_000, 10, 150_000, 300_000]);
    expect([message, count]).toEqual(["Type error", 100]);
    expect(faultsOfError).toBeLessThan(1000);
    expect(faultsOfText).toBeLessThan(3000);
  },
  900_000,
);
