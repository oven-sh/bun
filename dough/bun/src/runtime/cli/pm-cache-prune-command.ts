"use on demand";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { maxI64, saturatingSubI64, usizeOf } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { i64, letters, u64, wrapU64 } from "dough";
import { escapeControlCharsFmt_BStr, size, sizeFormatterOptionsDefault } from "../../bun-core/fmt.ts";
import { Destination, errSys, printTintedTo, printTo } from "../../bun-core/output.ts";
import { FileKind, S_PER_DAY, kindFromMode, timestamp, zBoxAsBytes, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { CacheEntryKind, cacheEntryKindFromName } from "../../install/package-manager/package-manager-directories.ts";
import { flush } from "../../model/core/output.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { Dir, rmdirat } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { fstatat, iterateDir, lstatat, unlinkat } from "../../sys/index.ts";
import { PosixStat, statAtime, statMtime } from "../../sys/posix-stat.ts";
import { asUtf8 } from "../../../rust/highway.ts";

export const DEFAULT_MAX_AGE_DAYS: u32 = 30;

function plural(n: usize): string {
  "use inline";
  if (n === 1) return "";
  return "s";
}

class Entry implements Value {
  constructor(
    readonly name: Bytes,
    readonly kind: FileKind,
  ) {}
}

function readEntries(dir: Pinned<Dir>, path: Bytes): Pinned<Vec<Entry>> | null {
  const iter = pinned(iterateDir(dir.fd));
  const entries = pinned(new Vec<Entry>());
  for (;;) {
    const result = caught(() => iter.next(), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError) && result !== null) {
      const entry = result;
      const name = zBoxFromBytes(entry.name);
      // DT_UNKNOWN: NFS, FUSE and bind mounts do not fill d_type.
      let kind: FileKind;
      if (entry.kind === FileKind.Unknown) {
        const result = caught((): Pinned<Stat> => lstatat(dir.fd, zBoxAsZstr(name)), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          const st = pinned(result.copy());
          kind = kindFromMode(st.stMode);
        } else {
          kind = FileKind.Unknown;
        }
      } else {
        kind = entry.kind;
      }
      entries.push(new Entry(name, kind));
    } else {
      if (!(result instanceof ThrownSysErrorError) && result === null) return entries;
      if (!(result instanceof ThrownSysErrorError)) unreachable();
      const err = result.error;
      errSys(err, "Could not read {s}", [asUtf8(path)]);
      return null;
    }
  }
}

/** Sum of the file sizes under `dir`. Symlinks are not followed. */
function treeSize(dir: Pinned<Dir>, path: Bytes): u64 {
  const entries = readEntries(dir, path);
  if (entries === null) return 0n;
  let total: u64 = 0n;
  for (const entry of entries.all()) {
    const kind = entry.kind;
    if (kind === FileKind.Directory) {
      const result = caught(() => dir.openAt(zBoxAsBytes(entry.name)), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        using sub = result;
        const more = treeSize(sub, path);
        total = wrapU64(total + more);
      }
    } else if (kind === FileKind.File) {
      const result = caught((): Pinned<Stat> => lstatat(dir.fd, zBoxAsZstr(entry.name)), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        const st = pinned(result.copy());
        total = wrapU64(total + PosixStat.init(st).size);
      }
    }
  }
  return total;
}

class Prune implements Value {
  constructor(
    readonly root: Inline<Pinned<Buf>>,
    readonly cutoffSec: i64,
    readonly dryRun: boolean,
    public checked: usize,
    public removed: usize,
    public failed: usize,
    public bytes: u64,
  ) {}

