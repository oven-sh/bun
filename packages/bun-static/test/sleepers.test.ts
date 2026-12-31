// Which thread of the pool gets a job.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

const PROGRAM = `import { pbkdf2 } from "node:crypto";
  import { closeSync, openSync, promises, readdirSync, readFileSync } from "node:fs";
  const threads = () => readdirSync("/proc/self/task").filter(id => +id !== process.pid);
  const read = (id, name) => readFileSync("/proc/self/task/" + id + "/" + name, "utf8");
  const timeOf = id => parseInt(read(id, "schedstat"));
  async function untilAsleep() {
    for (let calm = 0; calm < 3; await Bun.sleep(10))
      calm = threads().every(id => read(id, "stat").includes(") S ")) ? calm + 1 : 0;
  }
  const [pipes, chosen] = [["a", "b", "c", "d"], new Set()];
  Bun.spawnSync(["mkfifo", ...pipes]);
  for (let round = 0; round < 6; round++) {
    // The thread that is woken last also finishes last.
    const readers = pipes.map(pipe => promises.open(pipe));
    await untilAsleep();
    for (const pipe of pipes) {
      const writer = openSync(pipe, "r+");
      await (await readers.shift()).close();
      closeSync(writer);
    }
    await untilAsleep();
    const before = threads().map(id => [id, timeOf(id)]);
    await new Promise(resolve => pbkdf2("a", "b", 1e5, 64, "sha512", resolve));
    chosen.add(before.map(([id, time]) => [id, timeOf(id) - time]).sort((a, b) => b[1] - a[1])[0][0]);
  }
  console.log(chosen.size);`;

// Each thread keeps the memory of its recent jobs for the next.
test.skipIf(!hasTier || isASAN || !existsSync("/proc/self/schedstat"))(
  "jobs between bursts of calls on files all go to the same thread",
  async () => {
    using directory = tempDir("bun-static-sleepers", { "main.mjs": PROGRAM });
    async function run(...cmd: string[]) {
      await using proc = Bun.spawn({ cmd, cwd: String(directory), env: bunEnv, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }
    const cli = join(import.meta.dir, "../cli.ts");
    expect(await run(bunExe(), cli, "main.mjs", "-o", "main", "--without", "inference")).toMatchObject({ exitCode: 0 });
    expect(await run("./main")).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
  },
  300_000,
);
