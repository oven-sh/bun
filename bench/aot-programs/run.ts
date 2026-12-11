import { parse } from "acorn";
import MarkdownIt from "markdown-it";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  options: { only: { type: "string", default: "" }, runs: { type: "string", default: "3" } },
  allowPositionals: true,
});
const columns = positionals.map(argument => {
  const [, mode, path] = /^(jit|aot|threads|escaped):(.+)/.exec(argument) ?? [];
  if (!mode) throw new Error(`Expected <mode>:<executable>, got ${argument}. See README.md.`);
  return { mode, executable: resolve(Bun.which(path) ?? path) };
});
if (!columns.length) throw new Error("No columns. See README.md.");
process.chdir(import.meta.dir);
const programs = readdirSync("programs")
  .map(file => file.slice(0, -4))
  .filter(name => new RegExp(values.only).test(name))
  .sort();
if (!programs.length) throw new Error(`No program matches ${values.only}.`);
const out = mkdtempSync("out-");
process.on("exit", () => rmSync(out, { recursive: true }));
const read = (path: string) => readFileSync(path, "utf8");

if (!existsSync("data/a.html")) {
  mkdirSync("data", { recursive: true });
  const docs = [...new Bun.Glob("runtime/**/*.mdx").scanSync("../../docs")]
    .sort()
    .map(path => read(`../../docs/${path}`))
    .join("");
  writeFileSync("data/doc.md", docs.slice(0, 500_000));
  writeFileSync("data/code.js", read("node_modules/acorn/dist/acorn.js"));
  writeFileSync("data/a.css", read("../../test/js/bun/css/files/bootstrap-4.css"));
  writeFileSync(
    "data/a.html",
    new MarkdownIt()
      .render(docs)
      .replace(/[^\0-\x7f]/g, "?")
      .slice(0, 1_500_000),
  );
}

function run(cmd: string[]) {
  const { stdout, stderr, success, exitCode, signalCode } = Bun.spawnSync(cmd);
  if (!success) throw new Error(`${cmd.join(" ")} ended with ${signalCode ?? exitCode}:\n${stderr}`);
  return stdout.toString();
}

function commandOf(program: string, column: number) {
  const { mode, executable } = columns[column];
  let source = read(`programs/${program}.mjs`);
  if (mode === "threads") source = `new Thread(() => 1).join();\n${source}`;
  if (mode === "escaped") {
    const names = parse(source, { ecmaVersion: "latest", sourceType: "module" })
      .body.flatMap((node: any) => node.declarations ?? node.specifiers ?? node)
      .flatMap(node => (node.id ?? node.local)?.name ?? []);
    source += `if (process.argv.length > 9) console.log(${names.join(", ")});\n`;
  }
  const entry = `${out}/${program}.mjs`;
  const built = resolve(`${out}/${column}`);
  writeFileSync(entry, source);
  if (mode === "jit") {
    // Run directly, a package's "main" would be taken where the compiler takes its "module".
    run([process.execPath, "build", entry, "--target=bun", `--outfile=${built}.mjs`]);
    return [executable, `${built}.mjs`];
  }
  run([executable, "compile", entry, `--outfile=${built}`]);
  return [built];
}

const print = (name: string, cells: string[]) =>
  console.log(name.padEnd(16) + cells.map(cell => cell.padStart(20)).join(""));
print(
  "",
  columns.map(column => column.mode),
);
const rows: { ms: number; rss: number }[][] = [];
function measure(program: string) {
  const commands = columns.map((_, column) => commandOf(program, column));
  const best = columns.map(() => ({ ms: Infinity, rss: Infinity }));
  const sums = new Set<string>();
  for (let i = 0; i < Number(values.runs); i++) {
    commands.forEach((cmd, column) => {
      const { ms, rss, sum } = JSON.parse(run(cmd));
      best[column] = { ms: Math.min(best[column].ms, ms), rss: Math.min(best[column].rss, rss) };
      sums.add(sum);
    });
  }
  if (sums.size > 1) throw new Error(`The results differ: ${[...sums].join(", ")}`);
  rows.push(best);
  print(
    program,
    best.map(({ ms, rss }) => `${ms.toFixed(0)}/${rss.toFixed(0)} ${(ms / best[0].ms).toFixed(2)}x`),
  );
}
for (const program of programs) {
  try {
    measure(program);
  } catch (error) {
    console.error(`${program}: ${error}`);
    process.exitCode = 1;
  }
}
const mean = (column: number, key: "ms" | "rss") =>
  Math.exp(rows.reduce((sum, row) => sum + Math.log(row[column][key] / row[0][key]), 0) / rows.length).toFixed(3);
print(
  "geometric mean",
  columns.map((_, column) => `${mean(column, "ms")}/${mean(column, "rss")}`),
);
