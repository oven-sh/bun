// Bun.spawnSync lazily creates an isolated uSockets event loop per VM
// (epoll_create1/kqueue on POSIX, a completion port on Windows). When that syscall
// fails under resource exhaustion, us_create_loop used to dereference the
// NULL/invalid result and crash the whole process. The one spawnSync call must
// throw a catchable error instead, and once resources are freed a retry must
// work.
//
// The Windows variant (CreateIoCompletionPort failing under
// handle/non-paged-pool exhaustion) routes through the same NULL propagation
// in us_create_loop / SpawnSyncEventLoop::init; this
// test exercises the POSIX half where the failure is reproducible with a file
// descriptor limit.
import { socketFaultInjection as fault } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isPosix } from "harness";

// Absolute argv[0] so PATH lookup (which_for_spawn) is skipped; on musl that
// lookup fails under EMFILE before the event loop is created and turns the
// failure into ENOENT instead of exercising us_create_loop.
const fixture = /* js */ `
  import * as fs from "node:fs";
  // Warm anything lazily opened on first use so the fd fill below leaves zero
  // descriptors for us_create_loop itself (not for a module loader read).
  process.nextTick(() => {});

  const held = [];
  for (;;) { try { held.push(fs.openSync("/dev/null", "r")); } catch { break; } }

  let first;
  try {
    Bun.spawnSync({ cmd: ["/bin/sh", "-c", ":"], stdio: ["ignore", "ignore", "ignore"] });
    first = { ok: false, msg: "UNEXPECTED: spawnSync succeeded" };
  } catch (e) {
    first = { ok: true, code: e?.code, msg: String(e?.message ?? e) };
  }

  for (const fd of held) fs.closeSync(fd);

  if (!first.ok) { console.error(first.msg); process.exit(1); }
  console.error("spawnSync threw:", first.code, first.msg);

  // Descriptors are free again: the isolated loop was not cached on failure,
  // so this call creates it successfully and runs the child.
  const retry = Bun.spawnSync({ cmd: ["/bin/sh", "-c", ":"], stdio: ["ignore", "ignore", "ignore"] });
  console.error("retry exit:", retry.exitCode);
  console.error("SURVIVED");
`;

describe.skipIf(!isPosix)("Bun.spawnSync event-loop creation under EMFILE", () => {
  test.concurrent("throws instead of aborting the process", async () => {
    await using proc = Bun.spawn({
      cmd: ["/bin/sh", "-c", `ulimit -n 512 && exec "$1" --no-install -e "$2"`, "sh", bunExe(), fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("");
    expect(stderr).toContain("spawnSync threw: EMFILE");
    expect(stderr).toContain("retry exit: 0");
    expect(stderr).toContain("SURVIVED");
    expect(exitCode).toBe(0);
  });
});

test.concurrent.skipIf(!isLinux || !fault.available()).each([
  [28, "ENOSPC -28 epoll_ctl"],
  [12, "ENOMEM -12 epoll_create1"],
])("Bun.spawnSync throws errno %d when epoll refuses the wakeup eventfd", async (errno, expected) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { socketFaultInjection: fault } = require("bun:internal-for-testing");
       const { readdirSync, readlinkSync } = require("node:fs");
       const loopFds = () => readdirSync("/proc/self/fd").filter(fd => {
         try { return /eventfd|eventpoll/.test(readlinkSync("/proc/self/fd/" + fd)); } catch { return false; }
       }).length;
       const run = () => Bun.spawnSync({ cmd: ["/bin/sh", "-c", ":"], stdio: ["ignore", "ignore", "ignore"] });
       const before = loopFds();
       fault.set({ syscall: "poll_start", action: "errno", errno: ${errno}, repeat: 1 });
       try {
         run();
         console.log("did not throw");
       } catch (e) {
         console.log(e.code, String(e.errno), e.syscall, e.message);
       }
       console.log("leaked:", loopFds() - before);
       console.log("retry exit:", run().exitCode);`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe(
    `${expected} spawnSync failed to initialize its event loop (system resource exhaustion)\nleaked: 0\nretry exit: 0\n`,
  );
  expect(exitCode).toBe(0);
});
