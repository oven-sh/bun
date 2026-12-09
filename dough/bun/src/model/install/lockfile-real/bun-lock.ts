"use on demand";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Expr } from "../../../ast/expr.ts";
import type { Log, Source } from "../../../ast/index.ts";
import type { Lockfile } from "../../../install/lockfile.ts";
import {
  ThrownLockParseError,
  objectRows,
  parseIntoBinaryLockfile as bunLockParseIntoBinaryLockfile,
} from "../../../install/lockfile/bun.lock.ts";
import type { PackageManager } from "../../../install/package-manager/process-dependency-list.ts";
import { LocalKey } from "../../std/thread/local.ts";

const AT_FIRST: usize = 0;

let ROWS_HERE: PerThread<Pinned<LocalKey<usize>> | null> = null;
export function ROWS(): Pinned<LocalKey<usize>> {
  return (ROWS_HERE ??= pinned(new LocalKey<usize>(AT_FIRST)));
}

export function parseIntoBinaryLockfile(
  it: Lockfile,
  root: Expr,
  source: Pinned<Source>,
  log: Log,
  manager: PackageManager | null,
): true | ThrownLockParseError {
  const rows = ROWS();
  const expr = root.get(letters("packages"));
  rows.value = expr !== null ? objectRows(expr).length : 0;
  return bunLockParseIntoBinaryLockfile(it, root, source, log, manager);
}
