"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { pinned } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { crash } from "../../bun-core/global.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { ISLNK } from "../../bun-core/util.ts";
import type { Lockfile } from "../../install/lockfile.ts";
import type { Package } from "../../install/lockfile/package.ts";
import { Subcommand } from "../../install/package-manager.ts";
import { globalLinkDirPath } from "../../install/package-manager/package-manager-directories.ts";
import { LogLevel } from "../../install/package-manager/package-manager-options.ts";
import { exit } from "../../model/core.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import type { ContextData } from "../../options-types/context.ts";
import { GenericPath } from "../../paths/path.ts";
import { exitIfDryRun, initForLink, linkGlobalBins, loadPackageForLink, openGlobalNodeModules } from "./link-command.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { lstat } from "../../sys/index.ts";

export function unlinkCommandExec(ctx: ContextData): void {
  "use tool";
  const manager = initForLink(ctx, Subcommand.Unlink)[0];
  if (manager.options.positionals.length !== 1) {
    if (manager.options.logLevel !== LogLevel.Silent) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} bun unlink doesn't take a package name yet\n`);
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Run bun unlink in the linked package's own folder\n`);
    }
    crash();
  }
  const loadPackage: [Lockfile, Pinned<Package<u64>>] = loadPackageForLink(manager, "unlinking");
  const lockfile = loadPackage[0];
  const package_ = pinned(loadPackage[1].copy());
  const name: Bytes = lockfile.str(package_.name);
  const linkPath = pinned(GenericPath.resolve([globalLinkDirPath(manager), name]));
  const result = caught((): Pinned<Stat> => lstat(linkPath.asSlice()), ThrownSysErrorError);
  if (!(!(result instanceof ThrownSysErrorError) && ISLNK(result.stMode))) {
    printTintedTo(
      Destination.Stdout,
      c => `${c.r}${c.green}success:${c.r} package "${asUtf8(name)}" is not globally linked, so there's nothing to do.\n`,
    );
    exit(0);
  }
  exitIfDryRun(manager, "unlink", name);
  const nodeModules = openGlobalNodeModules(manager, ctx);
  try {
    linkGlobalBins(manager, nodeModules, lockfile, package_, true);
    const result = failureOf(() => nodeModules.deleteTree(name), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const e = result.error;
      if (manager.options.logLevel !== LogLevel.Silent) {
        const p = e.getName();
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error:${c.r} failed to remove the package from the global directory: ${asUtf8(p)}\n`,
        );
      }
      crash();
    }
    printTintedTo(Destination.Stdout, c => `${c.r}${c.green}success:${c.r} unlinked package "${asUtf8(name)}"\n`);
    exit(0);
  } finally {
    nodeModules.drop();
  }
  unreachable();
}
