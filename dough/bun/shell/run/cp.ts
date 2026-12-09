// From builtin/cp.rs, and what it needs of node_fs.rs
import { Descriptor, latin1 } from "dough";
import * as sys from "../../sys/calls.ts";
import { MAX_PATH_BYTES } from "../../path/directory.ts";
import { Entries } from "../../sys/files.ts";
import { messageOf } from "../../sys/messages.ts";
import type { Builtin } from "./builtin.ts";
import { nextTurn } from "./io.ts";
import { makeWithParents } from "./mkdir.ts";
import * as P from "./paths.ts";
import { E, Failure, O, S, Stat } from "./paths.ts";

const USAGE =
  "usage: cp [-R [-H | -L | -P]] [-fi | -n] [-aclpsvXx] source_file target_file\n" +
  "       cp [-R [-H | -L | -P]] [-fi | -n] [-aclpsvXx] source_file ... target_directory\n";

class Complaint {
  constructor(readonly text: string) {}
}

function succeeded(result: int, path: string): int {
  if (result < 0) throw new Failure(0 - result, path);
  return result;
}

function short(path: string): string {
  if (path.length >= MAX_PATH_BYTES) throw new Failure(E.NAMETOOLONG, path);
  return path;
}

function opened(at: Descriptor, path: string, flags: u32, mode: u32 = 0): Descriptor {
  const fd = P.openAt(at, path, flags, mode);
  if (typeof fd === "number") throw new Failure(0 - fd, path);
  return fd;
}

const isSameFile = (a: Stat, b: Stat): boolean => a.ino !== 0n && a.isSame(b);

function isBelow(at: Descriptor, path: string, directory: string, about: Stat): boolean {
  const start = P.withoutTrailingSlash(directory) + "/";
  if (path.startsWith(start) && P.withoutTrailingSlash(path).length > start.length) return true;
  const end = P.dirname(directory);
  for (let parent = P.dirname(path); parent !== null && parent !== end; parent = P.dirname(parent)) {
    const each = P.statAt(at, parent);
    if (typeof each !== "number" && isSameFile(about, each)) return true;
  }
  return false;
}

class Copying {
  isRecursive = false;
  isVerbose = false;
  replaces = true;
  output = "";

  /** False if there is nothing to do */
  private check(at: Descriptor, about: Stat, from: string, to: string, fromShown: string, toShown: string, isInto: boolean): boolean {
    const isDirectory = about.is(S.IFDIR);
    const there = P.lstatAt(at, to);
    if (typeof there !== "number") {
      if (!this.replaces && !isDirectory) return false;
      if (isSameFile(about, there) || from === to) {
        if (!this.replaces || isInto || from !== to) return false;
        throw new Complaint(fromShown + " and " + toShown + " are identical (not copied)");
      }
      if (isDirectory && !there.is(S.IFDIR))
        throw new Complaint("cannot overwrite non-directory " + toShown + " with directory " + fromShown);
      if (!isDirectory && there.is(S.IFDIR))
        throw new Complaint("cannot overwrite directory " + toShown + " with non-directory " + fromShown);
    }
    if (!isDirectory || !isBelow(at, to, from, about)) return true;
    throw new Complaint("cannot copy a directory, '" + fromShown + "', into itself, '" + toShown + "'");
  }

  private copyFile(at: Descriptor, about: Stat, from: string, to: string): void {
    if (!this.replaces && typeof P.lstatAt(at, to) !== "number") return;
    if (about.is(S.IFLNK)) {
      const target = P.readLinkAt(at, from);
      if (typeof target === "number") throw new Failure(0 - target, from);
      P.unlinkAt(at, to);
      succeeded(P.symlinkAt(P.resolve(P.dirname(from) ?? "/", target), at, to), to);
    } else {
      if (!about.is(S.IFREG)) throw new Failure(E.NOTSUP, from);
      using source = opened(at, from, 0);
      if (typeof P.lstatAt(at, to) === "number") makeWithParents(at, P.dirname(to) ?? "/", []);
      using target = opened(at, to, O.WRONLY | O.CREAT | O.TRUNC, about.mode & 0o7777);
      succeeded(P.copyContents(source, target), to);
      sys.changeModeOf(target.number, about.mode & 0o7777);
    }
  }

