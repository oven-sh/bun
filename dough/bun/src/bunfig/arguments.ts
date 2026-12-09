"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, kept } from "../../rust/bytes.ts";
import { caught, unreachable } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import type { Expr } from "../ast/expr.ts";
import { Kind0, Level, type Log, type Source, newStoreResetGuard, toSource } from "../ast/index.ts";
import { HOME, XDG_CONFIG_HOME } from "../bun-core/env-var.ts";
import { Destination, err as outputErr, outputPrintError, printTo } from "../bun-core/output.ts";
import { fdCwd } from "../bun-core/util.ts";
import { defaultLoadersContainsKey } from "../bundler/options.ts";
import { Counts, bunfigHasSecurityScanner, bunfigParse, bunfigParseInstallSection } from "./bunfig.ts";
import { type BunfigErrorError, ThrownBunfigErrorError, errorErrNameName } from "./error.ts";
import type { Args } from "../clap/index.ts";
import { ThrownBoxU8s, ThrownNameTooLong } from "../common/records.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { exit } from "../model/core.ts";
import { errorWriter } from "../model/core/output.ts";
import { ALWAYS_LOADS_CONFIG, Tag, tagReadGlobalConfig } from "../options-types/command-tag.ts";
import type { ContextData } from "../options-types/context.ts";
import type { BunInstall } from "../options-types/schema.ts";
import { ParentEqual, ancestors, basename, extension, isFullyQualified, isParentOrEqual } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortable } from "../paths/portable.ts";
import { StandaloneModuleGraph } from "../standalone-graph/compiled-program.ts";
import { FLAGS_DISABLE_AUTOLOAD_BUNFIG } from "../standalone-graph/standalone-module-graph.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { TAG_open, existingSpelling, getcwd, typedSpelling } from "../sys/index.ts";

const ALWAYS_LOADS_CONFIG_AT_HAND: Inline<Lasting<boolean[]>, 38> = ALWAYS_LOADS_CONFIG.slice();

/**
 * What the process ends with if its bunfig cannot be used. For `bun lint` and `bun fmt` that is what ESLint and
 * Prettier end with if their configuration cannot.
 */
function exitCodeOfFailure(cmd: Tag): u32 {
  "use inline";
  if (cmd === Tag.LintCommand || cmd === Tag.FormatCommand) return 2;
  return 1;
}

/** The XDG specification says to ignore `$XDG_CONFIG_HOME` when it is empty or a relative path. */
function getHomeConfigPath(): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const path = XDG_CONFIG_HOME.get();
  const configHome = path !== null ? existingSpelling(fdCwd(), path) : null;
  const all: Lasting<(Bytes | null)[]> = [configHome !== null ? cowDeref_U8s(configHome) : null, HOME.get()];
  const dir =
    all.find(item => {
      if (item === null) return false;
      return isFullyQualified(item);
    }) ?? null;
  if (dir === null) return null;
  return GenericPath.resolve([dir, letters(".bunfig.toml")]);
}

/** Like npm, skips a config file that was found automatically but can't be read. */
function unreadableConfig(cmd: Tag, autoLoaded: boolean, err: Pinned<SysErrorError>, configPath: Bytes): true | ThrownBunfigErrorError {
  if (autoLoaded) return true;
  printTo(Destination.Stderr, `${displayed(err)}\nwhile reading config "${asUtf8(configPath)}"\n`);
  exit(exitCodeOfFailure(cmd));
}

const enum ConfigFile {
  /** `$XDG_CONFIG_HOME/.bunfig.toml` or `$HOME/.bunfig.toml` */
  User,
  /** `./bunfig.toml` */
  Project,
  /** `--config` */
  Named,
}

class RestoreLogLevel implements Value {
  unused: u8 = 0;

  constructor(
    readonly log: Log | null,
    readonly level: Level,
  ) {}

  drop(this: Pinned<RestoreLogLevel>): void {
    this.log!.level = this.level;
  }

  [Symbol.dispose](this: Pinned<RestoreLogLevel>): void {
    "use inline";
    this.drop();
  }
}

