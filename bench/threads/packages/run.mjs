const usage = `node run.mjs <path to bun> [source|compiled|both] [name regex]
  --threads=1,8,serial  at most 8 (default 8). "serial" is SERIAL=1: 8 Threads, each joined before the next starts
  --expect=REGEX        count the runs whose stderr or compile output matches; "(compile)" marks the latter
  --flag=ARG            extra argument for bun when it runs from source (repeatable)
  --compile-flag=ARG    extra argument for bun compile (repeatable)
  --env=NAME=VALUE      for the compiler and for every run (repeatable)
  --runs=N (1)  --jobs=N (1)  --timeout=S (30; 8 times that for serial)  --compile-timeout=S (900)  --keep (the executables)
First: npm install --ignore-scripts --no-package-lock, and ./servers.sh start for the database cases.
Logs and results.json, both with stderr, go under out. STACK=1 adds stack traces.`;

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const root = import.meta.dirname;
const text = value => ({ type: "string", default: value });
const list = () => ({ type: "string", multiple: true, default: [] });
const { values: opt, positionals: args } = parseArgs({
  allowPositionals: true,
  options: {
    runs: text("1"), jobs: text("1"), timeout: text("30"), "compile-timeout": text("900"), keep: { type: "boolean" },
    threads: text(process.env.SERIAL === "1" ? "serial" : (process.env.THREADS ?? "8")),
    expect: { type: "string" }, flag: list(), "compile-flag": list(), env: list(),
  },
});
if (!args.length) console.error(usage), process.exit(2);
const bun = fs.realpathSync(args.shift());
const mode = /^(source|compiled|both)$/.test(args[0]) ? args.shift() : "both";
const modes = mode === "both" ? ["source", "compiled"] : [mode];
const expect = opt.expect === undefined ? undefined : new RegExp(opt.expect, "m");
const filter = new RegExp(args[0] ?? "");
const cases = fs.readdirSync(`${root}/cases`, { withFileTypes: true })
  .map(e => (e.isDirectory() ? { name: e.name, file: `cases/${e.name}/main.mjs` } : { name: path.parse(e.name).name, file: `cases/${e.name}` }))
  .filter(c => filter.test(c.name) || c.name === args[0]);
if (!cases.length) console.error("no case matches"), process.exit(2);

