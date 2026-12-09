// From builtin/mv.rs
import { Descriptor, latin1 } from "dough";
import * as sys from "../../sys/calls.ts";
import { MAX_PATH_BYTES } from "../../path/directory.ts";
import { remainingStack } from "../../rust/core.ts";
import { Entries } from "../../sys/files.ts";
import { messageOf } from "../../sys/messages.ts";
import type { Builtin } from "./builtin.ts";
import { nextTurn } from "./io.ts";
import * as P from "./paths.ts";
import { E, Failure, O, S, Stat } from "./paths.ts";

const USAGE = "usage: mv [-f | -i | -n] [-hv] source target\n       mv [-f | -i | -n] [-v] source ... directory\n";

/** The directory that `to` is made in, which must not be in `source`. */
function outputDirectory(at: Descriptor, to: string, source: Stat): Stat | int {
  const isSource = (directory: Stat): boolean => source.ino !== 0n && directory.isSame(source);
  let path = P.dirname(to) ?? "";
  const madeIn = path === "" ? P.stat(at) : P.statAt(at, path);
  if (typeof madeIn === "number") return madeIn;
  if (isSource(madeIn)) return -E.INVAL;
  let last = madeIn;
  while (path.length < MAX_PATH_BYTES) {
    path = path === "" ? ".." : P.below(path, "..");
    const parent = P.statAt(at, path);
    if (typeof parent === "number" || parent.isSame(last)) break;
    if (isSource(parent)) return -E.INVAL;
    last = parent;
  }
  return madeIn;
}

function adopt(fd: Descriptor, like: Stat): void {
  sys.changeOwnerOf(fd.number, like.user | 0, like.group | 0);
  sys.changeModeOf(fd.number, like.mode & 0o7777);
}

function makeEmptyDirectory(at: Descriptor, path: string, mode: u32): int {
  const made = P.mkdirAt(at, path, mode);
  return made !== -E.EXIST ? made : P.rmdirAt(at, path) || P.mkdirAt(at, path, mode);
}

function moveEntries(source: Descriptor, also: Descriptor, to: string, about: Stat, output: Stat): int {
  const opened = P.openAt(also, to, O.DIRECTORY | O.NOFOLLOW);
  if (typeof opened === "number") return opened;
  using target = opened;
  const entries = new Entries();
  for (;;) {
    const more = entries.advance(source);
    if (more < 0) return more;
    if (more === 0) return (adopt(target, about), 0);
    const name = latin1(entries.name);
    const result = moveAcrossDevices(source, name, target, name, output);
    if (result < 0) return result;
  }
}

function copyFile(source: Descriptor, also: Descriptor, to: string, about: Stat): int {
  P.unlinkAt(also, to);
  const opened = P.openAt(also, to, O.WRONLY | O.CREAT | O.TRUNC | O.NOFOLLOW, about.mode & 0o7777);
  if (typeof opened === "number") return opened;
  using target = opened;
  const result = P.copyContents(source, target);
  if (result < 0) P.unlinkAt(also, to);
  else adopt(target, about);
  return result;
}

function moveAcrossDevices(at: Descriptor, from: string, also: Descriptor, to: string, output: Stat | null): int {
  const seen = P.lstatAt(at, from);
  if (typeof seen === "number") return seen;
  const isDirectory = seen.is(S.IFDIR);
  if (output !== null && isDirectory && seen.ino !== 0n && seen.isSame(output)) return -E.INVAL;
  const there = P.lstatAt(also, to);
  if (typeof there !== "number" && there.isSame(seen)) return 0;
  if (seen.is(S.IFLNK)) {
    const target = P.readLinkAt(at, from);
    if (typeof target === "number") return target;
    P.unlinkAt(also, to);
    return P.symlinkAt(target, also, to) || P.unlinkAt(at, from);
  }
  if (!isDirectory && !seen.is(S.IFREG)) return -E.NOTSUP;
  if (remainingStack() < 65536) return -E.NAMETOOLONG;
  const opened = P.openAt(at, from, (isDirectory ? O.DIRECTORY : 0) | O.NOFOLLOW);
  if (typeof opened === "number") return opened;
  using source = opened;
  const about = P.stat(source);
  if (typeof about === "number") return about;
  if (!about.isSame(seen)) return -E.NOENT;
  if (!isDirectory) return copyFile(source, also, to, about) || P.unlinkAt(at, from);
  const madeIn = output ?? outputDirectory(also, to, about);
  if (typeof madeIn === "number") return madeIn;
  return makeEmptyDirectory(also, to, (about.mode & 0o7777) | 0o700) || moveEntries(source, also, to, about, madeIn) || P.rmdirAt(at, from);
}

function rename(at: Descriptor, from: string, also: Descriptor, to: string, replaces: boolean): Failure | null {
  const failure = (result: int): Failure | null => (result < 0 ? new Failure(0 - result, from) : null);
  if (!replaces) {
    if (typeof P.lstatAt(also, to) !== "number") {
      const source = P.lstatAt(at, from);
      return failure(typeof source === "number" ? source : 0);
    }
    const result = P.renameAt(at, from, also, to, false);
    if (result === -E.EXIST) return null;
    if (result !== -E.NOSYS && result !== -E.INVAL && result !== -E.NOTSUP && result !== -E.XDEV) return failure(result);
  }
  const result = P.renameAt(at, from, also, to, true);
  return failure(result === -E.XDEV ? moveAcrossDevices(at, from, also, to, null) : result);
}

function moveInto(cwd: Descriptor, sources: string[], directory: Descriptor, target: string, replaces: boolean): Failure | null {
  for (const source of sources) {
    const name = P.basename(source);
    const failure = rename(cwd, source, directory, name === "." || name === ".." ? "" : name, replaces);
    if (failure !== null) return new Failure(failure.errno, P.join(target, name));
  }
  return null;
}

/** What to complain about, if there is anything. */
async function move(command: Builtin, sources: Own<string[]>, target: string, replaces: boolean): Promise<Failure | string | null> {
  const opened = P.openAt(command.env.fd, target, O.DIRECTORY);
  if (typeof opened !== "number") {
    using directory = opened;
    await nextTurn();
    return moveInto(command.env.fd, sources, directory, target, replaces);
  }
  await nextTurn();
  if (opened === -E.NOTDIR && sources.length > 1) return target + " is not a directory";
  if ((opened !== -E.NOTDIR && opened !== -E.NOENT) || sources.length > 1)
    return target + ": " + (messageOf(0 - opened) || "unknown error");
  const failure = rename(command.env.fd, sources[0], command.env.fd, target, replaces);
  return failure !== null && failure.errno === E.NOTDIR ? new Failure(E.NOTDIR, target) : failure;
}

export async function mv(command: Builtin): Promise<int> {
  let replaces = true;
  for (const c of command.flags.map(flag => flag.slice(1)).join("")) {
    if (c === "n" || c === "f") replaces = c === "f";
    else if (!"hiv".includes(c)) return await command.illegal("-");
  }
  const sources = command.operands.slice();
  const target = sources.pop();
  if (target === undefined || sources.length === 0) return await command.complain(USAGE);
  const wrong = await move(command, sources, target, replaces);
  if (wrong === null) return 0;
  return typeof wrong === "string" ? await command.fail(wrong) : await command.complain(command.describe(wrong), wrong.errno);
}
