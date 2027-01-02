// The back end, and all that happens to machine code after it. See common.ts. ONLY picks stages:
//
//   words     Random machine code for both processors is split and linked, and src/parts/linked.ts checks the result.
//   lines     So is what the back end makes of random input, which also runs and is compared with an interpreter.
//   programs  Programs that throw a lot are built with true and false profiles, checked likewise, and compared with Bun.
//   giants    So are programs whose functions have thousands of variables, arguments, fields or handlers.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRANCHES } from "../../src/parts/leanings";
import { build, cannotCheck, count, directory, finding, finish, inParallel, jobs, left, run, seed } from "./common";
import { Dice, times } from "./machine/dice";
import { giantsOf } from "./machine/giants";
import { programOf } from "./machine/programs";

/** With these, small programs get the islands, the leads and the cold code of a large one. */
const settingsOf = ({ pick }: Dice) => ({
  BUN_STATIC_VERIFY: "1",
  BUN_STATIC_REACH: String(pick([256, 4096, 2 ** 16, 2 ** 27])),
  BUN_STATIC_FREQUENT_LEAD: String(pick([1, 2, 8, 64])),
  BUN_STATIC_HEAT_BUDGET: String(pick([0, 2000, 8000, 1e6])),
});
const spelled = (env: object, cmd: string[]) => [...Object.entries(env).map(pair => pair.join("=")), ...cmd].join(" ");

async function inChild(stage: string, arch: string, name: string) {
  const [cwd, env, seconds] = [directory(stage), settingsOf(new Dice(name)), Math.min(left() - 3, 20)];
  const cmd = [process.execPath, join(import.meta.dir, "machine/child.ts"), stage, arch, name];
  const { status, stdout, stderr } = await run([...cmd, "0", String(seconds)], { cwd, env, timeout: seconds + 100 });
  for (const line of stdout.split("\n").slice(0, -1)) {
    const { n, message, isFinding, totals } = JSON.parse(line);
    if (totals) {
      const { functions = 0, rewritten = 0, ...rest } = totals as Record<string, number>;
      (count("cases", functions), count("reached", rewritten), count(stage, functions));
      for (const what in rest) count(what, rest[what]);
    } else if (!isFinding) cannotCheck(`${stage}: ${message}`);
    else
      finding(
        `${stage} on ${arch}: ${message.split("\n")[0].replace(/\d+/g, "N")}`,
        spelled(env, [...cmd, n]) + "\n" + message,
      );
  }
  if (status === "timeout")
    finding(`${stage} on ${arch}: the compiler hangs`, spelled(env, [...cmd, "0", String(seconds)]));
  else if (status && status !== "cut") cannotCheck(`${stage}: ${status} ${stderr.slice(0, 500)}`);
  rmSync(cwd, { recursive: true });
}

/** As if it had been saved by a compiler with another prelude. */
function falsify(path: string, { below, pick, oneIn }: Dice) {
  const text = String(Bun.zstdDecompressSync(readFileSync(path))).replace(/\{.*/, line => {
    const head = JSON.parse(line);
    head.leanings = times(BRANCHES, slot => 512 * slot + 256 * below(2) + pick([0, 0, 8, 24, 254]));
    head.marks = head.marks.map((mark: number) => (oneIn(2) ? 1 + below(3) : mark));
    return JSON.stringify(head);
  });
  writeFileSync(path, Bun.zstdCompressSync(text));
}

async function checkProgram(stage: string, name: string) {
  const [cwd, dice, script] = [directory("program"), new Dice(name), [] as string[]];
  const { below, pick, oneIn } = dice;
  const source = stage === "giants" ? giantsOf(dice, 5000) : programOf(dice, pick([100, 300]));
  const report = (cause: string, details: string) =>
    finding(`${stage}: ${cause}`, details, { "main.mjs": source, "run.sh": script.join("\n") });
  writeFileSync(join(cwd, "main.mjs"), source);
  const flags = ["main.mjs", "-o", "exe", "--no-bundle", "--without", "inference", ...(oneIn(4) ? [] : ["--sealed"])];
  if (oneIn(2)) flags.push("--no-function-source");
  async function passes(more: string[], masks: number[], chaos = {}) {
    const env = { ...settingsOf(dice), ...chaos, BUN_STATIC_STATS: "1" };
    script.push(spelled(env, ["bun cli.ts", ...flags, ...more]));
    const built = await build([...flags, ...more], { cwd, env, timeout: 600 });
    if (built.status === "cut") return;
    if (built.status) return report(built.stderr.match(/error: (.*)/i)?.[1] ?? "the build fails", built.stderr);
    if (built.stderr.match(/verified \{"functions":[1-9]/g)?.length !== 2)
      return cannotCheck(`${stage}: the build has not verified both the prelude and the parts`);
    for (const mask of masks) {
      const args = [String(below(1e5)), String(mask)];
      script.push(spelled({}, ["./exe", ...args]));
      const expected = await run([process.execPath, "main.mjs", ...args], { cwd, env: { BUN_JSC_useJIT: "0" } });
      const actual = await run(["./exe", ...args], { cwd, timeout: 60 });
      if (expected.status === "cut" || actual.status === "cut") return;
      if (expected.status) return cannotCheck(`${stage}: ${expected.stderr.slice(-500)}`);
      if (actual.status) return report("ends with " + actual.status, actual.stderr);
      const lines = actual.stdout.split("\n");
      const other = expected.stdout.split("\n").find((line, n) => line !== lines[n]);
      if (other !== undefined) return report("differs from Bun", `At ${other}. A third argument prints each value.`);
      const catches = +lines.at(-2)!.split(" ")[1];
      (count("cases"), count("reached", +!!catches), count("catches", catches));
    }
    return (count(stage), true);
  }
  // Ways that all runs take, that some do, and that none does.
  const training = times(2 + below(5), () => 1 | (below(64) & pick([63, below(64)])));
  const masks = [255, 255, below(256)];
  if (oneIn(8)) await passes([], masks);
  else if (
    (await passes(["--record", "profile"], training)) &&
    (await passes(["--profile", "profile", "--save-profile", "saved"], masks))
  ) {
    (falsify(join(cwd, "saved"), dice), script.push("# Here the profile is falsified. KEEP=1 keeps it."));
    await passes(["--profile", "saved"], masks, { BUN_STATIC_CHAOS: String(below(1e4)) });
  }
  if (!process.env.KEEP) rmSync(cwd, { recursive: true });
}

const STAGES: Record<string, [share: number, (n: number) => Promise<void>]> = {
  words: [2, n => inChild("words", n % 2 ? "x64" : "arm64", `${seed}-${n}`)],
  lines: [3, n => inChild("lines", process.arch, `${seed}-${n}`)],
  // A build has several threads.
  programs: [2, n => checkProgram("programs", `${seed}-${n}`)],
  giants: [1, n => checkProgram("giants", `${seed}-${n}`)],
};
const chosen = process.env.ONLY?.split(",") ?? Object.keys(STAGES);
const shares = chosen.reduce((sum, stage) => sum + STAGES[stage][0], +chosen.includes("programs"));
await Promise.all(chosen.map(stage => inParallel(STAGES[stage][1], 5, Math.ceil((jobs * STAGES[stage][0]) / shares))));
finish(...chosen);
