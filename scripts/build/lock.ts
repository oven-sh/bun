/**
 * One build of a build directory at a time: a second one waits for the first.
 *
 * `<buildDir>/.build-lock/` has a numbered file for each turn, and the highest is the one that counts. The next turn
 * goes to whoever creates the next number, so taking over from a build that was killed removes nothing that another
 * waiter could have replaced in the meantime.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { BuildError } from "./error.ts";

/**
 * In milliseconds. The pid that a killed build left can be another process's by now (a reboot, a new container), so
 * the holder also touches its file, and a turn that has been watched for long enough untouched is over.
 */
const TIMES = { poll: 100, touch: 1000, abandoned: 30_000 };

const OVER = "over";

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** As ps(1) has it: `T` is suspended by ^Z and going to go on, `Z` has exited and nobody has asked how. */
function stateOf(pid: number): string | undefined {
  if (process.platform === "win32") return undefined;
  if (process.platform !== "linux") {
    return spawnSync("ps", ["-o", "state=", "-p", String(pid)], { encoding: "utf8" }).stdout?.trim()[0];
  }
  try {
    return /^State:\s*(\S)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
  } catch {
    return undefined;
  }
}

/** Returns the function that gives the directory back, which this process's exit also does. */
export async function lockBuildDir(
  buildDir: string,
  onWait: (message: string) => void,
  times = TIMES,
): Promise<() => void> {
  const directory = join(buildDir, ".build-lock");
  const fileOf = (turn: number) => join(directory, String(turn));
  const turns = () => readdirSync(directory).map(Number).filter(Number.isInteger);
  const latest = () => Math.max(0, ...turns());

  let told = false;
  let touched = NaN;
  // Counted in polls: a machine that slept has not been watching.
  let untouched = 0;
  const isOver = (turn: number): boolean => {
    const holder = readFileSync(fileOf(turn), "utf8");
    if (holder === OVER) return true;
    // No pid: the holder has created the file and is about to write it.
    const pid = Number(holder);
    if (pid > 0 && (pid === process.pid || !isRunning(pid))) return true;
    const { mtimeMs } = statSync(fileOf(turn));
    const state = mtimeMs === touched && untouched > times.touch && pid > 0 ? stateOf(pid) : undefined;
    if (state === "Z") return true;
    untouched = mtimeMs !== touched || state === "T" ? 0 : untouched + times.poll;
    touched = mtimeMs;
    if (pid > 0 && !told) onWait(`waiting for process ${pid}, which is building ${buildDir}`);
    told ||= pid > 0;
    return untouched > times.abandoned;
  };

  const failed = (cause: unknown) => new BuildError(`could not lock ${buildDir}`, { cause });
  let mine = 0;
  for (;;) {
    try {
      // Every time: `bun run clean` does not wait.
      mkdirSync(directory, { recursive: true });
    } catch (error) {
      throw failed(error);
    }
    try {
      const last = latest();
      if (last > 0 && !isOver(last)) {
        await sleep(times.poll);
        continue;
      }
      mine = last + 1;
      writeFileSync(fileOf(mine), String(process.pid), { flag: "wx" });
    } catch (error) {
      // Someone else has the next turn.
      if (["EEXIST", "ENOENT"].includes((error as NodeJS.ErrnoException).code!)) continue;
      // A full disk has room for the name.
      if ((error as NodeJS.ErrnoException).code === "ENOSPC") rmSync(fileOf(mine), { force: true });
      throw failed(error);
    }
    if (latest() === mine) break;
    // The number was free because that turn has come and gone.
    rmSync(fileOf(mine), { force: true });
  }
  for (const turn of turns()) if (turn < mine) rmSync(fileOf(turn), { force: true });

  // On a thread of its own: configure can sit in spawnSync() for minutes, unpacking an SDK.
  const touching = new Worker(
    `const { utimes } = require("node:fs");
     setInterval(() => utimes(${JSON.stringify(fileOf(mine))}, new Date(), new Date(), () => {}), ${times.touch});`,
    { eval: true },
  );
  touching.unref();
  const unlock = () => {
    process.off("exit", unlock);
    void touching.terminate();
    try {
      // The file stays, so that the numbers only go up.
      writeFileSync(fileOf(mine), OVER);
    } catch {
      // The build directory was deleted.
    }
  };
  process.on("exit", unlock);
  return unlock;
}
