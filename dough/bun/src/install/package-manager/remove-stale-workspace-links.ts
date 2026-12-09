"use on demand";
"use among threads";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { caught, failureOf } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { isLink, removeLink } from "../isolated-install/installer.ts";
import type { Lockfile } from "../lockfile.ts";
import { multiArrayListItemsName, multiArrayListItemsNameHash, multiArrayListItemsResolution } from "../lockfile/package.ts";
import { aliasIsSafeInstallTarget } from "../package-installer.ts";
import { TAG_Workspace } from "../resolution.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { type SemverStringString, stringSlice } from "../../semver/index.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { readlink } from "../../sys/index.ts";

/**
 * The linkers only visit the names in the new lockfile, so the link of a workspace that's no
 * longer in it is removed here.
 */
export function removeStaleWorkspaceLinks(previous: Lockfile, current: Lockfile): void {
  const previousPackages = previous.packages;
  const resolutions = multiArrayListItemsResolution(previousPackages);
  const nameHashes = multiArrayListItemsNameHash(previousPackages);
  const all = multiArrayListItemsName(previousPackages);
  for (let pkgId = 0; pkgId < all.length; pkgId++) {
    const name = all[pkgId];
    const name2 = stringSlice(name, previous.buffers.stringBytes.bytes());
    if (
      resolutions[pkgId].tag !== TAG_Workspace ||
      current.workspacePaths.containsKeyU64(nameHashes[pkgId]) ||
      !aliasIsSafeInstallTarget(name2)
    )
      continue;
    removeLinkIn(NOTHING, name2);
    for (const workspacePath of current.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>()) {
      const workspacePath2 = stringSlice(workspacePath, current.buffers.stringBytes.bytes());
      if (!current.isMemberPathOutside(workspacePath2)) removeLinkIn(workspacePath2, name2);
    }
  }
}

/** `readlink` only succeeds for a symlink or a junction, so a real directory or file is left alone. */
function removeLinkIn(packageDir: Bytes, name: Bytes): void {
  const path = pinned(GenericPath.fromTopLevelDir());
  path.push(packageDir);
  path.push(letters("node_modules"));
  // Nothing is removed from a `node_modules` that is a symlink. See `LinkedNodeModules`.
  if (isLink(path.asSlice()) === true) return;
  path.push(name);
  const linkTarget = pinned(pathBufferPoolGet());
  try {
    if (!(caught(() => readlink(path.asSlice(), linkTarget.buf), ThrownSysErrorError) instanceof ThrownSysErrorError)) {
      failureOf(() => removeLink(path.asSlice()), ThrownSysErrorError);
      return;
    }
    return;
  } finally {
    linkTarget.drop();
  }
}
