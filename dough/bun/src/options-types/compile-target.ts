"use on demand";
import { type Bytes, NOTHING, bytesOf, isText } from "../../rust/bytes.ts";
import { Ref, caught } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { letters, u64 } from "dough";
import { SlicedString, VersionTag as Tag, VersionType, existsAt, fetchCacheDirectoryPath, versionTypeParse } from "../ahead.ts";
import { trim } from "../bun-alloc/index.ts";
import {
  ARCH,
  Architecture,
  IS_MAC,
  OS,
  OperatingSystem,
  VERSION as BUN_CORE_ENV_VERSION,
  VERSION_STRING,
  architectureNpmName,
  architecturenamesGet,
  operatingSystemNpmName,
  operatingsystemnamesGet,
} from "../bun-core/env.ts";
import { BUN_COMPILE_TARGET_TARBALL_URL } from "../bun-core/env-var.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { quote } from "../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { contains, hasPrefix, split } from "../bun-core/string/immutable.ts";
import { fdCwd } from "../bun-core/util.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { exit } from "../model/core.ts";
import { selfExePath } from "../model/core/util.ts";
import { ErrorKind, ThrownOptionsTypesErrorError } from "./error.ts";
import { FileSystem } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";

/** Used for `bun build --compile` */
export class CompileTarget implements Value {
  constructor(
    public os: OperatingSystem,
    public arch: Architecture,
    public baseline: boolean,
    public version: VersionType<u64>,
    public libc: Libc,
  ) {}

  moved(): CompileTarget {
    return new CompileTarget(this.os, this.arch, this.baseline, this.version, this.libc);
  }

  copy(): CompileTarget {
    return new CompileTarget(this.os, this.arch, this.baseline, this.version, this.libc);
  }

  become(this: Pinned<CompileTarget>, other: CompileTarget): void {
    this.os = other.os;
    this.arch = other.arch;
    this.baseline = other.baseline;
    this.version = other.version;
    this.libc = other.libc;
  }

  static default(): Pinned<CompileTarget> {
    // @truncate
    // @truncate
    // @truncate
    return new CompileTarget(
      OS,
      ARCH,
      /* baseline */ false,
      new VersionType<u64>(
        u64(BUN_CORE_ENV_VERSION.major),
        u64(BUN_CORE_ENV_VERSION.minor),
        u64(BUN_CORE_ENV_VERSION.patch),
        Tag.default(),
      ),
      IS_MAC ? Libc.Musl : IS_MAC ? Libc.Android : Libc.Default,
    );
  }

  eql(this: Pinned<CompileTarget>, other: Pinned<CompileTarget>): boolean {
    "use inline";
    return (
      this.os === other.os &&
      this.arch === other.arch &&
      this.baseline === other.baseline &&
      this.version.eql(other.version) &&
      this.libc === other.libc
    );
  }

  isDefault(this: Pinned<CompileTarget>): boolean {
    return this.eql(CompileTarget.default());
  }

  /** Same os, arch and libc as this bun (a different bun version for this platform still counts). */
  isHostPlatform(this: Pinned<CompileTarget>): boolean {
    "use inline";
    const host = CompileTarget.default();
    return this.os === host.os && this.arch === host.arch && this.libc === host.libc;
  }

  /** This bun itself: the host platform at this version. x64 ships as one build, which `-baseline` names too. */
  isThisBun(this: Pinned<CompileTarget>): boolean {
    "use inline";
    return this.isHostPlatform() && this.version.eql(CompileTarget.default().version);
  }

  toNpmRegistryUrl(this: Pinned<CompileTarget>, buf: Bytes): Bytes {
    const url = BUN_COMPILE_TARGET_TARBALL_URL.get();
    if (url !== null) {
      // The env var slice is `&'static [u8]`,
      // which outlives `'a`, so return it directly instead of copying into `buf`.
      if (hasPrefix(url, letters("http://")) || hasPrefix(url, letters("https://"))) return url;
    }
    return this.toNpmRegistryUrlWithUrl(buf, letters("https://registry.npmjs.org"));
  }

