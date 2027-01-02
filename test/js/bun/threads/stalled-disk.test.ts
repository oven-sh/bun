import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isDebug, isLinux, tempDir } from "harness";
import { release } from "node:os";
import { join } from "node:path";

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
// For SECCOMP_USER_NOTIF_FLAG_CONTINUE.
const hasKernel = isLinux && release().localeCompare("5.5", "en", { numeric: true }) >= 0;
const hasHeaders = () =>
  Bun.spawnSync([cc!, "-E", "-dM", "-include", "linux/seccomp.h", "-xc", "/dev/null"]).stdout.includes(
    "SECCOMP_USER_NOTIF_FLAG_CONTINUE",
  );
// Its thread outlives close().
const flags = ["-Wl,-z,nodelete"];
const library =
  hasKernel && cc && hasHeaders() && compileFixture(join(import.meta.dir, "stalled-disk-fixture.c"), { flags });
const load = /* js */ `
  import { dlopen } from "bun:ffi";
  const library = dlopen(${JSON.stringify(library)}, {
    holdCallsOfThisThread: { args: ["ptr"], returns: "int" },
    heldCall: { returns: "cstring" },
    releaseCall: {},
  });
  process.on("exit", () => library.close());
  const { holdCallsOfThisThread, heldCall, releaseCall } = library.symbols;`;

function sandboxRefusesFilter() {
  const probe = load + "console.log(holdCallsOfThisThread(Buffer.alloc(1)))";
  return Bun.spawnSync({ cmd: [bunExe(), "-e", probe], env: bunEnv }).stdout.toString() === "-1\n";
}

/** Runs `work` on a Thread, and collects during each of its system calls of the kinds in `calls`. */
async function expectCollections(calls: string[], work: string, result: unknown, prelude = "") {
  using dir = tempDir("threads-stalled-disk", {
    "disk.slow": {},
    "main.mjs": /* js */ `
      ${load}
      ${prelude}
      const result = new Thread(async () => {
        if (holdCallsOfThisThread(Buffer.from("${calls}\\0"))) throw new Error("The seccomp filter was refused");
        ${work}
      }).asyncJoin();

      const held = {};
      let gaveUpDuring;
      for (; Bun.peek.status(result) === "pending"; await Bun.sleep(1)) {
        const call = String(heldCall());
        if (!call) continue;
        held[call] = (held[call] ?? 0) + 1;
        if (!gaveUpDuring && held[call] <= ${isDebug ? 2 : Infinity}) {
          const refs = Array.from({ length: 100 }, () => new WeakRef({}));
          await new Promise(setImmediate);
          // It gives up on a thread that does not stop.
          Bun.gc(true);
          if (refs.every(ref => ref.deref())) gaveUpDuring = call;
        }
        releaseCall();
      }
      console.log(JSON.stringify({ held: Object.keys(held).sort(), gaveUpDuring, result: await result }));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ held: calls, result }) + "\n",
    stderr: "",
    exitCode: 0,
  });
}

describe.concurrent.skipIf(!library || sandboxRefusesFilter())("collects while a Thread waits for the disk", () => {
  test.each([
    [`Bun.write("disk.slow/a", "text")`, ["close", "open", "stat", "truncate", "write"]],
    [`Bun.write(Bun.file("disk.slow/a"), Buffer.from("text"))`, ["close", "open", "stat", "truncate", "write"]],
    [`Bun.write("disk.slow/a", new Blob(["text"]).stream().pipeThrough(new TransformStream()))`, ["open"]],
    [`(writer => (writer.write("text"), writer.end()))(Bun.file("disk.slow/a").writer())`, ["open", "stat"]],
    ["Bun.$`sh -c 'printf text' > disk.slow/a`", ["open", "stat"]],
    ["Bun.$`echo -n text > disk.slow/a`", ["open"]],
  ])("%s", async (write, calls) => {
    await expectCollections(calls, `await ${write}; return Bun.file("disk.slow/a").text();`, "text");
  });
});
