// Hard links to all the files below a directory, as long as nothing is out of the ordinary.
import { Descriptor, isWithThreads, load16, Path, staleBytes, sys } from "dough";
import type { Bytes } from "./bytes.ts";
import { beginToForesee, forgetWhatWasSeen, lookAtStore } from "./foreseen.ts";
import { installAhead } from "./threads.ts";

const UNKNOWN = 0, DIRECTORY = 4, FILE = 8, O_DIRECTORY = 0o200000, SLASH = new Uint8Array([47]);

class Rooms {
  readonly name: Path = Path.withRoom(255);
  readonly path: Path = Path.withRoom(4095);
  readonly entries: Bytes[] = [];
}
let rooms: PerThread<Rooms | null> = null;

const isDots = (name: Uint8Array): boolean => name.length <= 2 && name.every(it => it === 46);

/** The first `length` bytes of `it.path` lead from `to` to what stands for `from`. */
function linkBelow(it: Rooms, from: Descriptor, to: Descriptor, length: usize, depth: usize, longest: usize): boolean {
  if (depth === it.entries.length) it.entries.push(staleBytes(8192));
  const all = it.entries[depth];
  for (let end = sys.entries(from, all); end !== 0; end = sys.entries(from, all)) {
    if (end < 0) return false;
    for (let at = 0, size = 0; at + 19 < end; at += size) {
      size = load16(all, at + 16);
      const kind = all[at + 18], rest = all.subarray(at + 19, at + size), name = rest.subarray(0, Math.max(rest.indexOf(0), 0));
      if (kind === UNKNOWN || name.length === 0 || length + name.length > longest) return false;
      if (kind !== FILE && (kind !== DIRECTORY || isDots(name))) continue;
      if (!it.name.put(0, name) || !it.path.put(length, name)) return false;
      if (kind === FILE) {
        if (sys.linkAt(from, it.name, to, it.path, 0) < 0) return false;
        continue;
      }
      const opened = sys.openAt(from, it.name, O_DIRECTORY, 0);
      if (typeof opened === "number") return false;
      using next = opened;
      if (sys.makeDirectoryAt(to, it.path, 0o755) < 0 || !it.path.put(length + name.length, SLASH)) return false;
      if (!linkBelow(it, next, to, length + name.length + 1, depth + 1, longest)) return false;
    }
  }
  return true;
}

export function linkTree(from: i32, to: i32, longest: usize): boolean {
  const it = (rooms ??= new Rooms());
  forgetWhatWasSeen();
  return Descriptor.lend(from, a => Descriptor.lend(to, b => (linkBelow(it, a, b, 0, 0, longest) ? 0 : -1))) === 0;
}

export function foreseeStore(project: Bytes): void {
  if (!isWithThreads()) return;
  beginToForesee(project);
  installAhead(() => lookAtStore());
}