  private copyAll(at: Descriptor, from: string, to: string): void {
    const todo: [string, string][] = [[from, to]];
    for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
      const [source, target] = next;
      const about = P.lstatAt(at, source);
      if (typeof about === "number") throw new Failure(0 - about, source);
      if (!about.is(S.IFDIR)) this.copyFile(at, about, source, target);
      else {
        using directory = opened(at, source, O.DIRECTORY);
        succeeded(makeWithParents(at, target, []), target);
        const entries = new Entries();
        while (succeeded(entries.advance(directory), source) > 0) {
          const name = latin1(entries.name);
          todo.push([short(P.below(source, name)), short(P.below(target, name))]);
        }
      }
      if (this.isVerbose) this.output += source + " -> " + target + "\n";
    }
  }

  private copy(at: Descriptor, cwd: string, source: string, target: string, isAlone: boolean): void {
    const from = short(P.resolve(cwd, source));
    const given = short(P.resolve(cwd, target));
    const about = P.lstatAt(at, from);
    if (typeof about === "number") throw new Failure(0 - about, from);
    if (about.is(S.IFDIR) && !this.isRecursive) throw new Complaint(source + " is a directory (not copied)");
    const there = P.lstatAt(at, given);
    if (typeof there === "number" && there !== -E.NOENT) throw new Failure(0 - there, given);
    const exists = typeof there !== "number";
    const isDirectory = typeof there === "number" ? given.endsWith("/") : there.is(S.IFDIR);
    const isFileToFile = !about.is(S.IFDIR) && !isDirectory && isAlone;
    if (!isFileToFile && this.isRecursive && !exists && !isAlone) throw new Complaint("directory " + target + " does not exist");
    if (!isFileToFile && !this.isRecursive && (!exists || !isDirectory)) throw new Complaint(target + " is not a directory");
    const isInto = !isFileToFile && exists;
    const name = isInto ? P.basename(from) : "";
    const to = isInto ? short(P.join(given, name)) : given;
    if (this.check(at, about, from, to, source, P.below(target, name), isInto)) this.copyAll(at, from, to);
  }

  /** What to complain about */
  tryToCopy(at: Descriptor, cwd: string, source: string, target: string, isAlone: boolean): string {
    try {
      this.copy(at, cwd, source, target, isAlone);
      return "";
    } catch (e) {
      if (e instanceof Complaint) return "cp: " + e.text + "\n";
      const failure = e as Failure;
      return "cp: " + messageOf(failure.errno) + ": " + failure.path + "\n";
    }
  }
}

export async function cp(command: Builtin): Promise<int> {
  const copying = new Copying();
  for (const flag of command.flags.slice()) {
    if (flag.length < 2) return await command.illegal(flag);
    if ("fHiLP".includes(flag[1])) return await command.unsupported(flag.slice(0, 2));
    if (flag[1] === "p") return await command.unsupported("-P");
    if (!"Rvn".includes(flag[1])) return await command.illegal(flag.slice(1));
    copying.isRecursive ||= flag.includes("R");
    copying.isVerbose ||= flag.includes("v");
    copying.replaces &&= !flag.includes("n");
  }
  const sources = command.operands.slice();
  const target = sources.pop();
  if (target === undefined || sources.length === 0) return await command.complain(USAGE);
  await nextTurn();
  for (let i = 0; i < sources.length; i++) {
    const complaint = copying.tryToCopy(command.env.fd, command.env.cwd, sources[i], target, sources.length === 1);
    const output = copying.output;
    copying.output = "";
    await command.report(complaint, output);
  }
  return command.hasFailed ? 1 : 0;
}
