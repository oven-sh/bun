import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { plant } from "./plant";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  if (isASAN) cmd = ["setarch", "-R", ...cmd];
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}
const build = (cwd: string, flags: string[], env = {}) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags], env);

const SOURCE = `import { Readable } from "node:stream";
import { parse } from ${JSON.stringify(Bun.resolveSync("acorn", import.meta.dir))};
const rotate = (x, n) => (x << n) | (x >>> (32 - n));
async function handle(text) {
  let hash = 0;
  for await (const line of Readable.from(text.split(";")))
    for (const { type } of parse(line, { ecmaVersion: 2022 }).body.filter(node => node.end))
      for (let i = 0; i < type.length; i++) hash = rotate(hash, 5) ^ type.charCodeAt(i);
  return hash;
}
let sum = 0;
for (let n = 0; n < +process.argv[2]; n++) sum += await handle("let a = [1, 'b']; if (a) f(a.c + " + n + ")");
console.log(sum);`;

let logs = 0;
/** The blocks that a build emits with fast paths, and those that it only emits without. */
async function heats(cwd: string, flags: string[]) {
  const log = join(`${cwd}`, `heats${logs++}`);
  // Without "dist", the system library is emitted too.
  await build(cwd, flags, { BUN_STATIC_HEAT_LOG: log, BUN_STATIC_DIST: join(`${cwd}`, "none") });
  expect(await run(cwd, ["./main", "500"])).toBe(await run(cwd, [bunExe(), "main.mjs", "500"]));
  const text = await Bun.file(log).text();
  const [cold, hot] = [/^\S+(?= 0)/gm, /^\S+(?= 1)/gm].map(pattern => new Set(text.match(pattern)));
  return { hot, cold: cold.difference(hot) };
}

describe.concurrent.skipIf(!hasTier)("a profile takes no fast path from a block", () => {
  for (const flags of [["--sealed"], ["--without", "inference"]])
    test.each([0, 1, 300])(`${flags.join(" ")}, %d rounds`, async rounds => {
      using cwd = tempDir("bun-static-floor", { "main.mjs": SOURCE });
      const { hot } = await heats(cwd, flags);
      expect(hot.size).toBeGreaterThan(1000);
      await build(cwd, [...flags, "--record", "profile"]);
      await run(cwd, ["./main", `${rounds}`]);
      const lost = async (...more: string[]) =>
        hot.intersection((await heats(cwd, [...flags, "--profile", "profile", ...more])).cold);
      expect([...(await lost())]).toEqual([]);
      if (!rounds) expect((await lost("--without", "floor")).size).toBeGreaterThan(1000);
    });
});

