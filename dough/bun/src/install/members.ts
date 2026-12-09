"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import type { MutableString } from "../bun-core/string/mutable-string.ts";
import type { Fd } from "../bun-core/util.ts";
import type { PoolGuard } from "../collections/pool.ts";
import { dropCacheStaging, dropOwnedIterator } from "../common/members.ts";
import type { NamesIterator } from "./bin.ts";
import { type Finalize, FinalizeKind } from "./git-runner.ts";
import type { StagingLock } from "./package-install.ts";
import type { TreeDir } from "./package-installer.ts";
import type { RemoveOnDrop } from "../sys/index.ts";

export function dropFinalize(finalize: Finalize): void {
  switch (finalize.kind) {
    case FinalizeKind.PublishRepo:
      dropCacheStaging(finalize.first);
      break;
    case FinalizeKind.PublishCheckout:
      dropCacheStaging(finalize.first);
      break;
    case FinalizeKind.Failed: {
      const staging = finalize.staging;
      if (staging !== null) dropCacheStaging(staging);
      break;
    }
  }
}

export function dropNamesIterator(namesIterator: Pinned<NamesIterator>): void {
  const dirIterator = namesIterator.dirIterator;
  if (dirIterator !== null) dropOwnedIterator(dirIterator);
  namesIterator.buf.drop();
}

export function dropPoolGuardMutableString(poolGuard: Pinned<PoolGuard<Pinned<MutableString>>>): void {
  poolGuard.node.drop();
}

export function dropStagedEntry(removeOnDrop: Pinned<RemoveOnDrop<Bytes, Fd>>): void {
  removeOnDrop.drop_4();
}

export function dropStagingLock(stagingLock: StagingLock): void {
  const x = stagingLock._nodeModules;
  if (x !== null) x.drop();
}

export function dropTreeDir(treeDir: Pinned<TreeDir>): void {
  treeDir.dir.drop();
}
