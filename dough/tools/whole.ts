// usage: bun tools/whole.ts <Bun's repository> <what sqlite.sh has made> <out> [step...]
//   start   Bun, or what this makes, runs the two compilers as they are written, and they build themselves. DOUGHC and DOUGH_CC name builds of them that are there already.
//   write   the C of the whole, and the image of the compiler that has written it
//   link    out/plain/bun. It notes what is needed first, which the next `write` puts in front. EARLIER names the `out` of a build to take that from.
//   train   out/bun, with counts from train/all.ts
//   use     the last part of that once more, in the order that has been seen of out/bun itself
//   own     out/bun writes the same C, and leaves an image of its own compilers, which takes the place of the other
//   warm    which pages of that image the copies of the C compiler write to
//   pack    out/packed/bun, which needs no file beside it
//   again   out/bun compiles what it has written, and what comes of that compiles it once more
import { appendFileSync, closeSync, copyFileSync, cpSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { train } from "./train/all.ts";

const [repository, sqlite, out] = process.argv.slice(2, 5).map(path => resolve(path));
const steps = process.argv.length > 5 ? process.argv.slice(5) : ["start", "write", "link", "write", "link", "train", "use", "own", "warm", "pack", "again"];
const root = resolve(import.meta.dir, ".."), tree = out + "/tree", first = out + "/0", own = out + "/own.ahead", bun = process.execPath;
const FLAGS = ["-O2", "-w", "-fno-math-errno", "-ffp-contract=off"], JOBS = process.env.JOBS ?? "8";
/** What an image is made with stays in it. */
const BARE = { PATH: process.env.PATH!, TMPDIR: out + "/tmp", DOUGH_THREADS: JOBS, JOBS, DOUGH_TIER: "", BUN_ENABLE_CRASH_REPORTING: "0", DO_NOT_TRACK: "1" };
/** For machines that are shared: what to put before a command that takes much memory */
const HEAVY = process.env.HEAVY?.split(" ") ?? [];
const SEEN = ["", ".all", ".kinds", ".texts"];
const cc = process.env.DOUGH_CC || first + "/cc";

function run(cmd: string[], env: Record<string, string> = BARE, cwd: string = tree, more: number[] = [], log: string = out + "/said"): void {
  const began = performance.now(), said = openSync(log, "w");
  const { exitCode, resourceUsage } = Bun.spawnSync({ cmd, env, cwd, stdio: ["ignore", said, said, ...more] });
  closeSync(said);
  console.log(`${Math.round((performance.now() - began) / 1000)} s, ${Math.round(resourceUsage.maxRSS / 2 ** 20)} MB: ${cmd.join(" ").replaceAll(out + "/", "").slice(0, 110)}`);
  if (exitCode === 0) return;
  console.log(readFileSync(log, "latin1").slice(-4000));
  process.exit(1);
}

/** It has the time at which its sources were read. */
function buildApart(): void {
  const began = Math.floor(Date.now() / 1000);
  run([first + "/doughc", ".", "engine/apart/main.ts", first + "/apart.c"]);
  run([cc, ...FLAGS, "-fno-strict-aliasing", first + "/apart.c", "-o", first + "/apart"]);
  run([bun, "tools/fix-address.ts", first + "/apart"]);
  rmSync(first + "/apart.c");
  utimesSync(first + "/apart", began, began);
}

/** It only stores the code of the built-in modules if it has been made of the same engine: see `stampOf`. */
function isApartOld(): boolean {
  const made = statSync(first + "/apart").mtimeMs;
  return ["engine", "compiler"].some(part => (readdirSync(`${tree}/${part}`, { recursive: true }) as string[]).some(name => statSync(`${tree}/${part}/${name}`).ctimeMs > made));
}

function mustHaveStored(executable: string): void {
  const all = readFileSync(executable), line = "\nnode:process ";
  for (let at = all.indexOf(line); at >= 0; at = all.indexOf(line, at + 1)) if (/^\d+ \d+ /.test(all.toString("latin1", at + line.length, at + line.length + 24))) return;
  throw new Error(executable + " lacks the code of the built-in modules");
}

function start(): void {
  rmSync(tree, { recursive: true, force: true });
  cpSync(root, tree, { recursive: true, filter: path => path !== out });
  mkdirSync(tree + "/whole");
  const from = /"(\/[^"]*)\/engine\/host\/sqlite\.ts"/.exec(readFileSync(sqlite + "/use.ts", "utf8"))![1];
  for (const name of ["use.ts", "sqlite3.ts"]) writeFileSync(`${tree}/whole/${name}`, readFileSync(`${sqlite}/${name}`, "latin1").replaceAll(`"${from}/`, '"../'), "latin1");
  const parts = ["../engine/compilers.ts", "./use.ts", "../bun/rust/install.ts", "../engine/host/developing.ts", "../engine/complete.ts"];
  writeFileSync(tree + "/whole/main.ts", '"use dough";\n' + parts.map(part => `import "${part}";\n`).join(""));
  appendFileSync(tree + "/bun/rust/worker.ts", 'import "../../whole/use.ts";\n');
  mkdirSync(first, { recursive: true });
  const dough = process.env.DOUGHC ? [process.env.DOUGHC] : [bun, "compiler/main.ts"], loose = [...FLAGS, "-fno-strict-aliasing"];
  run([...dough, ".", "compiler/main.ts", first + "/doughc.c"]);
  if (!process.env.DOUGH_CC) {
    writeFileSync(first + "/empty.c", "int main(void) { return 0; }\n");
    const isMadeHere = Bun.spawnSync({ cmd: [bun, "cc", "empty.c", "-o", "empty"], cwd: first, env: BARE }).exitCode === 0;
    run([...dough, ".", "bun/cc/main.ts", first + "/cc.c"]);
    if (isMadeHere) run([bun, "cc", ...loose, "cc.c", "-o", "earlier"], BARE, first);
    run([...(isMadeHere ? ["./earlier"] : [bun, "cc.c"]), ...loose, "cc.c", "-o", "cc"], BARE, first);
  }
  run([cc, ...loose, first + "/doughc.c", "-o", first + "/doughc"]);
  buildApart();
  for (const end of process.env.EARLIER ? SEEN : []) if (existsSync(process.env.EARLIER + "/seen" + end)) copyFileSync(process.env.EARLIER + "/seen" + end, out + "/seen" + end);
}

