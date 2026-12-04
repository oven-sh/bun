import { expect, it } from "bun:test";
import { bunEnv, bunExe, isMacOS, tempDir } from "harness";
import { join } from "node:path";

const helpers = JSON.stringify(join(import.meta.dir, "..", "..", "bun", "io", "fifo-helpers.ts"));

async function once(text: string) {
  using dir = tempDir("tmp-pool-stages", { "module.ts": "export default 1;" });
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      import { slowPoolCounts } from "bun:internal-for-testing";
      import { silentPipes } from ${helpers};
      let stage = "start", finished = [];
      setTimeout(() => fs.writeSync(2, "STUCK " + JSON.stringify({ stage, finished, counts: slowPoolCounts() }) + "\\n"), 5000).unref();
      const { paths, untilOpened } = await silentPipes(".", Array.from({ length: 12 }, (_, i) => "pipe" + i));
      const reads = paths.map((path, i) => fs.promises.readFile(path).finally(() => finished.push(i)));
      stage = "opening";
      const answer = await untilOpened();
      stage = "reading";
      await answer(${JSON.stringify(text)});
      stage = "reading";
      await Promise.all(reads);
      stage = "ending";
      while (slowPoolCounts().threads > 2) await Bun.sleep(1);
      stage = "last read";
      await fs.promises.readFile("module.ts");
      fs.writeSync(2, "EXIT\\n");
      `,
    ],
    cwd: String(dir),
    env: { ...bunEnv, UV_THREADPOOL_SIZE: "2" },
    stderr: "pipe",
  });
  let stacks = "";
  const timer = setTimeout(() => {
    if (isMacOS) stacks = Bun.spawnSync({ cmd: ["sample", String(proc.pid), "1"] }).stdout.toString();
    proc.kill("SIGKILL");
  }, 7000);
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  clearTimeout(timer);
  return exitCode === 0 ? undefined : { text, stderr, stacks: stacks.split("Binary Images:")[0].slice(0, 9000) };
}

it.skipIf(!isMacOS && !process.env.TMP_STAGES).each(["", "text"])(
  "answered with %j",
  async text => {
    const end = Date.now() + 40_000;
    const failures: object[] = [];
    let runs = 0;
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        while (Date.now() < end) {
          runs++;
          const failure = await once(text);
          if (failure) failures.push(failure);
        }
      }),
    );
    console.log({ runs, failures: failures.length });
    for (const failure of failures.slice(0, 2) as any[]) console.log(failure.stderr, failure.stacks);
    console.log(failures.map((it: any) => it.stderr).join(""));
    expect({ runs, failures: failures.length }).toEqual({});
  },
  80_000,
);