  /** `prefix` is `dir` relative to the cache root, which is either empty or `@scope/`. */
  pruneDir(this: Pinned<Prune>, dir: Pinned<Dir>, prefix: Bytes, inScope: boolean): void {
    const readPath = prefix.length === 0 ? this.root.bytes() : prefix;
    const entries = readEntries(dir, readPath);
    if (entries === null) {
      this.failed++;
      return;
    }
    for (const entry of entries.all()) {
      const name = zBoxAsBytes(entry.name);
      switch (cacheEntryKindFromName(name, entry.kind, inScope)) {
        case CacheEntryKind.Package:
          this.prunePackage(dir, entry, prefix);
          break;
        case CacheEntryKind.Scope: {
          const subPrefix = pinned(concat(prefix, name, letters("/")));
          const sub = caught(() => dir.openAt(name), ThrownSysErrorError);
          if (sub instanceof ThrownSysErrorError) {
            const err = sub.error;
            errSys(err, "Could not open {s}", [asUtf8(subPrefix.bytes())]);
            this.failed++;
            continue;
          }
          let subLives = true;
          try {
            this.pruneDir(sub, subPrefix.bytes(), true);
            subLives = false;
            sub.drop();
            if (!this.dryRun) this.removeIfEmpty(dir, entry, subPrefix.bytes());
          } finally {
            if (subLives) sub.drop();
          }
          break;
        }
        default:
          break;
      }
    }
    if (this.dryRun) return;
    for (const entry of entries.all()) {
      const name = zBoxAsBytes(entry.name);
      if (cacheEntryKindFromName(name, entry.kind, inScope) !== CacheEntryKind.Index) continue;
      const display = pinned(concat(prefix, name));
      const result = caught(() => dir.openAt(name), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        using index = result;
        this.removeDanglingLinks(index, display.bytes());
      } else {
        const err = result.error;
        errSys(err, "Could not open {s}", [asUtf8(display.bytes())]);
        this.failed++;
        continue;
      }
      this.removeIfEmpty(dir, entry, display.bytes());
    }
  }

  removeIfEmpty(this: Pinned<Prune>, dir: Pinned<Dir>, entry: Entry, display: Bytes): void {
    const result = failureOf(() => rmdirat(dir.fd, zBoxAsZstr(entry.name)), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) return;
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      const errno = err.getErrno();
      if (errno === SystemErrno.ENOTEMPTY || errno === SystemErrno.EEXIST || errno === SystemErrno.ENOENT) return;
    }
    if (!(result instanceof ThrownSysErrorError)) unreachable();
    const err = result.error;
    errSys(err, "Could not delete {s}", [asUtf8(display)]);
    this.failed++;
  }

  removeDanglingLinks(this: Pinned<Prune>, index: Pinned<Dir>, prefix: Bytes): void {
    const entries = readEntries(index, prefix);
    if (entries === null) {
      this.failed++;
      return;
    }
    for (const entry of entries.all()) {
      if (entry.kind !== FileKind.SymLink) continue;
      const result = caught(() => fstatat(index.fd, zBoxAsZstr(entry.name)), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError) || result.error.getErrno() !== SystemErrno.ENOENT) continue;
      let result2: true | ThrownSysErrorError;
      try {
        try {
          unlinkat(index.fd, zBoxAsZstr(entry.name));
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          rmdirat(index.fd, zBoxAsZstr(entry.name));
        }
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result2 = e;
      }
      if (result2 instanceof ThrownSysErrorError) {
        const err = result2.error;
        const display = pinned(concat(prefix, letters("/"), zBoxAsBytes(entry.name)));
        errSys(err, "Could not delete {s}", [asUtf8(display.bytes())]);
        this.failed++;
      }
    }
  }

  prunePackage(this: Pinned<Prune>, dir: Pinned<Dir>, entry: Entry, prefix: Bytes): void {
    const name = zBoxAsBytes(entry.name);
    const result = caught((): Pinned<Stat> => lstatat(dir.fd, zBoxAsZstr(entry.name)), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (err.getErrno() !== SystemErrno.ENOENT) {
        errSys(err, "Could not stat {s}", [asUtf8(name)]);
        this.failed++;
      }
      return;
    }
    const st = result;
    this.checked++;
    const lastUsed = maxI64(statMtime(st).sec, statAtime(st).sec);
    if (lastUsed > this.cutoffSec) return;
    const display = pinned(concat(prefix, name));
    if (this.dryRun) {
      const p = display.bytes();
      printTintedTo(Destination.Stdout, c => `${c.r}${c.red}-${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n`);
    } else {
      // The size isn't printed, because reading the directory would refresh the atime that
      // made it a candidate.
      const result = caught(() => dir.openAt(name), ThrownSysErrorError);
      let size: u64;
      if (!(result instanceof ThrownSysErrorError)) {
        using sub = result;
        size = treeSize(sub, display.bytes());
      } else {
        size = 0n;
      }
      const result2 = failureOf(() => dir.deleteTree(name), ThrownSysErrorError);
      if (result2 instanceof ThrownSysErrorError) {
        const err = result2.error;
        errSys(err, "Could not delete {s}", [asUtf8(display.bytes())]);
        this.failed++;
        return;
      }
      this.bytes = wrapU64(this.bytes + size);
    }
    this.removed++;
  }
}

