import { dlopen, ptr } from "bun:ffi";
import { bunEnv, isArm64, libcPathForDlopen } from "harness";
import { closeSync, readSync } from "node:fs";

// Another thread, or another process with the same stderr, may write at any time, and what it writes must not come between two parts of
// a message. On Linux a pipe can keep each write as a packet, and one read takes one packet.
function openPipeOfPackets(): [number, number] {
  const O_DIRECT = isArm64 ? 0x10000 : 0x4000;
  const O_CLOEXEC = 0x80000;
  const { symbols } = dlopen(libcPathForDlopen(), { pipe2: { args: ["ptr", "i32"], returns: "i32" } });
  const descriptors = new Int32Array(2);
  if (symbols.pipe2(ptr(descriptors), O_DIRECT | O_CLOEXEC) !== 0) throw new Error("pipe2 failed");
  return [descriptors[0], descriptors[1]];
}

/** What `cmd` writes to stderr, one string for each write. Linux only. */
export async function readWrites(cmd: string[], cwd: string) {
  const [reading, writing] = openPipeOfPackets();
  await using run = Bun.spawn({ cmd, env: bunEnv, cwd, stdout: "ignore", stderr: writing });
  closeSync(writing);
  const buffer = Buffer.alloc(1 << 16);
  const writes: string[] = [];
  for (let length; (length = readSync(reading, buffer)) > 0;) writes.push(buffer.toString("utf8", 0, length));
  closeSync(reading);
  return { writes, exitCode: await run.exited };
}