function write(by: string, to: string, ahead: string): void {
  const image = openSync(ahead, "r+"), asked = (process.env.SETTINGS ?? "").split(" ").filter(Boolean);
  const settings = ["DOUGH_TIER=", "DOUGH_TIMES=1", "DOUGH_PRUNE=1", "JOBS=" + JOBS, "DOUGH_THREADS=" + JOBS, "DOUGH_PRESERVE=3", "DOUGH_STOP=itself", "DOUGH_CPU_WITHOUT=avx2,vbmi,aes,wide,sha,avx512", ...asked];
  if (existsSync(out + "/used")) settings.push(`DOUGH_FIRST=${out}/used`);
  run([...HEAVY, "env", "-i", ...settings, by, "aot", tree, "whole/main.ts", to, "--host"], process.env as Record<string, string>, tree, [image], to + ".said");
  const size = statSync(ahead).size, end = Buffer.alloc(16);
  readSync(image, end, 0, 16, Math.max(size - 16, 0));
  closeSync(image);
  utimesSync(ahead, Number(end.readBigUInt64LE(0)), Number(end.readBigUInt64LE(0)));
}

function compile(by: string[], from: string, to: string, order: string, ...flags: string[]): void {
  mkdirSync(resolve(to, ".."), { recursive: true });
  if (existsSync(order)) flags.push("-Wl,--symbol-ordering-file=" + order);
  if (existsSync(out + "/bun.tools")) flags.push(`-Wl,--at-the-end=${out}/bun.tools`);
  if (existsSync(out + "/bun.offers")) flags.push(`-Wl,--dynamic-list=${out}/bun.offers`);
  run([...HEAVY, "env", "-i", ...Object.entries(BARE).map(each => each.join("=")), ...by, ...FLAGS, "-rdynamic", "-Wl,-z,private-names", "-Wl,-z,glibc=2.17", ...flags, from, "-o", to], process.env as Record<string, string>);
  run([bun, "tools/fix-address.ts", to]);
  run([bun, "tools/icu-data.ts", to]);
}

function besides(executable: string, ahead = out + "/all.ahead"): void {
  for (const end of [".ahead", ".ahead.warm"]) rmSync(executable + end, { force: true });
  linkSync(ahead, executable + ".ahead");
  copyFileSync(out + "/bun.abi", executable + ".abi");
}

