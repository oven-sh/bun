import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const build = (cwd: string, ...flags: string[]) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--sealed", ...flags]);

// Together they have each member of a compiled form.
const patterns = [
  /a/,
  /(?:)/,
  /\b(?:if|in|int|else|enum|for|from|while|with|class|const|case|do|try|var)\b/,
  /^(?:red|green|blue|cyan|magenta|yellow|black|white|gray)$/,
  /(\w+)@(\w+)\.example\.(?:com|org)/i,
  /\w+ and then a text of over sixteen letters/i,
  /^(?:\w+\s?)+?: and then a text of over sixteen letters/i,
  /^.*?\d+.*?needle/,
  /\w+foo|\d+bar|.*baz$/,
  /(["'])(?:\\.|(?!\1).)*\1/,
  /(\w+)\s+(\w+)\s+\1/,
  /(?:a*b*|c)*d/,
  /(?:(a|b){2,40}c?){3,50}d/,
  /(?<=(\d+)(\d+))x(?<!yx)/,
  /(?<=\p{L}+.)\p{Lu}\p{L}*/u,
  /\p{L}+\d/u,
  /\p{L}+\s/u,
  /.*?(.)[^a]*\u{1f600}$/u,
  /[\p{L}--[a-z]]+/v,
  /\u65e5\u672c\u8a9e+/,
  /(?<n>a)x|(?<n>b)y\k<n>/,
  /(a+)+b/,
  /(?:(a)|(b)|(c))+/d,
  /^.*x.*$/m,
  new RegExp("(?:a|".repeat(400) + "b" + ")c?".repeat(400)),
].map(({ source, flags }) => [source, flags]);
const texts = [
  "",
  "magenta",
  "for x in y do",
  "Some@one.EXAMPLE.org",
  "this and then a text of over sixteen letters",
  "one two: AND then a text of over sixteen letters",
  "say 'a\\'b' one two one 1234x byb 12bar",
  "ababcabcbbcaad",
  "\u65e5\u672c\u8a9e\u8a9e \u00c9t\u00e9\u03a9mega1 \u{1d49c}\u{1d49c}B\ud83d \u{1f600}",
  "a".repeat(20),
  "12 ".repeat(100) + "needle",
];

const LARGE_PATTERNS = `import { readFileSync } from "node:fs";
// In kilobytes, outside of the heap.
function allocated() {
  let sum = 0;
  for (const [, start, size] of readFileSync("/proc/self/smaps", "utf8").matchAll(/^(\\w+)-\\w+ [^]*?^Anonymous: +(\\d+)/gm))
    if (start.length > 10) sum += +size;
  return sum;
}
const word = n => (n * 2654435761 >>> 0).toString(36);
const before = allocated(), all = [];
for (let n = 0; n < +process.argv[2]; n++)
  all.push(new RegExp("\\\\b(?:" + Array.from({ length: 60 }, (_, k) => word(60 * n + k) + "\\\\s*(-?)\\\\d+").join("|") + ")"));
const count = () => all.filter((pattern, n) => pattern.test(word(60 * n + (n % 60)) + " 1")).length;
const isSmall = () => allocated() - before < 8000;
// Stowing only takes a small share of the time, but a rest does all at once.
async function rest(most) {
  for (let n = 0; n < most && !isSmall(); n++) {
    for (const end = performance.now() + 300; performance.now() < end; ) globalThis.last = new Array(1e5).fill(n);
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
}`;

describe.concurrent.skipIf(!hasTier)("stowed patterns", () => {
  test.each(["inference", "parts"])(
    "they match as before, --without %s",
    async without => {
      using cwd = tempDir("bun-static-stowed", {
        "cases.json": JSON.stringify({ patterns, texts }),
        "main.mjs": `import { readFileSync } from "node:fs";
const { patterns, texts } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const all = patterns.flatMap(([source, flags]) => ["", "g", "y"].map(flag => new RegExp(source, flags + flag)));
let count = 0;
for (let round = 0; round < 3; round++) {
  for (const text of texts)
    for (const pattern of all)
      console.log(JSON.stringify([pattern.exec(text), pattern.lastIndex, text.replace(pattern, "<$1>"), text.split(pattern, 3)]));
  // These take the places of the others.
  for (let n = 0; n < 1500; n++) count += new RegExp("^[a-z]+" + round + n + "|^" + n + " ").test(texts[n % texts.length]);
}
console.log(count);`,
      });
      const expected = await run(cwd, [bunExe(), "main.mjs", "cases.json"]);
      await build(cwd, "--without", without, "--with", "stowing", "--check");
      for (const BUN_STATIC_STRESS of ["", "0", "1"])
        expect(await run(cwd, ["./main", "cases.json"], { BUN_STATIC_STRESS })).toBe(expected);
    },
    300_000,
  );

  test.skipIf(isASAN || targetsASAN).each([
    ["--without inference --with stowing", true],
    ["--without inference", false],
  ])(
    "those that are seldom used take little memory if that is asked for, %s",
    async (flags, isSmall) => {
      using cwd = tempDir("bun-static-stowed", {
        "main.mjs": `${LARGE_PATTERNS}
const first = count();
await rest(${isSmall ? 20 : 2});
console.log(first, isSmall(), count());`,
      });
      await build(cwd, ...flags.split(" "));
      expect(await run(cwd, ["./main", "900"])).toBe(`900 ${isSmall} 900\n`);
    },
    300_000,
  );

  test.skipIf(isASAN || targetsASAN)(
    "a rest leaves those that have come back",
    async () => {
      using cwd = tempDir("bun-static-stowed", {
        "main.mjs": `${LARGE_PATTERNS}
count();
await rest(20);
const seen = [isSmall()];
for (let n = 0; n < 3; n++) {
  for (const end = performance.now() + 2000; performance.now() < end; ) globalThis.last = new Array(1e5).fill(count());
  await new Promise(resolve => setTimeout(resolve, 3000));
  seen.push(isSmall());
}
console.log(...seen);`,
      });
      await build(cwd, "--without", "inference", "--with", "stowing");
      expect(await run(cwd, ["./main", "900"])).toBe("true false false false\n");
    },
    300_000,
  );

  test.skipIf(isASAN || targetsASAN)(
    "those that answer each key stay as they are",
    async () => {
      using cwd = tempDir("bun-static-stowed", {
        "main.mjs": `${LARGE_PATTERNS}
let keys = 0;
process.stdin.setRawMode(true).on("data", async () => {
  if (++keys === 15 || process.argv[3] === "each") count();
  if (keys < 20) return void process.stdout.write("?");
  await rest(process.argv[3] === "each" ? 3 : 20);
  process.exit(10 + isSmall());
});
process.stdout.write("?");`,
      });
      await build(cwd, "--without", "inference", "--with", "stowing");
      const type = async (uses: string) => {
        await using terminal = new Bun.Terminal({ data: terminal => void terminal.write("a") });
        await using proc = Bun.spawn({ cmd: ["./main", "900", uses], cwd: String(cwd), env: bunEnv, terminal });
        return await proc.exited;
      };
      expect(await Promise.all([type("each"), type("once")])).toEqual([10, 11]);
    },
    300_000,
  );
});
