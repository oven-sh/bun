/**
 * One build of a build directory at a time: a second one waits for the first.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * In milliseconds. The pid in a lock that a killed build left can be another process's by now (a reboot, a new
 * container), so the holder also touches the file, and one that has been watched for long enough untouched is taken.
 */
const TIMES = { poll: 100, touch: 1000, abandoned: 30_000 };

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Returns the function that gives the directory back, which this process's exit also does. */
export async function lockBuildDir(
  buildDir: string,
  onWait: (message: string) => void,
  times = TIMES,
): Promise<() => void> {
  mkdirSync(buildDir, { recursive: true });
  const path = join(buildDir, ".build-lock");
  let told = false;
  let touched = NaN;
  // Counted in polls: a machine that slept has not been watching.
  let untouched = 0;
  for (;;) {
    try {
      writeFileSync(path, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let pid: number;
    try {
      pid = Number(readFileSync(path, "utf8"));
      const { mtimeMs } = statSync(path);
      untouched = mtimeMs === touched ? untouched + times.poll : 0;
      touched = mtimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    // No pid: the holder has created the file and is about to write it.
    if ((pid > 0 && (pid === process.pid || !isRunning(pid))) || untouched > times.abandoned) {
      rmSync(path, { force: true });
      continue;
    }
    if (!told && pid > 0) {
      told = true;
      onWait(`waiting for process ${pid}, which is building ${buildDir}`);
    }
    await sleep(times.poll);
  }
  const touching = setInterval(() => {
    try {
      utimesSync(path, new Date(), new Date());
    } catch {
      // The directory was deleted under the build, which is about to say so.
    }
  }, times.touch).unref();
  const unlock = () => {
    process.off("exit", unlock);
    clearInterval(touching);
    if (existsSync(path) && readFileSync(path, "utf8") === String(process.pid)) rmSync(path);
  };
  process.on("exit", unlock);
  return unlock;
}
