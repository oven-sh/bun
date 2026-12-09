"use on demand";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { type Source, toSource } from "../../ast/index.ts";
import { escapeControlCharsFmt_BStr } from "../../bun-core/fmt.ts";
import { crash, package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, errGeneric, errSys, printTintedTo } from "../../bun-core/output.ts";
import { immutableIndexOfChar, isNpmPackageName } from "../../bun-core/string/immutable.ts";
import { zBoxAsBytes, zBoxAsZstr, zStrToZbox } from "../../bun-core/util.ts";
import { systemErrnoFmt } from "../../errno/index.ts";
import { SystemErrno, ThrownSystemErrno } from "../../errno/linux-errno.ts";
import { FEATURES_FOLDER } from "../../install-types/resolver-hooks.ts";
import { Linker, Tag } from "../../install/bin.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorName } from "../../install/error.ts";
import { Lockfile } from "../../install/lockfile.ts";
import { Package } from "../../install/lockfile/package.ts";
import { FromFrom, Subcommand, logMut, packageManagerRealInit } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { attemptToCreatePackageJson, setupGlobalDir } from "../../install/package-manager/package-manager-directories.ts";
import { LogLevel, openGlobalDir } from "../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { updatePackageJsonAndInstallWithManager } from "../../install/package-manager/update-package-jsonand-install.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { initEmpty } from "../../model/install/lockfile-real.ts";
import type { ContextData } from "../../options-types/context.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError } from "../error.ts";
import { Dir, OpenDirOptions } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { getFdPathOwned } from "../../sys/index.ts";

export function linkCommandExec(ctx: ContextData): void {
  "use tool";
  link(ctx);
}

/** The setup that `bun link` and `bun unlink` have in common. */
export function initForLink(ctx: ContextData, subcommand: Subcommand): [PackageManager, Bytes] {
  const cli = CommandLineArguments.parse(subcommand);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const result = packageManagerRealInit(ctx, cli, subcommand);
  let manager: PackageManager;
  let originalCwd: Bytes;
  if (!(result instanceof ThrownInstallErrorError)) {
    manager = result[0];
    originalCwd = result[1];
  } else if (result instanceof ThrownInstallErrorError && result.error.kind === ErrorKind.MissingPackageJSON && !cli.dryRun) {
    const attempt = attemptToCreatePackageJson();
    let e: ThrownInstallErrorError;
    if (attempt instanceof ThrownInstallErrorError) {
      e = attempt;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
    }
    const init2 = packageManagerRealInit(ctx, cli, subcommand);
    let e2: ThrownInstallErrorError;
    if (init2 instanceof ThrownInstallErrorError) {
      e2 = init2;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
    }
    manager = init2[0];
    originalCwd = init2[1];
  } else {
    if (!(result instanceof ThrownInstallErrorError)) unreachable();
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(result.error));
  }
  if (manager.options.shouldPrintCommandName()) {
    const p = FromFrom(subcommand);
    const p2 = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun ${p} ${c.r}${c.d}v${p2}${c.r}\n`);
    flush();
  }
  // Print the messages from loading the config files, because nothing below does.
  if (logMut(manager).hasAny()) {
    logMut(manager).print(errorWriter());
    logMut(manager).reset();
  }
  return [manager, originalCwd];
}

/** Parses the nearest package.json into an empty lockfile. Exits unless its name is a valid package name. */
export function loadPackageForLink(manager: PackageManager, verb: string): [Lockfile, Pinned<Package<u64>>] {
  const lockfile = Lockfile.default();
  const package_ = pinned(Package.default());
  // A copy: the source borrows its path while `parse` below borrows `manager` mutably.
  const packageJsonPath = zStrToZbox(zBoxAsZstr(manager.originalPackageJsonPath));
  const s = caught((): Pinned<Source> => toSource(zBoxAsZstr(packageJsonPath), false), ThrownSysErrorError);
  if (s instanceof ThrownSysErrorError) {
    const e = s.error;
    errGeneric('failed to read "{}" for {}: {}', [asUtf8(zBoxAsBytes(manager.originalPackageJsonPath)), verb, asUtf8(e.getName())]);
    crash();
  }
  initEmpty(lockfile);
  const log = logMut(manager);
  const parse = package_.parse_5(lockfile, manager, log, s, true, FEATURES_FOLDER);
  let e: ThrownInstallErrorError;
  if (parse instanceof ThrownInstallErrorError) {
    e = parse;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const name = lockfile.str(package_.name);
  if (name.length === 0) {
    if (manager.options.logLevel !== LogLevel.Silent) {
      const p = s.path.text;
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} package.json missing "name" ${c.d}in "${asUtf8(p)}"${c.r}\n`);
    }
    crash();
  }
  if (!isNpmPackageName(name)) {
    if (manager.options.logLevel !== LogLevel.Silent) {
      const p = name;
      const packageJsonSourceP = s.path.text;
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error:${c.r} invalid package.json name "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" ${c.d}in "${asUtf8(packageJsonSourceP)}"${c.r}\n`,
      );
    }
    crash();
  }
  return [lockfile, package_.copy()];
}

/** `--dry-run` ends the command here, before the global directory is touched. */
export function exitIfDryRun(manager: PackageManager, verb: string, name: Bytes): void {
  if (!manager.options.dryRun) return;
  if (manager.options.logLevel !== LogLevel.Silent) {
    printTintedTo(Destination.Stdout, c => `${c.r}${c.d}dry run:${c.r} would ${verb} "${asUtf8(name)}"\n`);
  }
  flush();
  exit(0);
}

/** Opens the global directory (kept in `manager.globalDir`) and its `node_modules`, which it creates. */
export function openGlobalNodeModules(manager: PackageManager, ctx: ContextData): Pinned<Dir> {
  const install_ = ctx.install;
  const explicitGlobalDir = install_ !== null ? (install_.globalDir ?? NOTHING) : NOTHING;
  const result = openGlobalDir(explicitGlobalDir);
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const next = Dir.fromFd(result);
  const old = manager.globalDir;
  if (old !== null) old.drop();
  manager.globalDir = next;
  const result2 = setupGlobalDir(manager, ctx);
  let e2: ThrownInstallErrorError;
  if (result2 instanceof ThrownInstallErrorError) {
    e2 = result2;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  }
  const d = caught(() => manager.globalDir!.makeOpenPath(letters("node_modules"), OpenDirOptions.default()), ThrownSysErrorError);
  if (!(d instanceof ThrownSysErrorError)) return d;
  const e3 = d.error;
  if (manager.options.logLevel !== LogLevel.Silent) {
    const p = e3.getName();
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error:${c.r} failed to create node_modules in the global directory: ${asUtf8(p)}\n`,
    );
  }
  crash();
}

