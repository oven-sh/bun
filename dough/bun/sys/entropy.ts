"use dough";
import { isWithThreads, Path, sys } from "dough";
import type { Descriptor } from "dough";

/** It stays open: there may be no descriptor left the next time. */
class Device {
  constructor(readonly fd: Descriptor) {}
}

let device: PerThread<Device | null> = null;

function readDevice(into: Uint8Array): int {
  if (device !== null) return sys.read(device.fd, into);
  const opened = sys.open(-100, Path.of("/dev/urandom")!, 0, 0);
  if (typeof opened === "number") return opened;
  const count = sys.read(opened, into);
  if (isWithThreads()) opened[Symbol.dispose]();
  else device = new Device(opened);
  return count;
}

/** Not for keys. Whether the system has filled it */
export function fillBySystem(bytes: Uint8Array): boolean {
  for (let at = 0; at < bytes.length; ) {
    const asked = sys.random(bytes.subarray(at), 1), count = asked > 0 || asked === -4 ? asked : readDevice(bytes.subarray(at));
    if (count <= 0 && count !== -4) return false;
    at += Math.max(count, 0);
  }
  return true;
}
