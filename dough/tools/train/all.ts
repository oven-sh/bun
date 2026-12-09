// What the complete executable is trained with. None of it is what its speed is measured with. Each kind of work counts alike, however long it takes.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { workForTools } from "./tools.ts";

const LESS: Record<string, number> = { dough: 0.3, cc: 0.3, start: 0.2, tiers: 0.3, language: 0.5, codecs: 0.3, databases: 0.5, pictures: 0.3, papers: 0.3, cli: 0.7, c: 0.3 };
const TESTS = {
  node: "path util buffer.test.js events stream url zlib crypto fs/fs.test.ts http/node-http.test.ts net process child_process assert string_decoder timers",
  web: "url encoding fetch/fetch.test.ts fetch/body.test.ts streams websocket html workers/structured-clone.test.ts workers/worker.test.ts",
  bun: "http/serve.test.ts util glob sqlite shell/bunshell.test.ts spawn/spawn.test.ts test/expect.test.js css yaml toml md resolve",
  bundler: "transpiler esbuild/default.test.ts esbuild/css.test.ts bundler_edgecase.test.ts",
  cli: "install/bun-install.test.ts install/bun-add.test.ts install/bun-lock.test.ts install/isolated-install.test.ts run/run-eval.test.ts check/check.test.ts",
};

async function each<T>(all: T[], atOnce: number, todo: (one: T) => Promise<void>): Promise<void> {
  const left = [...all];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let one = left.shift(); one !== undefined; one = left.shift()) await todo(one);
  }));
}

