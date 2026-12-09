import { $Refused, chmodSync, copyFileSync, lstatSync, mkdirSync, readdirSync, readlinkSync, statSync, symlinkSync, unlinkSync, utimesSync } from "./node-fs.ts";
import { dirname, isAbsolute, join, resolve } from "./node-path.ts";

class Step {
  constructor(
    readonly from: string,
    readonly to: string,
    /** What is left is to give it to `to`. */
    readonly mode: int = -1,
  ) {}
}

function isSet(options, name) {
  return options != null && name in options && !!options[name];
}

function isInvalid(message: string, path: string): Error {
  return new $Refused("ERR_FS_CP_EINVAL", "Invalid src or dest", message, path, "cp", 22, "EINVAL");
}

export class Copying {
  private readonly steps: Step[];
  private isBelow = false;

  constructor(from: string, to: string) {
    this.steps = [new Step(from, to)];
  }

  next(): Step | undefined {
    let step = this.steps.pop();
    for (; step !== undefined && step.mode >= 0; step = this.steps.pop()) chmodSync(step.to, step.mode);
    return step;
  }

  copy({ from, to }: Step, options): void {
    const follows = isSet(options, "dereference"), source = follows ? statSync(from) : lstatSync(from), there = follows ? statSync(to, { throwIfNoEntry: false }) : lstatSync(to, { throwIfNoEntry: false });
    if (there !== undefined && there.ino === source.ino && there.dev === source.dev) throw isInvalid("src and dest cannot be the same", to);
    if (there?.isDirectory() === false && source.isDirectory()) throw new $Refused("ERR_FS_CP_DIR_TO_NON_DIR", "Cannot overwrite non-directory with directory", `cannot overwrite non-directory ${to} with directory ${from}`, to, "cp", 21, "EISDIR");
    if (there?.isDirectory() === true && !source.isDirectory()) throw new $Refused("ERR_FS_CP_NON_DIR_TO_DIR", "Cannot overwrite directory with non-directory", `cannot overwrite directory ${to} with non-directory ${from}`, to, "cp", 20, "ENOTDIR");
    if (source.isDirectory() && (resolve(to) + "/").startsWith(resolve(from) + "/")) throw isInvalid(`cannot copy ${from} to a subdirectory of self ${to}`, to);
    if (!this.isBelow) mkdirSync(dirname(to), { recursive: true });
    this.isBelow = true;
    if (source.isDirectory()) {
      if (!isSet(options, "recursive")) throw new $Refused("ERR_FS_EISDIR", "Path is a directory", from + " is a directory (not copied)", from, "cp", 21, "EISDIR");
      if (there === undefined) mkdirSync(to), this.steps.push(new Step(from, to, source.mode & 0o7777));
      for (const name of readdirSync(from).reverse()) this.steps.push(new Step(join(from, name), join(to, name)));
    } else if (source.isSymbolicLink()) {
      const target = readlinkSync(from);
      if (there !== undefined) unlinkSync(to);
      symlinkSync(isSet(options, "verbatimSymlinks") || isAbsolute(target) ? target : resolve(dirname(from), target), to);
    } else if (there !== undefined && options != null && "force" in options && options.force === false) {
      if (isSet(options, "errorOnExist")) throw new $Refused("ERR_FS_CP_EEXIST", "Target already exists", to + " already exists", to, "cp", 17, "EEXIST");
    } else {
      if (there !== undefined) unlinkSync(to);
      copyFileSync(from, to, options != null && "mode" in options ? (options.mode ?? 0) : 0);
      if (isSet(options, "preserveTimestamps")) utimesSync(to, statSync(from).atime, source.mtime);
    }
  }
}

export function verdictOn(step: Step, options) {
  return options != null && "filter" in options && options.filter !== undefined ? $calledLoosely(options.filter, [step.from, step.to]) : true;
}
