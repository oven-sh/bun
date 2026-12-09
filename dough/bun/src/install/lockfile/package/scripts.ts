"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, kept } from "../../../../rust/bytes.ts";
import { Ref, caught } from "../../../../rust/core.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { type Aim, ToPlace, ToRef, aim, aimed } from "../../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../../rust/records.ts";
import { madeTimes, pinned } from "../../../../rust/vec.ts";
import { bitOf, copyOver, letters, load64, store64, u64 } from "dough";
import { LOCKFILE_REAL_SCRIPTS_NAMES_AT_HAND, createFromPackageJson } from "../../../ahead.ts";
import type { Expr } from "../../../ast/expr.ts";
import { Log, Source } from "../../../ast/index.ts";
import { SEP_STR } from "../../../bun-alloc/index.ts";
import { PathSep, escapeControlCharsFmt, escapeControlCharsFmt_BStr, forTerminal, redactedFmt } from "../../../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../../../bun-core/output.ts";
import { indexOf } from "../../../bun-core/string/immutable.ts";
import { fdCwd, zBoxAsBytes, zBoxFromBytes } from "../../../bun-core/util.ts";
import { OfU642 } from "../../../common/manuals.ts";
import { SystemErrno } from "../../../errno/linux-errno.ts";
import type { BinConflict } from "../../bin.ts";
import { ErrorKind, ThrownInstallErrorError, errorFromParsersErrorError, errorFromSysErrorError } from "../../error.ts";
import { type Lockfile, SCRIPTS_NAMES, type StringBuilder } from "../../lockfile.ts";
import { type ResolutionType, TAG_Folder, TAG_Git, TAG_Github, TAG_Root, TAG_Symlink, TAG_Workspace, type Tag } from "../../resolution.ts";
import { ThrownParsersErrorError } from "../../../parsers/error.ts";
import { parsedJsonParsePackageJson } from "../../../parsers/json.ts";
import { NODE_MODULES_NEEDLE, withoutTrailingSep } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { type SemverStringString, stringEql, stringIsEmpty, stringSlice } from "../../../semver/index.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";
import { existsZ } from "../../../sys/index.ts";

export function loadScripts(from: Bytes, at: usize): Scripts {
  return new Scripts(
    /* preinstall */ [load64(from, at)],
    /* install */ [load64(from, at + 8)],
    /* postinstall */ [load64(from, at + 16)],
    /* preprepare */ [load64(from, at + 24)],
    /* prepare */ [load64(from, at + 32)],
    /* postprepare */ [load64(from, at + 40)],
    /* filled */ from[at + 48] !== 0,
  );
}

export class Scripts implements Value {
  constructor(
    readonly preinstall: SemverStringString,
    readonly install: SemverStringString,
    readonly postinstall: SemverStringString,
    readonly preprepare: SemverStringString,
    readonly prepare: SemverStringString,
    readonly postprepare: SemverStringString,
    readonly filled: boolean,
  ) {}

  withFilled(value: boolean): Scripts {
    "use inline";
    return new Scripts(
      this.preinstall,
      this.install,
      this.postinstall,
      this.preprepare,
      this.prepare,
      this.postprepare,
      /* filled */ value,
    );
  }

  withPreinstall(value: SemverStringString): Scripts {
    "use inline";
    return new Scripts(
      /* preinstall */ value,
      this.install,
      this.postinstall,
      this.preprepare,
      this.prepare,
      this.postprepare,
      this.filled,
    );
  }

  withInstall(value: SemverStringString): Scripts {
    "use inline";
    return new Scripts(
      this.preinstall,
      /* install */ value,
      this.postinstall,
      this.preprepare,
      this.prepare,
      this.postprepare,
      this.filled,
    );
  }

  withPostinstall(value: SemverStringString): Scripts {
    "use inline";
    return new Scripts(
      this.preinstall,
      this.install,
      /* postinstall */ value,
      this.preprepare,
      this.prepare,
      this.postprepare,
      this.filled,
    );
  }

  withPreprepare(value: SemverStringString): Scripts {
    "use inline";
    return new Scripts(
      this.preinstall,
      this.install,
      this.postinstall,
      /* preprepare */ value,
      this.prepare,
      this.postprepare,
      this.filled,
    );
  }

