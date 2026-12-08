// Temporary: says why test-ffi-weakref-calls.js fails now and then on Windows arm64.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

function symbolizer() {
  const { dlopen } = require("node:ffi");
  const fn = (result: string, ...args: string[]) => ({ return: result, arguments: args });
  const base = dlopen("kernel32.dll", { GetModuleHandleW: fn("u64", "u64") }).functions.GetModuleHandleW(0n);
  const { SymInitialize, SymFromAddr } = dlopen("dbghelp.dll", {
    SymInitialize: fn("i32", "i64", "string", "i32"),
    SymFromAddr: fn("i32", "i64", "u64", "pointer", "pointer"),
  }).functions;
  SymInitialize(-1n, dirname(bunExe()), 1);
  return (offset: number) => {
    const info = Buffer.alloc(512);
    const into = Buffer.alloc(8);
    info.writeUInt32LE(88, 0);
    info.writeUInt32LE(120, 80);
    if (!SymFromAddr(-1n, base + BigInt(offset), into, info)) return `exe+${offset.toString(16)}`;
    return `${info.toString("latin1", 84, info.indexOf(0, 84))}+${into.readBigUInt64LE().toString(16)} (${offset.toString(16)})`;
  };
}

test.if(isWindows && process.arch === "arm64")(
  "what holds a callback that unrefCallback() let go",
  async () => {
    const built = Bun.spawnSync([bunExe(), join(import.meta.dir, "build-fixture-library.ts")], { env: bunEnv });
    expect(built.exitCode).toBe(0);
    const file = join(import.meta.dir, "../test/ffi/test-ffi-weakref-calls.js");
    const config = join(import.meta.dir, "../../../../bunfig.node-test.toml");
    const preload = join(import.meta.dir, "retained-callback.fixture.js");
    using dir = tempDir("retained-callback", {});
    const name = symbolizer();
    for (const [SAMPLE, seconds] of [
      ["plain", 12],
      ["0", 20],
      ["1", 60],
    ] as const) {
      const exits: Record<string, number> = {};
      let found = 0;
      for (let run = 0, end = Date.now() + seconds * 1000; found < 3 && Date.now() < end; run++) {
        const REPORT = join(String(dir), `${SAMPLE}-${run}.json`);
        const command = run % 2 ? "test" : "run";
        const output = openSync(`${REPORT}.txt`, "w");
        const child = Bun.spawn({
          cmd: [bunExe(), command, `--config=${config}`, ...(SAMPLE === "plain" ? [] : ["--preload", preload]), file],
          env: { ...bunEnv, BUN_TEST_DRAIN_EVENT_LOOP: "1", SAMPLE, REPORT },
          stdio: ["ignore", output, output],
          timeout: 4000,
        });
        child.unref();
        const exit = await Promise.race([child.exited, Bun.sleep(5000).then(() => "hung")]);
        closeSync(output);
        const key = `${command} ${exit}`;
        exits[key] = (exits[key] ?? 0) + 1;
        if (exits[key] === 1) console.log("OUTPUT", SAMPLE, key, readFileSync(`${REPORT}.txt`, "utf8").slice(0, 2000));
        if (!existsSync(REPORT)) continue;
        found++;
        const { message, heap, stacks } = JSON.parse(readFileSync(REPORT, "utf8"));
        console.log("RETAINED", message, JSON.stringify(heap));
        const hits = rows => rows.filter(row => String(row[1]).startsWith("TARGET"));
        for (const rows of stacks) console.log("SAMPLE", name(rows[0][1]), rows.length, hits(rows).join(" "));
        stacks.sort((a, b) => Math.sign(hits(b).length) - Math.sign(hits(a).length) || b.length - a.length);
        for (const rows of stacks.slice(0, 3)) {
          console.log(
            rows.map(([place, what]) => `${place} ${typeof what === "number" ? name(what) : what}`).join("\n"),
          );
        }
      }
      console.log("RESULT", JSON.stringify({ SAMPLE, found, exits }));
    }
  },
  170_000,
);
