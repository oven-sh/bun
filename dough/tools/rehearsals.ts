// Finds what gets a program to do most, and has it rehearsed with that: see DESIGN.md, "Without a training run"
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, resolve } from "node:path";
import { makeSpecimens } from "./made-specimens.ts";
import { watch } from "./watch.ts";

export const stage = {
  work: "",
  project: "",
  specimens: [] as string[],
  /** What comes before the arguments */
  command: [] as string[],
  readable: "",
  patience: "0",
  /** So many ms of the processor for a run that is only watched now and then, and more if it gets to new code. Without, all that it does is watched. */
  brisk: 0,
  /** So many ms of the processor are left for trying things out. */
  left: Infinity,
};

export function setStage(work: string): void {
  const from = import.meta.dir + "/specimens", project = work + "/project";
  cpSync(from, project, { recursive: true, filter: path => !/\/(more|rare)$/.test(path) });
  writeFileSync(project + "/long.txt", readdirSync(project).map(name => readFileSync(project + "/" + name, "utf8")).join(""));
  for (const part of ["/more", "/rare"]) cpSync(from + part, project, { recursive: true });
  makeSpecimens(project);
  writeFileSync(work + "/made-up-input", " ".repeat(7919));
  mkdirSync(work + OUTLINES);
  Object.assign(stage, { work, project, specimens: readdirSync(project) });
}

type Variables = Record<string, string>;
export type Run = { args: string[]; input: string; variables: Variables; profile: string; covered: Int32Array; steps: number; printed: string; took: number };

const places = new Map<string, number>();
let countOfPlaces = 0;

/** The instructions that have run, by numbers that hold for all runs */
function seenIn(profile: string, isGlance: boolean): { covered: Int32Array; steps: number } {
  const lines = readFileSync(profile, "latin1").split("\n"), covered: number[] = [];
  let steps = 0;
  const note = (name: string, counts: number[]): void => {
    if (!places.has(name)) places.set(name, (countOfPlaces += counts.length) - counts.length);
    const first = places.get(name)!;
    counts.forEach((count, i) => void (count !== 0 && ((steps += count), covered.push(first + i))));
  };
  for (const [name, marks] of isGlance ? lines.map(line => line.split(" ")) : []) note(name, Array.from(marks ?? "", Number));
  for (let i = 0; !isGlance && i + 7 < lines.length && lines[i] !== ""; i += 7) {
    const name = lines[i].slice(lines[i].indexOf(" ") + 1);
    if (!name.startsWith("node:")) note(name, lines[i + 3].split(",").slice(0, -2).map(Number));
  }
  return { covered: Int32Array.from(covered), steps };
}

class Marks {
  private are = new Uint8Array(0);
  size = 0;

  constructor(...runs: Run[]) {
    for (const run of runs) this.add(run);
  }

  add(run: Run): void {
    this.size += this.newsIn(run);
    const before = this.are;
    if (before.length < countOfPlaces) (this.are = new Uint8Array(countOfPlaces)).set(before);
    for (const place of run.covered) this.are[place] = 1;
  }

  newsIn(run: Run): number {
    let count = 0;
    for (const place of run.covered) if (place >= this.are.length || this.are[place] === 0) count++;
    return count;
  }
}

let runs = 0;
/** In ms */
const GLANCE = 1200, LONGEST = 21000;

const OUTLINES = "/outlines", outlines = new Map<string, string>();

/** See engine/outlines.ts. The first byte of a report comes last. */
function keepOutlines(report: string): void {
  const [probe, ...lines] = existsSync(report) ? readFileSync(report, "latin1").split("\n") : [], before = outlines.size, to = stage.work + OUTLINES;
  if (probe?.[0] === "\0") return;
  for (let i = 0; i + 1 < lines.length; i += 2) outlines.set(lines[i], lines[i + 1]);
  if (outlines.size === before) return;
  writeFileSync(to + "/new", [probe, ...[...outlines].flat()].join("\n"), "latin1");
  renameSync(to + "/new", to + "/all");
}