  withPrepare(value: SemverStringString): Scripts {
    "use inline";
    return new Scripts(
      this.preinstall,
      this.install,
      this.postinstall,
      this.preprepare,
      /* prepare */ value,
      this.postprepare,
      this.filled,
    );
  }

  withPostprepare(value: SemverStringString): Scripts {
    "use inline";
    return new Scripts(
      this.preinstall,
      this.install,
      this.postinstall,
      this.preprepare,
      this.prepare,
      /* postprepare */ value,
      this.filled,
    );
  }

  store(to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.preinstall[0]);
    store64(to, at + 8, load64(to, at + 8) | this.install[0]);
    store64(to, at + 16, load64(to, at + 16) | this.postinstall[0]);
    store64(to, at + 24, load64(to, at + 24) | this.preprepare[0]);
    store64(to, at + 32, load64(to, at + 32) | this.prepare[0]);
    store64(to, at + 40, load64(to, at + 40) | this.postprepare[0]);
    to[at + 48] |= bitOf(this.filled);
  }

  static default(): Scripts {
    return new Scripts(
      /* preinstall */ [0n],
      /* install */ [0n],
      /* postinstall */ [0n],
      /* preprepare */ [0n],
      /* prepare */ [0n],
      /* postprepare */ [0n],
      /* filled */ false,
    );
  }

  /**
   * Helper: indexed access matching `Lockfile.Scripts.names` order.
   * The 6 hooks are tabulated explicitly (no field-by-name reflection).
   */
  hooks(): Lasting<SemverStringString[]> {
    "use inline";
    return [this.preinstall, this.install, this.postinstall, this.preprepare, this.prepare, this.postprepare];
  }

  eql(r: Scripts, lBuf: Bytes, rBuf: Bytes): boolean {
    return (
      stringEql(this.preinstall, r.preinstall, lBuf, rBuf) &&
      stringEql(this.install, r.install, lBuf, rBuf) &&
      stringEql(this.postinstall, r.postinstall, lBuf, rBuf) &&
      stringEql(this.preprepare, r.preprepare, lBuf, rBuf) &&
      stringEql(this.prepare, r.prepare, lBuf, rBuf) &&
      stringEql(this.postprepare, r.postprepare, lBuf, rBuf)
    );
  }

  /** Named `cloneInto` (not `clone`) to avoid shadowing `Clone.clone`. */
  cloneInto(buf: Bytes, builder: Pinned<StringBuilder>): Scripts {
    if (!this.filled) return Scripts.default();
    const scripts: Gc<Ref<Scripts>> = new Ref<Scripts>(
      new Scripts(
        /* preinstall */ [0n],
        /* install */ [0n],
        /* postinstall */ [0n],
        /* preprepare */ [0n],
        /* prepare */ [0n],
        /* postprepare */ [0n],
        /* filled */ true,
      ),
    );
    const all = scriptsHooksMut(new ToRef<Scripts>(scripts));
    const hooks = this.hooks();
    for (let i = 0; i < 6; i++) {
      const dst = all[i];
      const src = hooks[i];
      const next = builder.append<SemverStringString, typeof OfU642>(stringSlice(src, buf), OfU642);
      aim<[u64]>(dst, next);
    }
    return scripts.value;
  }

  hasAny(): boolean {
    for (const hook of this.hooks()) if (!stringIsEmpty(hook)) return true;
    return false;
  }

  /**
   * npm's rule for the default `node-gyp rebuild` script. Pass `null` to read `gypfile` from
   * disk only if it matters.
   */
  wantsDefaultNodeGyp(packageDir: Bytes, gypfile: boolean | null): boolean {
    if (!stringIsEmpty(this.install) || !stringIsEmpty(this.preinstall)) return false;
    const self = pinned(GenericPath.join([packageDir, letters("binding.gyp")]));
    return existsZ(self.asSlice()) && (gypfile ?? readGypfile(packageDir));
  }

  /**
   * return: (first_index, total, entries)
   * Takes only `lockfileBuf` (not the whole `Lockfile`) so callers can
   * split-borrow `lockfile.{packages, scripts}`.
   */
  getScriptEntries(lockfileBuf: Bytes, resolutionTag: Tag, addNodeGypRebuildScript: boolean): [i8, u8, Lasting<(Bytes | null)[]>] {
    let scriptIndex: u8 = 0;
    let firstScriptIndex: i8 = -1;
    const scripts = madeTimes(6, (): Bytes | null => null);
    let counter: u8 = 0;
    if (addNodeGypRebuildScript) {
      scriptIndex = (scriptIndex + 1) & 255;
      if (firstScriptIndex === -1) firstScriptIndex = scriptIndex;
      scripts[scriptIndex] = letters("node-gyp rebuild");
      scriptIndex = (scriptIndex + 1) & 255;
      counter = (counter + 1) & 255;
      // missing install and preinstall, only need to check postinstall
      if (!stringIsEmpty(this.postinstall)) {
        if (firstScriptIndex === -1) firstScriptIndex = scriptIndex;
        scripts[scriptIndex] = kept(stringSlice(this.postinstall, lockfileBuf));
        counter = (counter + 1) & 255;
      }
      scriptIndex = (scriptIndex + 1) & 255;
    } else {
      const all: Lasting<[u64][]> = [this.preinstall, this.install, this.postinstall];
      for (const script of all) {
        if (!stringIsEmpty(script)) {
          if (firstScriptIndex === -1) firstScriptIndex = scriptIndex;
          scripts[scriptIndex] = kept(stringSlice(script, lockfileBuf));
          counter = (counter + 1) & 255;
        }
        scriptIndex = (scriptIndex + 1) & 255;
      }
    }
    if (resolutionTag === TAG_Git || resolutionTag === TAG_Github || resolutionTag === TAG_Root) {
      const all: Lasting<[u64][]> = [this.preprepare, this.prepare, this.postprepare];
      for (const script of all) {
        if (!stringIsEmpty(script)) {
          if (firstScriptIndex === -1) firstScriptIndex = scriptIndex;
          scripts[scriptIndex] = kept(stringSlice(script, lockfileBuf));
          counter = (counter + 1) & 255;
        }
        scriptIndex = (scriptIndex + 1) & 255;
      }
    } else if (resolutionTag === TAG_Workspace) {
      scriptIndex = (scriptIndex + 1) & 255;
      if (!stringIsEmpty(this.prepare)) {
        if (firstScriptIndex === -1) firstScriptIndex = scriptIndex;
        scripts[scriptIndex] = kept(stringSlice(this.prepare, lockfileBuf));
        counter = (counter + 1) & 255;
      }
    }
    return [firstScriptIndex, counter, scripts.slice()];
  }

  createList(
    lockfileBuf: Bytes,
    cwd_: Bytes,
    packageName: Bytes,
    resolutionTag: Tag,
    addNodeGypRebuildScript: boolean,
  ): Pinned<List> | null {
    const scriptEntries = this.getScriptEntries(lockfileBuf, resolutionTag, addNodeGypRebuildScript);
    const [firstIndex, total] = scriptEntries;
    const scripts: Lasting<(Bytes | null)[]> = scriptEntries[2].slice();
    // Owned NUL-terminated copy.
    if (firstIndex !== -1)
      return new List(
        /* items */ scripts.slice(),
        firstIndex,
        total,
        /* isDependency */ !(resolutionTag === TAG_Root || resolutionTag === TAG_Workspace),
        zBoxFromBytes(cwd_),
        kept(packageName),
        new Records<BinConflict>(),
      );
    return null;
  }
}

