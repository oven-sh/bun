// What plain/fs-watch.ts stands on. What is negative is an error.
import { Descriptor, load32, Path, sys } from "dough";
import { Buffer } from "./bytes.ts";

const room = new Uint8Array(65536);

export function open(): number {
  const made = sys.newWatcher(0o2004000);
  return typeof made === "number" ? made : made.toNumber();
}

export function add(fd: i32, path: string, events: number): number {
  const at = Path.of(path);
  return at === null ? -36 : Descriptor.lend(fd, it => sys.watch(it, at, events >>> 0));
}

/** Of each the watch, the events and the name */
export function read(fd: i32): Gc<unknown[]> {
  const count = Descriptor.lend(fd, it => sys.read(it, room)), all: Gc<unknown[]> = [];
  for (let at = 0; at + 16 <= count; at += 16 + load32(room, at + 12)) {
    const name = room.subarray(at + 16, at + 16 + load32(room, at + 12)), end = name.indexOf(0);
    all.push(load32(room, at) | 0, load32(room, at + 4), Buffer.$of(name.slice(0, end < 0 ? name.length : end)));
  }
  return all;
}
