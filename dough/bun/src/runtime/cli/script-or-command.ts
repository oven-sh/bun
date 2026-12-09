"use on demand";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, isSomeAnd, orNull, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { parseUsize } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { addressOfBytes, ch, latin1, letters, subarray, wrapU64 } from "dough";
import { DataKind } from "../../ast/expr.ts";
import { Log, Source } from "../../ast/index.ts";
import type { CStringList } from "../../bun-core/c-str-list.ts";
import {
  BUN_INTERNAL_CHECK_SCRIPTS,
  BUN_INTERNAL_SCRIPTS_OF_COMMANDS,
  NPM_LIFECYCLE_EVENT,
  NPM_PACKAGE_JSON,
} from "../../bun-core/env-var.ts";
import { resultUnwrapOrOom_UnitAllocError } from "../../bun-core/global.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import { Destination, printTintedTo, printTo } from "../../bun-core/output.ts";
import { contains, indexOfCharUsize, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { type BOM, bomDetect, bomRemoveAndConvertToUtf8AndFree } from "../../bun-core/string/immutable/unicode.ts";
import { FileKind, argv, argvIntoIter, bunOptionsArgc, fdCwd, kindFromMode } from "../../bun-core/util.ts";
import { type Names, type ParamHelp, Values } from "../../clap/index.ts";
import type { Loader } from "../../dotenv/env-loader.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { Tag } from "../../options-types/command-tag.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { parsePackageJsonUtf8 } from "../../parsers/json.ts";
import { dirname, dirnameOrRoot, isAbsolute, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { AUTO_PARAMS, BUILD_ONLY_PARAMS } from "./arguments.ts";
import { workingDirectory } from "./check-command.ts";
import { formatCommandHasFlag } from "./format-command.ts";
import { lintCommandHasFlag } from "./lint-command.ts";
import { ThrownUnparsable } from "./records.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { ExistsAtType, NONBLOCK, RDONLY, existingSpelling, existsAtType, realpath } from "../../sys/index.ts";
import { which } from "../../which/index.ts";

const IS_OF_THE_PROJECT_TABLE: Lasting<Bytes[]> = [letters("--help"), letters("-h")];
const IS_OF_THE_PROJECT_VERSION_ETC: Lasting<Bytes[]> = [letters("--version"), letters("-v"), letters("--revision")];

/** The kind of thing `bun <command>` runs. */
export const enum Runs {
  Command,
  /** A script in the nearest `package.json`, which is where `bun run` looks. */
  Script,
  /** A file, an executable that a package installs, or scripts in other packages. */
  Other,
}

function unparsableStop(self: string, command: Bytes): never {
  printTo(Destination.Stderr, `${self}`);
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.blue}note${c.r}${c.d}:${c.r} package.json may have a "${asUtf8(command)}" script, so nothing was run\n  Fix the file, or pass ${c.b}--no-script${c.r} to skip the script\n`,
  );
  exit(2);
}

/** What the flag of `bun` takes that `isIt` says yes to. `null`: there is no such flag. */
function valuesOf(isIt: (a: Names) => boolean): Values | null {
  "use inline";
  let found: Pinned<ParamHelp> | null = null;
  for (const item of AUTO_PARAMS) {
    if (isIt(item.names)) {
      found = item;
      break;
    }
  }
  return found !== null ? found.takesValue : null;
}

/**
 * Where the first of `shorts`, the letters of a chain like `-be`, is that takes a value: the rest of the chain, as in
 * `-Fpattern`, or else the next argument. `null` also where the value is optional, which is never the next argument. What
 * follows that letter in `-bc=bunfig.toml` is a value too, not more letters.
 */
function placeOfShortWithValue(shorts: Bytes): usize | null {
  for (let at = 0; at < shorts.length; at++) {
    const short = shorts[at];
    const values = valuesOf(names => names.short === short);
    if (values !== null && (values === Values.One || values === Values.Many)) return at;
    if (values !== null && (values === Values.OneOptional || values === Values.ManyOptional)) return null;
    if (!(values !== null && values === Values.None)) return null;
  }
  // It isn't a chain of flags of `bun`: `-f=agent` is for `bun lint`.
  return null;
}

/** Whether `flag` is one of `bun`'s that has its value in the argument after it. */
function hasValueInNextArgument(flag: Bytes): boolean {
  if (flag.length >= 2 && flag[0] === ch("-") && flag[1] === ch("-")) {
    const long = flag.subarray(2);
    const values = valuesOf(names => names.matchesLong(long));
    if (values !== null && (values === Values.One || values === Values.Many)) return true;
    return false;
  }
  if (flag.length >= 1 && flag[0] === ch("-")) {
    const shorts = flag.subarray(1);
    const place = placeOfShortWithValue(shorts);
    return place !== null && place + 1 === shorts.length;
  }
  return false;
}

/** The letter of `flag` that takes a value, if `flag` is a chain of letters: `e` for `-e` and `-be`, `F` for `-bFpattern`. */
function shortWithValue(flag: Bytes): u8 | null {
  if (flag.length >= 2 && flag[0] === ch("-") && flag[1] === ch("-")) return null;
  if (flag.length >= 1 && flag[0] === ch("-")) {
    const shorts = flag.subarray(1);
    const place = placeOfShortWithValue(shorts);
    return place !== null ? shorts[place] : null;
  }
  return null;
}

/** `--filter` for `--filter=pattern`. */
function scriptOrCommandNameOf(flag: Bytes): Bytes {
  const parts = splitOnceChar(flag, ch("="));
  return parts !== null ? parts[0] : flag;
}

/** Whether `flag` is `--eval` or `--print`. */
function evaluates(flag: Bytes): boolean {
  const name = scriptOrCommandNameOf(flag);
  if (isText(name, "--eval") || isText(name, "--print")) return true;
  const short = shortWithValue(flag);
  return short !== null && (short === 101 || short === 112);
}

/** Whether `bun <command> <flag>` is a valid command line. */
function hasFlag(command: Bytes, flag: Bytes): boolean {
  // `--project`, which for `bun` is `--print`.
  if (isText(command, "lint")) return lintCommandHasFlag(flag);
  if (isText(command, "fmt")) return formatCommandHasFlag(flag);
  if (isText(command, "check")) return shortWithValue(flag) === ch("p");
  return false;
}

/**
 * Where the first of `args` is that is neither a flag of `bun` nor the value of one: the command, or what to run.
 * There is none with `--eval` and `--print`.
 */
function placeOfFirstWord(args: Lasting<Bytes[]>): usize | null {
  let at: usize = 1;
  for (;;) {
    if (at >= args.length) break;
    const arg = args[at];
    if (!startsWithText(arg, "-") || isText(arg, "-")) return at;
    if (isText(arg, "--")) return at + 1 < args.length ? at + 1 : null;
    // `bun -l fmt`, `bun -ptsconfig.json check`: the flags of these commands count before them too.
    const at3 = at + 1;
    const isOfNext = at3 < args.length && hasFlag(args[at3], arg);
    if (evaluates(arg) && !isOfNext) return null;
    const more = hasValueInNextArgument(arg) && !isOfNext && at + 1 < args.length ? 2 : 1;
    at += more;
  }
  return null;
}

/** Where `command` is among the arguments of this process, if it is what `bun` is asked for. */
export function placeOfCommand(command: Bytes): usize | null {
  const iterator = argvIntoIter(argv());
  const args = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) args.push(next);
  const place = placeOfFirstWord(args.all());
  return place !== null && place < args.length && isSame(args.room[place], command) ? place : null;
}

/** The arguments of this process before `command`: the flags of `bun` and their values, one of which can read like `command`. */
export function argumentsBefore(command: Bytes): Vec<Bytes> {
  const iterator = argvIntoIter(argv());
  const args = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) args.push(next);
  args.truncate(placeOfCommand(command) ?? args.length);
  return args.moved();
}

/**
 * How many of `positionals`, which are arguments of this process, stand before the command. In
 * `bun --preload a.ts compile`, the parser of `compile` doesn't know that `a.ts` is the value of a flag.
 */
export function countBeforeCommand(positionals: Lasting<Bytes[]>): usize {
  const iterator = argvIntoIter(argv());
  const args = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) args.push(next);
  const place = placeOfFirstWord(args.all());
  const command = place !== null ? args.room[place] : null;
  const isCommand = (it: Bytes): boolean => command !== null && addressOfBytes(command) === addressOfBytes(it);
  return positionFrom(0, positionals.length, i => isCommand(positionals[i])) ?? 0;
}

/** `bun --cwd <dir> lint`: the command, which comes after the flags of `bun` and their values. */
export function commandAfterFlags(): Bytes | null {
  "use cold";
  const iterator = argvIntoIter(argv());
  const args = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) args.push(next);
  const isCommand = (arg: Bytes): boolean => {
    if (isText(arg, "check") || isText(arg, "lint") || isText(arg, "fmt") || isText(arg, "compile")) return true;
    return false;
  };
  if (!args.all().some(x => isCommand(x) || isText(x, "build"))) return null;
  const place = placeOfFirstWord(args.all());
  if (place === null) return null;
  if (place >= args.length) return null;
  const word = args.room[place];
  // `bun --cwd <dir> build` runs a script.
  return isCommand(word) || (isText(word, "build") && hasLibrary(args.all())) ? word : null;
}

function hasLibrary(args: Lasting<Bytes[]>): boolean {
  const ofBuild = (long: Bytes): boolean => {
    let found: Pinned<ParamHelp> | null = null;
    for (const item of BUILD_ONLY_PARAMS) {
      if (item.names.matchesLong(long)) {
        found = item;
        break;
      }
    }
    if (found === null) return false;
    const takesValue = found.takesValue;
    return takesValue === Values.One || takesValue === Values.Many;
  };
  let args2 = args;
  const next = (): Bytes | null => {
    const left = args2;
    if (left.length > 0) args2 = subarray(left, 1);
    if (!(left.length > 0 && !isText(left[0], "--"))) return null;
    const arg = left[0];
    if (hasValueInNextArgument(arg) || isSomeAnd(stripPrefix(arg, "--"), stripPrefix2 => ofBuild(stripPrefix2))) {
      const left = args2;
      if (left.length > 0) args2 = subarray(left, 1);
    }
    return arg;
  };
  let found: boolean = false;
  for (let item = next(); item !== null; item = next()) {
    if (isText(scriptOrCommandNameOf(item), "--library")) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * What `bun` is asked for by a line that starts with flags and then reads like `bun build`. In
 * `bun --cwd build server.ts --library` that's a directory, and in `bun --filter=<pattern> build --library` it's the name
 * of a script, as in `bun --filter <pattern> build`.
 */
export function commandThatReadsLikeBuild(): Tag {
  "use cold";
  const iterator = argvIntoIter(argv());
  const args = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) args.push(next);
  if (!hasLibrary(args.all())) return Tag.BuildCommand;
  const at = placeOfFirstWord(args.all()) ?? args.length;
  const before = subarray(args.room, 0, at);
  const after = subarray(args.room, at, args.length);
  const bytes = after.length > 0 ? after[0] : NOTHING;
  if ((isText(bytes, "build") || isText(bytes, "bun")) && !(hasLibrary(after) && choosesPackages(before))) return Tag.BuildCommand;
  if (isText(bytes, "run")) return Tag.RunCommand;
  return Tag.AutoCommand;
}

/** Whether the flags `before` a name choose the packages whose script it is, which gets what follows the name. */
function choosesPackages(before: Lasting<Bytes[]>): boolean {
  const from = 1 + bunOptionsArgc();
  const typed = from <= before.length ? subarray(before, from) : null;
  const typed2 = (): Lasting<Bytes[]> => {
    const ofBuild = (long: Bytes): boolean => {
      let found: Pinned<ParamHelp> | null = null;
      for (const item of BUILD_ONLY_PARAMS) {
        if (item.names.matchesLong(long)) {
          found = item;
          break;
        }
      }
      if (found === null) return false;
      const takesValue = found.takesValue;
      return takesValue === Values.One || takesValue === Values.Many;
    };
    const all: Lasting<Bytes[]> = typed !== null ? typed : [];
    let args: Lasting<Bytes[]> = all;
    const next = (): Bytes | null => {
      const left = args;
      if (left.length > 0) args = subarray(left, 1);
      if (!(left.length > 0 && !isText(left[0], "--"))) return null;
      const arg = left[0];
      if (hasValueInNextArgument(arg) || isSomeAnd(stripPrefix(arg, "--"), stripPrefix2 => ofBuild(stripPrefix2))) {
        const left = args;
        if (left.length > 0) args = subarray(left, 1);
      }
      return arg;
    };
    const vec = pinned(new Vec<Bytes>());
    for (let item = next(); item !== null; item = next()) vec.push(item);
    return vec.all();
  };
  const chooses = (flag: Bytes): boolean => {
    const name = scriptOrCommandNameOf(flag);
    return isText(name, "--filter") || isText(name, "--workspaces") || shortWithValue(flag) === ch("F");
  };
  // These take what follows for more scripts.
  const runsSeveral = (flag: Bytes): boolean => {
    if (isText(flag, "--parallel") || isText(flag, "--sequential")) return true;
    return false;
  };
  const ref: Gc<Ref<Lasting<Bytes[]>>> = new Ref<Lasting<Bytes[]>>(typed2());
  let found: boolean = false;
  for (;;) {
    const left = ref.value;
    if (left.length === 0) break;
    ref.value = subarray(left, 1);
    if (chooses(left[0])) {
      found = true;
      break;
    }
  }
  if (!found) return false;
  const ref2: Gc<Ref<Lasting<Bytes[]>>> = new Ref<Lasting<Bytes[]>>(typed2());
  let holds: boolean = false;
  for (;;) {
    const left = ref2.value;
    if (left.length === 0) break;
    ref2.value = subarray(left, 1);
    if (runsSeveral(left[0])) {
      holds = true;
      break;
    }
  }
  return !holds;
}

/** Scripts of several packages, whatever this one has, or none. */
function isAboutScripts(flag: Bytes): boolean {
  const long = stripPrefix(scriptOrCommandNameOf(flag), "--");
  if (long !== null) return isLongFlagAboutScripts(long);
  return shortWithValue(flag) === ch("F");
}

export function isLongFlagAboutScripts(name: Bytes): boolean {
  "use inline";
  if (
    isText(name, "filter") ||
    isText(name, "workspaces") ||
    isText(name, "parallel") ||
    isText(name, "sequential") ||
    isText(name, "if-present")
  )
    return true;
  return false;
}

/**
 * Whether `arg` asks `bun <command>` about itself, so it isn't passed to the project's own `command`.
 *
 * Only flags that the tools behind such scripts don't have. `-v`, `--version`, `--init`, `--rules` and `--print-config` mean
 * something to ESLint, oxlint, Prettier and others, and `bun lint -v` must not turn a failing script into exit code 0.
 * `--doctor` and `--explain` are here because the migration guides send people to them who still have `"lint": "eslint ."`.
 * `--no-script` is for tools that run these commands in projects they know nothing about.
 * `bun compile --library` says to run `bun build --library`, and a script can ignore the flag and exit with code 0.
 */
function asksTheCommand(command: Bytes, arg: Bytes): boolean {
  const name = scriptOrCommandNameOf(arg);
  if (endsWithText(arg, "=false")) return false;
  if (isText(name, "--help") || isText(name, "-h") || isText(name, "--no-script")) return true;
  if (isText(name, "--help-all") || isText(name, "--doctor")) return !isText(command, "check") && !isText(command, "compile");
  if (isText(name, "--aot")) return isText(command, "check");
  if (isText(name, "--library")) return isText(command, "compile");
  if (isText(name, "--explain")) return isText(command, "lint");
  // `bun fmt` takes that for "off", and goes on to write files.
  return false;
}

/** Whether `bun <command>` runs something from the project, as it did before `command` became a built-in command. */
export function isOfTheProject(command: Bytes): boolean {
  "use cold";
  const iterator = argvIntoIter(argv());
  const args = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) args.push(next);
  // `bun --cwd lint dev`: `lint` is a directory.
  const at = placeOfCommand(command);
  if (at === null) return true;
  const before = subarray(args.room, 0, at);
  const ofCommand = subarray(args.room, at, args.length);
  // `bun --no-script lint`: the flags of these commands count before them too.
  const asks = (arg: Bytes): boolean => {
    const name = scriptOrCommandNameOf(arg);
    return (isText(name, "--no-script") || isText(name, "--library")) && asksTheCommand(command, arg);
  };
  if (before.some(x => asks(x))) return false;
  const isForScripts = (arg: Bytes): boolean => {
    return isText(scriptOrCommandNameOf(arg), "--library") && choosesPackages(before);
  };
  let found: boolean = false;
  for (const item of ofCommand) {
    if (isText(item, "--")) break;
    if (asksTheCommand(command, item) && !isForScripts(item)) {
      found = true;
      break;
    }
  }
  if (found) return false;
  const isBefore = (flags: Lasting<Bytes[]>): boolean => before.some(x => flags.some(other => isSame(other, x)));
  const runs = caught(() => scriptOrCommandRuns(command), ThrownUnparsable);
  if (!(runs instanceof ThrownUnparsable)) {
    // Neither needs the project: the help of the command, the version of `bun`.
    return runs !== Runs.Command;
  }
  if (runs instanceof ThrownUnparsable && isBefore(IS_OF_THE_PROJECT_TABLE)) return false;
  if (runs instanceof ThrownUnparsable && isBefore(IS_OF_THE_PROJECT_VERSION_ETC)) return true;
  if (!(runs instanceof ThrownUnparsable)) unreachable();
  const unparsable = runs.error;
  unparsableStop(unparsable, command);
}

/**
 * The directory that `--cwd <given>` names, as `bun run` takes it: `..` is folded before links are followed, and an empty
 * value is the working directory.
 */
export function directoryOfCwd(given: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> {
  // An absolute one needs no working directory, which may be deleted.
  const base = isAbsolute(given) ? pinned(Buf.ofText("/")) : pinned(workingDirectory());
  // `--cwd apps\web`, from a script that was written on Windows.
  const given2 = existingSpelling(fdCwd(), given);
  return GenericPath.resolve([base.bytes(), cowDeref_U8s(given2)]);
}

/** Decides what `bun <command>` runs, without looking at `command`'s own arguments. */
export function scriptOrCommandRuns(command: Bytes): Runs {
  const iterator = argvIntoIter(argv());
  const args = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) args.push(next);
  // What follows the name of a script is for the script.
  const place = placeOfFirstWord(args.all());
  const before = place !== null ? subarray(args.room, 0, place) : args.all();
  let before2 = before;
  let given: Bytes | null = null;
  for (;;) {
    const left = before2;
    if (left.length > 0) before2 = subarray(left, 1);
    if (left.length === 0) break;
    const arg = left[0];
    if (isAboutScripts(arg)) return Runs.Other;
    const rest = stripPrefix(arg, "--cwd");
    let value: Bytes | null;
    if (rest !== null && rest.length === 0) {
      const left = before2;
      if (left.length > 0) before2 = subarray(left, 1);
      value = left.length > 0 ? left[0] : null;
    } else if (rest !== null) {
      value = stripPrefix(rest, "=");
    } else {
      value = null;
    }
    given = value ?? given;
  }
  const given2 = given;
  let cwd: Pinned<Buf>;
  if (given2 !== null) {
    const buffer = pinned(pathBufferPoolGet());
    try {
      const given = directoryOfCwd(given2);
      // The command says that it can't go there.
      const real = caught(() => realpath(given.asSlice(), buffer.buf), ThrownSysErrorError);
      if (!!(real instanceof ThrownSysErrorError)) return Runs.Command;
      cwd = Buf.of(real);
    } finally {
      buffer.drop();
    }
  } else {
    cwd = workingDirectory();
  }
  const nearest = nearestPackageJson(cwd.bytes());
  const dir = withoutTrailingSlash(nearest !== null ? nearest[0] : cwd.bytes());
  // In that script, and in what it runs, it is the command: `"lint": "bun lint"`.
  const running = BUN_INTERNAL_SCRIPTS_OF_COMMANDS.get();
  if (running !== null) {
    let running2 = running;
    const next = (): [Bytes, Bytes] | null => {
      const colon = indexOfCharUsize(running2, ch(":"));
      if (colon === null) return null;
      const command = running2.subarray(0, colon);
      const rest = running2.subarray(colon + 1);
      const colon2 = indexOfCharUsize(rest, ch(":"));
      if (colon2 === null) return null;
      const bytes = rest.subarray(0, colon2);
      if (!isUtf8(bytes)) return null;
      const len = parseUsize(latin1(bytes), 10);
      if (len === null) return null;
      const from = colon2 + 1;
      if (len > rest.length - from) return null;
      const dir = rest.subarray(from, from + len);
      const rest3 = rest.subarray(from + len);
      running2 = rest3;
      return [command, dir];
    };
    let found: boolean = false;
    for (let item = next(); item !== null; item = next()) {
      if (isSame(item[0], command) && isSame(item[1], dir)) {
        found = true;
        break;
      }
    }
    if (found) return Runs.Command;
  }
  const bytes = BUN_INTERNAL_CHECK_SCRIPTS.get();
  const byAnOlderBun = bytes !== null && isText(command, "check") ? bytes : null;
  if (byAnOlderBun !== null) {
    let running = byAnOlderBun;
    const next = (): Bytes | null => {
      const colon = indexOfCharUsize(running, ch(":"));
      if (colon === null) return null;
      const bytes = running.subarray(0, colon);
      if (!isUtf8(bytes)) return null;
      const len = parseUsize(latin1(bytes), 10);
      if (len === null) return null;
      const from = colon + 1;
      if (len > running.length - from) return null;
      const dir = running.subarray(from, from + len);
      const rest = running.subarray(from + len);
      running = rest;
      return dir;
    };
    let found: boolean = false;
    for (let item = next(); item !== null; item = next()) {
      if (isSame(item, dir)) {
        found = true;
        break;
      }
    }
    if (found) return Runs.Command;
  }
  const buf = packageOfInheritedScript(command);
  if (buf !== null && isSame(buf.bytes(), dir)) return Runs.Command;
  const otherIf = (found: boolean): Runs => {
    if (found) return Runs.Other;
    return Runs.Command;
  };
  if (nearest === null) return otherIf(isFileOrExecutable(command, cwd.bytes()));
  const [nearestDir, path, contents] = nearest;
  if (hasScript(command, path.bytes(), contents.bytes())) return Runs.Script;
  return otherIf(isFileOrExecutable(command, cwd.bytes()) || isExecutableBesidePackageJson(command, nearestDir, cwd.bytes()));
}

/** `bun run` puts the directory of the `package.json` in `PATH`, in front of every `node_modules/.bin`. */
function isExecutableBesidePackageJson(name: Bytes, dir: Bytes, cwd: Bytes): boolean {
  // On macOS a directory that can be searched is executable for `which`.
  if (!!isText(name, "check")) return false;
  const genericPath = which(dir, cwd, name);
  return genericPath !== null && orNull(() => existsAtType(fdCwd(), genericPath.asSlice()), ThrownSysErrorError) === ExistsAtType.File;
}

/** Whether the `package.json` at `path`, which has `contents`, has the script `name`. */
function hasScript(name: Bytes, path: Bytes, contents: Bytes): boolean {
  // Most have no such string in them, and no escape that could spell it.
  const quoted = (quote: Bytes): Pinned<Buf> => concat(quote, name, quote);
  const all = quoted(letters('"'));
  const quoted2 = quoted(letters("'"));
  const bytess: Lasting<Bytes[]> = [all.bytes(), quoted2.bytes(), letters("\\u"), letters("\\x")];
  if (!bytess.some(x => contains(contents, x))) return false;
  const source = pinned(Source.initPathString(path, contents));
  const log = Log.init();
  const json = parsePackageJsonUtf8(source, log);
  if (!(json instanceof ThrownParsersErrorError)) {
    // `bun check` writes nothing.
    const property = json.asProperty(letters("scripts"));
    const script = property !== null ? property.expr.asProperty(name) : null;
    return script !== null && script.expr.data.kind === DataKind.EString;
  }
  if (json instanceof ThrownParsersErrorError && isText(name, "check")) return false;
  const said: Gc<Ref<string>> = new Ref<string>("");
  log.printAim(new ToRef<string>(said));
  throw new ThrownUnparsable(said.value);
}

/** The path of `name` below `dir`, which is absolute. */
function below(dir: Bytes, name: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> {
  const path = pinned(GenericPath.fromParts([dir, name]));
  path.copyTrailingSepFrom(name);
  return path;
}

function entryKind(dir: Bytes, parts: Lasting<Bytes[]>): ExistsAtType | null {
  try {
    const cwd2 = fdCwd();
    const all = pinned(new Buf());
    for (const part of parts) all.add(part);
    const self = below(dir, all.bytes());
    return existsAtType(cwd2, self.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return null;
  }
}

/** Those of the resolver that can be run: `bun lint -o lint.json` must not take the name away. */
export const RUNNABLE_EXTENSIONS: Lasting<Bytes[]> = [
  letters(".tsx"),
  letters(".ts"),
  letters(".jsx"),
  letters(".cts"),
  letters(".cjs"),
  letters(".js"),
  letters(".mjs"),
  letters(".mts"),
];

/** Whether `bun <name>` in `cwd` finds a file to run: `name`, `name.ts` or `name/index.ts`. */
export function isRunnableFile(name: Bytes, cwd: Bytes): boolean {
  const extensions: Lasting<Bytes[]> = RUNNABLE_EXTENSIONS.slice();
  const isFile = (parts: Lasting<Bytes[]>): boolean => entryKind(cwd, parts) === ExistsAtType.File;
  const kind = entryKind(cwd, [name]);
  const found =
    (kind !== null && kind === ExistsAtType.File) ||
    (kind !== null &&
      kind === ExistsAtType.Directory &&
      (isFile([name, letters("/package.json")]) || extensions.some(x => isFile([name, letters("/index"), x]))));
  return found || extensions.some(x => isFile([name, x]));
}

/** What follows the name of an executable in the name of its file in `node_modules/.bin`. */
export const LAUNCHER_SUFFIXES: Lasting<Bytes[]> = [NOTHING];

/**
 * Whether `bun <name>` in `cwd` finds a file or an installed executable.
 * Not for `check`, which has been a command for longer.
 */
function isFileOrExecutable(name: Bytes, cwd: Bytes): boolean {
  if (isText(name, "check")) return false;
  if (isRunnableFile(name, cwd)) return true;
  let dir = cwd;
  for (;;) {
    if (LAUNCHER_SUFFIXES.some(x => entryKind(dir, [letters("node_modules/.bin/"), name, x]) !== null)) return true;
    const parent = dirname(dir);
    if (parent === null) return false;
    dir = parent;
  }
}

/**
 * The text of the `package.json` at `path`. A link in a repository can lead to `/dev/zero`: `bun run` stops at such a file, and
 * finds no script in it.
 */
export function readPackageJson(path: Bytes): Pinned<Buf> | null {
  // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
  const flags = RDONLY | NONBLOCK;
  const file: Pinned<File> | null = orNull(() => File.openat(fdCwd(), path, flags, 0), ThrownSysErrorError);
  if (file === null) return null;
  try {
    const orNull2: Pinned<Stat> | null = orNull(() => file.stat(), ThrownSysErrorError);
    if (orNull2 === null) return null;
    const kind = kindFromMode(orNull2.stMode);
    if (kind === FileKind.File && wrapU64(orNull2.stSize) < 0x20000000n) {
      const text: Pinned<Buf> | null = orNull(() => file.readToEnd(), ThrownSysErrorError);
      if (text === null) return null;
      // As `bun run` reads it. PowerShell's `>` writes UTF-16.
      const bom: BOM | null = bomDetect(text.bytes());
      return bom !== null ? bomRemoveAndConvertToUtf8AndFree(bom, text) : text;
    }
    if (kind === FileKind.Directory) return null;
    return new Buf();
  } finally {
    file.drop();
  }
}

/**
 * The `package.json` nearest to `dir`, which is where `bun run` looks: its directory, its path and
 * its text.
 */
export function nearestPackageJson(dir: Bytes): [Bytes, Pinned<Buf>, Pinned<Buf>] | null {
  for (;;) {
    const path = below(dir, letters("package.json"));
    const contents = readPackageJson(path.asSlice());
    if (contents !== null) {
      const dir2 = withoutTrailingSep(dir);
      return [dir2, Buf.of(path.asSlice()), contents];
    }
    const dirname2 = dirname(dir);
    if (dirname2 === null) return null;
    dir = dirname2;
  }
}

/**
 * The command whose script `name` is, or runs with: `bun run lint` runs `prelint`, `lint` and
 * `postlint`.
 */
function commandOfScript(name: Bytes): Bytes | null {
  if (isText(name, "check") || isText(name, "precheck") || isText(name, "postcheck")) return letters("check");
  if (isText(name, "lint") || isText(name, "prelint") || isText(name, "postlint")) return letters("lint");
  if (isText(name, "fmt") || isText(name, "prefmt") || isText(name, "postfmt")) return letters("fmt");
  if (isText(name, "compile") || isText(name, "precompile") || isText(name, "postcompile")) return letters("compile");
  return null;
}

/**
 * The directory of the package whose `command` script another package manager has started, with
 * this process in it. npm, pnpm and yarn say which script they run. Not all say of which package:
 * then it is the one that this process is started in, not each one whose scripts it runs.
 */
function packageOfInheritedScript(command: Bytes): Pinned<Buf> | null {
  const name = NPM_LIFECYCLE_EVENT.get();
  const bytes = name !== null ? commandOfScript(name) : null;
  if (!(bytes !== null && isSame(bytes, command))) return null;
  const of = NPM_PACKAGE_JSON.get();
  if (of !== null) return Buf.of(withoutTrailingSlash(dirnameOrRoot(of)));
  if (of === null && BUN_INTERNAL_SCRIPTS_OF_COMMANDS.get() !== null) return null;
  if (of === null && BUN_INTERNAL_CHECK_SCRIPTS.get() !== null) return null;
  const packageJson = nearestPackageJson(workingDirectory().bytes());
  if (packageJson === null) return null;
  return Buf.of(withoutTrailingSlash(packageJson[0]));
}

/** Makes `env` that of the script `name` of the package that has `dir`. See `isOfTheProject`. */
export function notePackageScript(env: Pinned<Loader>, name: Bytes, dir: Bytes): void {
  // As `runs` finds it, wherever in the package the script is started.
  const packageJson = nearestPackageJson(dir);
  const dir2 = withoutTrailingSlash(packageJson !== null ? packageJson[0] : dir);
  const running = pinned(Buf.of(env.get(letters("BUN_INTERNAL_SCRIPTS_OF_COMMANDS")) ?? NOTHING));
  const note = (command: Bytes, dir: Bytes): void => {
    let running2 = running.bytes();
    const next = (): [Bytes, Bytes] | null => {
      const colon = indexOfCharUsize(running2, ch(":"));
      if (colon === null) return null;
      const command = running2.subarray(0, colon);
      const rest = running2.subarray(colon + 1);
      const colon2 = indexOfCharUsize(rest, ch(":"));
      if (colon2 === null) return null;
      const bytes = rest.subarray(0, colon2);
      if (!isUtf8(bytes)) return null;
      const len = parseUsize(latin1(bytes), 10);
      if (len === null) return null;
      const from = colon2 + 1;
      if (len > rest.length - from) return null;
      const dir = rest.subarray(from, from + len);
      const rest2 = rest.subarray(from + len);
      running2 = rest2;
      return [command, dir];
    };
    let found: boolean = false;
    for (let item = next(); item !== null; item = next()) {
      if (isSame(item[0], command) && isSame(item[1], dir)) {
        found = true;
        break;
      }
    }
    if (!found) {
      running.add(command);
      running.push(58);
      running.addDigits(dir.length);
      running.push(58);
      // `name` takes the place of what another package manager has said, for what the script runs.
      running.add(dir);
      return;
    }
  };
  for (const command of [letters("check"), letters("lint"), letters("fmt"), letters("compile")] as const) {
    const inherited = packageOfInheritedScript(command);
    if (inherited !== null) note(command, inherited.bytes());
  }
  const command = commandOfScript(name);
  if (command !== null) note(command, dir2);
  if (running.length !== 0) {
    env.map.put(letters("BUN_INTERNAL_SCRIPTS_OF_COMMANDS"), running.bytes());
    resultUnwrapOrOom_UnitAllocError(true);
  }
}

/** `notePackageScript` for the file or the executable `name` that `bun <name>` or `bun run <name>` starts in `cwd`. */
export function noteFileOrExecutable(env: Pinned<Loader>, name: Bytes, cwd: Bytes): void {
  "use inline";
  if (isText(name, "check") || isText(name, "lint") || isText(name, "fmt") || isText(name, "compile")) notePackageScript(env, name, cwd);
}

/** `notePackageScript` for as long as `with` takes: `env` is that of other scripts too. */
export function withPackageScript(env: Pinned<Loader>, name: Bytes, dir: Bytes, with_: (a: Pinned<Loader>) => CStringList): CStringList {
  const envLetters = env.get(letters("BUN_INTERNAL_SCRIPTS_OF_COMMANDS"));
  const before: Pinned<Buf> | null = envLetters !== null ? Buf.of(envLetters) : null;
  notePackageScript(env, name, dir);
  const result = with_(env);
  if (before !== null) {
    env.map.put(letters("BUN_INTERNAL_SCRIPTS_OF_COMMANDS"), before.bytes());
    resultUnwrapOrOom_UnitAllocError(true);
  } else {
    env.map.remove(letters("BUN_INTERNAL_SCRIPTS_OF_COMMANDS"));
  }
  return result;
}