/**
 * (name, getter) table used by debug JSON serialization in place of
 * field reflection.
 */
export const SCRIPTS_FIELD_NAMES: Lasting<[string, (a: Scripts) => SemverStringString][]> = [
  [SCRIPTS_NAMES[0], s => s.preinstall],
  [SCRIPTS_NAMES[1], s => s.install],
  [SCRIPTS_NAMES[2], s => s.postinstall],
  [SCRIPTS_NAMES[3], s => s.preprepare],
  [SCRIPTS_NAMES[4], s => s.prepare],
  [SCRIPTS_NAMES[5], s => s.postprepare],
];

function scriptsHooksMut(self: Aim<Scripts>): Lasting<Aim<SemverStringString>[]> {
  return [
    new ToPlace<[u64]>(
      () => aimed<Scripts>(self).preinstall,
      x => {
        aim<Scripts>(self, aimed<Scripts>(self).withPreinstall(x));
      },
    ),
    new ToPlace<[u64]>(
      () => aimed<Scripts>(self).install,
      x => {
        aim<Scripts>(self, aimed<Scripts>(self).withInstall(x));
      },
    ),
    new ToPlace<[u64]>(
      () => aimed<Scripts>(self).postinstall,
      x => {
        aim<Scripts>(self, aimed<Scripts>(self).withPostinstall(x));
      },
    ),
    new ToPlace<[u64]>(
      () => aimed<Scripts>(self).preprepare,
      x => {
        aim<Scripts>(self, aimed<Scripts>(self).withPreprepare(x));
      },
    ),
    new ToPlace<[u64]>(
      () => aimed<Scripts>(self).prepare,
      x => {
        aim<Scripts>(self, aimed<Scripts>(self).withPrepare(x));
      },
    ),
    new ToPlace<[u64]>(
      () => aimed<Scripts>(self).postprepare,
      x => {
        aim<Scripts>(self, aimed<Scripts>(self).withPostprepare(x));
      },
    ),
  ];
}