function loadBunfig(
  cmd: Tag,
  file: ConfigFile,
  configPath: Bytes,
  ctx: ContextData,
  tool: ((a: Expr) => void) | null,
  counts: Counts,
): true | ThrownBunfigErrorError {
  const autoLoaded = file !== ConfigFile.Named;
  // Set this even if the read fails. Otherwise the later stages of `bun run` that check the flag
  // would try to load the file again and print the warning twice.
  ctx.debug.loadedBunfig = true;
  const s = caught((): Pinned<Source> => toSource(configPath, true), ThrownSysErrorError);
  if (s instanceof ThrownSysErrorError) {
    const err = s.error;
    return unreadableConfig(cmd, autoLoaded, err, configPath);
  }
  newStoreResetGuard();
  // A drop-guard borrowing `&mut *ctx.log` would conflict with the
  // `Bunfig.parse(.., ctx)` reborrow.
  // Route through the raw `*mut Log` (process-lifetime, set in
  // `createContextData()`); the guard restores `level` on unwind/return.
  const logPtr = ctx.log;
  const originalLevel = logPtr!.level;
  logPtr!.level = Level.Warn;
  using restore = pinned(new RestoreLogLevel(logPtr, originalLevel));
  return bunfigParse(cmd, s, file === ConfigFile.Project, ctx, tool, counts);
}

/** The user's own file, once. */
export function loadGlobalBunfig(cmd: Tag, ctx: ContextData): void {
  if (!tagReadGlobalConfig(cmd) || ctx.hasLoadedGlobalConfig) return;
  ctx.hasLoadedGlobalConfig = true;
  const path = getHomeConfigPath();
  if (path !== null) {
    const result = loadBunfig(cmd, ConfigFile.User, path.asSlice(), ctx, null, Counts.Everything);
    if (result instanceof ThrownBunfigErrorError) {
      const err = result.error;
      reportBunfigLoadFailure(cmd, ctx.log, err);
    }
  }
}

/**
 * Whether `[install.security] scanner` is set in the user's global `.bunfig.toml` or in any
 * `bunfig.toml` from `dir` up to `root`. `Err` holds the path of a config file that doesn't parse.
 */
export function hasSecurityScanner(dir: Bytes, root: Bytes): boolean {
  const path = getHomeConfigPath();
  if (path !== null && fileHasSecurityScanner(path.asSlice())) return true;
  const iterator = pinned(ancestors(dir));
  for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
    const self = pinned(GenericPath.resolve([dir, letters("bunfig.toml")]));
    if (fileHasSecurityScanner(self.asSlice())) return true;
    // Stop at `root`. If `dir` is outside `root`, only `dir` itself is read, not its parents.
    if (isParentOrEqual(root, dir) !== ParentEqual.Parent) break;
  }
  return false;
}

function fileHasSecurityScanner(configPath: Bytes): boolean {
  const source = caught((): Pinned<Source> => toSource(configPath, true), ThrownSysErrorError);
  if (!(source instanceof ThrownSysErrorError)) {
    const securityScanner = bunfigHasSecurityScanner(source);
    if (securityScanner instanceof ThrownBunfigErrorError) throw new ThrownBoxU8s(kept(configPath));
    return securityScanner;
  }
  return false;
}

/**
 * Reads the `[install]` section of the `bunfig.toml` in `dir`, the way `bun install` run in `dir`
 * would. `Err` holds the path of the file if it doesn't parse.
 */
export function loadInstallSection(dir: Bytes): Pinned<BunInstall> | null {
  "use inline";
  const self = pinned(GenericPath.resolve([dir, letters("bunfig.toml")]));
  return readInstallSection(self.asSlice());
}

/** Like `loadInstallSection`, but reads the user's global `.bunfig.toml`. */
export function loadUserInstallSection(): Pinned<BunInstall> | null {
  const configPath = getHomeConfigPath();
  if (configPath !== null) return readInstallSection(configPath.asSlice());
  return null;
}

function readInstallSection(configPath: Bytes): Pinned<BunInstall> | null {
  const source = caught((): Pinned<Source> => toSource(configPath, true), ThrownSysErrorError);
  if (source instanceof ThrownSysErrorError) return null;
  const installSection = bunfigParseInstallSection(source);
  if (installSection instanceof ThrownBunfigErrorError) throw new ThrownBoxU8s(kept(configPath));
  return installSection;
}

