"use dough";
// fs.cp and fs.mkdtemp
import { sys } from "dough";
import * as calls from "./calls.ts";
import { dirname, resolve } from "../path/strings.ts";
import * as Disk from "./disk.ts";
import type { Errand } from "./errands.ts";

const HERE = -100;
const EEXIST = -17;
const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export const enum Copying {
  GoesDown = 1,
  RefusesWhatExists = 2,
  Replaces = 4,
}

export function makeTemporary(e: Errand): int {
  const random = new Uint8Array(6);
  let result = EEXIST;
  for (let i = 0; i < 238328 && result === EEXIST; i++) {
    sys.random(random, 1);
    e.text = e.path;
    for (const n of random) e.text += LETTERS[n % 62];
    result = Disk.atPath(e.text, p => calls.makeDirectory(HERE, p, 0o700));
  }
  return result;
}

function failed(e: Errand, result: int, call: string, path: string, other: string = ""): int {
  if (result >= 0) return result;
  e.call = call;
  e.path = path;
  e.other = other;
  return result;
}

/** `e.text` is the working directory. */
function copyLink(e: Errand, from: string, to: string): int {
  const target = Disk.readLink(from);
  if (typeof target === "number") return failed(e, target, "readlink", from);
  const parts = [e.text, dirname(false, from), target];
  const whole = target.startsWith("/") ? target : resolve(false, 3, i => parts[i]) + (target.endsWith("/") ? "/" : "");
  return failed(e, Disk.atPath(whole, a => Disk.atPath(to, b => calls.symlink(a, HERE, b))), "symlink", to);
}

function copyFile(e: Errand, from: string, to: string): int {
  const opened = Disk.open(from, 0o400000, 0);
  if (typeof opened === "number") return opened === -40 ? copyLink(e, from, to) : failed(e, opened, "open", from);
  using file = opened;
  const isExclusive = (e.how & Copying.RefusesWhatExists) !== 0 || (e.how & Copying.Replaces) === 0;
  let result = Disk.copyFrom(file, to, isExclusive, false);
  if (result === -2) {
    const above = to.slice(0, Math.max(to.lastIndexOf("/"), 0));
    const made = Disk.makeAll(above, 0o777);
    if (made < 0) return failed(e, made, "mkdir", above);
    result = Disk.copyFrom(file, to, isExclusive, false);
  }
  return result === -95 ? failed(e, result, "copyfile", "") : failed(e, result, "open", to);
}

function copyUnlessThere(e: Errand, from: string, to: string): int {
  const result = copyFile(e, from, to);
  return result === EEXIST && (e.how & Copying.RefusesWhatExists) === 0 ? 0 : result;
}

function below(path: string, name: string): string {
  return path.endsWith("/") ? path + name : path + "/" + name;
}

function copyDirectory(e: Errand, from: string, to: string, pending: string[]): int {
  const opened = Disk.open(from, 0o600000, 0);
  if (typeof opened === "number") return failed(e, opened, "open", from);
  using directory = opened;
  const made = Disk.makeAll(to, 0o777);
  if (made < 0) return failed(e, made, "mkdir", to);
  let result = 0;
  const listed = Disk.eachEntry(directory, (bytes, kind) => {
    const name = Disk.textOf(bytes);
    if (kind === Disk.Kind.Directory) pending.push(below(from, name), below(to, name));
    else if (result >= 0) result = copyUnlessThere(e, below(from, name), below(to, name));
  });
  return result < 0 ? result : failed(e, listed, "getdents64", from);
}

export function copyTree(e: Errand): int {
  const { path, other } = e;
  const mode = Disk.modeAt(path, false);
  if (mode < 0) return failed(e, mode, "lstat", path);
  if (!Disk.isDirectory(mode)) return copyUnlessThere(e, path, other);
  if ((e.how & Copying.GoesDown) === 0) return failed(e, -21, "copyfile", path);
  const pending = [path, other];
  let result = 0;
  while (result >= 0 && pending.length >= 2) {
    const to = pending.pop()!;
    result = copyDirectory(e, pending.pop()!, to, pending);
  }
  return result;
}