export async function rehearse(args: string[], input: string, how = "once", variables: Variables = {}, signal?: AbortSignal): Promise<Run> {
  const { work, project, command, readable, patience, brisk } = stage, profile = work + "/" + runs++;
  writeFileSync(profile, "");
  const pace = brisk === 0 ? {} : how === "0" ? { DOUGH_TIER: project, DOUGH_TRAINEE: LONGEST + "\t\t" + brisk } : how === "once" ? { DOUGH_LONG_ENOUGH: String(GLANCE), DOUGH_GC_NURSERY: String(2 ** 25) } : { DOUGH_REHEARSAL: "3e7" };
  const env = { ...pace, ...variables, DOUGH_OUTLINES: work + OUTLINES + "/all", DOUGH_FORESEE: how, DOUGH_PROFILE: profile, DOUGH_READS: readable + ":" + work + OUTLINES, DOUGH_SPECIMENS: project, DOUGH_PATIENCE: patience, HOME: project, TMPDIR: project, PATH: "/usr/bin:/bin" };
  const out = openSync(profile + ".printed", "a");
  const child = Bun.spawn([...command, ...args], { cwd: project, env, stdin: Bun.file(input), stdout: out, stderr: out, timeout: how === "1" ? 2 * LONGEST : 600_000, killSignal: "SIGKILL", signal });
  closeSync(out);
  const printed = await watch(child, 4e9, 256, profile + ".printed");
  const took = Number(child.resourceUsage()!.cpuTime.total) / 1000;
  stage.left -= took;
  if (how === "once") keepOutlines(profile + ".ops");
  return { args, input, variables, profile, ...seenIn(profile, how === "once"), printed, took };
}

/** Of what is left for trying things out, they may take `share`. */
export async function each(tries: [string[], string, string?, Variables?][], share = 1): Promise<Run[]> {
  const done: Run[] = [], kept = share === 1 ? 0 : stage.left * (1 - share);
  const next = async (): Promise<void> => {
    for (let one = tries.shift(); one !== undefined; one = tries.shift()) if (stage.left >= kept || one[2] !== undefined) done.push(await rehearse(...one));
  };
  await Promise.all(Array.from({ length: Number(process.env.JOBS ?? availableParallelism()) }, next));
  return done;
}