export function loadConfigPath(cmd: Tag, autoLoaded: boolean, configPath: Bytes, ctx: ContextData): true | ThrownBunfigErrorError {
  return loadConfigPathForTool(cmd, autoLoaded, configPath, ctx, null);
}

function loadConfigPathForTool(
  cmd: Tag,
  autoLoaded: boolean,
  configPath: Bytes,
  ctx: ContextData,
  tool: ((a: Expr) => void) | null,
): true | ThrownBunfigErrorError {
  "use inline";
  const file = autoLoaded ? ConfigFile.Project : ConfigFile.Named;
  return loadBunfig(cmd, file, configPath, ctx, tool, Counts.Everything);
}

function reportBunfigLoadFailure(cmd: Tag, log: Log | null, err: BunfigErrorError): never {
  "use cold";
  reportBunfigLoadFailureAs(cmd, log, err, null);
}

/** `shown`: what the file is called, if that is not its name. */
function reportBunfigLoadFailureAs(cmd: Tag, log: Log | null, err: BunfigErrorError, shown: Bytes | null): never {
  "use cold";
  const log2 = log!;
  const isOfTool = cmd === Tag.LintCommand || cmd === Tag.FormatCommand;
  if (log2.hasAny()) {
    // `bun lint` and `bun fmt` print relative paths everywhere else, so do that here too.
    for (const location of log2.msgs.all()) {
      if (!isOfTool) continue;
      const location2 = location.data.location;
      if (location2 === null) continue;
      const buffer = pinned(Buf.of(shown ?? basename(location2.file)));
      location2.file = buffer.bytes();
    }
    log2.print(errorWriter());
    if (isOfTool) exit(exitCodeOfFailure(cmd));
    outputPrintError("\n");
  }
  outputErr(errorErrNameName(err), "failed to load bunfig");
  exit(exitCodeOfFailure(cmd));
}

export function loadConfig(cmd: Tag, userConfigPath_: Bytes | null, ctx: ContextData): true | ThrownBunfigErrorError {
  "use inline";
  return loadConfigForTool(cmd, userConfigPath_, ctx, null);
}

/** As `loadConfig`, for `bun lint` and `bun fmt`: `tool` is called with the file, if there is one. */
export function loadConfigForTool(
  cmd: Tag,
  userConfigPath_: Bytes | null,
  ctx: ContextData,
  tool: ((a: Expr) => void) | null,
): true | ThrownBunfigErrorError {
  // If running as a standalone executable with autoloadBunfig disabled, skip config loading
  // unless an explicit config path was provided via --config
  if (userConfigPath_ === null) {
    const graph = StandaloneModuleGraph.getRef();
    if (graph !== null) {
      if ((graph.flags & FLAGS_DISABLE_AUTOLOAD_BUNFIG) !== 0) return true;
    }
  }
  loadGlobalBunfig(cmd, ctx);
  let configPath_: Bytes = userConfigPath_ ?? NOTHING;
  let autoLoaded: boolean = false;
  if (configPath_.length === 0) {
    const holds =
      userConfigPath_ !== null ||
      ALWAYS_LOADS_CONFIG_AT_HAND[cmd] ||
      (cmd === Tag.AutoCommand &&
        (ctx.positionals.length === 0 ||
          (ctx.positionals.length !== 0 && defaultLoadersContainsKey(extension(ctx.positionals.room[0]))))) ||
      ((cmd === Tag.RunCommand || cmd === Tag.AutoCommand) &&
        (ctx.parallel || ctx.sequential || ctx.workspaces || ctx.filters.length !== 0));
    if (holds) {
      // "bun"
      // "bun file.js"
      // "bun [run] --filter/--workspaces/--parallel/--sequential": these
      // dispatch to their own runners right after argument parsing and
      // never reach the lazy load in `RunCommand.exec_with_cfg`. Loading
      // here keeps the `[run]` flags applied later in `Arguments.parse`
      // (`--bun`, `--elide-lines`, ...) ahead of the file.
      configPath_ = letters("bunfig.toml");
      autoLoaded = true;
    }
  }
  if (configPath_.length === 0) return true;
  let configPath: Pinned<GenericPath<Pinned<HeapBackend>>>;
  if (configPath_[0] === ch("/")) {
    configPath = GenericPath.fromU8(configPath_);
  } else {
    if (ctx.args.absoluteWorkingDir === null) {
      const secondbuf = pinned(pathBufferPoolGet());
      try {
        const n = caught(() => getcwd(secondbuf.buf), ThrownSysErrorError);
        if (n instanceof ThrownSysErrorError) return true;
        const cwdLen: usize = n;
        ctx.args.absoluteWorkingDir = kept(cut(secondbuf.buf, 0, cwdLen));
      } finally {
        secondbuf.drop();
      }
    }
    const cwd: Bytes | null = ctx.args.absoluteWorkingDir;
    if (cwd === null) unreachable();
    const configPath2 = pinned(GenericPath.resolve([cwd, cowDeref_U8s(typedSpelling(cwd, configPath_, fromPortable))]));
    configPath2.copyTrailingSepFrom(configPath_);
    configPath = configPath2;
  }
  let configPath2: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
  try {
    configPath2 = configPath.checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    configPath2 = e;
  }
  if (!!(configPath2 instanceof ThrownNameTooLong)) {
    return unreadableConfig(cmd, autoLoaded, SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_open).withPath(configPath_), configPath_);
  }
  if (!autoLoaded) ctx.testOptions.configFile = kept(configPath2.asSlice());
  const loadConfigPath = loadConfigPathForTool(cmd, autoLoaded, configPath2.asSlice(), ctx, tool);
  if (loadConfigPath instanceof ThrownBunfigErrorError) {
    const err = loadConfigPath.error;
    reportBunfigLoadFailure(cmd, ctx.log, err);
  }
  return true;
}

