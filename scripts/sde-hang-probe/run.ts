// Temporary: tries to reproduce the hang of the Windows verify-baseline job of build 152238.
import { copyFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const binary = resolve("bun-windows-x64-profile/bun-profile.exe");
const sdeDir = "C:\\intel-sde";
const sde = sdeDir + "\\sde.exe -nhm -- ";
// The directory that the job used. The build id depends on it, and was 9a48ae147ad471ffc90460f46f419b56.
const dir = "C:\\Windows\\TEMP\\verify-baseline-aot-V5BN15";
const source = join(dir, "baseline-cpu.ts");
const exe = join(dir, "baseline-cpu.exe");

function run(...cmd: string[]) {
  return Bun.spawnSync(cmd, { cwd: sdeDir, stdio: ["ignore", "inherit", "inherit"] }).success;
}
function probe(seconds: number, workers: number, hangSeconds: number, ...variants: string[]) {
  console.log("+++ " + workers + " workers: " + variants.join(", "));
  const numbers = [seconds, workers, hangSeconds].map(String);
  return run(process.execPath, join(import.meta.dir, "probe.ts"), ...numbers, ...variants);
}
function loop(minutes: number, workers: number, ...variants: string[]) {
  if (!probe(minutes * 60, workers, 90, ...variants)) process.exitCode = 1;
}

mkdirSync(dir, { recursive: true });
copyFileSync("test/aot/parallel/language/baseline-cpu.ts", source);
if (!run(binary, "build", "--compile", "--aot", source, "--outfile", exe)) process.exit(2);

switch (process.env.BUILDKITE_PARALLEL_JOB) {
  case "0":
    loop(50, 16, "fresh-sde=" + sde + exe);
    break;
  case "1":
    // With idle cores, like the real job.
    loop(50, 6, "fresh-sde=" + sde + exe);
    break;
  case "2":
    // Only the start and the exit under SDE, with and without Bun.
    loop(50, 16, "version=" + sde + binary + " --version", "cmd=" + sde + "C:\\Windows\\System32\\cmd.exe /c echo");
    break;
  case "3": {
    // A hang on purpose, to see that the dump works on this image.
    const sleeper = join(dir, "sleep.js");
    await Bun.write(sleeper, "Bun.sleepSync(1e6);");
    probe(1, 1, 30, "on-purpose=" + sde + binary + " " + sleeper);

    // verify-baseline.ts itself, with a stand-in for SDE.
    const shim = join(dir, "shim.exe");
    const csc = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";
    if (!run(csc, "/nologo", "/out:" + shim, join(import.meta.dir, "shim.cs"))) process.exitCode = 2;
    else
      loop(
        10,
        12,
        "harness=bun " + resolve("scripts/verify-baseline.ts") + " --arch x64 --emulator " + shim + " --binary",
      );

    loop(5, 12, "fresh-native=" + exe);
    loop(33, 12, "fresh-sde=" + sde + exe);
    break;
  }
  default:
    throw new Error("BUILDKITE_PARALLEL_JOB must be 0 to 3");
}
