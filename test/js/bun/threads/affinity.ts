import { dlopen } from "bun:ffi";
import { isLinux, isWindows, libcPathForDlopen } from "harness";
import { availableParallelism } from "node:os";

// A child inherits it. macOS cannot bind a thread to a core.
const affinity = (() => {
  if (isLinux) {
    const signature = { args: ["i32", "usize", "ptr"], returns: "i32" } as const;
    const libc = dlopen(libcPathForDlopen(), { sched_getaffinity: signature, sched_setaffinity: signature });
    return {
      get: (mask: Buffer) => libc.symbols.sched_getaffinity(0, mask.length, mask) === 0,
      set: (mask: Buffer) => libc.symbols.sched_setaffinity(0, mask.length, mask) === 0,
    };
  }
  if (isWindows) {
    const currentProcess = -1;
    const kernel = dlopen("kernel32.dll", {
      GetProcessAffinityMask: { args: ["i64", "ptr", "ptr"], returns: "i32" },
      SetProcessAffinityMask: { args: ["i64", "u64"], returns: "i32" },
    });
    return {
      get: (mask: Buffer) => kernel.symbols.GetProcessAffinityMask(currentProcess, mask, Buffer.alloc(8)) !== 0,
      set: (mask: Buffer) => kernel.symbols.SetProcessAffinityMask(currentProcess, mask.readBigUInt64LE()) !== 0,
    };
  }
})();

export const hasAffinity = affinity !== undefined;

export function allowedCores() {
  if (!affinity) return [...Array(availableParallelism()).keys()];
  const mask = Buffer.alloc(128);
  if (!affinity.get(mask)) throw new Error("cannot read the affinity");
  return [...Array(mask.length * 8).keys()].filter(core => mask[core >> 3] & (1 << (core & 7)));
}

export function allowCores(cores: number[]) {
  const mask = Buffer.alloc(128);
  for (const core of cores) mask[core >> 3] |= 1 << (core & 7);
  if (!affinity!.set(mask)) throw new Error(`cannot set the affinity to ${cores}`);
}
