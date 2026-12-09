"use dough";
import { bytesInPage, Descriptor, errorOf } from "dough";
import { isatty } from "node:tty";
import { forgetWorkingDirectory, noteChangeOfDirectory, workingDirectoryText } from "../../bun/path/directory.ts";
import { realPath } from "../../bun/sys/disk.ts";
import * as fs from "../../bun/sys/fs.ts";
import * as E from "../index.ts";
import { Args, JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { carried, entered, fromEntered, Held, heldAt, isInside } from "./carried.ts";
import { nodeFs } from "./fs/binding.ts";
import { started } from "./resolve.ts";
import { bytesOf, errorWithCode, expose, integer, join, newError, system, text } from "./system.ts";

function pathAt(args: Args, i: u32): string {
  const path = text(args.at(i), "path");
  if (!path.includes("\0")) return path;
  throw errorWithCode(E.realm.typeErrorProto, "ERR_INVALID_ARG_VALUE", "The argument 'path' must be a string without null bytes");
}

function int32At(args: Args, i: u32, name: string): i32 {
  return integer(args.at(i), name, 0, 2147483647);
}

function numbersOf(all: number[] | null): JS {
  return all === null ? undefined : E.arrayOf(all.map<JS>(n => n));
}

/** By `d_type` */
const TYPES = [0, 4, 6, 0, 2, 0, 7, 0, 1, 0, 3, 0, 5];

type Transfer = (fd: i32, bytes: Uint8Array, offset: int, length: int, position: int | null) => int;

function transfer(args: Args, how: Transfer): JS {
  const fd = int32At(args, 0, "fd");
  const position = args.at(4) == null || args.at(4) === -1 ? null : integer(args.at(4), "position", 0, Number.MAX_SAFE_INTEGER);
  const size = bytesOf(args.at(1), "buffer").length;
  const offset = integer(args.at(2), "offset", 0, size);
  const length = integer(args.at(3), "length", 0, size - offset);
  return system(() => how(fd, bytesOf(args.at(1), "buffer"), offset, length, position));
}

function action(on: JSObject, name: Atom, body: Own<(args: Args) => void>): void {
  expose(on, name, 0, (self, args) => void system(() => body(args)));
}

export function exposeFiles(b: JSObject): void {
  expose(b, "fs", 0, () => nodeFs());
  expose(b, "open", 3, (self, args) => system(() => fs.openSync(pathAt(args, 0), int32At(args, 1, "flags"), int32At(args, 2, "mode"))));
  expose(b, "read", 5, (self, args) => transfer(args, fs.readSync));
  expose(b, "write", 5, (self, args) => transfer(args, fs.writeSync));
  expose(b, "listLater", 1, () => undefined);
  expose(b, "countOfProcessors", 0, () => E.attempt<JS>(() => system(() => fs.readText("/proc/stat").split("\ncpu").length - 1), () => 1));
  expose(b, "bytesInMemory", 0, () => system(() => Number(fs.readText("/proc/self/statm").split(" ")[1]) * bytesInPage()));
  expose(b, "readText", 1, (self, args) => system(() => fs.readText(pathAt(args, 0))));
  expose(b, "readBytes", 1, (self, args) => E.newBuffer(E.blockOf(system(() => fs.readBytes(pathAt(args, 0))))));
  expose(b, "exists", 1, (self, args) => fs.existsSync(pathAt(args, 0)));
  expose(b, "stat", 2, (self, args) => numbersOf(system(() => fs.describe(pathAt(args, 0), true, E.toBoolean(args.at(1))))));
  expose(b, "lstat", 2, (self, args) =>
    numbersOf(system(() => fs.describe(pathAt(args, 0), false, E.toBoolean(args.at(1))))),
  );
  expose(b, "fstat", 1, (self, args) => numbersOf(system(() => fs.describeOpen(int32At(args, 0, "fd")))));
  expose(b, "readlink", 1, (self, args) => system(() => fs.readlinkSync(pathAt(args, 0))));
  expose(b, "realpath", 1, (self, args) => system(() => fs.realpathSync(pathAt(args, 0))));
  expose(b, "isatty", 1, (self, args) => isatty(int32At(args, 0, "fd")));
  expose(b, "readdir", 1, (self, args) => {
    const all = E.newArray([]);
    const { names, kinds } = system(() => fs.list(pathAt(args, 0)));
    names.forEach((name, i) => void all.elems.push(name, TYPES.at(kinds[i]) ?? 0));
    return all;
  });
  action(b, "writeText", args => fs.writeText(pathAt(args, 0), text(args.at(1), "data")));
  action(b, "close", args => {
    const fd = int32At(args, 0, "fd");
    if (Descriptor.isOwned(fd)) throw errorOf(-9, "close", "");
    fs.closeSync(fd);
  });
  action(b, "ftruncate", args => fs.ftruncateSync(int32At(args, 0, "fd"), integer(args.at(1), "len", 0, Number.MAX_SAFE_INTEGER)));
  action(b, "fsync", args => fs.fsyncSync(int32At(args, 0, "fd")));
  action(b, "access", args => fs.accessSync(pathAt(args, 0), integer(args.at(1), "mode", 0, 7)));
  action(b, "mkdir", args => fs.mkdirSync(pathAt(args, 0), int32At(args, 1, "mode") >>> 0));
  action(b, "rmdir", args => fs.rmdirSync(pathAt(args, 0)));
  action(b, "unlink", args => fs.unlinkSync(pathAt(args, 0)));
  action(b, "chmod", args => fs.chmodSync(pathAt(args, 0), int32At(args, 1, "mode")));
  action(b, "utimes", args => fs.utimesSync(pathAt(args, 0), seconds(args.at(1)), seconds(args.at(2))));
  action(b, "rename", args => fs.renameSync(pathAt(args, 0), pathAt(args, 1)));
  action(b, "link", args => fs.linkSync(pathAt(args, 0), pathAt(args, 1)));
  action(b, "symlink", args => fs.symlinkSync(pathAt(args, 0), pathAt(args, 1)));
  action(b, "chdir", args => changeDirectoryOrSayWhence(pathAt(args, 0)));
  expose(b, "cwd", 0, () => workingDirectoryText());
  expose(b, "existingCwd", 0, () => (shown ??= existing(fs.cwd())));
}

/** What there is no more, or cannot be told, is said to be the root. */
function existing(found: string): string {
  const real = found === "/" ? realPath(".") : found;
  if ((real !== -2 && real !== -36) || realPath("/") !== "/") return found;
  const hint = "the current working directory was likely removed without changing the working directory", code = real === -2 ? "ENOENT" : "ERANGE";
  const e = newError(`${code}: process.cwd failed with error ${real === -2 ? "no such file or directory, " + hint : "result too large"}, uv_cwd`);
  e.append("code", code, E.P.All);
  e.append("syscall", "uv_cwd", E.P.All);
  e.append("errno", real === -2 ? -2 : -34, E.P.All);
  throw e;
}

/** By `process.cwd` */
let shown: string | null = null;

export function changeDirectory(path: string): void {
  started.directory ??= fs.cwd();
  const whole = carried.size > 0 ? join(entered.directory ?? fs.cwd(), path) : path;
  if (!isInside(whole + "/")) fs.chdir(fromEntered(path));
  else if (heldAt(whole) !== Held.Directory) throw errorOf(heldAt(whole) === Held.File ? -20 : -2, "chdir", path);
  shown = entered.directory = isInside(whole + "/") ? whole : null;
  noteChangeOfDirectory(entered.directory);
}

function changeDirectoryOrSayWhence(path: string): void {
  try {
    changeDirectory(path);
  } catch (e) {
    throw e instanceof Error && e.name === "Error" ? errorOf((e as SystemError).errno, "chdir", workingDirectoryText(), path) : e;
  }
}
if (E.imaging.isOn) E.beforeImage(() => void (forgetWorkingDirectory(), (shown = started.directory = null)));

function seconds(v: JS): number {
  const n = E.toNumber(v);
  if (!(Math.abs(n) < 1e15)) E.throwRange("Invalid time value");
  return n;
}
