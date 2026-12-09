"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { isArm64 } from "dough";
import type { Version } from "./util.ts";
import {
  REPORTED_NODEJS_VERSION as CODEGEN_BUILD_OPTIONS_REPORTED_NODEJS_VERSION,
  SHA,
  VERSION as CODEGEN_BUILD_OPTIONS_VERSION,
} from "../codegen/build-options.ts";

const enum BuildTarget {
  Native,
  Wasm,
}

const BUILD_TARGET: BuildTarget = BuildTarget.Native as BuildTarget;

const IS_WASM: boolean = ((): boolean => {
  if (BUILD_TARGET === BuildTarget.Wasm) return true;
  return false;
})();

export const IS_NATIVE: boolean = ((): boolean => {
  if (BUILD_TARGET === BuildTarget.Native) return true;
  return false;
})();

export const IS_MAC: boolean = false;
export const IS_BROWSER: boolean = IS_WASM;
export const IS_POSIX: boolean = !IS_MAC && !IS_WASM;
export const IS_LINUX: boolean = true;

/** kqueue-based event loop (macOS + FreeBSD share most of this path). */
export const IS_KQUEUE: boolean = IS_MAC || IS_MAC;

const IS_AARCH64: boolean = isArm64();
const IS_X64: boolean = !isArm64();
export const ALLOW_ASSERT: boolean = false;
export const CI_ASSERT: boolean = false;
export const SHOW_CRASH_TRACE: boolean = false;
export const REPORTED_NODEJS_VERSION: string = CODEGEN_BUILD_OPTIONS_REPORTED_NODEJS_VERSION;
export const GIT_SHA: string = SHA;

export const GIT_SHA_SHORT: string = ((): string => {
  if (!(SHA === "")) return SHA.slice(0, 9);
  return "";
})();

export const ENABLE_LOGS: boolean = false;
export const VERSION: Version = CODEGEN_BUILD_OPTIONS_VERSION;
export const VERSION_STRING: string = "1.4.6";

export const enum OperatingSystem {
  Mac,
  Linux,
  Freebsd,
  Windows,
  Wasm,
}

/** same format as `process.platform` */
export function operatingSystemNameString(self: OperatingSystem): string {
  "use inline";
  switch (self) {
    case OperatingSystem.Mac:
      return "darwin";
    case OperatingSystem.Linux:
      return "linux";
    case OperatingSystem.Freebsd:
      return "freebsd";
    case OperatingSystem.Windows:
      return "win32";
    default:
      return "wasm";
  }
}

/**
 * npm package / release-archive name segment, `@oven/bun-{os}-{arch}`.
 * Differs from `nameString` only on Windows: `"windows"` vs `"win32"`.
 */
export function operatingSystemNpmName(self: OperatingSystem): string {
  "use inline";
  switch (self) {
    case OperatingSystem.Mac:
      return "darwin";
    case OperatingSystem.Linux:
      return "linux";
    case OperatingSystem.Freebsd:
      return "freebsd";
    case OperatingSystem.Windows:
      return "windows";
    default:
      return "wasm";
  }
}

export function architecturenamesGet(key: Bytes): Architecture | null {
  switch (key.length) {
    case 3:
      if (isText(key, "x64")) return Architecture.X64;
      return null;
    case 4:
      if (isText(key, "wasm")) return Architecture.Wasm;
      return null;
    case 5:
      if (isText(key, "amd64")) return Architecture.X64;
      if (isText(key, "arm64")) return Architecture.Arm64;
      return null;
    case 6:
      if (isText(key, "x86_64")) return Architecture.X64;
      return null;
    case 7:
      if (isText(key, "aarch64")) return Architecture.Arm64;
      return null;
    default:
      return null;
  }
}

export function operatingsystemnamesGet(key: Bytes): OperatingSystem | null {
  switch (key.length) {
    case 3:
      if (isText(key, "mac")) return OperatingSystem.Mac;
      if (isText(key, "win")) return OperatingSystem.Windows;
      return null;
    case 4:
      if (isText(key, "wasm")) return OperatingSystem.Wasm;
      return null;
    case 5:
      if (isText(key, "Linux")) return OperatingSystem.Linux;
      if (isText(key, "apple")) return OperatingSystem.Mac;
      if (isText(key, "linux")) return OperatingSystem.Linux;
      if (isText(key, "macOS")) return OperatingSystem.Mac;
      if (isText(key, "macos")) return OperatingSystem.Mac;
      if (isText(key, "win32")) return OperatingSystem.Windows;
      if (isText(key, "win64")) return OperatingSystem.Windows;
      return null;
    case 6:
      if (isText(key, "darwin")) return OperatingSystem.Mac;
      return null;
    case 7:
      if (isText(key, "FreeBSD")) return OperatingSystem.Freebsd;
      if (isText(key, "freebsd")) return OperatingSystem.Freebsd;
      if (isText(key, "win_x64")) return OperatingSystem.Windows;
      if (isText(key, "windows")) return OperatingSystem.Windows;
      return null;
    case 9:
      if (isText(key, "gnu/linux")) return OperatingSystem.Linux;
      if (isText(key, "linux-gnu")) return OperatingSystem.Linux;
      return null;
    default:
      return null;
  }
}

export const OS: OperatingSystem = ((): OperatingSystem => {
  if (IS_MAC) return OperatingSystem.Mac;
  if (IS_LINUX) return OperatingSystem.Linux;
  if (IS_MAC) return OperatingSystem.Freebsd;
  if (IS_MAC) return OperatingSystem.Windows;
  if (IS_WASM) return OperatingSystem.Wasm;
  unreachable();
})();

export const enum Architecture {
  X64,
  Arm64,
  Wasm,
}

/** npm package name, `@oven-sh/bun-{os}-{arch}` */
export function architectureNpmName(self: Architecture): string {
  "use inline";
  switch (self) {
    case Architecture.X64:
      return "x64";
    case Architecture.Arm64:
      return "aarch64";
    default:
      return "wasm";
  }
}

export const ARCH: Architecture = ((): Architecture => {
  if (IS_WASM) return Architecture.Wasm;
  if (IS_X64) return Architecture.X64;
  if (IS_AARCH64) return Architecture.Arm64;
  unreachable();
})();
