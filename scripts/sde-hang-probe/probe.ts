// Temporary: runs commands in a loop the way verify-baseline.ts does, and dumps the ones that do not finish.
// bun probe.ts <seconds> <workers> <hang seconds> "name=command args..."...
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [seconds, workers, hangSeconds] = process.argv.slice(2, 5).map(Number);
const variants = process.argv.slice(5).map(arg => {
  const [name, command] = arg.split(/=(.*)/);
  return { name, command: command.split(" "), runs: 0, failures: 0, hangs: 0, totalMs: 0, maxMs: 0 };
});
const end = Date.now() + seconds * 1000;
let count = 0;

// Windows keeps the load address of a file between runs, and CI runs a file that is new.
async function runFresh(variant: (typeof variants)[number]) {
  const dir = await mkdtemp(join(tmpdir(), "probe-"));
  const exe = join(dir, "baseline-cpu.exe");
  await copyFile(variant.command.at(-1)!, exe);
  await runOnce(variant, variant.command.with(-1, exe));
  await rm(dir, { recursive: true, force: true, maxRetries: 20 }).catch(() => {});
}

async function runOnce(variant: (typeof variants)[number], command = variant.command) {
  const marker = `probe-${process.pid}-${count++}-end`;
  const start = performance.now();
  const proc = Bun.spawn([...command, marker], { stdout: "pipe", stderr: "pipe" });
  const waits = [new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited] as const;
  let timer;
  const result = await Promise.race([
    Promise.all(waits),
    new Promise<void>(resolve => (timer = setTimeout(resolve, hangSeconds * 1000))),
  ]);
  clearTimeout(timer);
  variant.runs++;
  const describe = ([out, err, code]: [string, string, number]) =>
    `exit code ${code}, ${out.split("\n").length - 1} lines of stdout ending ${JSON.stringify(out.slice(-300))}, stderr ${JSON.stringify(err.slice(0, 2000))}`;
  if (result) {
    const ms = performance.now() - start;
    variant.totalMs += ms;
    variant.maxMs = Math.max(variant.maxMs, ms);
    if (result[2] !== 0 && variant.failures++ < 5) console.log(`FAILED ${variant.name}: ${describe(result)}`);
    return;
  }
  const index = variant.hangs++;
  const status = waits.map(wait => Bun.peek.status(wait)).join();
  const dump = Bun.spawn(
    [
      "powershell",
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(import.meta.dir, "dump.ps1"),
      String(proc.pid),
      marker,
    ],
    { stderr: "inherit", timeout: 180_000 },
  );
  const text = await new Response(dump.stdout).text();
  const killed = await Promise.race([Promise.all(waits), Bun.sleep(10_000)]);
  console.log(
    `HUNG ${variant.name}: stdout,stderr,exited = ${status}; after kill: ${killed ? describe(killed) : "still pending"}`,
  );
  if (index < 4) console.log(text);
}

function report() {
  for (const { name, runs, failures, hangs, totalMs, maxMs } of variants)
    console.log(
      `${name}: ${runs} runs, ${failures} failed, ${hangs} hung, mean ${Math.round(totalMs / (runs - hangs))} ms, max ${Math.round(maxMs)} ms`,
    );
}

setInterval(report, 120_000);
await Promise.all(
  Array.from({ length: workers }, async (_, i) => {
    while (Date.now() < end) {
      const variant = variants[i++ % variants.length];
      await (variant.name.startsWith("fresh") ? runFresh : runOnce)(variant);
    }
  }),
);
report();
process.exit(variants.some(({ failures, hangs }) => failures + hangs > 0) ? 1 : 0);
