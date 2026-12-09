"use on demand";
import { isSame } from "../../../rust/bytes.ts";
import { USIZE_MAX, holdsFor } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Bin } from "../../install/bin.ts";
import { isSafeInstallFolderName } from "../../install/dependency.ts";
import { Lockfile } from "../../install/lockfile.ts";
import {
  multiArrayListItemsBin,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsScripts,
} from "../../install/lockfile/package.ts";
import { ROWS } from "./lockfile-real/bun-lock.ts";

export function initEmpty(it: Lockfile): void {
  it.become(Lockfile.initEmptyValue());
  const localkey = ROWS();
  const rows = localkey.value;
  localkey.value = 0;
  if (rows > 64) {
    const more = Math.max(rows + 64 - it.packages.len, 0);
    it.packages.name.reserve(more);
    it.packages.nameHash.reserve(more);
    it.packages.resolution.reserve(more);
    it.packages.dependencies.reserve(more);
    it.packages.resolutions.reserve(more);
    it.packages.meta.reserve(more);
    it.packages.bin.reserve(more);
    it.packages.scripts.reserve(more);
    it.stringPool.ensureTotalCapacity(2 * rows);
    it.buffers.stringBytes.reserve(96 * rows);
    it.buffers.dependencies.reserve(3 * rows);
  }
}

function isTheSameInOrder(l: Lockfile, r: Lockfile, rLoadedPackageCount: usize): boolean {
  const a = l.buffers;
  const b = r.buffers;
  const aText = a.stringBytes.bytes();
  const bText = b.stringBytes.bytes();
  const isSamePackage = (math: usize, math2: usize): boolean =>
    math < l.packages.len &&
    math2 < Math.min(rLoadedPackageCount, r.packages.len) &&
    multiArrayListItemsNameHash(l.packages)[math] === multiArrayListItemsNameHash(r.packages)[math2] &&
    multiArrayListItemsResolution(l.packages)[math].eql(multiArrayListItemsResolution(r.packages)[math2], aText, bText) &&
    Bin.eql(
      multiArrayListItemsBin(l.packages)[math],
      multiArrayListItemsBin(r.packages)[math2],
      aText,
      a.externStrings.all(),
      bText,
      b.externStrings.all(),
    ) &&
    multiArrayListItemsScripts(l.packages)[math].eql(multiArrayListItemsScripts(r.packages)[math2], aText, bText);
  const packageOf2 = (resolutions: Lasting<u32[]>, id: u32): usize => (id < resolutions.length ? resolutions[id] : USIZE_MAX);
  if (!(a.hoistedDependencies.length === b.hoistedDependencies.length && a.trees.length === b.trees.length)) return false;
  const all = a.trees.all();
  const trees = b.trees.all();
  const count = Math.min(all.length, trees.length);
  let found: boolean = true;
  for (let i = 0; i < count; i++) {
    const item = all[i];
    const tree = trees[i];
    const these = item.dependencies.get<u32>(a.hoistedDependencies.all());
    const those = tree.dependencies.get<u32>(b.hoistedDependencies.all());
    let holds: boolean = item.id === tree.id && item.parent === tree.parent;
    if (holds) {
      holds = item.id === 0;
      if (!holds) {
        const name = item.folderName(a.dependencies.all(), aText);
        const folderName = tree.folderName(b.dependencies.all(), bText);
        holds =
          isSame(name, folderName) &&
          isSafeInstallFolderName(name) &&
          !item.isUnlinkedMember(a.trees.all(), a.hoistedDependencies.all(), a.dependencies.all()) &&
          !tree.isUnlinkedMember(b.trees.all(), b.hoistedDependencies.all(), b.dependencies.all());
      }
    }
    const holds2 =
      holds &&
      these.length === those.length &&
      holdsFor(Math.min(these.length, those.length), count =>
        allFrom(0, count, i2 => isSamePackage(packageOf2(a.resolutions.all(), these[i2]), packageOf2(b.resolutions.all(), those[i2]))),
      );
    if (!holds2) {
      found = false;
      break;
    }
  }
  return found;
}

export function eql(l: Lockfile, r: Lockfile, rLoadedPackageCount: usize): boolean {
  "use inline";
  if (isTheSameInOrder(l, r, rLoadedPackageCount)) return true;
  return l.eql(r, rLoadedPackageCount);
}
