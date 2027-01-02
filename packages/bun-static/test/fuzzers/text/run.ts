// Compares strings, patterns, JSON, numbers, dates, encodings, URLs and WebAssembly with plain Bun.
//
//   bun test/fuzzers/text/run.ts <first seed> <count> [topic,...] [mode,...] [style,...]
//
// A seed is one program, with up to 250 cases that each run on many inputs. The shortest finding of each sort is printed
// and kept as a program of its own. In the environment, MINUTES ends the run early, ROUNDS is the inputs for each case,
// JOBS the number of builds at once, SLOW the milliseconds that any case may take, and MESSAGES=1 also compares how errors are worded.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { STYLES, TOPICS, bodyOf, generate, sourceOf, type Case } from "./programs";

const MODES: Record<string, string[]> = {
  usual: [],
  open: ["--without", "closed"],
  parts: ["--without", "inference"],
  sealed: ["--without", "inference", "--sealed"],
};
const ZONES =
  "UTC  :Asia/Tokyo EST5EDT JST-9 UTC+3 asia/tokyo Etc/GMT+5 Nowhere /usr/share/zoneinfo/Asia/Tokyo Asia/Tokyo America/New_York Europe/London Australia/Lord_Howe America/Sao_Paulo Asia/Kathmandu Pacific/Apia Europe/Dublin America/St_Johns".split(
    " ",
  );
const { env, execPath: bun } = process;
const [first, count] = process.argv.slice(2).map(Number);
const topics = process.argv[4] ? process.argv[4].split(",") : [...Object.keys(TOPICS), "literals", "strings"];
const modes = (process.argv[5] || "usual,usual,usual,usual,open,parts,sealed").split(",");
const styles = process.argv[6]?.split(",") ?? [...STYLES, "plain", "tiny", "tiny"];
const deadline = Date.now() + Number(env.MINUTES ?? Infinity) * 60e3;
const cli = env.CLI ?? join(import.meta.dir, "../../../cli.ts");
const directory = mkdtempSync(join(tmpdir(), "bun-static-text-"));
const isSanitized = !!env.BUN_STATIC_STRESS;
const node = Bun.which("node");

