// Runs alone: it judges by the memory that a program holds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "main.js": `
    function sumOf(text) {
      let sum = 0;
      for (let i = 0; i < text.length; i++) sum = (sum + text.charCodeAt(i)) | 0;
      return sum;
    }
    const [encoding, length] = process.argv.slice(2);
    const tokens = [];
    let sum = 0;
    for (let i = 0; i < 64; i++) {
      tokens.push(Buffer.alloc(1 << 20, 97).toString(encoding).slice(5, 5 + Number(length)));
      sum += sumOf(tokens.at(-1));
    }
    Bun.gc(true);
    console.log(JSON.stringify({ megabytes: process.memoryUsage().heapUsed >> 20, sum, tokens }));
  `,
};

test("without threads, a short substring that a loop has scanned does not keep its text alive", async () => {
  using dir = tempDir("aot-scanned-token", files);
  const executable = join(String(dir), "main" + (isWindows ? ".exe" : ""));
  const env = { ...bunEnv, BUN_DEBUG_TEST_AOT_THREADS: undefined };
  expect(await run([bunExe(), "compile", "main.js", "--outfile", executable], String(dir), env)).toMatchObject({
    exitCode: 0,
  });
  for (const [encoding, unit, length] of [
    ["latin1", 0x61, 12],
    ["utf16le", 0x6161, 16],
  ] as const) {
    const { stdout, stderr, exitCode } = await run([executable, encoding, String(length)], String(dir), env);
    expect(stderr).toBe("");
    const { megabytes, ...rest } = JSON.parse(stdout);
    expect(rest).toEqual({ sum: 64 * length * unit, tokens: Array(64).fill(String.fromCharCode(unit).repeat(length)) });
    expect(megabytes).toBeLessThan(16);
    expect(exitCode).toBe(0);
  }
});

test.each([
  [
    "from a text of unknown type",
    `const keywords = new Map([["import", 1]]), read = bytes => JSON.parse('"' + bytes.toString("latin1") + '"');
    function endOfWord(text, i) { while (i < text.length && text.charCodeAt(i) !== 32) i++; return i; }
    function scan(text, found) {
      for (let i = 0; i < text.length && i < 700; i++) {
        const end = endOfWord(text, i), word = text.slice(i, end);
        if (keywords.get(word) !== undefined) found.push(word);
        i = end;
      }
    }`,
  ],
  [
    "from a text that is only known not to be undefined",
    `const keywords = new Map([["import", 1]]), read = bytes => JSON.parse('"' + bytes.toString("latin1") + '"');
    function scan(text, found) { if (text !== undefined) scanWords(text, found); }
    function scanWords(text, found) {
      for (let i = 0; i < text.length && i < 700; i++) {
        const start = i;
        while (i < text.length && text.charCodeAt(i) !== 32) i++;
        const word = text.slice(start, i);
        if (keywords.get(word) !== undefined) found.push(word);
      }
    }`,
  ],
  [
    "in a subclass of Map",
    `class Keywords extends Map {}
    const keywords = new Keywords([["import", 1]]), read = bytes => bytes.toString("latin1");
    function scan(text, found, keywords) {
      for (let i = 0; i < 700; i += 7) {
        const word = text.slice(i, i + 6);
        if (keywords.get(word) !== undefined) found.push(word);
      }
    }`,
  ],
])("without threads, a word that was looked up %s does not keep its text alive", async (_, scanner) => {
  using dir = tempDir("aot-looked-up-word", {
    "main.js": `${scanner}
      const found = [];
      for (let i = 0; i < 64; i++) {
        const bytes = Buffer.alloc(1 << 20, "filler ");
        bytes.write("import");
        scan(read(bytes), found, keywords);
      }
      Bun.gc(true);
      console.log(JSON.stringify({ megabytes: process.memoryUsage().heapUsed >> 20, found }));`,
  });
  const executable = join(String(dir), "main" + (isWindows ? ".exe" : ""));
  const env = { ...bunEnv, BUN_DEBUG_TEST_AOT_THREADS: undefined };
  expect(await run([bunExe(), "compile", "main.js", "--outfile", executable], String(dir), env)).toMatchObject({
    exitCode: 0,
  });
  const { stdout, stderr, exitCode } = await run([executable], String(dir), env);
  expect(stderr).toBe("");
  const { megabytes, found } = JSON.parse(stdout);
  expect(found).toEqual(Array(64).fill("import"));
  expect(megabytes).toBeLessThan(16);
  expect(exitCode).toBe(0);
});