export async function train(exe: string, counts: string, repository: string, tree: string, tmp: string): Promise<void> {
  const kinds = tmp + "/kinds", made = tmp + "/made", home = tmp + "/home", began = performance.now();
  for (const path of [kinds, made, home]) rmSync(path, { recursive: true, force: true }), mkdirSync(path, { recursive: true });
  const usual = { PATH: process.env.PATH!, HOME: home, TMPDIR: tmp, DOUGH_NATIVE: "0", DOUGH_PUSHY: "1", BUN_ENABLE_CRASH_REPORTING: "0", DO_NOT_TRACK: "1" }, alone = { ...usual, DOUGH_TIER: "" };

  /** The executable adds to the file whose name it was built with. */
  async function run(kind: string, seconds: number, cmd: string[], env: Record<string, string> = alone, cwd: string = tree, room: string[] = ["--dev-bind", "/", "/"]): Promise<void> {
    writeFileSync(`${kinds}/${kind}`, "", { flag: "a" });
    const inside = ["bwrap", ...room, "--unshare-net", "--bind", `${kinds}/${kind}`, counts, "timeout", "-s", "INT", "-k", "20", String(seconds), ...cmd];
    await Bun.spawn({ cmd: inside, env, cwd, stdio: ["ignore", "ignore", "ignore"] }).exited;
  }
  const done = (what: string) => (): void => console.log(`${Math.round((performance.now() - began) / 1000)} s: ${what}`);

  async function compilers(): Promise<void> {
    await run("dough", 900, [exe, "dough", ".", "engine/test262.ts", made + "/a.c"], { ...alone, DOUGH_THREADS: "4" });
    await run("cc", 900, [exe, "cc", "-O2", "-w", made + "/a.c", "-o", made + "/a.out"], { ...alone, DOUGH_THREADS: "4" });
  }

  async function tools(): Promise<void> {
    const all = workForTools(repository, tree, made);
    for (const processors of ["0", "0-3"]) for (const [kind, where, words] of all) await run(kind, words[0] === "build" ? 60 : 120, ["taskset", "-c", processors, exe, ...words], alone, where);
  }

  async function tests(): Promise<void> {
    const out = counts.slice(0, counts.lastIndexOf("/")), hidden = ["/tmp", "/run", "/root", "/home", "/mnt"].flatMap(path => ["--tmpfs", path]);
    const room = ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", ...hidden, "--bind", out, out, "--symlink", exe, "/tmp/bin/bun", "--symlink", exe, "/tmp/bin/bunx", "--dir", "/tmp/home"];
    room.push("--overlay-src", repository, "--tmp-overlay", repository, "--chdir", repository, "--unshare-pid", "--unshare-ipc", "--die-with-parent", "--new-session");
    const env = { ...alone, PATH: "/tmp/bin:/usr/bin:/bin", HOME: "/tmp/home", TMPDIR: "/tmp", USER: "tester", BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1" };
    const all = Object.entries(TESTS).flatMap(([kind, names]) => names.split(" ").map(name => [kind, `test/${kind === "bundler" || kind === "cli" ? "" : "js/"}${kind}/${name}`]));
    for (const [, path] of all) if (!existsSync(`${repository}/${path}`)) throw new Error(path + " is not there");
    await each(all, 8, ([kind, path]) => run(kind, 90, [exe, "test", "--timeout=20000", path], env, repository, room));
  }

  async function large(): Promise<void> {
    const cmd = [exe, "compiler/main.ts", ".", "compiler/main.ts", made + "/b.c"];
    await run("large", 60, cmd);
    await run("tiers", 100, cmd, usual);
    await Bun.sleep(100_000);
    await run("large copies", 60, cmd, usual);
  }

  async function lessons(): Promise<void> {
    const keys = repository + "/test/js/node/test/fixtures/keys/agent1-", env = { ...alone, KEY: keys + "key.pem", CERT: keys + "cert.pem", REPOSITORY: repository };
    const all = readdirSync(tree + "/tools/train").filter(name => name.endsWith(".js") && !/^(common|install|packages|testing)\./.test(name));
    for (const name of all) {
      const cmd = [exe, "--no-install", "tools/train/" + name], kind = /^(tables|databases|pages|papers|pictures|intl|codecs|language)/.exec(name)?.[0] ?? "network";
      await run(kind, 90, cmd, env);
      if (kind === "language") await run(kind, 90, cmd, { ...env, DOUGH_PLAIT_AFTER: "0" });
      if (kind === "pictures") await run(kind, 90, cmd, { ...env, DOUGH_CPU_WITHOUT: "avx512" });
    }
    for (const name of ["install", "testing"]) await run(name, 120, [process.execPath, `tools/train/${name}.js`, exe]);
    await run("pm", 120, [process.execPath, "tools/train/install.js", exe, "pm"]);
  }

  /** First runs. What would be kept for the next one is learnt above. */
  async function filesOfC(): Promise<void> {
    const cache = made + "/c", env = { ...alone, DOUGH_CACHE: cache, C_INCLUDE_PATH: made }, tcc = repository + "/vendor/tinycc";
    const all = readdirSync(tree + "/tests/cc").filter(name => name.endsWith(".c")).map(name => `${tree}/tests/cc/${name}`);
    writeFileSync(made + "/config.h", '#define TCC_VERSION "0"\n#define TCC_TARGET_X86_64 1\n');
    writeFileSync(made + "/added.c", "#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nsize_t twice(const char *s) { return 2 * strlen(s); }\n");
    await run("cc", 20, [exe, all[0]], env);
    chmodSync(cache, 0o500);
    for (const file of all) await run("c", 20, [exe, file], env);
    for (const file of all.slice(0, 4)) await run("c", 20, [exe, tcc + "/tcc.c", "-B" + tcc, "-I" + tcc + "/include", "-c", file, "-o", made + "/c.o"], env);
    for (let i = 0; i < 20; i++) await run("c", 5, [exe, "-e", `require("${made}/added.c").twice("a")`], env);
    chmodSync(cache, 0o700);
  }

  async function small(): Promise<void> {
    const source = readFileSync(repository + "/src/jsc/bindings/sqlite/sqlite3.c");
    for (const [name, bytes] of [["dough-bench-source.c", source], ["dough-bench-source.c.gz", Bun.gzipSync(source)]] as const) {
      rmSync("/tmp/" + name, { force: true });
      writeFileSync("/tmp/" + name, bytes, { flag: "wx" });
    }
    await each(readdirSync(tree + "/bench").filter(name => name.endsWith(".ts") && !/harness|-bun|run/.test(name)), 14, async name => {
      const cmd = [exe, "bench/" + name];
      await run("woven", 2, cmd, { ...alone, DOUGH_WEAVE_AFTER: "1000000000" });
      await run("plaits", 4, cmd);
      await run("tiers", 15, cmd, usual);
      await Bun.sleep(25_000);
      await run("copies", 5, cmd, usual);
    });
    await each(readdirSync(tree + "/tests/js").filter(name => name.endsWith(".js")), 6, name => run("language", 20, [exe, "tests/js/" + name]));
    writeFileSync(made + "/empty.js", "");
    for (let i = 0; i < 40; i++) await run("start", 5, [exe, "-e", "1"]), await run("start", 5, [exe, made + "/empty.js"]);
  }

  await Promise.all([compilers, tools, tests, large, lessons, filesOfC, small].map(todo => todo().then(done(todo.name))));
  Bun.spawnSync(["pkill", "-f", exe]);
  const size = readFileSync(counts + ".keys", "latin1").split("\n").reduce((sum, line) => sum + (parseInt(line) || 0), 0), sums = new Float64Array(size);
  for (const kind of readdirSync(kinds).sort()) {
    const bytes = readFileSync(`${kinds}/${kind}`), found = new BigUint64Array(new Uint8Array(bytes.subarray(0, 8 * Math.min(size, Math.floor(bytes.length / 8)))).buffer);
    const total = found.reduce((sum, n) => sum + Number(n), 0), weight = ((LESS[kind] ?? 1) * 2e10) / total;
    console.log(`${kind}: ${Math.round(total / 1e6)} million`);
    if (total === 0) throw new Error(`nothing has been counted for ${kind}`);
    found.forEach((n, i) => void (n > 0n && (sums[i] += Number(n) * weight)));
  }
  writeFileSync(counts, BigUint64Array.from(sums, sum => BigInt(Math.ceil(sum))));
}
