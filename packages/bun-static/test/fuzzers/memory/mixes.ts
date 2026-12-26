// Programs that keep texts, bytes, records, tables and symbols for long, pass them through each other and through the engine,
// while memory turns short and plentiful again. Their first steps run during the build. See mixes.txt.

import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { build, canStress, count, crashOf, directory, kindOf, modes, randomOf, run, sectionsOf } from "./harness";

export function mixOf(seed: number, mode: string) {
  const below = randomOf(seed);
  const pick = <T>(all: T[]) => all[below(all.length)];
  const isDynamic = mode !== "inferred" && below(4) > 0;
  const allowed = { "~": isDynamic, "%": below(3) > 0, "!": isDynamic && below(3) > 0 };
  const [pure, all] = [{ ...allowed, "%": false, "!": false }, allowed].map(given => sectionsOf("mixes.txt", given));
  // With fewer kinds of lines, more programs stay closed, and more objects have an owner.
  const share = 2 + below(7);
  const hostShare = pick([1, share]);
  const plain = new Set(Object.values(pure).flat());
  const isChosen = (line: string, n: number) =>
    n < 2 || Bun.hash.xxHash32(line, seed) % 8 < (plain.has(line) ? share : hostShare);
  const expand = (kind: string, depth: number, from: typeof all, waits: boolean, locals: string[]): string => {
    const known = locals.filter(name => name[0] === kind);
    if (known.length && !below(3)) return pick(known);
    const lines = from[kind].filter((line, n) => (depth > 0 ? isChosen(line, n) : n < 2));
    const line = pick(lines.filter(line => waits || !line.includes("await")));
    // A line may have closures.
    const inner = waits && !line.includes("=>");
    return line.replace(/@(\w)/g, (_, kind) => expand(kind, depth - 1 - below(2), from, inner, locals));
  };
  const [early, waiting, total] = [8, 24, 32];
  const actions = Array.from({ length: total }, (_, n) => {
    const locals: string[] = [];
    const next = (kind: string) => expand(kind, 2 + below(3), n < early ? pure : all, n >= waiting, locals);
    const lines = Array.from({ length: 1 + below(5) }, (_, k) => {
      if (below(2)) return next("X");
      const kind = pick([..."SSBBRRNLY"]);
      const line = `const ${kind + k} = ${next(kind)};`;
      return (locals.push(kind + k), line);
    });
    const pools = { S: "texts", B: "bytes", R: "records", N: "nodes", L: "lists", Y: "symbols" };
    const sums = { S: "ofText", B: "ofBytes", R: "ofRecord", N: "ofNode", L: "ofList", Y: "" };
    for (const name of locals) {
      const [pool, sum] = [pools, sums].map(names => names[name[0] as "S"]);
      lines.push(sum && below(2) ? `add(${sum}(${name}));` : `${pool}[at(${pool})] = ${name};`);
    }
    return `${n < waiting ? "" : "async "}function a${n}() {\n  ${lines.join("\n  ")}\n}`;
  });
  const choice = (name: string, from: number, to: number) =>
    `function ${name}(n) { ${actions.map((_, n) => (n >= from && n < to ? `if (n === ${n}) return a${n}(); ` : "")).join("")}}`;
  const body = actions.join("\n");
  const evaluate = pick(["(0, eval)", "(0, eval)", "vm.runInThisContext"]);
  const host = all.host.filter(line => body.includes(/const (\w+)/.exec(line)![1])).join("\n");
  const rest = [
    ...all.world,
    body,
    choice("actEarly", 0, early),
    choice("act", 0, waiting),
    choice("actLater", waiting, total),
    `const WAITING = ${waiting}, COUNT = ${total};`,
    `for (let n = ${pick([0, 20, 200])}; n--; ) actEarly(r(${early}));`,
    host.replace("EVALUATE", evaluate),
    ...all.main,
  ].join("\n");
  const imports = {
    "Database(": '{ Database } from "bun:sqlite"',
    "serialize(": '{ serialize, deserialize } from "node:v8"',
    "fs.": 'fs from "node:fs"',
    "zlib.": 'zlib from "node:zlib"',
    "AsyncLocalStorage": '{ AsyncLocalStorage } from "node:async_hooks"',
    "net.": 'net from "node:net"',
    "createHash(": '{ createHash } from "node:crypto"',
    "createCipheriv(": '{ createCipheriv } from "node:crypto"',
    "vm.": 'vm from "node:vm"',
  };
  const needed = Object.entries(imports).filter(([use]) => rest.includes(use));
  return needed.map(([, what]) => `import ${what};\n`).join("") + rest + "\n";
}

