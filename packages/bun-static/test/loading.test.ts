import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const CLI = join(import.meta.dir, "../cli.ts");
const build = (cwd: string, ...flags: string[]) =>
  run(cwd, bunExe(), CLI, "main.mjs", "-o", "main", "--sealed", "--without", "inference", ...flags);

const KEYS = [
  ...["", "a", "ab", "0", "__proto__", "é", "éé", "世", 'a":"b', "a\\", "a\n", "name", "names", "nameless"],
  ...[13, 14, 15, 16, 17, 29, 30, 31, 32, 33].flatMap(n => [
    "k".repeat(n),
    "k".repeat(n - 1) + "x",
    "kkkx".padEnd(n, "k"),
  ]),
];
function records(keys: string[]) {
  let seed = process.argv.length;
  const below = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
  const space = () => (below(8) ? "" : " \t\r  ".slice(below(5)));
  const plain = ["1", "-2.5", "null", "true", '""', '"x"', '"a\\"b"', '"é"', "[]", '"some longer piece of text"'];
  function value(depth: number): string {
    if (below(depth + 1)) return plain[below(plain.length)];
    const [count, first] = [below(20) ? below(4) : 30 + below(6), below(keys.length)];
    const key = (n: number) =>
      JSON.stringify(keys[count > 4 ? 11 + (n % 33) : below(6) ? (first + n) % keys.length : first]);
    const member = (n: number) => space() + key(n) + space() + ":" + space() + value(depth + count) + space();
    return "{" + Array.from({ length: count }, (_, n) => member(n)).join() + "}";
  }
  const attempt = (f: () => unknown) => {
    try {
      return JSON.stringify(f());
    } catch {
      return "error";
    }
  };
  for (let round = 0; round < 4000; round++) {
    const levels = below(4) ? 0 : below(11);
    const whole = '{"a":'.repeat(levels) + value(0) + "}".repeat(levels);
    const [at, bytes] = [below(whole.length), Buffer.from(whole)];
    const edited = whole.slice(0, at) + '",:} x\\'.charAt(below(8)) + whole.slice(at + below(2));
    const seen = [whole, whole.slice(0, at), edited].flatMap(text => [
      attempt(() => JSON.parse(text)),
      attempt(() => Bun.JSONL.parseChunk(Buffer.from(text)).values),
      attempt(() => Bun.JSONL.parseChunk(Buffer.from(text, "latin1")).values),
    ]);
    // What follows the range would complete it.
    seen.push(attempt(() => Bun.JSONL.parseChunk(bytes, 0, at).values));
    console.log(round, Bun.hash(seen.join()));
  }
}

describe.concurrent.skipIf(!hasTier)("loading data", () => {
  test.each([[[]], [["--check"]]])(
    "records whose keys have come before %j",
    async flags => {
      using cwd = tempDir("bun-static-loading", { "main.mjs": `(${records})(${JSON.stringify(KEYS)})` });
      await build(cwd, ...flags);
      expect(await run(cwd, "./main")).toBe(await run(cwd, bunExe(), "main.mjs"));
    },
    300_000,
  );
});

describe.concurrent.skipIf(!hasTier || isASAN)("a program that takes keys", () => {
  test.each([
    ["rests soon after its heap has grown", 0, 0, 0, "afterwards"],
    ["takes that rest even if the keys never stop", 0, 40, 0, "amid keys"],
    ["takes no other rest between two keys", 800, 40, 1e8, "afterwards"],
  ])(
    "%s",
    async (_, work, keys, ballast, when) => {
      using cwd = tempDir("bun-static-loading", {
        "main.mjs": `import { readFileSync } from "node:fs";
const size = () => /RssAnon:\\s+(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
let keys = 0, rounds = 0;
process.stdin.setRawMode(true).on("data", () => keys++);
while (process.cpuUsage().user < ${work}e3);
globalThis.ballast = new Uint8Array(${ballast} + keys).fill(1);
const blocks = Array.from({ length: 120 }, () => new Uint8Array(1e5).fill(1)), before = size();
blocks.length = 0;
for (; size() > before - 6 && rounds < 50; await Bun.sleep(100)) keys < ${keys} ? process.stdout.write("?") : rounds++;
process.exit(keys < ${keys} ? 11 : rounds < 50 ? 10 : 12);`,
      });
      // Trimming gives pages back too, once a busy machine makes the program seem to wait.
      await build(cwd, "--without", "inference,trimming");
      await using terminal = new Bun.Terminal({ data: terminal => void terminal.write("k") });
      await using proc = Bun.spawn({ cmd: ["./main"], cwd: String(cwd), env: bunEnv, terminal });
      expect(["afterwards", "amid keys", "never"][(await proc.exited) - 10]).toBe(when);
    },
    300_000,
  );
});

test.concurrent.skipIf(!hasTier || isASAN)(
  "a look for dead data does not put off the rest",
  async () => {
    using cwd = tempDir("bun-static-loading", {
      "main.mjs": `import { readFileSync } from "node:fs";
const size = () => /RssAnon:\\s+(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
// Only a rest merges these texts.
async function secondsUntilRest() {
  globalThis.texts = Array.from({ length: 50000 }, () => "x".repeat(400 + process.argv.length).toUpperCase());
  let seconds = 0;
  for (const before = size(); size() > before - 5 && seconds < 40; seconds++) await Bun.sleep(1000);
  return seconds;
}
const kept = (globalThis.kept = Array.from({ length: 3e6 }, (_, n) => ({ n, other: null })));
kept.forEach((item, n) => (item.other = kept[(n * 7919) % kept.length]));
await secondsUntilRest();
console.log(await secondsUntilRest());`,
    });
    await build(cwd, "--without", "inference,trimming");
    // It comes after 30 seconds, and the look after 11.
    expect(Number(await run(cwd, "env", "BUN_STATIC_MEMORY_MB=640", "./main"))).toBeLessThan(36);
  },
  300_000,
);

test.concurrent.skipIf(!hasTier).each([[[]], [["--no-bundle"]]])(
  "import.meta.require gives the built-in modules that are imported %j",
  async flags => {
    using cwd = tempDir("bun-static-loading", {
      "source.mjs": `
        import tls from "node:tls";
        const { require: load } = import.meta, from = meta => meta.require(process.argv[2]);
        console.log([import.meta.require("node:tls"), load("tls"), from(import.meta)].map(found => found === tls));
        console.log(load.name, load.resolve("node:tls"), typeof load.cache, typeof load("node:v8").serialize);`,
    });
    await run(cwd, bunExe(), "build", "--target=bun", "source.mjs", "--outfile=main.mjs");
    await build(cwd, ...flags);
    expect(await run(cwd, "./main", "tls")).toBe(await run(cwd, bunExe(), "main.mjs", "tls"));
  },
  600_000,
);
