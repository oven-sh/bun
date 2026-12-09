"use on demand";
import { type Bytes, NOTHING, bytesOf, isAsciiLetter, isText } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { MAX_OS_PATH } from "./index.ts";
import { SEP, trimLeft } from "../bun-alloc/index.ts";
import { contains, indexOfAny, indexOfScalar, isNonEmptyField, splitAny } from "../bun-core/string/immutable.ts";
import { zStrLen } from "../bun-core/util.ts";
import { SystemErrno, ThrownSystemErrno } from "../errno/linux-errno.ts";
import { climbsOut, isSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { Entry } from "../tar/reader.ts";

const MAX_DEPTH: usize = 0x400;
const ANY_SEPARATOR: Bytes = bytesOf("/\\");
const SEPARATORS: Bytes = letters("/");

/** The path in the package where node-tar would extract `entry`. Empty for an entry that it skips. */
export function normalizeNpmEntryPath(entry: Pinned<Entry>): Pinned<GenericPath<Pinned<HeapBackend>>> {
  const path = pinned(GenericPath.new());
  const iterator = splitAny(strip(entry.getPath()) ?? NOTHING, SEPARATORS);
  for (let name = iterator.next(); name !== null; name = iterator.next()) {
    if (!isNonEmptyField(name)) continue;
    if (!isText(name, ".")) path.push(name);
  }
  return path;
}

/** `normalizeNpmEntryPath` as the name of the file to create. `null` for a name that is too long. */
export function npmEntryDestination(entry: Pinned<Entry>): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const path = normalizeNpmEntryPath(entry);
  if (zStrLen(path.asSlice()) >= MAX_OS_PATH) {
    // node-tar leaves the directories that fit behind, in the way of later files.
    if (indexOfScalar(path.asSlice().subarray(0, MAX_OS_PATH), SEP) !== null) throw new ThrownSystemErrno(SystemErrno.ENAMETOOLONG);
    return null;
  }
  // https://github.com/isaacs/node-tar/blob/0510c9ea6d000c40446d56674a7efeec8e72f052/lib/winchars.js
  // `strip` has tested the name before it was decoded.
  if (climbsOut(path.asSlice())) path.clear();
  return path;
}

function strip(path: Bytes): Bytes | null {
  // The empty name before a leading `/` counts as the folder of the package.
  const index = indexOfAny(path, SEPARATORS);
  if (index === null) return null;
  let path2 = path.subarray(index + 1);
  if (path2.length >= MAX_DEPTH) {
    const iterator = splitAny(path2, SEPARATORS);
    let count = 0;
    while (iterator.next() !== null) count++;
    if (count > MAX_DEPTH) return null;
  }
  for (;;) {
    const root = rootLen(path2);
    if (root < 1) break;
    path2 = path2.subarray(root);
  }
  let climbs = contains(path2, letters(".."));
  if (climbs) {
    const iterator = splitAny(path2, ANY_SEPARATOR);
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isText(next, "..")) {
        found = true;
        break;
      }
    }
    climbs = found;
  }
  return !climbs ? path2 : null;
}

/** What is a root on Windows is one on every platform. */
function rootLen(path: Bytes): usize {
  if (path.length >= 4 && path[2] === ch("?")) {
    const a = path[0];
    const b = path[1];
    const c = path[3];
    const all: Lasting<u8[]> = [a, b, c];
    if (all.every(x => isSep(x))) return shareLen(path);
  }
  if (path.length >= 1) {
    const a = path[0];
    if (isSep(a)) return 1;
  }
  if (path.length >= 2 && path[0] === ch("\\") && (path[1] === ch("/") || path[1] === ch("\\"))) return shareLen(path);
  if (path.length >= 1 && path[0] === ch("\\")) return 1;
  if (path.length >= 3 && path[1] === ch(":") && (path[2] === ch("/") || path[2] === ch("\\"))) {
    const letter = path[0];
    if (isAsciiLetter(letter)) return 3;
  }
  if (path.length >= 2 && path[1] === ch(":")) {
    const letter = path[0];
    if (isAsciiLetter(letter)) return 2;
  }
  return 0;
}

/** `\\server\share\`, or else the first separator. */
function shareLen(path: Bytes): usize {
  const server = path.subarray(2);
  const serverLen = indexOfAny(server, ANY_SEPARATOR);
  if (!(serverLen !== null && serverLen >= 1)) return 1;
  const share = trimLeft(server.subarray(serverLen), ANY_SEPARATOR);
  if (share.length === 0) return 1;
  const index = indexOfAny(share, ANY_SEPARATOR);
  const shareLen2 = index !== null ? index + 1 : share.length;
  return path.length - share.length + shareLen2;
}

// From src/archive/npm_path.rs:
// Where node-tar extracts the files of a package.
// https://github.com/isaacs/node-tar/blob/v7.5.19/src/unpack.ts