  toNpmRegistryUrlWithUrl(this: Pinned<CompileTarget>, buf: Bytes, registryUrl: Bytes): Bytes {
    // Validate the target is supported before building URL
    if (!this.isSupported()) throw new ThrownOptionsTypesErrorError({ kind: ErrorKind.UnsupportedTarget });
    // Runtime concat is fine for a one-shot URL build.
    const os = bytesOf(operatingSystemNpmName(this.os));
    const arch = architectureNpmName(this.arch);
    const libc = libcNpmName(this.libc);
    const baseline = this.baseline ? letters("-baseline") : NOTHING;
    const total = buf.length;
    let cursor = buf;
    // https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-0.1.6.tgz
    const f = (): true | null => {
      const fits = Math.min(registryUrl.length, cursor.length);
      cursor.set(registryUrl.subarray(0, fits));
      cursor = cursor.subarray(fits);
      if (fits !== registryUrl.length) return null;
      const fits2 = Math.min(letters("/@oven/bun-").length, cursor.length);
      cursor.set(letters("/@oven/bun-").subarray(0, fits2));
      cursor = cursor.subarray(fits2);
      if (fits2 !== letters("/@oven/bun-").length) return null;
      const fits3 = Math.min(os.length, cursor.length);
      cursor.set(os.subarray(0, fits3));
      cursor = cursor.subarray(fits3);
      if (fits3 !== os.length) return null;
      const fits4 = Math.min(letters("-").length, cursor.length);
      cursor.set(letters("-").subarray(0, fits4));
      cursor = cursor.subarray(fits4);
      if (fits4 !== letters("-").length) return null;
      const bytes = bytesOf(arch);
      const fits5 = Math.min(bytes.length, cursor.length);
      cursor.set(bytes.subarray(0, fits5));
      cursor = cursor.subarray(fits5);
      if (fits5 !== bytes.length) return null;
      const bytes2 = bytesOf(libc);
      const fits6 = Math.min(bytes2.length, cursor.length);
      cursor.set(bytes2.subarray(0, fits6));
      cursor = cursor.subarray(fits6);
      if (fits6 !== bytes2.length) return null;
      const fits7 = Math.min(baseline.length, cursor.length);
      cursor.set(baseline.subarray(0, fits7));
      cursor = cursor.subarray(fits7);
      if (fits7 !== baseline.length) return null;
      const fits8 = Math.min(letters("/-/bun-").length, cursor.length);
      cursor.set(letters("/-/bun-").subarray(0, fits8));
      cursor = cursor.subarray(fits8);
      if (fits8 !== letters("/-/bun-").length) return null;
      const fits9 = Math.min(os.length, cursor.length);
      cursor.set(os.subarray(0, fits9));
      cursor = cursor.subarray(fits9);
      if (fits9 !== os.length) return null;
      const fits10 = Math.min(letters("-").length, cursor.length);
      cursor.set(letters("-").subarray(0, fits10));
      cursor = cursor.subarray(fits10);
      if (fits10 !== letters("-").length) return null;
      const bytes3 = bytesOf(arch);
      const fits11 = Math.min(bytes3.length, cursor.length);
      cursor.set(bytes3.subarray(0, fits11));
      cursor = cursor.subarray(fits11);
      if (fits11 !== bytes3.length) return null;
      const bytes4 = bytesOf(libc);
      const fits12 = Math.min(bytes4.length, cursor.length);
      cursor.set(bytes4.subarray(0, fits12));
      cursor = cursor.subarray(fits12);
      if (fits12 !== bytes4.length) return null;
      const fits13 = Math.min(baseline.length, cursor.length);
      cursor.set(baseline.subarray(0, fits13));
      cursor = cursor.subarray(fits13);
      if (fits13 !== baseline.length) return null;
      const bytes5 = bytesOf(`-${this.version.major}.${this.version.minor}.${this.version.patch}.tgz`);
      const fits14 = Math.min(bytes5.length, cursor.length);
      cursor.set(bytes5.subarray(0, fits14));
      cursor = cursor.subarray(fits14);
      if (fits14 !== bytes5.length) return null;
      return true;
    };
    const res = f();
    if (res !== null) {
      const remaining = cursor.length;
      const written = total - remaining;
      // NLL ends `cursor`'s reborrow here; safe sub-slice of the owning buffer.
      return buf.subarray(0, written);
    }
    // Catch buffer overflow or other formatting errors
    throw new ThrownOptionsTypesErrorError({ kind: ErrorKind.BufferTooSmall });
  }

  exePath(
    this: Pinned<CompileTarget>,
    versionStr: Bytes,
    env: Pinned<Loader>,
    needsDownload: Ref<boolean>,
  ): Pinned<GenericPath<Pinned<HeapBackend>>> {
    if (this.isDefault()) {
      const selfExePath2 = caught(() => selfExePath(), ThrownErrorError);
      if (!(selfExePath2 instanceof ThrownErrorError)) {
        needsDownload.value = false;
        return GenericPath.fromU8(selfExePath2);
      }
    }
    if (existsAt(fdCwd(), versionStr)) {
      needsDownload.value = false;
      return GenericPath.fromU8(versionStr);
    }
    // T1 fallback ignores `_env` (full env-override chain lives in bun_install).
    const cacheDir = pinned(fetchCacheDirectoryPath());
    const topLevelDir = FileSystem.instance().getTopLevelDir();
    const dest = pinned(GenericPath.resolve([topLevelDir, cacheDir.bytes(), versionStr]).checkLen());
    if (existsAt(fdCwd(), dest.asSlice())) needsDownload.value = false;
    return dest;
  }

