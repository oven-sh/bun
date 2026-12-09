// The kernel has no limit on the memory and the threads of one process, short of a cgroup.
import { readFileSync, statSync, truncateSync } from "node:fs";

/**
 * Ends it if it takes more than that. The beginning of what it has printed into `file`, which is emptied.
 * What `Bun.spawn` calls a pipe is a socket, and a rehearsal cannot send.
 */
export async function watch(child: Bun.Subprocess, bytes: number, threads: number, file: string): Promise<string> {
  const timer = setInterval(() => {
    try {
      const fields = readFileSync(`/proc/${child.pid}/stat`, "latin1").split(") ").at(-1)!.split(" ");
      if (Number(fields[17]) > threads || Number(fields[21]) * 4096 > bytes || statSync(file).size > 2 ** 26) child.kill("SIGKILL");
    } catch {}
  }, 50);
  await child.exited;
  clearInterval(timer);
  const printed = await Bun.file(file).slice(0, 2 ** 17).text();
  truncateSync(file);
  return printed;
}