/** Whether `bun lint` or `bun fmt` goes on to the bunfig.toml of the directory above. */
export const enum Above {
  /** It has all that it looks for. */
  Unwanted,
  /** A file there that cannot be used ends the process. */
  Needed,
  /**
   * It has its own section and looks for one that it can do without. A file there that cannot be used ends the search: it
   * can be that of another project.
   */
  Optional,
}

/**
 * For `bun lint` and `bun fmt`, which have not found all that is for them in the working directory: has `tool` read the
 * bunfig.toml of each directory above it, from the nearest, for as long as it wants the next. It is called with the file and
 * its path from the working directory. Nothing else in these files counts.
 */
export function loadConfigAboveForTool(cmd: Tag, ctx: ContextData, above: Above, tool: (a: Expr, b: Bytes) => Above): true | null {
  const absoluteWorkingDir = ctx.args.absoluteWorkingDir;
  const cwd = absoluteWorkingDir !== null ? kept(absoluteWorkingDir) : null;
  if (cwd === null) return null;
  const shown = pinned(Buf.ofText("bunfig.toml"));
  let below: Pinned<GenericPath<Pinned<HeapBackend>>> = GenericPath.resolve([cwd, shown.bytes()]);
  for (;;) {
    const all = "../";
    const buf = pinned(new Buf());
    buf.reserve(3);
    for (let i = 0; i < 3; i++) buf.push(all.charCodeAt(i));
    shown.splice(0, 0, buf);
    const path = pinned(GenericPath.resolve([cwd, shown.bytes()]));
    // The root is its own parent.
    if (isSame(path.asSlice(), below.asSlice())) return null;
    const isOptional = above === Above.Optional;
    const read = (file: Expr): void => {
      above = tool(file, shown.bytes());
    };
    const said = ctx.log!.msgs.length;
    const result = loadBunfig(cmd, ConfigFile.Project, path.asSlice(), ctx, read, Counts.OnlyForTheTool);
    if (result instanceof ThrownBunfigErrorError) {
      const err = result.error;
      if (!isOptional) reportBunfigLoadFailureAs(cmd, ctx.log, err, shown.bytes());
      const log = ctx.log!;
      for (const it of log.msgs.drainFrom(said)) {
        const kind = it.kind;
        if (kind === Kind0.Err) log.errors = (log.errors - 1) >>> 0;
        else if (kind === Kind0.Warn) log.warnings = (log.warnings - 1) >>> 0;
      }
      return null;
    }
    if ((above as Above) === Above.Unwanted) return true;
    below = path;
  }
}

export function loadConfigWithCmdArgs(cmd: Tag, args: Args, ctx: ContextData): true | ThrownBunfigErrorError {
  return loadConfig(cmd, args.option(letters("--config")), ctx);
}
