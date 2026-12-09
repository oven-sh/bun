"use on demand";
import { concat } from "../../rust/buf.ts";
import { holdsFor, isSomeAnd } from "../../rust/core.ts";
import { makeOnce } from "../../rust/threads.ts";
import { only, pinned } from "../../rust/vec.ts";
import { catchUp, letters } from "dough";
import { ANDROID_ROOT } from "../bun-core/env-var.ts";
import { cFieldBytes, cachedUname, containsCaseInsensitiveAscii } from "../bun-core/index.ts";
import { fdCwd, zStrFromSliceWithNul } from "../bun-core/util.ts";
import { ThrownI32 } from "../common/records.ts";
import { faccessat } from "../model/sys/linux-syscall.ts";

/** Android's seccomp answers `openat2`/`fchmodat2` with SIGSYS; Termux runs the linux build. */
export function isAndroidKernel(): boolean {
  makeOnce(CACHED, 0, () => {
    const release = cFieldBytes(cachedUname().release);
    const holds =
      containsCaseInsensitiveAscii(release, letters("android")) ||
      isSomeAnd(ANDROID_ROOT.getNotEmpty(), notEmpty =>
        holdsFor(
          pinned(concat(notEmpty, letters("/bin/linker64\u0000"))),
          linker => !(faccessat(fdCwd(), zStrFromSliceWithNul(linker.bytes()), 0) instanceof ThrownI32),
        ),
      );
    return holds;
  });
  catchUp();
  return CACHED[0]!;
}

const CACHED: Lasting<(boolean | null)[]> = only<boolean | null>(null);
