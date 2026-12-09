"use on demand";
import { trimAsciiEnd } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { allowManyFiles, systemLimit } from "../../../rust/calls.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { fdCwd } from "../../bun-core/util.ts";
import { File } from "../../sys/file.ts";
import { Rlimit, RlimitResource } from "../../sys/index.ts";

export function gethostname(into: Bytes): void {
  "use inline";
  const name = pinned(File.readFromFd(fdCwd(), letters("/proc/sys/kernel/hostname")));
  const len = Math.min(trimAsciiEnd(name.bytes()).length, into.length - 1);
  into.set(name.room.subarray(0, len));
  into[len] = 0;
}

export function getrlimit(it: RlimitResource): Rlimit {
  return new Rlimit(systemLimit(it, false), systemLimit(it, true));
}

export function setrlimit(it: RlimitResource, given: Rlimit): void {
  "use inline";
  if (it === RlimitResource.NOFILE) allowManyFiles();
}