/** Containers of three kinds that the build has filled are changed, replaced and dropped. */
export function imageOf(seed: number) {
  const below = randomOf(seed);
  const all = sectionsOf("images.txt", {});
  const expand = (text: string): string =>
    text.replace(/@(\w)/g, (_, kind) => expand(all[kind][below(all[kind].length)]));
  const operations = Array.from({ length: 5 + below(10) }, () => expand("() => { @X }"));
  return [
    expand(all.world.join("\n")).replace("SEED", `${seed}`),
    ...Array.from({ length: below(25) }, () => `(${operations[below(operations.length)]})();`),
    ...all.main,
    `main(+process.argv[2], [\n${operations.join(",\n")}\n]);\n`,
  ].join("\n");
}

export const mixes = (seed: number, cwd: string) => compare(mixOf, seed, cwd);
export const images = (seed: number, cwd: string) => compare(imageOf, seed, cwd);

async function compare(generate: typeof mixOf, seed: number, cwd: string) {
  const below = randomOf(-seed);
  const pick = <T>(all: T[]) => all[below(all.length)];
  const [file, exe, mode] = [join(cwd, "mix.mjs"), join(cwd, "mix"), pick(modes)];
  const tool = pick(process.env.TOOLS?.split(",") ?? (canStress ? ["stress"] : ["none", "check", "inspector"]));
  await Bun.write(file, generate(seed, mode));
  const settings: Record<string, string> = tool === "inspector" ? { BUN_STATIC_INSPECT: "1" } : {};
  if (tool !== "inspector" && !below(6)) settings.BUN_STATIC_ACT_LARGE = "1";
  const report = (what: string, how: string) => {
    copyFileSync(file, join(directory, seed + ".mjs"));
    console.log([what, mode, tool, JSON.stringify(settings), how, join(directory, seed + ".mjs")].join("\t"));
    count("findings");
  };
  const built = await build(file, exe, mode, tool === "check", ["1", "300", "1", "16", "0", "0", exe], settings);
  if (built.code) return mode === "inferred" ? count("not built") : report("not built", built.stderr.slice(0, 200));
  count(kindOf(built));
  for (let round = 0; round < Number(process.env.ROUNDS ?? 8); round++) {
    const isReal = tool === "none";
    const ballast = pick(isReal ? [0, 0, 60, 200] : tool === "inspector" ? [0] : [0, 0, 60]);
    const [scale, slots] = [below(5), pick(isReal ? [16, 200, 2000] : [8, 16, 100])];
    // A long run shows what is never freed.
    const steps = isReal ? [300000, 100000, 30000, 12000, 12000][scale] : 1000;
    const unused = isReal ? pick([0, 0, 0, 560]) : 0;
    const args = [1 + below(1e6), steps, scale, slots, ballast, unused, exe].map(String);
    const env: Record<string, number> = {};
    if (!isReal) env[tool === "inspector" ? "BUN_STATIC_INSPECT" : "BUN_STATIC_STRESS"] = 1 + below(1e6);
    // The sanitizer and the inspector take more addresses.
    const bound = canStress || tool === "inspector" ? "" : pick(["", "", "ulimit -d 3000000;", "ulimit -v 4000000;"]);
    const expected = await run([process.execPath, file, ...args], cwd, {}, 15e3);
    if (expected.timedOut) return count("too slow for Bun");
    if (expected.code) return report("fails in Bun: " + /^\w*[eE]rror.*/m.exec(expected.stderr), args.join(" "));
    const limit = tool === "inspector" ? 0 : pick([0, 0.7, 1]) * expected.maxRSS;
    if (limit) env.BUN_STATIC_MEMORY_MB = Math.round(limit / 2 ** 20);
    const isFair = isReal && !settings.BUN_STATIC_ACT_LARGE && (limit === 0 || limit === expected.maxRSS);
    if (!isFair) env.BUN_STATIC_KEEP_CLIENTS = 1;
    const result = await run(["sh", "-c", bound + 'exec "$@"', "sh", exe, ...args], cwd, env, 90e3);
    count("runs");
    const how = [bound, ...Object.entries(env).map(pair => pair.join("=")), ...args.slice(0, -1)].join(" ");
    if (result.timedOut && !isFair && expected.stdout.startsWith(result.stdout)) return count("too slow");
    const error = result.timedOut ? "no end" : /^\w*[eE]rror.*/m.exec(result.stderr)?.[0];
    const [time, memory] = [result.seconds / (expected.seconds + 0.2), result.maxRSS / expected.maxRSS];
    const cost =
      isFair &&
      !unused &&
      (time > 5 || memory > 1.25) &&
      `${time.toFixed(1)} times the time, ${memory.toFixed(2)} times the memory`;
    const finding = crashOf(result) ?? (result.stdout !== expected.stdout ? (error ?? "another output") : cost);
    if (finding) return (await Bun.write(join(directory, seed + ".txt"), result.stderr), report(finding, how));
  }
}
