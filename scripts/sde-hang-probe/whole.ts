// Temporary: loops all of verify-baseline.ts under the real SDE, and watches it from outside.
import { join, resolve } from "node:path";

const binary = resolve("bun-windows-x64-profile/bun-profile.exe");
const script = ["scripts/verify-baseline.ts", "--arch", "x64", "--emulator", "C:\\intel-sde\\sde.exe"];
const end = Date.now() + 11 * 60_000;
const counts = { runs: 0, ranProgram: 0, sameFile: 0, failed: 0, hung: 0 };

async function runOnce() {
  const start = Date.now();
  const proc = Bun.spawn([process.execPath, ...script, "--binary", binary], { stdout: "pipe", stderr: "pipe" });
  let output = "";
  let programStart = Infinity;
  const read = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream) {
      output += Buffer.from(chunk).toString();
      if (output.includes("+++ Ahead-of-time compiled program")) programStart = Math.min(programStart, Date.now());
    }
  };
  const done = Promise.all([read(proc.stdout), read(proc.stderr), proc.exited]);
  while (!(await Promise.race([done, Bun.sleep(1000)]))) {
    if (Date.now() < Math.min(programStart + 90_000, start + 540_000)) continue;
    counts.hung++;
    const marker = /AOT DIRECTORY (.*);/.exec(output)?.[1] ?? "no-directory-yet";
    const args = ["-File", join(import.meta.dir, "dump.ps1"), String(proc.pid), marker];
    const dump = Bun.spawn(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", ...args], { timeout: 180_000 });
    console.log("HUNG\n" + (await new Response(dump.stdout).text()));
    await Promise.race([done, Bun.sleep(10_000)]);
    proc.kill();
    break;
  }
  const same = output.includes("SAME FILE");
  counts.runs++;
  if (programStart !== Infinity) counts.ranProgram++;
  if (same) counts.sameFile++;
  if ((proc.exitCode !== 0 || !same) && counts.failed++ < 5) console.log("FAILED\n" + output.slice(-3000));
  console.log(Math.round((Date.now() - start) / 1000) + " s, " + JSON.stringify(counts));
}

await Promise.all(
  Array.from({ length: 10 }, async () => {
    while (Date.now() < end && counts.runs < 100) await runOnce();
  }),
);
process.exit(counts.failed + counts.hung > 0 ? 1 : 0);