  isSupported(this: Pinned<CompileTarget>): boolean {
    switch (this.os) {
      case OperatingSystem.Windows:
        return this.arch === Architecture.X64 || (this.arch as Architecture) === Architecture.Arm64;
      case OperatingSystem.Mac:
      case OperatingSystem.Linux:
      case OperatingSystem.Freebsd:
        return true;
      default:
        return false;
    }
  }

  static tryFrom(input_: Bytes): Pinned<CompileTarget> {
    const this_ = CompileTarget.default();
    const input = trim(input_, letters(" \t\r"));
    if (input.length === 0) return this_.copy();
    let foundOs: boolean = false;
    let foundArch: boolean = false;
    let foundBaseline: boolean = false;
    let foundVersion: boolean = false;
    let foundLibc: boolean = false;
    // Parse each of the supported values.
    // The user shouldn't have to care about the order of the values. As long as it starts with "bun-".
    // Nobody wants to remember whether its "bun-linux-x64" or "bun-x64-linux".
    const splitter = split(input, letters("-"));
    while (input.length !== 0) {
      const token = splitter.next();
      if (token === null) break;
      if (token.length === 0) continue;
      const arch = architecturenamesGet(token);
      if (arch !== null) {
        this_.arch = arch;
        foundArch = true;
        continue;
      }
      const os = operatingsystemnamesGet(token);
      if (os !== null) {
        this_.os = os;
        foundOs = true;
        continue;
      }
      if (isText(token, "modern")) {
        this_.baseline = false;
        foundBaseline = true;
        continue;
      }
      if (isText(token, "baseline")) {
        this_.baseline = true;
        foundBaseline = true;
        continue;
      }
      if (hasPrefix(token, letters("v1.")) || hasPrefix(token, letters("v0."))) {
        const version = pinned(versionTypeParse(SlicedString.init(token.subarray(1), token.subarray(1))));
        if (version.valid) {
          if (version.version.major === null || version.version.minor === null || version.version.patch === null)
            throw new ThrownCompileTargetParseError(ParseError.InvalidTarget);
          this_.version = new VersionType<u64>(version.version.major, version.version.minor, version.version.patch, Tag.default());
          foundVersion = true;
          continue;
        }
      } else {
        if (isText(token, "musl")) {
          this_.libc = Libc.Musl;
          foundLibc = true;
          continue;
        }
        if (isText(token, "android")) {
          this_.libc = Libc.Android;
          foundLibc = true;
          continue;
        }
        throw new ThrownCompileTargetParseError(ParseError.UnsupportedTarget);
      }
    }
    // "bun-windows-x64" should not implicitly be "bun-windows-x64-musl"
    if (!foundLibc && this_.libc !== Libc.Default && this_.os !== OperatingSystem.Linux) this_.libc = Libc.Default as Libc;
    if (foundOs && !foundArch) {
      // default to x64 if no arch is specified but OS is specified
      // On macOS arm64, it's kind of surprising to choose Linux arm64 or Windows arm64
      this_.arch = Architecture.X64;
      foundArch = true;
    }
    // there is no baseline arm64.
    if (this_.baseline && this_.arch === Architecture.Arm64) this_.baseline = false;
    if (this_.libc !== Libc.Default && this_.os !== OperatingSystem.Linux)
      throw new ThrownCompileTargetParseError(ParseError.InvalidTarget);
    if (this_.arch === Architecture.Wasm || this_.os === OperatingSystem.Wasm)
      throw new ThrownCompileTargetParseError(ParseError.InvalidTarget);
    return this_.copy();
  }