/** Differences that are only counted. README.md has those that are the tier's. */
const KNOWN: Record<string, (line: Record<"code" | "inputs" | "want" | "got" | "sort", string>) => boolean> = {
  "a deeper stack": ({ want }) => want.includes("Maximum call stack"),
  "a shorter longest string": ({ want, got }) => got.includes("Out of memory") && /\(\d{9,} /.test(want),
  "a reviver seals its holder": ({ code }) => code.includes("Object.seal(this); return k ? 7"),
  "Bun refuses or rounds a huge field of a valid date": ({ code, inputs, want }) =>
    /\.set\w+\(/.test(code) && /NaN|\d{15}/.test(want) && /(?<![\d.])\d{6,9}\b/.test(code + inputs),
  "the last match of the engine's pattern": ({ code }) =>
    /deserialize|structuredClone/.test(code) && code.includes("RegExp.$1"),
  "a replacer goes round a cycle": ({ code, want }) => want.includes("cyclic") && /"cut"|this === root/.test(code),
  "a Buffer from the object that valueOf returns": ({ code, got }) =>
    /Buffer\.from.*valueOf: Object\.assign/.test(code) && got.includes("The first argument"),
  "keys of a query that vanish or coincide": ({ code, got }) =>
    code.includes("URLSearchParams") &&
    (/delete\sthis/.test(code) ||
      (/URLSearchParams\(\(?(root = )?\{/.test(code) && /(%EF%BF%BD|\\ufffd).*\1/.test(got))),
  "which of two bad pairs of a query is refused": ({ code, want, got }) =>
    code.includes("URLSearchParams((") && want.startsWith("throws") && got.endsWith('"Type error"'),
  "a control character in an international host": ({ code, want, got }) =>
    code.includes("legacy.") && /xn--/.test(want + got) && /\\u00([01].|7f)/.test(want + got),
  "the engine formats the copy of a date": ({ code }) => code.includes("extends Date { valueOf"),
  "null as an encoding": ({ want }) => want.includes("Unknown encoding: null"),
  "Bun refuses a local time before the first date": ({ want, got }) =>
    want.includes("NaN") && /-86(40000|39999)\d{9}/.test(got),
  "a symbol among the keys of a query": ({ code, want }) =>
    /URLSearchParams.*\[Symbol/.test(code) && want.includes("convert a symbol"),
  "when Buffer converts its arguments": ({ code, sort, want, got }) =>
    code.includes("Buffer.") &&
    (sort === "conversions" ||
      (code.includes(".toString(") && /^""$|UNKNOWN_ENCODING/.test(want) && got.startsWith("throws"))),
};
const counts = new Map<string, number>();
const tally = (name: string, more = 1) => counts.set(name, (counts.get(name) ?? 0) + more);
interface Difference {
  at: number;
  sort: string;
  detail: string;
}
const findings = new Map<string, { size: number; times: number; modes: Set<string>; text: string; file: string }>();

/** Local time comes from the system's files, which may be newer than ICU's. */
function isSameInICU(timeZone: string) {
  if (!Intl.supportedValuesOf("timeZone").includes(timeZone)) return true;
  if (!Bun.which("zdump")) return ZONES.includes(timeZone);
  const format = new Intl.DateTimeFormat("sv", { timeZone, dateStyle: "short", timeStyle: "medium" });
  const offsetAt = (time: number) => (Date.parse(format.format(time) + "Z") - time) / 1000;
  const dump = "" + Bun.spawnSync(["zdump", "-v", "-c", "1800,2035", timeZone]).stdout;
  const edges = Array.from(dump.matchAll(/  (.* UT) = .*gmtoff=(.*)/g), ([, when, offset]) => [
    Date.parse(when),
    +offset,
  ]);
  return edges.every(([from, offset], n) => {
    // Bun's cache can miss an offset that lasts for less than a month.
    if (from > 0 && edges[n + 2]?.[0] - from < 26e8) return false;
    for (let time = Math.max(from, 0); time < (edges[n + 1]?.[0] ?? 2e12); time += 6048e5)
      if (offsetAt(time) !== offset) return false;
    return true;
  });
}

class Trial {
  topic: string;
  mode: string;
  flags: string[];
  zone: string;
  style: string;
  rounds: number;
  folder: string;
  constructor(readonly seed: number) {
    const choice = <T>(list: T[], salt: string) => list[Number(BigInt(Bun.hash(salt + seed)) % BigInt(list.length))];
    [this.topic, this.mode, this.zone] = [choice(topics, "topic"), choice(modes, "mode"), choice(ZONES, "zone")];
    if (choice([true, false], "anywhere")) this.zone = choice(Intl.supportedValuesOf("timeZone"), "zone");
    if (/dates|zones|intl|objects/.test(this.topic) && !isSameInICU(this.zone)) this.zone = "Asia/Tokyo";
    this.style = choice(styles, "style");
    this.rounds = Number(env.ROUNDS ?? { huge: 6, strange: 30, tiny: 2000 }[this.style] ?? 300);
    if (/objects|extremes|zones/.test(this.topic)) this.rounds = 12;
    if (isSanitized) this.rounds = Math.ceil(this.rounds / 6);
    this.flags = [...MODES[this.mode], ...choice([[], [], ["--check"]], "check")];
    mkdirSync((this.folder = join(directory, "" + seed)));
  }
  async spawn(cmd: string[], more = {}, seconds = 120) {
    const out = join(this.folder, "out");
    rmSync(out, { force: true });
    const child = Bun.spawn(cmd, {
      cwd: this.folder,
      env: {
        ...env,
        TZ: this.zone,
        LANG: ["C", "de_DE.UTF-8", "tr_TR", "C.UTF-8"][this.seed % 4],
        TMPDIR: this.folder,
        BUN_ENABLE_CRASH_REPORTING: "0",
        ...(isSanitized && { BUN_STATIC_STRESS: "" + ((this.seed % 3) - 1) * this.seed }),
        ...more,
      },
      stdout: Bun.file(out),
      stderr: "pipe",
      timeout: seconds * 1000,
      killSignal: "SIGKILL",
    });
    const [errors, code] = [await child.stderr.text(), await child.exited];
    const text = readFileSync(out, "latin1");
    return { text, blocks: text.split("\n\n").slice(0, -1), errors, code, bytes: child.resourceUsage()!.maxRSS };
  }
  async compare(cases: Case[]): Promise<Difference[]> {
    const [file, exe, profile] = ["program.mjs", "program", "profile"].map(name => join(this.folder, name));
    const { rounds } = this;
    const args = (from: number) => [from, this.seed * 256, rounds].map(String);
    writeFileSync(file, sourceOf(cases));
    const expected = await this.spawn([bun, file, ...args(0)], {}, 40);
    // A case is too slow or too large for Bun itself.
    if (expected.code) tally(`cut short in Bun: ${this.topic}`);
    if (expected.code === 1) return [{ at: -1, sort: "generator", detail: expected.errors.slice(-600) }];
    if (expected.code) writeFileSync(file, sourceOf((cases = cases.slice(0, expected.blocks.length))));

    const build = (...more: string[]) =>
      this.spawn([bun, cli, file, "-o", exe, ...this.flags, ...more], { BUN_STATIC_VERIFY: "1" }, 600);
    for (const old of [profile, profile + ".patterns"]) rmSync(old, { force: true });
    let built = await build(...(this.mode === "sealed" ? ["--record", profile] : []));
    if (this.mode === "sealed" && !built.code) {
      await this.spawn([exe, "0", "" + this.seed * 256, "" + (1 + (rounds >> 3))]);
      built = await build("--profile", profile, "--keep-recorded-patterns");
    }
    if (built.code) return [{ at: -1, sort: "build", detail: built.errors.slice(-900) }];
    if (this.mode === "usual")
      this.mode = /in parts/.test(built.text) ? "parts" : /are dynamic/.test(built.text) ? "open" : "closed";
    tally(this.mode);

    const found: Difference[] = [];
    const blocks: string[] = [];
    while (blocks.length < cases.length && found.length < 5) {
      const ran = await this.spawn([exe, ...args(blocks.length)], { BUN_STATIC_STATS: "1" });
      if (ran.errors.includes("starting the engine")) tally(`started the engine: ${this.topic}`);
      blocks.push(...ran.blocks);
      if (!ran.code && blocks.length >= cases.length) break;
      // --check never reuses memory.
      if (
        (isSanitized ||
          this.flags.includes("--check") ||
          expected.bytes > process.resourceUsage().maxRSS * 1024 + 5e8) &&
        ran.errors.includes("out of memory")
      )
        tally("a full heap");
      else
        found.push({
          at: Math.min(blocks.length, cases.length - 1),
          sort: `exit ${ran.code}`,
          detail: ran.errors.slice(0, 900),
        });
      blocks.push("");
    }
    // Where Bun's own matchers disagree, or Node sides with the program against them, it is not the tier that is wrong.
    let others: string[][] | undefined;
    const otherOpinions = async () =>
      !/literals|patterns|extremes|folding/.test(this.topic)
        ? []
        : [
            (await this.spawn([bun, file, ...args(0)], { BUN_JSC_useRegExpJIT: "0" })).blocks,
            node ? (await this.spawn([node, file, ...args(0)])).blocks : [],
          ];
    const essence = (line = "") =>
      env.MESSAGES ? line.replace(/ \((evaluating|near|In) .*/, "") : line.replace(/(\tthrows \w+ \w+).*/, "$1");
    for (const [at, block] of blocks.entries()) {
      if (block) tally("cases", rounds);
      if (!block || block === expected.blocks[at]) continue;
      const [ours, theirs, shortest] = [block.split("\n"), expected.blocks[at].split("\n"), new Map<string, string>()];
      const [spent, usual] = [+ours.pop()!, +theirs.pop()!];
      if (!isSanitized && !this.flags.includes("--check") && spent > Number(env.SLOW ?? 4000) + 30 * usual)
        shortest.set("slow", `${spent} ms, and ${usual} in Bun`);
      for (const [n, line] of ours.entries()) {
        if (line === theirs[n] || essence(line) === essence(theirs[n])) continue;
        if ((others ??= await otherOpinions()).some(other => essence(other[at]?.split("\n")[n]) === essence(line))) {
          tally("disputed by other engines");
          continue;
        }
        const [[inputs, want], [given, got]] = [theirs[n].split("\t"), line.split("\t")];
        const sort =
          essence("\t" + want) === essence("\t" + got)
            ? "conversions"
            : [want, got]
                .map(
                  result => result.match(/^throws \w+ \w+: "[a-z ]{0,40}/i)?.[0].replace(" undefined", "") ?? "value",
                )
                .join(" as ");
        const known = Object.keys(KNOWN).find(name =>
          KNOWN[name]({ code: bodyOf(cases[at]), inputs, want, got, sort }),
        );
        if (known) {
          tally(known);
          continue;
        }
        let from = 0;
        while (from < want.length && want[from] === got[from]) from++;
        const near = (result: string) => result.substr(Math.max(from - 80, 0), 200);
        const detail = `round ${n}: ${inputs.slice(0, 500)}${sort !== "conversions" ? "" : "\n  other inputs: " + given.slice(0, 500)}\n  Bun:    ${near(want)}\n  static: ${near(got)}`;
        if (!(shortest.get(sort)?.length! <= detail.length)) shortest.set(sort, detail);
      }
      for (const [sort, detail] of shortest) found.push({ at, sort, detail });
    }
    return found;
  }
  /** One build tries the case without each of its steps. */
  async reduce(c: Case, difference: Difference): Promise<[Case, Difference]> {
    const smaller = c.steps?.map((_, n) => ({ ...c, steps: c.steps!.toSpliced(n, 1) })) ?? [];
    const again = smaller.length > 1 && (await this.compare(smaller)).find(d => d.sort === difference.sort);
    return again ? this.reduce(smaller[again.at], again) : [c, difference];
  }
  async run() {
    const cases = generate(this.topic, this.style, this.seed);
    for (let difference of await this.compare(cases)) {
      let c: Case | undefined = cases[difference.at];
      const key = `${this.topic}, ${difference.sort}, ${/throws \w+ ?\w*: "\w/.test(difference.sort) || c?.label}`;
      const known = findings.get(key) ?? {
        size: Infinity,
        times: 0,
        modes: new Set(),
        text: "",
        file: join(directory, `finding${findings.size}.mjs`),
      };
      findings.set(key, known);
      known.modes.add(this.mode);
      if (known.times++ < 3 && c) [c, difference] = await this.reduce(c, difference);
      const code = c
        ? ((c.top ?? "") + bodyOf({ ...c, salt: 0 }))
            .replace(/(const v\d.*)? note\((show|quote|JSON).*/g, "")
            .replace(/\s+/g, " ")
            .replace(/(.{1,9}?)\1{9,}/g, (all, one) => `<${all.length / one.length} times ${one}>`)
        : "";
      if (code.length + difference.detail.length >= known.size) continue;
      known.size = code.length + difference.detail.length;
      const how = `${this.style} ${this.seed} ${this.flags.join(" ")} TZ=${this.zone}`;
      known.text = `${this.topic}, ${difference.sort.startsWith("exit") ? difference.sort : ""} ${how}\n  ${code.slice(-700)}\n  ${difference.detail}`;
      writeFileSync(
        known.file,
        `// ${how}, with the arguments 0 ${this.seed * 256} ${this.rounds}\n${sourceOf(c ? [c] : cases)}`,
      );
    }
    rmSync(this.folder, { recursive: true });
  }
}

let next = first;
await Promise.all(
  Array.from({ length: Number(env.JOBS ?? availableParallelism()) }, async () => {
    while (next < first + count && Date.now() < deadline) await new Trial(next++).run();
  }),
);
for (const [, { times, modes, text, file }] of [...findings].sort())
  console.log(`${file.slice(directory.length + 1)}, ${times}x in ${[...modes]}: ${text}`);
console.log(
  `${findings.size} findings in ${next - first} programs.`,
  [...counts]
    .sort()
    .map(pair => pair.join(" "))
    .join(", "),
);
if (findings.size) (console.log(directory), process.exit(1));
rmSync(directory, { recursive: true });
