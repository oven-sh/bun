"use dough";
// The usual calls of node:fs, in front of what sees to all of them
import { EMPTY, heldAsInt32, withUtf8 } from "dough";
import * as sys from "../../bun/sys/calls.ts";
import { LOST } from "../../bun/sys/echo.ts";
import { Watched } from "../../bun/net/poller.ts";
import * as Disk from "../../bun/sys/disk.ts";
import * as E from "../index.ts";
import { Args, Uint8Elements } from "../index.ts";
import type { JS } from "../index.ts";
import { encodingIn } from "./buffers.ts";
import { fail, failWith, flagsOf, modeOf } from "./fs/request.ts";
import { facts, stats } from "./fs/stats.ts";
import { option } from "./net/shared.ts";
import { Encoding } from "./text.ts";
import { booleanOption } from "./validators.ts";

const HERE = -100;

function done(result: int, call: string, path: string): undefined {
  return result < 0 ? fail(result, call, path) : undefined;
}

export function isPath(v: JS): v is string {
  return typeof v === "string" && v.length < 1365 && !v.includes("\0");
}

export function isNumber(v: JS): v is i32 {
  return heldAsInt32(v) && v >= 0;
}

function writeBytes(path: string, bytes: Uint8Array, flags: u32): undefined {
  const opened = Disk.openToReplace(path, flags, 0o666);
  if (typeof opened === "number") fail(opened, "open", path);
  using fd = opened;
  return done(Disk.replaceWith(fd, bytes, flags), "write", "");
}

export function writeFile(args: Args, flags: u32): JS | Empty {
  const path = args.at(0);
  const data = args.at(1);
  if (!isPath(path) || encodingIn(args.at(2)) !== Encoding.Utf8) return EMPTY;
  if (data instanceof Uint8Elements) return writeBytes(path, data.bytes(), flags);
  if (typeof data !== "string" || data.length > 1 << 24) return EMPTY;
  return withUtf8(data, bytes => writeBytes(path, bytes, flags));
}

export function stat(args: Args, call: string, flags: u32): JS | Empty {
  const path = args.at(0);
  const options = args.at(1);
  if (!isPath(path) || (options !== undefined && !E.isOrdinary(options))) return EMPTY;
  const insists = options === undefined || booleanOption(options, "throwIfNoEntry", true);
  const isBig = options !== undefined && booleanOption(options, "bigint", false);
  const result = Disk.describePath(path, flags, facts);
  return result === 0 ? stats(isBig) : result === -2 && !insists ? undefined : fail(result, call, path);
}

export function fstat(args: Args): JS | Empty {
  const fd = args.at(0);
  if (!isNumber(fd) || args.at(1) !== undefined) return EMPTY;
  const result = Disk.describeNumber(fd, facts);
  return result === 0 ? stats(false) : fail(result, "fstat", "");
}

export function transfer(args: Args, writes: boolean): JS | Empty {
  const fd = args.at(0);
  const buffer = args.at(1);
  const offset = args.at(2);
  const length = args.at(3);
  const at = args.at(4);
  if (!isNumber(fd) || !(buffer instanceof Uint8Elements) || !isNumber(offset) || !isNumber(length)) return EMPTY;
  if (buffer.block.isImmutable || length === 0 || offset + length > buffer.length || !(at == null || isNumber(at))) return EMPTY;
  const part = buffer.bytes().subarray(offset, offset + length);
  const n = writes
    ? at == null ? sys.writeNumber(fd, part) : sys.writeNumberAt(fd, part, at)
    : at == null ? sys.readNow(fd, part) : sys.readNumberAt(fd, part, at);
  if (n === LOST) E.leaveIfIdle(false);
  return n >= 0 ? n : writes ? EMPTY : failWith(fd, n, "read");
}

export function write(args: Args): JS | Empty {
  const fd = args.at(0);
  const data = args.at(1);
  const at = args.at(2);
  if (typeof data !== "string") return transfer(args, true);
  if (!isNumber(fd) || data.length > 1 << 24 || encodingIn(args.at(3)) !== Encoding.Utf8 || !(at == null || isNumber(at))) return EMPTY;
  const n = withUtf8(data, bytes => (at == null ? sys.writeNumber(fd, bytes) : sys.writeNumberAt(fd, bytes, at)));
  return n < 0 ? EMPTY : n;
}

export function open(args: Args): JS | Empty {
  const path = args.at(0);
  if (!isPath(path)) return EMPTY;
  const fd = Disk.open(path, flagsOf(args.at(1), 0), modeOf(args.at(2), 0o666));
  return typeof fd === "number" ? fail(fd, "open", path) : fd.release();
}

export function close(args: Args): JS | Empty {
  const fd = args.at(0);
  return !isNumber(fd) ? EMPTY : Disk.close(fd) < 0 && !Watched.closeNumber(fd) ? failWith(fd, -9, "close") : undefined;
}

export function exists(args: Args): JS | Empty {
  const path = args.at(0);
  return isPath(path) ? Disk.atPath(path, p => sys.access(HERE, p, 0)) >= 0 : EMPTY;
}

export function removeTree(args: Args): JS | Empty {
  const path = args.at(0);
  const options = args.at(1);
  if (!isPath(path) || !E.isOrdinary(options) || options.shape.count !== 2) return EMPTY;
  if (option(options, "recursive") !== true || option(options, "force") !== true) return EMPTY;
  const result = Disk.removeAll(path);
  return result >= 0 || result === -2 ? undefined : EMPTY;
}
