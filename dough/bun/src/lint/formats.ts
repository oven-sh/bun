"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, cut } from "../../rust/bytes.ts";
import type { File } from "./runner.ts";
import type { Json } from "../sema/json.ts";

export abstract class Formats {
  abstract formatted(a: Pinned<Request>): Formatted;
}

/** Selects the formatter whose output is produced. */
export const enum FormatterKind {
  /**
   * The output of the `prettier` that `eslint-plugin-prettier` would load, for `prettier/prettier`. It has to be a
   * version whose output `bun fmt` matches.
   */
  InstalledPrettier,
  /** The output of `bun fmt`, whatever is installed, for `bun/format`. */
  BunFormat,
}

export class Request implements Value {
  constructor(
    readonly formatterKind: FormatterKind,
    /** ESLint's `physicalFilename`. */
    public pathOnDisk: Bytes,
    /** ESLint's `filename`. It differs from `pathOnDisk` for a block that a processor extracted from the file. */
    readonly path: Bytes,
    /** Without a byte order mark. */
    readonly text: Bytes,
    /** Prettier options, which override the ones in its config. */
    readonly options: Json | null,
    /** `usePrettierrc`: true if Prettier's config is used. */
    readonly usesConfiguration: boolean,
    /** `fileInfoOptions`: options for `prettier.getFileInfo()`. */
    readonly fileInfoOptions: Json | null,
    /** `File.packageModule` */
    readonly packageModule: Bytes | null,
    /**
     * Only used with `FormatterKind.InstalledPrettier`. If set, the output has to match the installed packages, so
     * their versions are checked. Otherwise nothing has to be installed.
     */
    readonly followsPackages: boolean,
  ) {}
}

/** Why the output wouldn't match the package's. */
export const enum Reason {
  /** The installed `prettier` isn't a version that `bun fmt` matches, or none was found. */
  Version,
  /** The installed `eslint-plugin-prettier` is a version that decides differently what's formatted and how. */
  PluginVersion,
  /** `eslint-plugin-prettier` wasn't found, so its version is unknown. */
  PluginNotFound,
  /** A Prettier plugin that isn't built in may print the file. */
  Plugin,
  /** `bun fmt` doesn't have its own printer for the language. */
  Language,
  /** An option that `bun fmt` doesn't support. */
  Option,
  /** The config can't be read. */
  Configuration,
  /** `bun fmt` found a syntax error, and its message differs from Prettier's. */
  SyntaxError,
  /** `bun fmt` couldn't verify its own output. */
  Unverified,
  /** `sortTailwindcss` is on, and Tailwind CSS hasn't been queried about one of the classes. */
  Classes,
  /** `File.formatter` is `null`. */
  NoFormatter,
}

/** Completes the sentence "the rule ran in JavaScript for 12 files because ..". */
export function reasonText(self: Reason): string {
  switch (self) {
    case Reason.Version:
      return "the installed prettier is not version 3.9, which bun fmt matches";
    case Reason.PluginVersion:
      return "the installed eslint-plugin-prettier is not version 5";
    case Reason.PluginNotFound:
      return "eslint-plugin-prettier was not found";
    case Reason.Plugin:
      return "the Prettier config uses a plugin that bun fmt does not include";
    case Reason.Language:
      return "bun fmt does not support the language";
    case Reason.Option:
      return "bun fmt does not support one of the options";
    case Reason.Configuration:
      return "the Prettier config cannot be read";
    case Reason.SyntaxError:
      return "bun fmt found a syntax error";
    case Reason.Unverified:
      return "bun fmt could not verify its output";
    case Reason.Classes:
      return "only bun fmt can sort Tailwind CSS classes";
    default:
      return "there is no formatter";
  }
}

export const enum FormattedKind {
  /** The file is already formatted. */
  Same,
  Text,
  /** Prettier ignores the file, or the plugin skips it, so there's nothing to report. */
  Skipped,
  NotNative,
}
export type Formatted =
  | { readonly kind: FormattedKind.Same }
  | { readonly kind: FormattedKind.Text; readonly value: Pinned<Buf> }
  | { readonly kind: FormattedKind.Skipped }
  | { readonly kind: FormattedKind.NotNative; readonly value: Reason };

/** The formatter, for one file. */
export class FormatsFormatter implements Value {
  constructor(
    readonly formats: Formats,
    /** See `Request.pathOnDisk`. */
    readonly pathOnDisk: Bytes,
  ) {}
}

/** `null` if the caller didn't provide one. */
export function formatter(self: File): FormatsFormatter | null {
  return self.formatter;
}

/**
 * `physicalPathLen` is the length of the prefix of the file's path that's the path on disk, or `null` if the
 * whole path is.
 */
export function setFormatter(self: File, formats: Formats, physicalPathLen: usize | null): void {
  "use inline";
  const path = self.path;
  const bytes = physicalPathLen !== null ? (physicalPathLen <= path.length ? cut(path, 0, physicalPathLen) : null) : null;
  const pathOnDisk = bytes ?? path;
  self.formatter = new FormatsFormatter(formats, pathOnDisk);
}

/**
 * Called by a native rule that replaces a package's rule when it can't handle the file. The package's rule runs on
 * the file instead.
 */
export function handBack(self: File, reason: Reason): void {
  self.handedBack = reason;
}

export function handedBack(self: File): Reason | null {
  return self.handedBack;
}

/**
 * Returns the path of the module that the config loaded the package's plugin from, if known. That copy's version
 * is the one that counts, along with the `prettier` that resolves from there. A package manager can install both
 * where they can't be resolved from the working directory.
 */
export function packageModule(self: File): Bytes | null {
  return self.packageModule;
}

/** Only the first call has an effect. */
export function setPackageModule(self: File, module: Bytes): void {
  "use inline";
  let x: true | ThrownArcU8s;
  if (self.packageModule === null) {
    self.packageModule = module;
    x = true;
  } else {
    x = new ThrownArcU8s(module);
  }
}

class ThrownArcU8s {
  constructor(readonly error: Bytes) {}
}

export class ThrownFormatsReason implements Value {
  constructor(readonly error: Reason) {}
}
