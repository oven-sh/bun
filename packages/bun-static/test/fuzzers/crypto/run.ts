// bun test/fuzzers/crypto/run.ts <first seed> <count> [scenes for each]
// Compares calls.js in parts with plain Bun. FLAGS has more options for the build.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [first, count, scenes = 1000] = process.argv.slice(2).map(Number);
const directory = mkdtempSync(join(tmpdir(), "bun-static-crypto-"));
const [source, output] = [join(import.meta.dir, "calls.js"), join(directory, "main")];
process.on("exit", () => rmSync(directory, { recursive: true }));

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", timeout: 600_000 });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (exitCode) {
    console.log(`${cmd.join(" ")} exited with ${exitCode}\n${stdout.slice(-500)}\n${stderr.slice(-2000)}`);
    process.exitCode = 1;
  }
  return stdout
    .replace(/ \(evaluating '.*?'\)/g, "")
    .split(/^(?=# )/m)
    .map(scene => scene.split("\n"));
}

const flags = ["--without", "inference", ...(process.env.FLAGS?.split(" ") ?? [])];
await run(process.execPath, join(import.meta.dir, "../../../cli.ts"), source, "-o", output, ...flags);
for (let seed = first; seed < first + count; seed++) {
  const args = [`${seed}`, `${scenes}`];
  const [expected, actual] = await Promise.all([run(process.execPath, source, ...args), run(output, ...args)]);
  for (const [n, lines] of expected.slice(0, actual.length + 1).entries()) {
    const at = lines.findIndex((line, k) => line !== actual[n]?.[k]);
    if (at < 0) continue;
    const report = [
      `seed ${seed} ${lines[0]}`,
      ...lines.slice(1, at).slice(-4),
      `- ${lines[at]}`,
      `+ ${actual[n]?.[at]}`,
    ];
    console.log(report.map(line => line.slice(0, 400)).join("\n"));
    process.exitCode = 1;
  }
}