/** For each function of a sealed program, the stubs that it calls and the functions that it has copies of. */
async function emitted(source: string, isProfiled: boolean) {
  using cwd = tempDir("bun-static-floor", { "main.mjs": source });
  const log = join(`${cwd}`, "log");
  const note = (what: string) => `$&
    let outermost = this.#body;
    while (outermost.call) outermost = outermost.call.outer;
    if (!outermost.flow.lowering.part.isSystem)
      process.getBuiltinModule("fs").appendFileSync(${JSON.stringify(log)}, outermost.flow.code.name + " " + ${what} + "\\n");`;
  const cli = plant(
    `${cwd}`,
    ["emit.ts", /^  #stub\(name.*/m, note("name")],
    ["emit.ts", /^  #inline\([^]*?\): Value \{/m, note("flow.code.name")],
  );
  if (isProfiled) {
    await build(cwd, ["--sealed", "--record", "profile"]);
    await run(cwd, ["./main"]);
  }
  await run(cwd, [bunExe(), cli, "main.mjs", "-o", "main", "--sealed", ...(isProfiled ? ["--profile=profile"] : [])]);
  expect(await run(cwd, ["./main", "all"])).toBe(await run(cwd, [bunExe(), "main.mjs", "all"]));
  const text = await Bun.file(log).text();
  return (name: string) => [...new Set(text.match(new RegExp(`(?<=^${name} ).*`, "gm")))];
}

describe.concurrent.skipIf(!hasTier)("a guess does not get in the way", () => {
  test("of a call that the profile has seen", async () => {
    const within = await emitted(
      `const guessed = (x, n) => (x << n) | (x >>> (32 - n));
      const seen = (a, b) => a ^ (b >>> 3);
      function mix(isRare, hash) {
        for (let n = 0; n < 5000; n++) {
          if (isRare) { ${"hash = guessed(hash, n);".repeat(300)} }
          hash = seen(hash, n);
        }
        return hash;
      }
      console.log(mix(process.argv[2], 1), mix(false, 2));`,
      true,
    );
    expect(within("mix")).toEqual(expect.arrayContaining(["guessed", "seen"]));
  });

  test("of a small frame", async () => {
    const within = await emitted(
      `function sum(list) {
        let all = 0;
        for (const x of list) for (const y of list) for (const z of list) all += x * y * z;
        return all;
      }
      const withList = (x, y) => sum([x, y]) + 1;
      const plain = x => x + 1;
      function descend(isRare, depth) {
        if (isRare) return withList(depth, 1) + plain(depth);
        return depth && descend(isRare, depth - 1) + 1;
      }
      let all = 0;
      for (let n = 0; n < 5000; n++) all += descend(process.argv[2], 5) + withList(n, 2);
      console.log(all);`,
      true,
    );
    expect(within("descend")).toContain("plain");
    expect(within("descend")).not.toContain("withList");
  });

  test("of methods that cannot be on a menu", async () => {
    const within = await emitted(
      `class Some { x = 1; has(x) { return x === this.x; } }
      class None { y = 1; has() { return false; } }
      const [instances, tables] = [[new Some(), new None()], [new Set([1]), new Map()]];
      const ofInstance = n => instances[n & 1].has(1) + 1;
      const ofTable = n => tables[n & 1].has(1) + 1;
      let all = 0;
      for (let n = process.argv.length; n < 5000; n++) all += ofInstance(n) + ofTable(n);
      console.log(all);`,
      true,
    );
    expect(within("ofInstance")).toContain("get_method");
    expect(within("ofTable")).toContain("get");
    expect(within("ofTable")).not.toContain("get_method");
  });

  test("of a method that is only named like one of arrays", async () => {
    const within = await emitted(
      `class Some { x = 1; map(f) { return f(this.x); } }
      class None { map() { return 0; } }
      const [options, tables] = [[new Some(), new None()], [new Set([1]), new Map()]];
      const lists = JSON.parse("[[1], [" + process.argv.length + "]]");
      let all = 0;
      const ofOption = n => options[n & 1].map(x => (all += x));
      const ofTable = n => tables[n & 1].forEach(x => (all += x));
      const ofParsed = n => lists[n & 1].map(x => (all += x));
      const ofEither = n => (n & 1 ? lists[0] : [n]).map(x => (all += x));
      for (let n = 0; n < 4; n++) ofOption(n), ofTable(n), ofParsed(n), ofEither(n);
      console.log(all);`,
      false,
    );
    const walks = (name: string) => within(name).some(stub => /sealed_(map|for_each)/.test(stub));
    expect(["ofOption", "ofTable", "ofParsed", "ofEither"].filter(walks)).toEqual(["ofParsed", "ofEither"]);
  });

  test("of an item in the frame, which is pushed onto a string", async () => {
    using cwd = tempDir("bun-static-floor", {
      "main.mjs": `function fill(count) {
        const text = "a" + count;
        for (let n = 0; n < 100; n++) {
          const item = [n];
          text.push(item);
        }
      }
      for (let n = 0; n < +process.argv[2]; n++)
        try { fill(n); } catch (error) { console.log(error.name); }`,
    });
    await build(cwd, ["--sealed", "--without", "inference", "--check"]);
    expect(await run(cwd, ["./main", "1"])).toBe("TypeError\n");
  });
});
