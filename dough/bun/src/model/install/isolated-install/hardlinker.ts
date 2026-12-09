"use on demand";
import { linkTree } from "../../../../rust/linking.ts";
import { fdCwd, zStrLen } from "../../../bun-core/util.ts";
import type { Hardlinker } from "../../../install/isolated-install/hardlinker.ts";
import { verboseInstall } from "../../../install/package-manager.ts";
import { Dir, fdMakePath } from "../../../sys/dir.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { setFileOffset } from "../../../sys/index.ts";
import { rootFd } from "../../../sys/walker-skippable.ts";

export function link(it: Pinned<Hardlinker>): void {
  const from = rootFd(it.walker._root);
  if (it.walker.skipAll.length === 0 && !verboseInstall()) {
    let to2: Pinned<Dir> | ThrownSysErrorError;
    try {
      fdMakePath(fdCwd(), it.dest.asSlice());
      to2 = Dir.open(it.dest.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      to2 = e;
    }
    const to = to2;
    if (!(to2 instanceof ThrownSysErrorError)) {
      const f = (to: Pinned<Dir>): boolean => {
        try {
          return linkTree(from, to.fd, Math.max(4094 - zStrLen(it.dest.asSlice()), 0));
        } finally {
          to.drop();
        }
      };
      if (f(to2)) return;
    }
    setFileOffset(from, 0n);
  }
  it.link();
}