/** Returns whether anything failed. */
export function pmCachePruneCommandExec(cachePath: Bytes, maxAgeDays: u32, dryRun: boolean): boolean {
  "use tool";
  const dir = caught((): Pinned<Dir> => Dir.open(cachePath), ThrownSysErrorError);
  if (dir instanceof ThrownSysErrorError) {
    if (dir instanceof ThrownSysErrorError) {
      const err = dir.error;
      if (err.getErrno() === SystemErrno.ENOENT) {
        printTintedTo(Destination.Stdout, c => `${c.r}${c.green}Done${c.r}! No cache directory ${c.d}(nothing to prune)${c.r}\n`);
        return false;
      }
    }
    if (!(dir instanceof ThrownSysErrorError)) unreachable();
    const err = dir.error;
    errSys(err, "Could not open {s}", [asUtf8(cachePath)]);
    return true;
  }
  using cacheDir2: Pinned<Dir> = dir;
  const now: i64 = timestamp();
  const maxAgeSec: i64 = i64(maxAgeDays) * i64(S_PER_DAY);
  const prune = pinned(
    new Prune(
      /* root */ Buf.of(cachePath),
      /* cutoffSec */ saturatingSubI64(now, maxAgeSec),
      dryRun,
      /* checked */ 0,
      /* removed */ 0,
      /* failed */ 0,
      /* bytes */ 0n,
    ),
  );
  prune.pruneDir(dir, NOTHING, false);
  flush();
  const { checked, removed: n } = prune;
  if (n === 0 && prune.failed === 0) {
    const p = plural(checked);
    const p2 = plural(maxAgeDays);
    printTintedTo(
      Destination.Stdout,
      c =>
        `${c.r}${c.green}Done${c.r}! Checked ${c.green}${checked} package${p}${c.r}, none older than ${maxAgeDays} day${p2} ${c.d}(nothing to prune)${c.r}\n`,
    );
  } else if (dryRun) {
    const p = plural(n);
    const p2 = plural(maxAgeDays);
    printTintedTo(
      Destination.Stdout,
      c => `${c.r}${c.b}${n}${c.r} package${p} older than ${maxAgeDays} day${p2} can be removed ${c.d}(checked ${checked})${c.r}\n`,
    );
    printTintedTo(Destination.Stdout, c => `${c.d}Run without --dry-run to remove them.${c.r}\n`);
  } else {
    const p = plural(n);
    const p2 = plural(maxAgeDays);
    const p3 = size(usizeOf(prune.bytes), sizeFormatterOptionsDefault());
    printTintedTo(
      Destination.Stdout,
      c => `${c.r}Removed ${c.b}${n}${c.r} package${p} older than ${maxAgeDays} day${p2} ${c.d}(${displayed(p3)})${c.r}`,
    );
    if (prune.failed > 0) {
      const p = prune.failed as usize;
      printTintedTo(Destination.Stdout, c => `, ${c.red}${p} failed${c.r}`);
    }
    printTo(Destination.Stdout, `\n`);
  }
  flush();
  return prune.failed > 0;
}
