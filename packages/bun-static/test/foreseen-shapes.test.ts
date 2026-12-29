import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const CLI = [bunExe(), join(import.meta.dir, "../cli.ts")];
const build = (cwd: string, flags: string) =>
  run(cwd, ...CLI, ...`main.mjs -o main --sealed --without inference ${flags}`.split(" "));
const NAMES = `const names = ${JSON.stringify(Array.from({ length: 200 }, (_, n) => "key" + n))};`;

const RANDOM = `${NAMES}
let seed = +process.argv[2];
const below = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
const pick = list => list[below(list.length)];
const others = [0, 1, 2, 15, 16, -1, "", "__proto__", "toJSON", "length", "name", 'a"b', "é", "日本", Symbol.toStringTag, Symbol("own"), process.argv[3]];
const key = () => (below(8) ? names[below(1 + below(1 + below(60)))] : pick(others));
class Point { x = 1; y = 2; }
const starts = [() => ({}), () => ({ key0: 1, key1: 2 }), () => Object.create(null), () => new Point(), () => [], () => () => {}, () => new Map(),
  () => JSON.parse('{"key2":1,"' + names[3 + below(4)] + '":2}')];
const recent = [{}];
const steps = [
  o => ((o[key()] = below(100)), o),
  o => ((o.key3 = 3), (o.key4 = 4), o),
  o => { for (let n = below(3), end = n + below(40); n < end; n++) o[names[n]] = n; return o; },
  o => Object.defineProperty(o, key(), { value: 5, enumerable: !below(2), writable: !below(2), configurable: !below(2) }),
  o => Object.defineProperty(o, key(), { get: () => 6, enumerable: true }),
  o => (delete o[key()], o),
  o => Object.assign(o, pick(recent)),
  o => ({ key5: 0, ...o, ...pick(recent) }),
  ({ key0, ...rest }) => rest,
  o => JSON.parse(JSON.stringify({ ...o })),
  o => (below(3) ? o : pick([Object.freeze, Object.seal, Object.preventExtensions])(o)),
];
for (let n = 0; n < 1500; n++) {
  let o = pick(starts)(), line = "";
  for (let left = below(7); left--; ) try { o = pick(steps)(o); } catch (error) { line += error.name; }
  for (const key in o) line += key + ",";
  for (const key of Reflect.ownKeys(o)) line += String(key) + JSON.stringify(Object.getOwnPropertyDescriptor(o, key));
  console.log(Bun.hash.crc32(line + JSON.stringify(o)), o.key0, o.key3, "key4" in o, Object.isExtensible(o), Object.isFrozen(o));
  recent[n % 8] = o;
}`;

describe.concurrent.skipIf(!hasTier)("--with shapes", () => {
  test.skipIf(isASAN || targetsASAN)(
    "a run finds those of the profile in the executable",
    async () => {
      const { RUNTIME } = await import("../src/runtime");
      using cwd = tempDir("bun-static-shapes", {
        "main.mjs": `import { readFileSync } from "node:fs";
${NAMES}
let count = 0, kilobytes = 0;
for (let first = 0; first < +process.argv[2]; first++) {
  const table = {};
  for (let n = 0; n < 150; n++) table[names[(first + n) % 200]] = n;
  count += Object.keys(table).length;
}
for (const [, start, size] of readFileSync("/proc/self/smaps", "utf8").matchAll(/^(\\w+)-\\w+ [^]*?^Anonymous: +(\\d+)/gm))
  if (parseInt(start, 16) >= ${RUNTIME.SHAPES} && parseInt(start, 16) < 2 ** 32) kilobytes += +size;
console.log(count, kilobytes < 400);`,
      });
      await build(cwd, "--record profile");
      await run(cwd, "./main", "200");
      for (const [flags, isSmall] of [
        ["--profile profile --with shapes --save-profile saved", true],
        ["--profile profile", false],
        ["--profile saved", false],
        ["--profile saved --with shapes", true],
      ] as const) {
        await build(cwd, flags);
        expect([flags, await run(cwd, "./main", "200")]).toEqual([flags, `30000 ${isSmall}\n`]);
      }
    },
    600_000,
  );

  test("a table of the characters of the input is not recorded", async () => {
    using cwd = tempDir("bun-static-shapes", {
      "main.mjs": `const counts = {};
for (const letter of process.argv[2]) counts[letter] = (counts[letter] ?? 0) + 1;
console.log(Object.keys(counts).join(""));`,
    });
    await build(cwd, "--record profile");
    const path = join(String(cwd), "profile.steps");
    async function stepsOf(input: string) {
      writeFileSync(path, "");
      expect(await run(cwd, "./main", input)).toBe(input + "\n");
      return readFileSync(path, "utf8");
    }
    expect(await stepsOf("qWzRtY")).toBe(await stepsOf("pLkMvB"));
  }, 300_000);

  test("objects behave as in Bun, with other input and with a wrong profile", async () => {
    using cwd = tempDir("bun-static-shapes", { "main.mjs": RANDOM });
    const input = "a key that only the input has";
    async function compare() {
      await build(cwd, "--profile profile --with shapes");
      for (const seed of ["1", "2", "3", "4"])
        expect(await run(cwd, "./main", seed, input)).toBe(await run(cwd, bunExe(), "main.mjs", seed, input));
    }
    await build(cwd, "--record profile");
    for (const seed of ["1", "2"]) await run(cwd, "./main", seed, input);
    await compare();
    expect(readFileSync(join(String(cwd), "main")).includes(input)).toBe(false);

    // Each shape also gets the steps of its neighbors, such as the key that it already has, and some nonsense.
    const path = join(String(cwd), "profile.steps");
    const lines = readFileSync(path, "utf8").split("\n").slice(0, -1).slice(0, 10_000);
    expect(lines.length).toBeGreaterThan(1000);
    const added = (n: number) => lines.at(n % lines.length)!.replace(/\d+/, "");
    const nonsense = (n: number) =>
      [` 0 ${2 ** (n % 32)}`, ` ${n % 50} ${2 ** (n % 32)}`, " 1 0 1 0", " 3"][n % 7] ?? "";
    const wrong = lines.flatMap((line, n) =>
      [added(n), added(n - 1), added(n + 1), added(7 * n), nonsense(n)].map(rest => parseInt(line) + rest + "\n"),
    );
    writeFileSync(path, wrong.join(""));
    await compare();
  }, 600_000);
});