const out = `${root}/out/${path.basename(path.dirname(bun))}-${mode}-${new Date().toISOString().slice(5, 19).replace(/\D/g, "")}-${process.pid}`;
for (const dir of ["bin", "tmp"]) fs.mkdirSync(`${out}/${dir}`, { recursive: true });
const env = { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", NO_COLOR: "1", TMPDIR: `${out}/tmp`, XDG_CACHE_HOME: `${out}/tmp` };
for (const name of ["BUN_OPTIONS", "NODE_OPTIONS", "GOLDEN"]) delete env[name];
for (const [name, ...value] of opt.env.map(pair => pair.split("="))) env[name] = value.join("=");

const remove = file => fs.rmSync(file, { recursive: true, force: true });
const running = new Set();
function killGroup(pid) {
  try { process.kill(-pid, "SIGKILL"); } catch {}
}
process.on("exit", () => {
  running.forEach(killGroup);
  remove(`${out}/tmp`);
  if (!opt.keep) remove(`${out}/bin`);
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));

function exec(cmd, cwd, extraEnv, timeout, log) {
  return new Promise(resolve => {
    const start = performance.now();
    const child = spawn(cmd[0], cmd.slice(1), { cwd, env: { ...env, ...extraEnv }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const r = { stdout: "", stderr: "" };
    running.add(child.pid);
    for (const s of ["stdout", "stderr"]) child[s].setEncoding("utf8").on("data", chunk => r[s].length < 1e6 && (r[s] += chunk));
    const timer = setTimeout(() => ((r.timedOut = true), killGroup(child.pid)), timeout * 1000);
    child.on("error", error => (r.stderr += `error: ${error.message}`));
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      running.delete(child.pid);
      Object.assign(r, { code, signal, seconds: (performance.now() - start) / 1000 });
      fs.appendFileSync(`${out}/${log}.log`, `$ ${cmd.join(" ")}\n${r.stdout}${r.stderr}[${r.timedOut ? "timeout" : (signal ?? `exit ${code}`)}, ${r.seconds.toFixed(1)} s]\n\n`);
      resolve(r);
    });
  });
}

function errorLine(r) {
  const lines = `${r.stderr}\n${r.stdout}`.split("\n").map(l => l.trim()).filter(l => l && !/^\d+ \|/.test(l));
  return lines.find(l => /^panic|ASSERTION|^\w*error\b|: error\b/i.test(l)) ?? lines[0] ?? `exit ${r.code} with no output`;
}

function classify(r) {
  const said = /^(wrong|throw): (.*)/m.exec(r.stdout);
  if (r.timedOut) return ["timeout", r.stdout ? `did not exit after printing: ${r.stdout.split("\n")[0]}` : r.stderr ? errorLine(r) : "no output"];
  if (r.signal) return ["crash", `${r.signal} ${errorLine(r)}`];
  if (said) return [said[1], said[2]];
  if (r.code === 0 && r.stdout === "ok\n") return ["ok", r.stderr && `(stderr) ${errorLine(r)}`];
  return [r.code === 0 ? "wrong" : "throw", errorLine(r)];
}

const counts = opt.threads.split(",");
async function runCase(c, mode) {
  const row = { name: c.name, mode, runs: {} };
  const exe = `${out}/bin/${c.name}`;
  if (mode === "compiled") {
    const r = await exec([bun, "compile", ...opt["compile-flag"], c.file, `--outfile=${exe}`], root, {}, opt["compile-timeout"], `${c.name}.compile`);
    row.compileSeconds = r.seconds;
    row.compileOutput = r.stdout + r.stderr;
    row.compileMatched = expect?.test(row.compileOutput);
    if (r.code === 0 && fs.existsSync(exe)) row.bytes = fs.statSync(exe).size;
    else row.compileError = r.timedOut ? "the compiler timed out" : `${r.signal ?? ""} ${errorLine(r)}`.trim();
  }
  const cmd = mode === "compiled" ? [exe] : [bun, "--useJSThreads", ...opt.flag, `${root}/${c.file}`];
  const launches = Number(/^\/\/ launches: (\d+)/.exec(fs.readFileSync(`${root}/${c.file}`, "utf8"))?.[1] ?? 1);
  for (const count of counts) {
    const runs = (row.runs[count] = row.compileError ? [{ status: "compile-error", line: row.compileError, seconds: 0 }] : []);
    for (let i = 0; i < opt.runs && !row.compileError; i++) {
      const caseEnv = count === "serial" ? { THREADS: "8", SERIAL: "1" } : { THREADS: count, SERIAL: "0" };
      let r, stderr = "", left = count > 1 ? launches : 1;
      do {
        r = await exec(cmd, fs.mkdtempSync(`${out}/tmp/cwd-`), caseEnv, opt.timeout * (count === "serial" ? 8 : 1), `${c.name}.${mode}.${count}`);
        stderr += r.stderr;
      } while (--left && classify(r)[0] === "ok");
      const [status, line] = classify(r);
      runs.push({ status, line, seconds: r.seconds, stderr, stderrMatched: expect?.test(stderr) });
    }
  }
  if (mode === "compiled" && !opt.keep) remove(exe);
  return row;
}

const label = n => (n === "serial" ? "SERIAL=1" : `THREADS=${n}`);
const matches = (row, n) => row.runs[n].filter(r => row.compileMatched || r.stderrMatched).length;
const columns = (name, mode, compile, size, cells, note) =>
  `${name.padEnd(22)} ${mode.padEnd(8)} ${compile.padStart(7)} ${size.padStart(5)}  ${cells.map(c => c.padEnd((opt.runs > 1 ? 24 : 15) + (expect ? 19 : 0))).join(" ")} ${note}`.trimEnd();
function format(row) {
  const cells = counts.map(n => {
    const runs = row.runs[n];
    const median = runs.map(r => r.seconds).sort((a, b) => a - b)[runs.length >> 1];
    const tally = Object.entries(Object.groupBy(runs, r => r.status)).map(([s, list]) => (runs.length > 1 ? `${s}:${list.length}` : s));
    const matched = expect ? ` match:${matches(row, n)}/${runs.length}${row.compileMatched ? "(compile)" : ""}` : "";
    return tally.sort().join(",") + (row.compileError ? "" : ` ${median.toFixed(1)}s`) + matched;
  });
  const all = Object.values(row.runs).flat();
  const note = (all.find(r => r.status !== "ok") ?? all.find(r => r.line))?.line ?? "";
  return columns(row.name, row.mode, row.compileSeconds ? row.compileSeconds.toFixed(1) + "s" : "", row.bytes ? (row.bytes / 1e6).toFixed(1) : "", cells, note.slice(0, 110));
}

const header = columns("case", "mode", "compile", "MB", counts.map(label), "first failure");
console.log(header);
const queue = modes.flatMap(mode => cases.map(c => [c, mode]));
const rows = [];
await Promise.all(Array.from({ length: opt.jobs }, async () => {
  while (queue.length) {
    const row = await runCase(...queue.shift());
    rows.push(row);
    console.log(format(row));
  }
}));
rows.sort((a, b) => a.name.localeCompare(b.name) || b.mode.localeCompare(a.mode));
const passed = (row, n) => row.runs[n].every(r => r.status === "ok");
const summary = modes.flatMap(m => counts.map(n => {
  const mine = rows.filter(r => r.mode === m);
  const sum = f => mine.reduce((total, row) => total + f(row), 0);
  const matched = expect ? `, ${sum(r => matches(r, n))}/${sum(r => r.runs[n].length)} runs match, in ${sum(r => matches(r, n) > 0)} cases` : "";
  return `${m} ${label(n)}: ${sum(r => passed(r, n))}/${mine.length} cases ok${matched}`;
})).join("\n");
fs.writeFileSync(`${out}/results.json`, JSON.stringify({ bun, rows }, null, 1));
fs.writeFileSync(`${out}/table.txt`, [header, ...rows.map(format), summary, ""].join("\n"));
console.log(`${summary}\nlogs: ${out}`);
process.exitCode = rows.every(r => counts.every(n => passed(r, n))) ? 0 : 1;
