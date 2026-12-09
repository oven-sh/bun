// From builtin/rm.rs
import { Descriptor, latin1 } from "dough";
import { Entries, Kind } from "../../sys/files.ts";
import { pretence } from "../../sys/pretence.ts";
import { sharing } from "../../sys/sharing.ts";
import type { Builtin } from "./builtin.ts";
import { nextTurn } from "./io.ts";
import { below, dirname, E, Failure, join, O, open, openAt, rmdirAt, unlinkAt, withoutTrailingSlash } from "./paths.ts";

const USAGE = "usage: rm [-f | -i] [-dIPRrvWx] file ...\n       unlink [--] file\n";
const LONG =
  "--preserve-root: --no-preserve-root: --recursive:r --verbose:v --dir:d --interactive=never:n --interactive=once:i --interactive=always:i";

const LONGEST_PATH = 4095;

/** The names of the directories in it are added to `found`. */
function removeFiles(path: string, found: string[]): void {
  const opened = open(path, O.DIRECTORY | O.NOFOLLOW);
  if (typeof opened === "number") return;
  using directory = opened;
  const entries = new Entries();
  while (entries.advance(directory) > 0) {
    const name = latin1(entries.name);
    if (path.length + name.length >= LONGEST_PATH) continue;
    if (entries.kind === Kind.Directory || unlinkAt(directory, name) === -E.ISDIR) found.push(name);
  }
}

function removeDirectories(path: string, names: string[]): void {
  const opened = names.length === 0 ? 0 : open(path, O.DIRECTORY | O.NOFOLLOW);
  if (typeof opened === "number") return;
  using directory = opened;
  for (const name of names) rmdirAt(directory, name);
}

class Level {
  readonly found: string[][];

  constructor(readonly paths: string[]) {
    this.found = this.paths.map(() => []);
  }
}

/** What goes without objection */
function emptyAtOnce(top: string): void {
  const levels = [new Level([top])];
  for (let i = 0; levels[i].paths.length > 0; i++) {
    const level = levels[i];
    sharing.each(level.paths.length, at => removeFiles(level.paths[at], level.found[at]));
    levels.push(new Level(level.paths.flatMap((path, at) => level.found[at].map(name => below(path, name)))));
  }
  for (const level of levels.reverse()) sharing.each(level.paths.length, at => removeDirectories(level.paths[at], level.found[at]));
}

class Removal {
  isForced = false;
  isRecursive = false;
  isVerbose = false;
  removesEmptyDirectories = false;
  output = "";

  /** It throws a `Failure`, as all of them do. */
  private note(result: int, path: string): void {
    if (result < 0 && (result !== -E.NOENT || !this.isForced)) throw new Failure(0 - result, path);
    if (this.isVerbose) this.output += path + "\n";
  }

  /** False if it is a directory */
  private unlink(cwd: Descriptor, path: string): boolean {
    const result = unlinkAt(cwd, path);
    if (result !== -E.ISDIR) this.note(result, path);
    return result !== -E.ISDIR;
  }

  private rmdir(cwd: Descriptor, path: string): boolean {
    const result = rmdirAt(cwd, path);
    if (result === -E.NOTDIR) return this.unlink(cwd, path);
    this.note(result, path);
    return true;
  }

  /** False if there is nothing left to do. The directories in it are added to `todo`. */
  private empty(cwd: Descriptor, path: string, todo: string[]): boolean {
    const opened = openAt(cwd, path, O.DIRECTORY | O.NOFOLLOW);
    if (typeof opened === "number") {
      if (opened === -E.NOTDIR) this.unlink(cwd, path);
      else this.note(opened, path);
      return false;
    }
    using directory = opened;
    const entries = new Entries();
    for (;;) {
      const more = entries.advance(directory);
      if (more < 0) throw new Failure(0 - more, path);
      if (more === 0) return true;
      const name = latin1(entries.name);
      if (entries.kind === Kind.Directory) todo.push(path.startsWith("/") ? join(path, name) : below(path, name));
      else if (!this.unlink(cwd, join(path, name))) todo.push(join(path, name));
    }
  }

  remove(cwd: Descriptor, operand: string): void {
    if (this.unlink(cwd, operand)) return;
    if (!this.isRecursive) {
      if (this.removesEmptyDirectories && this.rmdir(cwd, operand)) return;
      throw new Failure(E.ISDIR, operand);
    }
    const todo = [operand];
    const emptied: string[] = [];
    for (let i = 0; i < todo.length; i++) if (this.empty(cwd, todo[i], todo)) emptied.push(todo[i]);
    for (const path of emptied.reverse()) while (!this.rmdir(cwd, path));
  }

  tryToRemove(cwd: Descriptor, operand: string): Failure | null {
    try {
      this.remove(cwd, operand);
      return null;
    } catch (e) {
      return e as Failure;
    }
  }
}

export async function rm(command: Builtin): Promise<int> {
  const removal = new Removal();
  let asks = false;
  for (const flag of command.flags.slice()) {
    const long = flag.startsWith("--") ? LONG.split(" ").find(each => each.startsWith(flag + ":")) : null;
    if (long === undefined) return await command.illegal("-");
    for (const c of long === null ? flag.slice(1) : long.slice(flag.length + 1)) {
      if (c === "f") removal.isForced = true;
      if (c === "f" || (c === "n" && long !== null)) asks = false;
      else if (c === "r" || c === "R") removal.isRecursive = true;
      else if (c === "v") removal.isVerbose = true;
      else if (c === "d") removal.removesEmptyDirectories = true;
      else if (c === "i" || c === "I") asks = true;
      else return await command.illegal(flag.slice(1));
    }
  }
  if (command.operands.length === 0) return await command.complain(USAGE);
  if (asks) return await command.complain('rm: "-i" is not supported yet');
  for (const path of command.operands.slice()) {
    const resolved = path.startsWith("/") ? path : join(command.env.cwd, path);
    const parent = dirname(withoutTrailingSlash(join(resolved, "")));
    if (parent === null || parent.length === 1) return await command.fail('"' + resolved + '" may not be removed');
  }
  await nextTurn();
  for (const path of command.operands.slice()) {
    const whole = path.startsWith("/") ? path : "/proc/self/fd/" + command.env.fd.number + "/" + path;
    if (removal.isRecursive && !removal.isVerbose && path !== "" && !pretence.isOn) emptyAtOnce(withoutTrailingSlash(whole));
    const failure = removal.tryToRemove(command.env.fd, path);
    const output = removal.output;
    removal.output = "";
    await command.report(failure === null ? "" : command.describe(failure), output);
  }
  return command.hasFailed ? 1 : 0;
}