export function scriptsParseAlloc(self: Aim<Scripts>, builder: Pinned<StringBuilder>, json: Expr): void {
  const scriptsProp = json.asProperty(letters("scripts"));
  if (scriptsProp !== null && scriptsProp.expr.isObject()) {
    const dsts = scriptsHooksMut(self);
    for (let i = 0; i < 6; i++) {
      const dst = dsts[i];
      const scriptName = LOCKFILE_REAL_SCRIPTS_NAMES_AT_HAND[i];
      const script = scriptsProp.expr.get(bytesNear(scriptName));
      if (script !== null) {
        const input = script.asUtf8StringLiteral();
        if (input !== null) {
          const next = builder.append<SemverStringString, typeof OfU642>(input, OfU642);
          aim<[u64]>(dst, next);
        }
      }
    }
  }
}

/**
 * Runs on the isolated linker's task threads. Pass `trusted: true` to also list the scripts
 * that would run.
 */
export function scriptsGetList(
  self: Aim<Scripts>,
  log: Log,
  folderPath: Bytes,
  folderName: Bytes,
  resolution: Pinned<ResolutionType<u64>>,
  trusted: boolean,
): Pinned<List> | null | ThrownInstallErrorError {
  const allowNodeGyp = trusted || (!aimed<Scripts>(self).hasAny() && !aimed<Scripts>(self).filled);
  // `self` may come from a bun.lockb.
  aim<Scripts>(self, Scripts.default());
  const list = createFromPackageJson(self, log, folderPath, folderName, resolution.tag, allowNodeGyp);
  // A `link:` or `file:` dependency may point to a directory without a package.json.
  if (
    (resolution.tag === TAG_Symlink || resolution.tag === TAG_Folder) &&
    list instanceof ThrownInstallErrorError &&
    list.error.kind === ErrorKind.Sys &&
    list.error.value === SystemErrno.ENOENT
  )
    return null;
  if (list instanceof ThrownInstallErrorError) return list;
  return list;
}

/** Also returns the `gypfile` setting for `wantsDefaultNodeGyp`. */
export function scriptsFillFromPackageJson(
  self: Aim<Scripts>,
  stringBuilder: Pinned<StringBuilder>,
  log: Log,
  folderPath: Bytes,
): boolean | ThrownInstallErrorError {
  const jsonPath = pinned(GenericPath.fromParts([folderPath, letters("package.json")]));
  let jsonBuf: Pinned<Buf>;
  try {
    jsonBuf = File.readFromFd(fdCwd(), jsonPath.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
  }
  const jsonSrc = pinned(Source.initPathString(jsonPath.asSlice(), jsonBuf.bytes()));
  const result = parsedJsonParsePackageJson(jsonSrc, log);
  let e: ThrownParsersErrorError;
  if (result instanceof ThrownParsersErrorError) {
    e = result;
    return new ThrownInstallErrorError(errorFromParsersErrorError(e.error));
  }
  const json = result.root;
  scriptsParseAlloc(self, stringBuilder, json);
  aim<Scripts>(self, aimed<Scripts>(self).withFilled(true));
  return gypfileFromJson(json);
}

/** The `gypfile` property of a package.json. Only a literal `false` opts out. */
export function gypfileFromJson(json: Expr): boolean {
  const jsonLetters = json.get(letters("gypfile"));
  return (jsonLetters !== null ? jsonLetters.asBool() : null) !== false;
}

/** An unreadable package.json keeps the default script. */
function readGypfile(packageDir: Bytes): boolean {
  const path = pinned(GenericPath.join([packageDir, letters("package.json")]));
  const jsonBuf = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path.asSlice()), ThrownSysErrorError);
  if (!!(jsonBuf instanceof ThrownSysErrorError)) return true;
  const jsonSrc = pinned(Source.initPathString(path.asSlice(), jsonBuf.bytes()));
  const log = Log.init();
  const packageJson = parsedJsonParsePackageJson(jsonSrc, log);
  return !(packageJson instanceof ThrownParsersErrorError) ? gypfileFromJson(packageJson.root) : true;
}

