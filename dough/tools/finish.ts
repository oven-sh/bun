// usage: finish.ts compiler executable [id [directory]]   gives an executable that carries a table of modules (engine/host/compiled.ts) an addition and images. `compiler` is what ahead.sh makes, or "".
// `directory` is where the table has been made.
import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import { accessSync, appendFileSync, closeSync, constants, copyFileSync, existsSync, ftruncateSync, linkSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { cutOff } from "./cut-off.ts";
import { asItIs, asServer, beginAsItIs, giveUp, isBusy, NOTHING, pathsSeen, picked, search, setStage, stage } from "./rehearsals.ts";
import { variablesIn } from "./variables.ts";

const [compiler, executable] = process.argv.slice(2, 4).map(path => path && resolve(path));
const tells = process.env.DOUGH_TELL !== undefined, jobs = process.env.JOBS ?? String(availableParallelism());

/** The addition is tried out there. */
function placeToWork(): string {
  const usual = mkdtempSync(tmpdir() + "/bun-compile-");
  writeFileSync(usual + "/runs", "", { mode: 0o700 });
  try {
    accessSync(usual + "/runs", constants.X_OK);
    return usual;
  } catch {
    rmSync(usual, { recursive: true });
    return mkdtempSync(dirname(executable) + "/.bun-compile-");
  }
}

const work = placeToWork(), addition = work + "/addition";
/** The first stays open, so that nothing waits for it to go. */
let fd = openSync(executable, "r");

function bytesAt(at: number, count: number, from = fd): Buffer {
  const bytes = Buffer.alloc(count);
  readSync(from, bytes, 0, count, at);
  return bytes;
}

const head = bytesAt(0, 64), page = head.readUInt16LE(18) === 183 /* arm64 */ ? 65536 : 4096;

function loaded(): { row: number; isData: boolean; from: number; address: number; size: number }[] {
  const rows = bytesAt(Number(head.readBigUInt64LE(32)), 56 * head.readUInt16LE(56));
  const all = Array.from({ length: rows.length / 56 }, (_, i) => rows.subarray(56 * i)).filter(row => row.readUInt32LE(0) === 1);
  return all.map(row => ({ row: Number(head.readBigUInt64LE(32)) + rows.length - row.length, isData: row.readUInt32LE(4) === 6, from: Number(row.readBigUInt64LE(8)), address: Number(row.readBigUInt64LE(16)), size: Number(row.readBigUInt64LE(32)) }));
}

/** In the file */
function placeOfTable(): number {
  const parts = loaded(), { from, size } = parts.find(part => part.isData)!, data = bytesAt(from, size), address = Number(data.readBigUInt64LE(data.indexOf("--->.bun") + 8));
  const part = parts.find(it => address >= it.address && address < it.address + it.size)!;
  return address - part.address + part.from + 8;
}

let since = performance.now();

function tell(what: string): void {
  const ticks = (): number => readFileSync("/proc/self/stat", "latin1").split(") ")[1].split(" ").slice(11, 15).reduce((sum, it) => sum + Number(it), 0);
  if (tells) console.error(`${(performance.now() - since).toFixed(0)} ms (processors so far: ${ticks() / 100} s): ${what}`);
  since = performance.now();
}

const run = (file: string, args: string[], env: Record<string, string>): boolean => spawnSync(file, args, { env, cwd: stage.project, stdio: ["ignore", "ignore", tells ? "inherit" : "ignore"] }).status === 0;
const use = (tool: string, args: string[], env: Record<string, string> = {}): boolean => run(process.execPath, [`${import.meta.dir}/${tool}.ts`, ...args], { DOUGH_TIER: "", ...env });

/** Values can get into an image, so these are made up. */
const ORDINARY = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/home/user", USER: "user", LOGNAME: "user", SHELL: "/bin/bash", PWD: "/home/user", TERM: "xterm-256color", LANG: "en_US.UTF-8" };

let mayListen = false;

async function train(text: string, given: string[] | undefined, meanwhile: () => void): Promise<void> {
  const args = given ?? [], mayServe = /\b(listen|serve|fetch)\b/.test(text);
  mayListen = given === undefined && /argv|parseArgs|stdin|readline|prompt|Sync\(0|of console/.test(text);
  beginAsItIs(args);
  meanwhile();
  if ((mayServe || mayListen) && !(await isBusy(args))) {
    if (mayServe && (await asServer(args, variablesIn([text])))) return;
    if (mayListen) return search(text);
  }
  await asItIs(args);
}

/** See engine/own-addition.ts. */
const NO_ADDITION = 2 ** 31, REFUSED = 65, BROKEN = 74;

/** That file is there while the checker has not answered, and while the executable is half written, however this ends. See bun/rust/compiling.ts. */
const unfinished = process.env.DOUGH_UNFINISHED;
let isTorn = false;

function tear(): void {
  if (!isTorn && unfinished) writeFileSync(unfinished, "");
  isTorn = true;
}

function rewrite(how: () => void): void {
  if (isTorn) throw new Error("it is half written");
  how();
  if (isTorn && unfinished) rmSync(unfinished);
  isTorn = false;
}

/** What has become of the Dough modules begins with that name, if anything has. */
function makeGuest(table: string): string {
  const here = process.argv[5] ?? process.cwd(), { DOUGH_TIER, ...env } = process.env;
  const made = spawnSync(process.execPath, ["make-guest", table, work + "/guest"], { env: { ...env, DOUGH_KEEP: "1", DOUGH_HERE: here }, cwd: here, stdio: ["ignore", "ignore", "inherit"] });
  if (made.status === REFUSED) process.exitCode = REFUSED;
  else if (made.status !== 0 && made.status !== 1) console.error("warn: the compiler has failed, so Dough modules run as TypeScript");
  return made.status === 0 ? work + "/" + readFileSync(work + "/guest", "utf8") : "";
}

/** Plaits see to what has not been rehearsed, and to what does little for its size. */
const ORDER = ["--near=2", "--general=1", "--effort=400000", "--budget=30000", "--enough=3e-8"];

/** What has been rehearsed is what will run. */
const takesNothing = (): boolean => picked.every(it => it.args.length === 0 && it.input === NOTHING);

async function compile(table: string, guest: string, meanwhile: () => void): Promise<boolean> {
  const threads = { JOBS: jobs, DOUGH_THREADS: jobs, DOUGH_EACH: "80000" }, more = process.env.DOUGH_ORDER?.split(" ") ?? ORDER;
  const by = existsSync(compiler) && bytesAt(1, 3, openSync(compiler, "r")).toString() === "ELF" ? compiler : process.execPath;
  const order = ["aot", "", "", addition, "--final", ...more, ...(mayListen ? ["--unsure"] : takesNothing() ? ["--strangers=Infinity"] : []), "--table=" + table, "--guest=" + guest, ...picked.map(it => "--profile=" + it.profile)];
  const planner = Bun.spawn([by, ...order], { env: { ...threads, DOUGH_IMAGE: compiler }, cwd: stage.project, stdio: ["ignore", "ignore", tells ? "inherit" : "ignore"] });
  try {
    meanwhile();
  } catch (e) {
    planner.kill("SIGKILL");
    await planner.exited;
    throw e;
  }
  if ((await planner.exited) !== 0) return false;
  tell("planned and written");
  if (guest !== "") copyFileSync(guest + ".c", addition + ".guest.c");
  return run(by, ["link-addition", addition], threads) && use("fix-address", [addition]);
}

/** Only what is loaded stays. */
function strip(): void {
  const all = readFileSync(addition), rows = Array.from({ length: all.readUInt16LE(56) }, (_, i) => Number(all.readBigUInt64LE(32)) + 56 * i);
  writeFileSync(addition, all.fill(0, 40, 48).fill(0, 60, 64).subarray(0, Math.max(...rows.map(row => Number(all.readBigUInt64LE(row + 8) + all.readBigUInt64LE(row + 32))))));
}

/** See icu-data.ts. */
function dataOfIcuAt(place: number): Buffer {
  const first = bytesAt(place, 16), contents = place + first.readUInt16LE(0);
  if (first.toString("latin1", 12) !== "CmnD") return Buffer.alloc(0);
  return bytesAt(place, contents - place + bytesAt(contents + 8 * bytesAt(contents, 4).readUInt32LE(0), 4).readUInt32LE(0));
}

/** Their names, their table and what belongs behind it, for that place in the file. The symbols are left behind. */
function sectionsAt(place: number): Buffer {
  const table = bytesAt(Number(head.readBigUInt64LE(40)), 64 * head.readUInt16LE(60)), ofNames = 64 * head.readUInt16LE(62);
  const behind = dataOfIcuAt(Number(head.readBigUInt64LE(40)) + table.length);
  const names = bytesAt(Number(table.readBigUInt64LE(ofNames + 24)), Math.ceil(Number(table.readBigUInt64LE(ofNames + 32)) / 8) * 8);
  for (let row = 64; row < table.length; row += 64) {
    if ((table[row + 8] & 2) !== 0) continue;
    table.writeBigUInt64LE(BigInt(place), row + 24);
    if (row !== ofNames) table.fill(0, row + 32, row + 40).fill(0, row + 44, row + 48);
  }
  head.writeBigUInt64LE(BigInt(place + names.length), 40);
  return Buffer.concat([names, table, behind]);
}

/** What has run it may not be quite gone. */
function openToWrite(): number {
  for (let tries = 0; ; tries++, Bun.sleepSync(2)) {
    try {
      const out = openSync(executable, "r+");
      tear();
      return out;
    } catch (e) {
      if ((e as { code?: string }).code !== "ETXTBSY" || tries === 2000) throw e;
    }
  }
}

function writeAll(out: number, bytes: Uint8Array, at: number): void {
  for (let done = 0; done < bytes.length; ) done += writeSync(out, bytes, done, bytes.length - done, at + done);
}

function writeAt(at: number, bytes: Uint8Array): void {
  const out = openToWrite();
  writeAll(out, bytes, at);
  closeSync(out);
}

/** In the place of all that is not loaded. It begins at a multiple of `step`, which is returned. */
function endWith(bytes: Buffer, step: number): number {
  const end = Math.ceil(Math.max(...loaded().map(it => it.from + it.size)) / 8) * 8, sections = sectionsAt(end);
  const start = Math.ceil((end + sections.length) / step) * step, out = openToWrite();
  ftruncateSync(out, end);
  writeAll(out, sections, end);
  writeAll(out, head, 0);
  ftruncateSync(out, start);
  closeSync(out);
  for (let at = 0; at < bytes.length; at += 2 ** 16) appendFileSync(executable, bytes.subarray(at, at + 2 ** 16));
  return start;
}

/** The image for all programs, which follows it, stays, and `before` comes before it. The build gets its name. */
function dropCompiler(at: number, before: Buffer): number {
  const size = statSync(executable).size, seal = bytesAt(size - 80, 24), moved = size - 80 - Number(seal.readBigUInt64LE(0));
  const from = Math.ceil(Number(seal.readBigUInt64LE(16)) / page) * page + moved, isImage = moved % page === 0 && from > Number(head.readBigUInt64LE(40)) && from < size;
  head.fill(0, 12, 16);
  const note = Buffer.from("04000000100000000100000042756e00" + (process.argv[4] ?? ""), "hex");
  writeAt(at + 32, note);
  return endWith(Buffer.concat([before, Buffer.alloc(-before.length & (page - 1)), isImage ? bytesAt(from, size - from) : Buffer.alloc(0)]), page);
}

function noteOwn(at: number, start: number, size: number, stubs: number): void {
  writeAt(at + 16, new Uint8Array(Uint32Array.of(start / 4096, size).buffer));
  writeAt(at + 28, new Uint8Array(Uint32Array.of(stubs).buffer));
}

/** See `Unit` in engine/host/compiled.ts. No character is divided. */
function inBlocks(text: Buffer): Buffer {
  const ends: number[] = [], blocks: Uint8Array[] = [];
  for (let from = text.toString("utf8", 0, 3) === "\ufeff" ? 3 : 0, units = 0, size = 0; from < text.length; ) {
    let to = Math.min(from + (blocks.length === 0 ? 8 : 2 ** 15), text.length);
    while (to < text.length && (text[to] & 0xc0) === 0x80) to++;
    const block = text.subarray(from, (from = to));
    blocks.push(blocks.length === 0 ? block : Bun.zstdCompressSync(block, { level: 6 }));
    ends.push((units += block.toString().length), (size += blocks.at(-1)!.length));
  }
  return Buffer.concat([new Uint8Array(Uint32Array.of(blocks.length, ...ends).buffer), ...blocks]);
}

/** `record` and `flags` are places in the table. */
function* unitsIn(table: Buffer): Generator<{ path: string; record: number; flags: number; origin: string; text: Buffer; cuts: Buffer }> {
  const begins = 64 + table.readUInt32LE(8);
  let place = 64;
  const number = (): number => table.readUInt32LE((place += 4) - 4), word = (size = number()): string => table.toString("utf8", place, (place += size));
  word(), word();
  for (let left = number(); left > 0; left--) {
    const path = word(), end = number() + place, record = place, from = begins + number(), text = table.subarray(from, from + number()), cuts = table.subarray(from + text.length, from + text.length + number());
    const [, origin] = [word(), word(), word(), word()];
    yield { path, record, flags: place, origin, text, cuts };
    place = end;
  }
}

const packageOf = (path: string): string => /^\/(?!\$bunfs).*\/node_modules\/(@[^/]+\/)?[^/.][^/]*/.exec(path)?.[0] ?? "";

/** The system takes 128 KB for a variable or a word, and there is more to go in. */
function few(paths: string[], most: number): string[] {
  let size = 0;
  return paths.filter(path => !path.includes(":")).slice(0, most).filter(path => (size += path.length) < most * 80);
}

/** What lies in packages that ask where they are, but for names that begin with a dot. To read a pipe or a device would change it. */
function filesOfPackages(table: Buffer): string[] {
  const asking = [...unitsIn(table)].filter(unit => /__dirname|__filename|import\.meta\.|require\.resolve/.test(unit.text.toString("latin1")));
  const real = new Set(asking.map(unit => packageOf(unit.origin)).filter(path => existsSync(path + "/package.json")).map(path => realpathSync(path)));
  const isPlain = (path: string): boolean => readdirSync(path, { withFileTypes: true }).every(it => (it.isDirectory() ? isPlain(path + "/" + it.name) : it.isFile() || it.isSymbolicLink()));
  const entries = [...real].filter(path => packageOf(path) === path && isPlain(path)).flatMap(path => readdirSync(path, { withFileTypes: true }));
  return few(entries.filter(it => !it.name.startsWith(".") && it.name !== "node_modules" && !it.isSymbolicLink()).map(it => it.parentPath + "/" + it.name), 400);
}

/** With what has been written over put back: see `shownBetween` in engine/host/compiled.ts. */
function asWritten({ text, cuts }: { text: Buffer; cuts: Buffer }): string {
  const source = text.toString(), count = cuts.length === 0 ? 0 : cuts.readUInt32LE(0), texts = cuts.subarray(4 + 12 * count);
  let all = "", done = 0;
  for (let i = 0; i < count; i++) {
    const [begins, from, to, ends] = [0, 4, 8, 12].map(at => cuts.readUInt32LE(12 * i + at)), shown = texts.toString("utf8", i === 0 ? 0 : begins, ends);
    if (shown.length !== to - from) continue;
    all += source.slice(done, from) + shown;
    done = to;
  }
  return all + source.slice(done);
}

/** Those of them that have not run, and whose whole text the executable holds */
function heldAlready(table: Buffer, seen: Set<string>): string[] {
  const near = filesOfPackages(table), isNear = (path: string): boolean => near.some(each => (path + "/").startsWith(each + "/"));
  const same = [...unitsIn(table)].filter(unit => !seen.has(unit.path) && existsSync(unit.origin) && isNear(realpathSync(unit.origin)) && isUtf8(readFileSync(unit.origin)) && readFileSync(unit.origin, "utf8") === asWritten(unit));
  return few(same.map(unit => realpathSync(unit.origin)), 200);
}

/** Who has the bytecode seldom needs them. What follows the table moves up by whole pages, if who reads it knows of that. */
function packTexts(at: number, table: Buffer): void {
  const first = bytesAt(at, 64 + table.readUInt32LE(8)), all = [first];
  let size = 0;
  for (const { record, flags, text, cuts } of unitsIn(table)) {
    const kept = text.length > 1024 && isUtf8(text) ? inBlocks(text) : text;
    if (kept !== text) first.writeUInt32LE(first.readUInt32LE(flags) | 512, flags);
    first.writeUInt32LE(size, record);
    first.writeUInt32LE(kept.length, record + 4);
    all.push(kept, cuts);
    size += kept.length + cuts.length;
  }
  const spare = table.length - first.length - size, missing = (table[24] & 128) !== 0 ? spare & -page : 0, part = loaded().at(-1)!;
  if (spare < 0) return;
  first.writeUIntLE(missing / 4096, 25, 3);
  writeAt(at, Buffer.concat([...all, Buffer.alloc(spare - missing), bytesAt(at + table.length, part.from + part.size - at - table.length)]));
  writeAt(part.row + 32, new Uint8Array(new BigUint64Array(2).fill(BigInt(part.size - missing)).buffer));
}

/** An image has them for what it finds out anew. */
function withoutPlaces(all: Buffer, from: number, table: Buffer): Buffer {
  for (const place of [tmpdir(), executable].filter(each => !table.includes(each))) {
    for (const how of ["utf8", "latin1", "utf16le"] as const) {
      const it = Buffer.from(place, how);
      for (let at = all.indexOf(it, from); at >= 0; at = all.indexOf(it, at + it.length)) all.fill(how === "utf16le" ? "_\0" : "_", at, at + it.length);
    }
  }
  return all;
}

/** Some options of `Bun.build` take them, and `cc` of bun:ffi. */
const namesBun = (text: string): boolean => /\bBun\s*([.[,;)}\n]|\?\.)|\[["'`]Bun["'`]\]|\b(from|import|require)[\s(]*["'`]bun["'`]/.test(text);
const mayUseTools = (text: string): boolean => (/\bentry[pP]oints\b/.test(text) && namesBun(text)) || /internal-for-testing|internal\/test\//.test(text) || (/bun:ffi/.test(text) && /\bcc\b/.test(text));

/** Below these bytes and instructions, there is nothing to be gained. Real input is longer than what has been made up. */
const MUCH_TEXT = 2 ** 18, MUCH_WORK = 1e6;
const IS_DATA = 32;

/** What is rehearsed under it stays as it is while the executable is written anew. */
function secondName(): string {
  try {
    linkSync(executable, work + "/" + basename(executable));
    return work + "/" + basename(executable);
  } catch {
    return "";
  }
}

async function finish(): Promise<void> {
  let at = placeOfTable();
  const table = bytesAt(at, bytesAt(at + 12, 4).readUInt32LE(0)), given = process.env.BUN_COMPILE_TRAINING?.split(" ");
  const namesDough = table.includes("use dough");
  if (namesDough && unfinished) writeFileSync(unfinished, "");
  writeFileSync(work + "/table", table);
  const guest = namesDough ? makeGuest(work + "/table") : "", stubs = guest === "" ? Buffer.alloc(0) : readFileSync(guest + ".about");
  tell("Dough: " + guest);
  if (process.exitCode === REFUSED) return;
  if (namesDough && unfinished) rmSync(unfinished);
  if (existsSync(guest + ".exe")) {
    const made = readFileSync(guest + ".exe");
    return rewrite(() => (tear(), writeFileSync(executable, made)));
  }
  const text = table.toString("latin1"), isWithoutTools = !mayUseTools(text);
  const shorten = (): void => rewrite(() => {
    at -= cutOff(executable, isWithoutTools, at, tear);
    fd = openSync(executable, "r");
    head.set(bytesAt(0, 64));
    const alone = guest === "" ? stubs : Buffer.concat([readFileSync(guest + ".so"), stubs]), start = dropCompiler(at, alone);
    if (guest !== "") noteOwn(at, start, alone.length, stubs.length + NO_ADDITION);
  });
  if ((table[24] & 8) !== 0) console.error("warn: this build of Bun hides the text of functions from the program, but the executable holds it");
  if (compiler === "") return shorten();
  const second = guest === "" && isWithoutTools ? secondName() : "";
  if (second === "") shorten();
  setStage(work);
  const named = (given ?? []).map(word => word.slice(word.indexOf("=") + 1)).filter(word => word.startsWith("/"));
  Object.assign(stage, { command: [second || executable], readable: [stage.project, ...named, ...filesOfPackages(table)].join(":"), brisk: Number(process.env.DOUGH_BRISK_FOR ?? Math.min(Math.max((1500 * table.length) / MUCH_TEXT, 600), 3000) | 0), left: 18e3 });
  await train(text, given, second === "" ? () => {} : shorten);
  tell(readdirSync(work).filter(name => name.endsWith(".printed")).length + " runs, rehearsed with " + picked.map(it => `${it.args.join(" ")} < ${it.input.replace(stage.project, "")} (${it.took.toFixed(0)} ms, ${it.steps})`).join(", "));
  if (picked.length === 0 || (table.length <= MUCH_TEXT && picked.every(it => it.steps <= MUCH_WORK / (mayListen ? 10 : 1)))) return;
  if (!(await compile(work + "/table", guest, () => rewrite(() => packTexts(at, table))))) return;
  if (process.env.DOUGH_KEEP === undefined) strip();
  appendFileSync(addition, stubs);
  const size = statSync(addition).size, trials = picked.map(it => "\t" + it.args.join("\t")).join("\n");
  tell("compiled: " + size);
  const uses = JSON.stringify(picked.slice(0, 3).map(it => ({ words: it.args, input: it.input, env: { ...it.variables, DOUGH_LONG_ENOUGH: undefined, DOUGH_READS: stage.readable, DOUGH_SPECIMENS: stage.project } })));
  const seen = pathsSeen(), unseen = [...unitsIn(table)].filter(unit => !seen.has(unit.path) || (table[unit.flags] & IS_DATA) !== 0).map(unit => unit.path).slice(0, 500).join("\n");
  use("image", [executable, addition, addition, "--", ...picked[0].args], { ...ORDINARY, DOUGH_READS: [stage.project, ...named, ...heldAlready(table, seen)].join(":"), DOUGH_TRIALS: trials, DOUGH_UNUSED: unseen, DOUGH_GC_THRIFT: "6", ...(table.length > MUCH_TEXT ? { DOUGH_USES: uses } : {}), DOUGH_FAR_ENOUGH: process.env.DOUGH_FAR_ENOUGH ?? "1e7", ...(table.length > 4 * MUCH_TEXT ? { DOUGH_TERMINALS: "8" } : { DOUGH_GC_NURSERY: "2097152" }) });
  tell("with images: " + statSync(addition).size);
  rewrite(() => noteOwn(at, endWith(withoutPlaces(readFileSync(addition), size, table), 2 ** 21), size, stubs.length));
}

try {
  await finish();
} catch (e) {
  console.error(isTorn ? "error:" : "warn: the executable could not be made faster:", (e as Error).message);
  await giveUp();
}
if (isTorn) process.exitCode = BROKEN;
try {
  if (process.env.DOUGH_KEEP === undefined) rmSync(work, { recursive: true });
} catch {}