/** Of the files of which something has run */
export const pathsSeen = (): Set<string> => new Set([...places.keys()].map(name => name.replace(/:\d+:\d+#.*/, "")));

export const picked: Run[] = [];
const covered = new Marks();

/** How much of that it takes to load the program */
let forLoading = 0;

/** Those that get it to do what it has not done yet. */
export function pick(candidates: Run[], least = 0.01): Run[] {
  const more: Run[] = [], atMost = candidates.map(run => run.covered.length);
  for (let most = Math.max(0, ...atMost); most > Math.max(covered.size - forLoading, covered.size / 10) * least; most = Math.max(0, ...atMost)) {
    const i = atMost.indexOf(most);
    if ((atMost[i] = covered.newsIn(candidates[i])) < most) continue;
    more.push(candidates[i]);
    covered.add(candidates[i]);
  }
  picked.push(...more);
  return more;
}

export const NOTHING = "/dev/null";

/** One spelling of each, and none that wants a value which has to be guessed */
function flagsIn(help: string): string[] {
  const all = [...help.matchAll(/(?:^|[\s,[|(])(--?)(\[no-\])?([a-zA-Z][\w-]*)(?:, --?[a-zA-Z][\w-]*)*(?:[ =]<([^>]+)>)?/g)].flatMap(([, dashes, no, name, value]) => {
    if (/^(h|help|v|version|w|watch|i|interactive|poll)$/i.test(name)) return [];
    if (value !== undefined) return /^[\w-]+(\|[\w-]+)+$/.test(value) ? value.split("|").map(each => dashes + name + "=" + each) : [];
    return no !== undefined ? [dashes + name, dashes + "no-" + name] : [dashes + name];
  });
  return [...new Set(all)].slice(0, 100);
}

const kindOf = (name: string): string => name.slice(name.lastIndexOf(".") + 1);

/** Few programs read these kinds. They name the kind, or have one of these words. */
const RARE: Record<string, string> = {
  astro: "", coffee: "", ejs: "", json5: "JSON5", mdx: "", pug: "", styl: "", parts: "readdir",
  diff: "parsePatch", dot: "digraph", eml: "rfc822", flow: "opaque", geojson: "FeatureCollection", glsl: "gl_Position", gz: "gunzip ungzip", ics: "VCALENDAR", liquid: "tablerow", map: "sourcesContent",
  mustache: "Mustache", njk: "nunjucks", pegjs: "peggy", png: "IHDR 0x49484452", po: "msgid", proto: "proto3", rst: "reStructuredText", tex: "\\frac", vtt: "WEBVTT", wat: "funcref", zip: "0x04034b50 67324752",
};

/** One of each kind, and first those of which the program speaks most */
function samples(text: string): string[] {
  const mentions = new Map<string, number>();
  for (const [, kind] of text.matchAll(/(?:["'`*]\.|\b(?:text|application)\/)(\w{1,10})\b/g)) mentions.set(kind, (mentions.get(kind) ?? 0) + 1);
  const one = new Map(stage.specimens.filter(name => name !== "long.txt").map(name => [kindOf(name), name]));
  const mayRead = (kind: string): boolean => RARE[kind] === undefined || mentions.has(kind) || (RARE[kind].match(/\S+/g) ?? []).some(word => text.includes(word));
  return [...one.values()].filter(name => mayRead(kindOf(name))).sort((a, b) => (mentions.get(kindOf(b)) ?? 0) - (mentions.get(kindOf(a)) ?? 0));
}

let withNothing: Run | null = null;

const isCutShort = (run: Run): boolean => run.took > GLANCE * 0.9;

/** It has enough to do as it is. */
export async function isBusy(args: string[]): Promise<boolean> {
  const run = (withNothing = await rehearse(args, NOTHING));
  return isCutShort(run) && !run.printed.includes("The rehearsal has clients");
}

const isNeedless = new AbortController();
let early: Promise<Run> | null = null;

/** While it is found out whether that is wanted */
export function beginAsItIs(args: string[]): void {
  early = rehearse(args, NOTHING, "0", {}, isNeedless.signal);
}

export async function giveUp(): Promise<void> {
  isNeedless.abort();
  await early?.catch(() => {});
}

/** If it misses a file, specimens stand in. */
export async function asItIs(args: string[]): Promise<void> {
  const run = await (early ?? rehearse(args, NOTHING, "0"));
  if (/\b(ENOENT|EACCES)\b/.test(run.printed)) pick([run, await rehearse(args, NOTHING, "0", { DOUGH_STAND_IN: "1" })]);
  else picked.push(run);
}

/** Whether it is one */
export async function asServer(args: string[], expected: Variables): Promise<boolean> {
  const settings = [{}, { NODE_ENV: "production" }, { NODE_ENV: "production", ...expected }];
  const serving = (await each(settings.map(variables => [args, NOTHING, "once", variables]))).filter(run => run.printed.includes("The rehearsal has clients"));
  if (serving.length === 0) return false;
  isNeedless.abort();
  early = null;
  return pick(await each(serving.map(run => [args, NOTHING, "0", run.variables]))).length > 0;
}

const isAlike = (a: Run, b: Run): boolean => a.covered.length === b.covered.length && new Marks(a).newsIn(b) === 0;
const byWork = (all: Run[]): string[] => all.toSorted((a, b) => b.covered.length - a.covered.length).map(run => run.args[0]);

const NUMBERS = ["0", "1", "2", "3", "4", "10", "100"], TOO_MUCH_TO_IMAGINE = 2e6;

export async function search(text = ""): Promise<void> {
  const { project, specimens } = stage, blank = stage.work + "/made-up-input", briefly: Variables = withNothing === null ? {} : { DOUGH_LONG_ENOUGH: (2 * withNothing.took + 200).toFixed(0) };
  const [bare, help, withName, withInput, idle, withPath, withNumber] = await Promise.all([
    withNothing ?? rehearse([], NOTHING), rehearse(["--help"], NOTHING), rehearse(["long.txt"], NOTHING, "once", briefly), rehearse([], project + "/long.txt", "once", briefly), rehearse([blank], NOTHING),
    rehearse([project + "/long.txt"], NOTHING, "once", briefly), rehearse(["1"], NOTHING, "once", briefly),
  ]);
  if ([help, withName, withInput, withPath, withNumber].every(run => isAlike(run, bare))) return asItIs([]);
  isNeedless.abort();
  const goesFurther = (run: Run, other: Run): boolean => new Marks(other).newsIn(run) > other.covered.length * 0.01;
  const spelled = (name: string): string => (goesFurther(withPath, withName) && withPath.covered.length > withName.covered.length ? project + "/" + name : name);
  const counted = goesFurther(withNumber, withName) ? await each(NUMBERS.map(number => [[number], NOTHING]), 0.2) : [];
  const sampled = samples(text).map(spelled), named = await each(sampled.map(name => [[name], NOTHING]), 0.3), goesByName = !named.every(run => isAlike(run, named[0]));
  const kinds = goesByName ? byWork(named).slice(0, 4).map(kindOf) : [];
  named.push(...(await each(specimens.map(spelled).filter(name => kinds.includes(kindOf(name)) && !sampled.includes(name)).map(name => [[name], NOTHING]), 0.2)));
  const liked = goesByName ? byWork(named).slice(0, 5) : sampled;
  const piped = isAlike(withInput, bare) ? [] : await each(liked.map(name => [[], resolve(project, name)]), 0.2);
  const told = help.printed + bare.printed;
  const commands = [...new Set([...told.matchAll(/^ {1,8}(?:[\w-]+ )?([a-z][a-z-]{1,20})(?: [<[]| {2,}|$)/gm)].map(m => m[1]))].slice(0, 24);
  const objects = goesByName ? [liked[0]] : ["script.js", "types.ts", "style.css", "data.json", "doc.md", "page.html", "."];
  const commanded = await each(objects.flatMap(name => commands.map<[string[], string]>(command => [[command, name], NOTHING])), 0.3);
  forLoading = Math.min(...[bare, ...named].map(run => run.covered.length));
  const first = pick([bare, ...named, ...counted, ...piped, ...commanded]);
  first.push(...pick(named.filter(run => isCutShort(run) && text.includes(basename(run.args[0]))), 0));
  if (first.length === 0) first.push(bare), picked.push(bare);
  const twice = await each(first.filter(run => run.args.length > 0).map(run => [[...run.args, run.args.at(-1)!], NOTHING]), 0.2);
  for (const run of twice) {
    const once = picked.findIndex(other => other.args.join() === run.args.slice(0, -1).join());
    if (new Marks(run).newsIn(picked[once]) <= run.covered.length * 0.01) picked[once] = run;
  }
  const tried = await each(flagsIn(told).map(flag => [[...first[0].args, flag], first[0].input]), 0.7), usual = new Marks(first[0]);
  const addsTo = (run: Run): boolean => usual.newsIn(run) > usual.size * 0.01 && run.covered.length - usual.newsIn(run) > usual.size * 0.9;
  const short = tried.filter(run => /^-\w$/.test(run.args.at(-1)!) && addsTo(run)).map(run => run.args.at(-1)!);
  const flagged = pick(tried, 0.002);
  if (short.length > 1) pick([await rehearse([...first[0].args, ...short], first[0].input)], 0);
  const others = first[0].args.slice(0, -1);
  pick(await each(flagged.slice(0, 3).flatMap(run => liked.slice(0, 5).map<[string[], string]>(name => [[...others, name, run.args.at(-1)!], NOTHING]))));
  const imagined = idle.covered.length - covered.newsIn(idle) > covered.size * 0.9 && (text.length < TOO_MUCH_TO_IMAGINE || first.every(run => run.covered.length < forLoading * 1.01)) ? [rehearse([blank], NOTHING, "1")] : [];
  const watched = await each(picked.toSorted((a, b) => b.took - a.took).map(run => [run.args, run.input, "0"]));
  picked.splice(0, Infinity, ...watched.sort((a, b) => a.took - b.took), ...(await Promise.all(imagined)));
}