export const enum PrintFormat {
  Completed,
  Untrusted,
}

export class List implements Value {
  constructor(
    readonly items: Inline<Lasting<(Bytes | null)[]>, 6>,
    public firstIndex: u8,
    public total: u8,
    /** True if these aren't the project's or a workspace's own scripts. */
    public isDependency: boolean,
    public cwd: Bytes,
    public packageName: Bytes,
    /** Set for a package in a hoisted tree. */
    readonly binConflicts: Inline<Pinned<Records<BinConflict>>>,
  ) {}

  moved(): List {
    return new List(
      this.items.slice(),
      this.firstIndex,
      this.total,
      this.isDependency,
      this.cwd,
      this.packageName,
      this.binConflicts.moved(),
    );
  }

  become(this: Pinned<List>, other: List): void {
    copyOver(this.items, 0, other.items);
    this.firstIndex = other.firstIndex;
    this.total = other.total;
    this.isDependency = other.isDependency;
    this.cwd = other.cwd;
    this.packageName = other.packageName;
    this.binConflicts.become(other.binConflicts);
  }

  clone(this: Pinned<List>): List {
    return new List(
      this.items.map(x => (x !== null ? kept(x) : null)).slice(),
      this.firstIndex,
      this.total,
      this.isDependency,
      kept(this.cwd),
      kept(this.packageName),
      recordsOver(recordsMade(this.binConflicts.length, i => pinned(this.binConflicts.room[i].clone()))),
    );
  }

  printScripts(this: Pinned<List>, resolution: Pinned<ResolutionType<u64>>, resolutionBuf: Bytes, formatType: PrintFormat): void {
    const resolution2 = forTerminal(resolution.fmt(resolutionBuf, PathSep.Posix));
    const needle = NODE_MODULES_NEEDLE;
    const i = indexOf(zBoxAsBytes(this.cwd), needle);
    if (i !== null) {
      const p = withoutTrailingSep(cut(zBoxAsBytes(this.cwd), i + 1));
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.d}.${SEP_STR}${formatted(f => escapeControlCharsFmt_BStr(p, f))} @${formatted(f => escapeControlCharsFmt(resolution2, f, redactedFmt))}${c.r}\n`,
      );
    } else {
      const p = withoutTrailingSep(zBoxAsBytes(this.cwd));
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.d}${formatted(f => escapeControlCharsFmt_BStr(p, f))} @${formatted(f => escapeControlCharsFmt(resolution2, f, redactedFmt))}${c.r}\n`,
      );
    }
    const all = this.items;
    for (let scriptIndex = 0; scriptIndex < 6; scriptIndex++) {
      const maybeScript = all[scriptIndex];
      if (maybeScript !== null) {
        const name = LOCKFILE_REAL_SCRIPTS_NAMES_AT_HAND[scriptIndex];
        if (formatType === PrintFormat.Completed) {
          const p = maybeScript;
          printTintedTo(
            Destination.Stdout,
            c =>
              ` ${c.green}\xe2\x9c\x93${c.r} [${name}]${c.d}:${c.r} ${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}\n`,
          );
        } else {
          const p = maybeScript;
          printTintedTo(
            Destination.Stdout,
            c => ` ${c.yellow}\xc2\xbb${c.r} [${name}]${c.d}:${c.r} ${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}\n`,
          );
        }
      }
    }
  }

  appendToLockfile(this: Pinned<List>, lockfile: Lockfile): void {
    const all = this.items;
    for (let i = 0; i < 6; i++) {
      const maybeScript = all[i];
      if (maybeScript !== null) {
        const buffer = pinned(Buf.of(maybeScript));
        lockfile.scripts.hookMut(i).push(buffer.bytes());
      }
    }
  }
}
