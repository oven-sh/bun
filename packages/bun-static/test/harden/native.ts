// Strings, JSON, bytes, patterns, shortcuts of built-ins, threads, sockets and the bridge, against plain Bun. It needs the ordinary build.
//
// A program has more than a thousand operations, and each run applies a few of them to values that live on, so that builds take little
// of the time. KINDS picks one of the mixtures below. With KINDS=cost, it also reports the cliffs that DEVELOPING.md lists.

import { readFileSync, writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { startCompilerIn } from "../../src/bootstrap";
import {
  build,
  cannotCheck,
  count,
  directory,
  finding,
  finish,
  inParallel,
  left,
  randomFor,
  run,
  seed,
  type Outcome,
} from "./common";
import { SETTLED_ZONES } from "./native/data.js";
import { programFor } from "./native/programs";

const MIXTURES =
  "plain sum plain,sum,task plain cost sum plain plain,engine plain,sum cost plain sum odd task limit plain cost pattern worst relatives plain,plain,plain,loss,engine,engine".split(
    " ",
  );
const SEALED = ["--without", "inference", "--sealed"];
const BUILDS = {
  recording: [...SEALED, "--record", "profile"],
  unsealed: ["--without", "inference"],
  product: [...SEALED, "--profile", "profile"],
  checked: [...SEALED, "--profile", "profile", "--check"],
};
type Name = keyof typeof BUILDS;
type Settings = Record<string, string>;
const settingsOfBuild = (name: Name): Settings =>
  name === "product" || name === "unsealed"
    ? { BUN_STATIC_INSPECT: "1" }
    : { BUN_STATIC_MATCHER_BUDGET: "1500", BUN_STATIC_PACK_ALL: "1" };
const spelled = (env: Settings) =>
  Object.entries(env)
    .map(([name, value]) => `${name}=${value} `)
    .join("");

const [SECONDS_PER_PROGRAM, TIMEOUT, MAX_FINDINGS] = [150, 90, Number(process.env.MAX_FINDINGS ?? 10)];
const PORTABLE = process.arch === "x64" ? ["westmere", "haswell"] : [];
const ZONES = [...SETTLED_ZONES, "Asia/Almaty", "America/Asuncion", "America/Scoresbysund"];
const KNOWN_CLIFFS = /^loop|RGI_Emoji/;

let [reported, atLimits] = [0, 0];
class Program {
  cwd = directory();
  ready = new Set<Name>();
  text: ReturnType<typeof programFor>;
  constructor(seed: number) {
    this.text = programFor(seed);
    for (const [name, text] of Object.entries(this.text.files)) writeFileSync(join(this.cwd, name), text);
  }
  async #build(name: Name) {
    const { status, stderr } = await build(["main.js", "-o", name, ...BUILDS[name]], {
      cwd: this.cwd,
      env: settingsOfBuild(name),
    });
    if (status === 0) this.ready.add(name);
    else if (status !== "cut") finding(`the build "${name}" fails`, stderr, this.text.files);
  }
  /** The runs that train it are cases too. */
  async prepare() {
    await this.#build("recording");
    if (!this.ready.has("recording")) return this;
    const train = (...args: string[]) => this.check(["0", ...args], [["recording", {}]]);
    await Promise.all([
      this.#build("unsealed"),
      train("plain,plain,plain,sum", "50")
        .then(() => train("plain,odd,pattern,task,engine", "6"))
        .then(() => train("worst,relatives", "20")),
    ]);
    await Promise.all([this.#build("product"), this.#build("checked")]);
    return this;
  }
  #run = (command: string[], env: Settings, timeout = TIMEOUT) =>
    run(command, { cwd: this.cwd, timeout, env: { BUN: process.execPath, BUN_STATIC_STATS: "1", ...env } });
  #reference = (args: string[], env: Settings, timeout?: number) =>
    this.#run([process.execPath, "main.js", ...args], { IS_REFERENCE: "1", ...env }, timeout);
  #interpreted = (args: string[], env = {}) =>
    this.#reference(args, { ...env, BUN_JSC_useRegExpJIT: "0", BUN_JSC_useDFGJIT: "0" });

  async check(args: string[], variants: [Name, Settings][]) {
    const zone = { TZ: ZONES[+args[0] % ZONES.length] };
    const expected = await this.#reference(args, zone, TIMEOUT / 9);
    if (expected.status === 1 && /^(Type|Reference|Syntax)Error/m.test(expected.stderr))
      cannotCheck(`a case of the kinds ${args[1]} throws in Bun`);
    if (expected.status !== 0 && args[0] !== "0")
      return count(expected.status === "cut" ? "cut short" : "too much for Bun");
    for (const [name, env] of variants) {
      if (!this.ready.has(name)) continue;
      const log = Bun.file(join(this.cwd, crypto.randomUUID()));
      const got = await this.#run(["./" + name, ...args], { ...env, ...zone, BUN_STATIC_INSPECTED: log.name! });
      if (got.status === "cut" || expected.status !== 0) return;
      const hasEngine = got.stderr.includes("starting the engine");
      (count("cases"), count("steps", +(/(\d+) \S+ \S+\n$/.exec(got.stdout)?.[1] ?? 0)));
      // Or it would compare Bun with Bun.
      if (hasEngine === args[1].includes("engine") || args[1] === "odd")
        (count("reached"), count(`of kind ${args[1].split(",").at(-1)}`));
      for (const [, n, what] of /^fences: (.*)/m.exec(got.stderr)?.[1].matchAll(/(\d+) ([^,]+)/g) ?? [])
        count(what, +n);
      if (log.size) (count("inspected collections", Buffer.from(await log.bytes()).readUInt32LE()), await log.delete());
      if (got.status === 0 && got.stdout === expected.stdout) continue;
      if (got.status === 0) {
        const again = await this.#interpreted(args, zone);
        if (again.stdout !== expected.stdout)
          return count(again.status === "cut" ? "cut short" : "in which Bun differs from itself");
      }
      const [lines, theirs] = [got, expected].map(({ stdout }) => stdout.split("\n").slice(0, -1));
      const at = lines.findIndex((line, n) => line !== theirs[n]);
      const [step = "0", operation] = lines.at(at)?.split(" ") ?? [];
      const cause = at < 0 ? endOf(got) : `a wrong result of ${this.text.bodies[+operation] ?? "making data"}`;
      return this.#report(
        cause,
        name,
        [...args, step],
        { ...env, ...zone },
        "The last argument shows that step, and is not needed.\n" + got.stderr.slice(-900),
      );
    }
  }

  /** One huge input or one long loop. See native/costs.js. */
  async checkCost(number: number) {
    const first = await this.#reference([`${number}`, "cost", number % 5 ? "300000" : "3000000"], {}, 2);
    const expected = first.status === 0 && JSON.parse(first.stdout);
    if (!expected || expected.time > 500 || expected.peak > 600 || !this.ready.has("product")) return;
    const [args, env] = [[`${number}`, "cost", `${expected.size}`], { BUN_STATIC_INSPECT: "0" }];
    const what = expected.described
      .join(", ")
      .replace(/^loop (\d+)/, (_: string, n: number) => "loop " + this.text.loops[n]);
    const isStrict = process.env.KINDS || !KNOWN_CLIFFS.test(what);
    const outcome = await this.#run(["./product", ...args], env, isStrict ? TIMEOUT / 2 : 2);
    if (
      outcome.status === "cut" ||
      (!isStrict && (outcome.status === "timeout" || outcome.stderr.includes("out of memory")))
    )
      return;
    if ((count("cases"), !outcome.stderr.includes("starting the engine"))) (count("reached"), count("of kind cost"));
    const report = (cause: string) =>
      this.#report(
        `${cause}: ${what.split(", ")[0]}`,
        "product",
        args,
        env,
        `${what}\n${first.stdout}${outcome.stdout}${outcome.stderr.slice(-600)}`,
      );
    if (outcome.status !== 0) return report(endOf(outcome));
    const got = JSON.parse(outcome.stdout);
    if (isStrict && got.time > 15 * expected.time + 1500 + expected.size / 1000) return report("it is far slower");
    if (isStrict && got.peak > 2 * expected.peak + 200 + expected.size / 5000)
      return report("it takes far more memory");
    if (got.hash !== expected.hash && got.hash !== "too much" && expected.hash !== "too much") report("a wrong result");
  }

  /** See native/limits.js. One may take gigabytes, so few run at a time. */
  async checkLimit(number: number) {
    if (
      !this.ready.has("product") ||
      atLimits * 2 ** 33 > Math.min(totalmem(), process.constrainedMemory() || Infinity) - 2 ** 33
    )
      return Bun.sleep(50);
    const [args, env] = [[`${number}`, "limit"], { BUN_STATIC_INSPECT: "0" }];
    const outcome = await (atLimits++, this.#run(["./product", ...args], env, process.env.KINDS ? 30 : 3)).finally(
      () => atLimits--,
    );
    if (outcome.status === "cut" || outcome.status === "timeout" || outcome.status === "SIGKILL") return;
    (count("cases"), count("reached"), count("of kind limit"));
    if (outcome.status !== 0 && !outcome.stderr.includes("fatal: out of memory"))
      this.#report(
        `${endOf(outcome)}: ${outcome.stdout.split(" ", 2)}`,
        "product",
        args,
        env,
        outcome.stdout + outcome.stderr.slice(-600),
      );
  }

  #report(cause: string, name: Name, args: string[], env: Settings, more: string) {
    const details = [
      `${spelled(settingsOfBuild(name))}bun cli.ts main.js -o ${name} ${BUILDS[name].join(" ")}`,
      `${spelled(env)}./${name} ${args.join(" ")}`,
      `IS_REFERENCE=1 TZ=${env.TZ ?? "UTC"} bun main.js ${args.join(" ")}`,
      `It was built in ${this.cwd}, which KEEP=1 keeps.`,
      more,
    ];
    const profile = BUILDS[name].includes("--profile") && { profile: readFileSync(join(this.cwd, "profile")) as any };
    finding(cause.slice(0, 400), details.join("\n"), { ...this.text.files, ...profile });
    if (++reported >= MAX_FINDINGS) finish();
  }
}
function endOf({ status, stderr }: Outcome) {
  const message = stderr.split("\n").findLast(line => /fatal|panic|error/i.test(line)) ?? "";
  return `it ends with ${status}: ${message.replace(/0x\w+|\d+/g, "N")}`;
}

