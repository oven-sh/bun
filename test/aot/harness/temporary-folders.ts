// A process that is killed (a timeout, a memory guard, Ctrl-C, the kernel) removes none of its temporary folders, and those of
// the compiler's tests hold executables of hundreds of megabytes. Where the temporary directory is memory, that is memory.
//
// Each process lists the folders it makes in a file of its own, in `bun-test-temporary-folders` beside them. A process that
// makes its first folder removes what the lists of dead processes name. A process that has removed all its folders takes its
// list along when it exits. Where a folder is still there as the exit begins, the list stays, also when the process then removes
// the folder: what was at work in it may still run.
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { constants } from "node:os";
import { basename, dirname, join } from "node:path";

const nameOfLists = "bun-test-temporary-folders";
// A process may still read what a child of its has made and left.
const graceOfDeadProcess = 15 * 60_000;
const isLinux = process.platform === "linux";

/** What tells a process from a later one with the same number. Nothing for a process that is gone. */
function startOf(pid: number): string | undefined {
  try {
    if (isLinux) {
      const stat = readFileSync(`/proc/${pid}/stat`, "latin1");
      // The name of the program may hold blanks and brackets. The time of the start is the 22nd field, the state the 3rd.
      return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
    }
    process.kill(pid, 0);
    return "0";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM" ? "0" : undefined;
  }
}

/** A process in another container has a number that means nothing here. */
function namespaceOfProcesses(): string {
  try {
    return isLinux ? readlinkSync("/proc/self/ns/pid").replace(/\D/g, "") : "0";
  } catch {
    return "0";
  }
}

/** Removes the folders that `list` names in `temporary`. Answers whether none of them is left. */
function removeFoldersOf(list: string, temporary: string): boolean {
  let isNoneLeft = true;
  // A line spells the directory as its process did, and two processes may reach one directory under two names: on macOS
  // /tmp is a link to /private/tmp.
  let spelling = temporary;
  let isTemporary = true;
  for (const line of readFileSync(list, "utf8").split("\n")) {
    if (!line) continue;
    const directory = dirname(line);
    if (directory !== spelling) {
      spelling = directory;
      try {
        isTemporary = realpathSync.native(directory) === realpathSync.native(temporary);
      } catch (error) {
        isTemporary = false;
        // A directory that is not there is not this one. Any other error does not tell, and then the list stays.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") isNoneLeft = false;
      }
    }
    const name = basename(line);
    if (!isTemporary || name === "" || name === "." || name === ".." || name === nameOfLists) continue;
    try {
      rmSync(join(temporary, name), { recursive: true, force: true });
    } catch {
      // Another process is removing the same, or the folder cannot be read or belongs to another user.
      isNoneLeft = false;
    }
  }
  return isNoneLeft;
}

function removeFoldersOfDeadProcesses(lists: string, namespace: string) {
  for (const name of readdirSync(lists)) {
    try {
      const list = join(lists, name);
      const [pid, start, itsNamespace] = name.split("-");
      if (itsNamespace !== namespace || Date.now() - statSync(list).mtimeMs < graceOfDeadProcess) continue;
      if (startOf(Number(pid)) === start) continue;
      // The list is all that names the folders: it stays for the next process while one of them is left.
      if (removeFoldersOf(list, dirname(lists))) rmSync(list, { force: true });
    } catch {
      // Another process has removed the list, or it belongs to another user.
    }
  }
}

const listsOfThisProcess = new Map<string, { file: number; path: string; folders: string[] }>();

/** Says that this process has made `folder`, which lies directly in a temporary directory. Answers `folder`. */
export function ownTemporaryFolder(folder: string): string {
  try {
    const lists = join(dirname(folder), nameOfLists);
    let list = listsOfThisProcess.get(lists);
    if (!list) {
      mkdirSync(lists, { recursive: true });
      const namespace = namespaceOfProcesses();
      removeFoldersOfDeadProcesses(lists, namespace);
      const path = join(lists, `${process.pid}-${startOf(process.pid)}-${namespace}`);
      list = { file: openSync(path, "a"), path, folders: [] };
      // Ahead of a listener that removes the folders: see the top of the file.
      if (!listsOfThisProcess.size) process.prependListener("exit", forgetListsOfRemovedFolders);
      listsOfThisProcess.set(lists, list);
    }
    writeSync(list.file, folder + "\n");
    list.folders.push(folder);
  } catch {
    // A temporary directory that cannot be written to fails the test that needs it, with a better message.
  }
  return folder;
}

function forgetListsOfRemovedFolders() {
  for (const { file, path, folders } of listsOfThisProcess.values()) {
    closeSync(file);
    if (!folders.some(folder => existsSync(folder))) rmSync(path, { force: true });
  }
}

/**
 * Removes the folders that this process has made and that are still there. Answers those that are gone, and those that are
 * left with the error of each. removeOwnFoldersWhenStopped() calls it at the exit. A program that answers signals itself, as
 * scripts/runner.node.ts does, calls it in a listener of "exit".
 */
export function removeOwnFolders() {
  const removed: string[] = [];
  const left: [folder: string, error: unknown][] = [];
  for (const { folders } of listsOfThisProcess.values()) {
    for (const folder of folders) {
      if (!existsSync(folder)) continue;
      try {
        rmSync(folder, { recursive: true, force: true, maxRetries: 2 });
        removed.push(folder);
      } catch (error) {
        // A child that is still running writes into it. The next process removes what is left.
        left.push([folder, error]);
      }
    }
  }
  return { removed, left };
}

let removesOwnFoldersWhenStopped = false;

/**
 * For a program of its own, not for a test file. From here on the process removes the folders it has made when it ends, however it ends but for a
 * signal nobody can catch: at its exit, after an exception, and when `timeout`, `pkill`, a service manager or Ctrl-C asks it to stop. Call it before the first folder is made.
 */
export function removeOwnFoldersWhenStopped() {
  if (removesOwnFoldersWhenStopped) return;
  removesOwnFoldersWhenStopped = true;
  process.on("exit", removeOwnFolders);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(128 + constants.signals[signal]));
}
