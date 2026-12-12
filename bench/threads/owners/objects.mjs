// What an operation on an object that may be shared costs, against a program without threads:
//   bun objects.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const rows = {
  "push and pop": ["[i]", "o.push(i); sum += o.pop();"],
  "store an element": ["[i, i, i, i]", "o[i & 3] = keep(i);"],
  "read an element": ["[i, i, i, i]", "sum += keep(o[i & 3]);"],
  "sum 64 elements": ["Array.from({ length: 64 }, () => i)", "for (let k = 0; k < o.length; k++) sum += o[k];"],
  "swap two references": ["({ a: [i], b: [i] })", "const a = o.a; o.a = keep(o.b); o.b = a;"],
  "read and store by key": [`JSON.parse('{"a":1,"b":2}')`, "o[keys[i & 1]] = o[keys[~i & 1]];"],
  "Map get and set": ["new Map([[0, 0]])", "o.set(i & 3, o.get(0));"],
  "spread an object": ["({ a: i, b: i })", "sum += keep({ ...o }).a;"],
};

const source = threads => `
  const hide = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];
  const keep = hide(value => value), keys = hide(["a", "b"]);
  function time(make, run) {
    let best = Infinity;
    for (let round = 0; round < 5; round++) {
      const all = () => hide(Array.from({ length: 61 }, (_, i) => make(i)));
      const objects = ${threads ? "process.argv[2] ? new Thread(all).join() : " : ""}all();
      const start = performance.now();
      keep(run(objects));
      best = Math.min(best, performance.now() - start);
    }
    console.log(best.toFixed(1));
  }
  ${Object.values(rows)
    .map(
      ([make, step]) => `time(i => ${make}, objects => {
        let sum = 0;
        for (let i = 0; i < 1e6; i++) { const o = objects[i % 61]; ${step} }
        return sum;
      });`,
    )
    .join("\n")}`;

const dir = mkdtempSync(join(tmpdir(), "owners-"));
try {
  const compile = (threads, ...flags) => {
    const executable = join(dir, `${threads}.exe`);
    writeFileSync(join(dir, "main.js"), source(threads));
    execFileSync(process.execPath, ["compile", ...flags, "main.js", "--outfile", executable], { cwd: dir, stdio: "pipe" });
    return (...args) => execFileSync(executable, args, { encoding: "utf8" }).split("\n").map(Number);
  };
  const shared = compile(true, "--aot-testing=ShareEverything");
  const [plain, own, foreign] = [compile(false)(), shared(), shared("foreign")];
  const row = (name, i) => [name, { "no threads, ns": plain[i], "own": own[i], "of another thread": foreign[i] }];
  console.table(Object.fromEntries(Object.keys(rows).map(row)));
} finally {
  rmSync(dir, { recursive: true });
}