await Promise.all(await startCompilerIn((process.env.BUN_STATIC_COMPILER = directory("compiler"))));
let [programs, dueAt] = [0, 0];
async function nextProgram() {
  dueAt = -Infinity;
  const made = await new Program(1000 * seed + programs++).prepare();
  return ((dueAt = left() - SECONDS_PER_PROGRAM), made);
}
let program = await nextProgram();
if (!program.ready.has("product")) (cannotCheck("the program was not built in time"), finish());
await inParallel(async n => {
  if (left() < dueAt && left() > SECONDS_PER_PROGRAM) program = await nextProgram();
  const number = (1e6 * seed + n + 1) % 2 ** 31;
  const [below, kinds] = [randomFor(number), process.env.KINDS ?? MIXTURES[n % MIXTURES.length]];
  if (kinds === "cost") return program.checkCost(number);
  if (kinds === "limit") return program.checkLimit(number);
  const vectors = (): Settings =>
    PORTABLE.length && below(2) ? { SIMDUTF_FORCE_IMPLEMENTATION: PORTABLE[below(2)] } : {};
  await program.check(
    [`${number}`, kinds, kinds === "pattern" ? "2" : /task|engine|odd/.test(kinds) ? "8" : "20"],
    [
      [
        below(4) ? "product" : "unsealed",
        {
          ...vectors(),
          BUN_STATIC_LAYOUT: `${below(2) && number}`,
          BUN_STATIC_INSPECT: `${below(2) && 1 + below(999)}`,
        },
      ],
      [
        "checked",
        {
          ...vectors(),
          BUN_STATIC_STRESS: `${below(4) && 1 + below(999)}`,
          ...(below(4) && { BUN_STATIC_FENCES: "1" }),
        },
      ],
    ],
  );
}, 1);
finish(
  ...(process.env.KINDS
    ? []
    : ["fences", "inspected collections", ...new Set(MIXTURES.map(kinds => `of kind ${kinds.split(",").at(-1)}`))]),
);