/** What the next link and the next build go by */
function watch(executable: string): void {
  run([bun, "tools/first-calls.ts", executable, out + "/seen", out + "/bun.kinds", repository]);
}

function withImage(bare: string, executable: string): void {
  rmSync(executable, { force: true });
  copyFileSync(bare, executable);
  besides(executable);
  run([bun, "tools/image.ts", executable, "", executable], { ...BARE, DOUGH_TOUCHED: out + "/seen.pages", REPOSITORY: repository });
}

function isSame(one: string, two: string): void {
  run(["cmp", one, two]);
}

mkdirSync(out + "/tmp", { recursive: true });
for (const step of steps) {
  if (step === "start") {
    start();
  } else if (step === "write") {
    for (const end of SEEN) if (existsSync(out + "/seen" + end)) copyFileSync(out + "/seen" + end, out + "/used" + end);
    if (isApartOld()) buildApart();
    rmSync(out + "/all.ahead", { force: true });
    run([bun, "tools/without-symbols.ts", first + "/apart", out + "/all.ahead"]);
    write(first + "/apart", out + "/bun.c", out + "/all.ahead");
  } else if (step === "link") {
    compile([cc], out + "/bun.c", out + "/plain/bare", out + "/bun.order");
    mustHaveStored(out + "/plain/bare");
    withImage(out + "/plain/bare", out + "/plain/bun");
    watch(out + "/plain/bun");
    // Other parts are cold once there are counts.
    const lines = (file: string): string[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
    writeFileSync(out + "/seen", [...new Set([...lines(out + "/seen").filter(name => !name.endsWith(".cold")), ...lines(out + "/bun.order").filter(name => name.includes("."))])].join("\n"));
  } else if (step === "train") {
    for (const name of ["counts", "counts.keys"]) writeFileSync(`${out}/${name}`, "");
    compile([cc], out + "/bun.c", out + "/counting/bun", "", `-fprofile-generate=${out}/counts`);
    besides(out + "/counting/bun");
    await train(out + "/counting/bun", out + "/counts", repository, tree, out + "/tmp");
    rmSync(out + "/counting", { recursive: true });
    steps.splice(steps.indexOf(step) + 1, 0, "use");
  } else if (step === "use") {
    rmSync(own, { force: true });
    compile([cc], out + "/bun.c", out + "/bare", out + "/seen", `-fprofile-use=${out}/counts`);
    withImage(out + "/bare", out + "/bun");
    watch(out + "/bun");
  } else if (step === "own") {
    mkdirSync(out + "/2", { recursive: true });
    rmSync(own, { force: true });
    writeFileSync(own, "");
    write(out + "/bare", out + "/2/bun.c", own);
    isSame(out + "/bun.c", out + "/2/bun.c");
    besides(out + "/bun", own);
  } else if (step === "warm") {
    const { success } = Bun.spawnSync({ cmd: [tree + "/tools/warm.sh", out + "/bun"], env: BARE, stdio: ["ignore", "ignore", "ignore"] });
    console.log(success ? "warm" : "warn: no compiler has started in the background, so bun.ahead.warm is left out");
  } else if (step === "pack") {
    const packed = out + "/packed/bun";
    mkdirSync(out + "/packed", { recursive: true });
    copyFileSync(out + "/bare", packed);
    besides(packed, existsSync(own) ? own : undefined);
    if (existsSync(out + "/bun.ahead.warm")) copyFileSync(out + "/bun.ahead.warm", packed + ".ahead.warm");
    run([bun, "tools/carry.ts", packed]);
    run([bun, "tools/image.ts", packed, "", packed]);
    for (const name of readdirSync(out + "/packed")) if (name !== "bun") rmSync(`${out}/packed/${name}`);
  } else if (step === "again") {
    compile([out + "/bun", "cc"], out + "/2/bun.c", out + "/2/bare", out + "/seen", `-fprofile-use=${out}/counts`);
    compile([out + "/2/bare", "cc"], out + "/2/bun.c", out + "/3/bare", out + "/seen", `-fprofile-use=${out}/counts`);
    isSame(out + "/2/bare", out + "/3/bare");
    console.log("It reproduces itself");
  } else {
    throw new Error("No such step: " + step);
  }
}