/** Links the package's bins into the global bin dir, or (`unlink`) removes them from it. */
export function linkGlobalBins(
  manager: PackageManager,
  nodeModules: Pinned<Dir>,
  lockfile: Lockfile,
  package_: Pinned<Package<u64>>,
  unlink: boolean,
): InstallErrorError | null {
  if (package_.bin.tag === Tag.None) return null;
  const name = lockfile.str(package_.name);
  const nodeModulesPath = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => getFdPathOwned(nodeModules.fd), ThrownSysErrorError);
  if (nodeModulesPath instanceof ThrownSysErrorError) {
    const e = nodeModulesPath.error;
    if (manager.options.logLevel !== LogLevel.Silent) errSys(e, "failed to link binary");
    crash();
  }
  const bin = package_.bin;
  const nodeModulesPath2 = nodeModulesPath.asSlice();
  const binLinker = pinned(
    new Linker(
      bin,
      /* targetNodeModulesPath */ null,
      name,
      /* seen */ null,
      nodeModulesPath2,
      name,
      manager.options.binPath,
      /* stringBuf */ lockfile.buffers.stringBytes.bytes(),
      /* externStringBuf */ lockfile.buffers.externStrings.all(),
      /* isBehindLink */ false,
      /* err */ null,
      /* skippedDueToMissingBin */ false,
    ),
  );
  if (unlink) binLinker.unlink(true);
  else binLinker.link(true);
  return binLinker.err;
}

function link(ctx: ContextData): void {
  const [manager, originalCwd] = initForLink(ctx, Subcommand.Link);
  // `Global.exit` below runs no destructors.
  if (manager.options.positionals.length === 1) {
    // bun link
    const loadPackage = loadPackageForLink(manager, "linking");
    const lockfile = loadPackage[0];
    const package_ = pinned(loadPackage[1].copy());
    const name = lockfile.str(package_.name);
    exitIfDryRun(manager, "link", name);
    const nodeModules = openGlobalNodeModules(manager, ctx);
    try {
      failureOf(() => nodeModules.deleteTree(name), ThrownSysErrorError);
      // create scope if specified
      if (name[0] === ch("@")) {
        const i = immutableIndexOfChar(name, ch("/"));
        if (i !== null) {
          const result = failureOf(() => nodeModules.makeDir(name.subarray(0, i)), ThrownSystemErrno);
          if (result instanceof ThrownSystemErrno) {
            const e = result.error;
            if (e !== SystemErrno.EEXIST) {
              if (manager.options.logLevel !== LogLevel.Silent) {
                printTintedTo(
                  Destination.Stderr,
                  c =>
                    `${c.r}${c.red}error:${c.r} failed to create the scope folder in the global directory: ${formatted(f => systemErrnoFmt(e, f))}\n`,
                );
              }
              crash();
            }
          }
        }
      }
      let result: true | ThrownSysErrorError;
      try {
        const self = pinned(GenericPath.fromTopLevelDir());
        nodeModules.symLink(self.asSlice(), name, true);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const e = result.error;
        // is_directory
        if (manager.options.logLevel !== LogLevel.Silent) {
          const p = e.getName();
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error:${c.r} failed to create a symlink in the global node_modules: ${asUtf8(p)}\n`,
          );
        }
        crash();
      }
      const e = linkGlobalBins(manager, nodeModules, lockfile, package_, false);
      if (e !== null) {
        if (manager.options.logLevel !== LogLevel.Silent) {
          const p = errorName(e);
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} failed to link the package's bin: ${p}\n`);
        }
        crash();
      }
      flush();
      if (manager.options.logLevel !== LogLevel.Silent) {
        printTintedTo(
          Destination.Stdout,
          c =>
            `${c.r}${c.green}Success!${c.r} Registered "${asUtf8(name)}"\n\nTo use ${asUtf8(name)} in a project, run:\n  ${c.cyan}bun link ${asUtf8(name)}${c.r}\n\nOr add it in dependencies in your package.json file:\n  ${c.cyan}"${asUtf8(name)}": "link:${asUtf8(name)}"${c.r}\n`,
        );
      }
      flush();
      exit(0);
    } finally {
      nodeModules.drop();
    }
    unreachable();
  }
  // bun link lodash
  let e: ThrownInstallErrorError;
  const result = updatePackageJsonAndInstallWithManager(manager, ctx, originalCwd);
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
}