  static from(input_: Bytes): Pinned<CompileTarget> {
    const result = caught(() => CompileTarget.tryFrom(input_), ThrownCompileTargetParseError);
    if (!(result instanceof ThrownCompileTargetParseError)) {
      const t = pinned(result.copy());
      return t.copy();
    }
    if (result instanceof ThrownCompileTargetParseError && result.error === ParseError.UnsupportedTarget) {
      const input = trim(input_, letters(" \t\r"));
      const splitter = split(input, letters("-"));
      let unsupportedToken: Bytes | null = null;
      for (let token = splitter.next(); token !== null; token = splitter.next()) {
        if (token.length === 0) continue;
        if (
          architecturenamesGet(token) === null &&
          operatingsystemnamesGet(token) === null &&
          !isText(token, "modern") &&
          !isText(token, "baseline") &&
          !isText(token, "musl") &&
          !isText(token, "android") &&
          !(hasPrefix(token, letters("v1.")) || hasPrefix(token, letters("v0.")))
        ) {
          unsupportedToken = token as Bytes | null;
          break;
        }
      }
      //bun.com/docs/compiler/executables",
      if (unsupportedToken !== null) {
        const p = quote(unsupportedToken);
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}${c.d}:${c.r} Unsupported target ${displayed(p)} in "bun${asUtf8(input_)}"\nTo see the supported targets:\n  https://bun.com/docs/compiler/executables\n`,
        );
      } else {
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Unsupported target: ${asUtf8(input_)}\n`);
      }
      exit(1);
    }
    const input = trim(input_, letters(" \t\r"));
    if (contains(input, letters("musl")) && !contains(input, letters("linux"))) {
      const p = quote(input);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}${c.d}:${c.r} Invalid target ${displayed(p)}: musl only exists on Linux, as in "bun-linux-x64-musl"\n`,
      );
    } else if (contains(input, letters("android")) && !contains(input, letters("linux"))) {
      const p = quote(input);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}${c.d}:${c.r} Invalid target ${displayed(p)}: Android is a Linux target, as in "bun-linux-arm64-android"\n`,
      );
    } else if (contains(input, letters("wasm"))) {
      const p = quote(input);
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Invalid target ${displayed(p)}: Bun cannot compile an executable for WebAssembly\n`,
      );
    } else if (contains(input, letters("v"))) {
      const p = quote(input);
      const p2 = VERSION_STRING as string;
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}${c.d}:${c.r} Invalid target ${displayed(p)}: give a complete version number, as in --target=bun-v${p2}\n`,
      );
    } else {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Invalid target: ${asUtf8(input_)}\n`);
    }
    exit(1);
  }

  defineKeys(this: Pinned<CompileTarget>): [Bytes, Bytes, Bytes] {
    "use inline";
    return [letters("process.platform"), letters("process.arch"), letters("process.versions.bun")];
  }

  defineValues(this: Pinned<CompileTarget>): [Bytes, Bytes, Bytes] {
    // Each axis gets its own exhaustive match so that adding a variant to
    // `OperatingSystem` / `Architecture` / `Libc` is a compile error here,
    // not a runtime panic behind a wildcard arm.
    const libc = this.libc;
    let platform: Bytes;
    if (libc === Libc.Android) {
      // process.platform: Node reports "android" on Android, not "linux".
      platform = letters('"android"');
    } else {
      switch (this.os) {
        case OperatingSystem.Mac:
          platform = letters('"darwin"');
          break;
        case OperatingSystem.Linux:
          platform = letters('"linux"');
          break;
        case OperatingSystem.Windows:
          platform = letters('"win32"');
          break;
        case OperatingSystem.Freebsd:
          platform = letters('"freebsd"');
          break;
        default:
          platform = letters('"wasm"');
          break;
      }
    }
    const arch = this.arch;
    let arch2: Bytes;
    switch (arch) {
      case Architecture.X64:
        arch2 = letters('"x64"');
        break;
      case Architecture.Arm64:
        arch2 = letters('"arm64"');
        break;
      default:
        arch2 = letters('"wasm"');
        break;
    }
    return [platform, arch2, VERSION];
  }

  fmt(this: Pinned<CompileTarget>, f: Formatter): true | null {
    f.add(
      `bun-${operatingSystemNpmName(this.os)}-${architectureNpmName(this.arch)}${formatted(f => libcFmt(this.libc, f))}${displayed(new BaselineFormatter(this.baseline))}-v${this.version.major}.${this.version.minor}.${this.version.patch}`,
    );
    return true;
  }
}

export const enum Libc {
  /**
   * The default libc for the target
   * "glibc" for linux, unspecified for other OSes
   */
  Default,
  /** musl libc */
  Musl,
  /** bionic (Android) */
  Android,
}

/** npm package name, `@oven-sh/bun-{os}-{arch}` */
function libcNpmName(self: Libc): string {
  "use inline";
  switch (self) {
    case Libc.Default:
      return "";
    case Libc.Musl:
      return "-musl";
    default:
      return "-android";
  }
}

function libcFmt(self: Libc, f: Formatter): true | null {
  "use inline";
  f.add(libcNpmName(self));
  return true;
}

class BaselineFormatter implements Value {
  constructor(readonly baseline: boolean) {}

  fmt(f: Formatter): true | null {
    "use inline";
    if (this.baseline) f.add("-baseline");
    return true;
  }
}

const enum ParseError {
  UnsupportedTarget,
  InvalidTarget,
}

const VERSION: Bytes = letters('"1.4.6"');

export class ThrownCompileTargetParseError {
  constructor(readonly error: ParseError) {}
}
