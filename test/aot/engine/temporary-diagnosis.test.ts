// TEMPORARY: says what keeps the ropes of a native test alive on Windows x64. It goes out with the next commit.
import { test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { dirname, join } from "node:path";
import { findTool } from "../shell/find-tools";

const name = "runtime-operations/a-text-that-is-added-to-grows-in-a-buffer";
const testaot = findTool(bunExe(), "testaot")!;
const say = (text: string) => console.log(text.trimEnd().replace(/^/gm, "TEMPORARY | "));

async function run(cmd: string[], env: Record<string, string> = {}, cwd?: string) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, cwd, stderr: "pipe", timeout: 100_000 });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { output: stdout + stderr, exitCode };
}

test("TEMPORARY", async () => {
  using dir = tempDir("temporary-diagnosis", {});
  const source = join(import.meta.dir, "temporary-diagnosis.c");
  const dbg = join(String(dir), "dbg.exe");
  say(`${Bun.revision} ${testaot} ${Bun.file(testaot).size} ${Bun.hash(await Bun.file(testaot).bytes())}`);

  for (const env of [
    {},
    {},
    { JSC_useConcurrentGC: "0" },
    { JSC_numberOfGCMarkers: "1" },
    { JSC_useGenerationalGC: "0" },
    { JSC_sweepSynchronously: "1" },
    { JSC_logGC: "1" },
  ] as Record<string, string>[]) {
    const { output, exitCode } = await run([testaot, "native", "--single-process", name], env);
    say(`== ${JSON.stringify(env)}: ${exitCode}`);
    if (env.JSC_logGC) say(output.slice(-5000));
  }

  for (const cmd of [
    ["clang", "-O1", "-w", source, "-o", dbg, "-ldbghelp"],
    ["cl", "/nologo", "/O1", "/std:c17", source, `/Fe:${dbg}`, "dbghelp.lib"],
  ]) {
    if (!Bun.which(cmd[0])) continue;
    const { output, exitCode } = await run(cmd, {}, String(dir));
    say(`== ${cmd[0]}: ${exitCode}\n${output}`);
    if (!exitCode) break;
  }

  const debug = async (mode: string) => {
    const map = join(dirname(testaot), "testaot.map");
    const command = `${testaot} native --single-process ${name}`;
    const { output, exitCode } = await run([dbg, map, mode, "checkTextThatIsAddedToGrowsInBuffer", command]);
    say(`== ${mode}: ${exitCode}\n${output.slice(0, 60_000)}`);
    return output;
  };
  const offsets = new Set([...(await debug("look")).matchAll(/word base-0x(\w+) .* NEW, frame #\d/g)].map(it => it[1]));
  for (const mode of ["zero-own", "zero-below", "zero-all"]) await debug(mode);
  for (const offset of [...offsets].slice(0, 3)) await debug(`watch=${offset}`);

  throw new Error("TEMPORARY: this head is not to be green");
}, 600_000);
