"use on demand";
import { unreachable } from "../../../rust/core.ts";
import { package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError } from "../../install/error.ts";
import { Subcommand, init } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import { installWithManager } from "../../model/install/package-manager-real/install-with-manager.ts";
import type { ContextData } from "../../options-types/context.ts";
import { installCommandHandleError } from "./install-command.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError } from "../error.ts";

export function dedupeCommandExec(ctx: ContextData): void {
  "use tool";
  const cli = CommandLineArguments.parse(Subcommand.Dedupe);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  // positionals[0] is "dedupe" itself
  if (cli.positionals.length > 1) {
    errGeneric("bun dedupe does not take arguments, it always deduplicates the whole lockfile");
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun dedupe --help' for more information\n`);
    exit(1);
  }
  const result = init(ctx, cli, Subcommand.Dedupe);
  if (result instanceof ThrownInstallErrorError) {
    if (result instanceof ThrownInstallErrorError && result.error.kind === ErrorKind.MissingPackageJSON) {
      errGeneric("missing package.json, nothing to dedupe");
      exit(1);
    }
    if (!(result instanceof ThrownInstallErrorError)) unreachable();
    const err: InstallErrorError = result.error;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(err));
  }
  const [manager, originalCwd] = result;
  if (manager.options.shouldPrintCommandName()) {
    const p = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun dedupe ${c.r}${c.d}v${p}${c.r}\n`);
    flush();
  }
  const install = installWithManager(manager, ctx, manager.rootPackageJsonPath, originalCwd);
  if (install instanceof ThrownInstallErrorError) {
    installCommandHandleError(errorFromInstallErrorError(install.error));
    return;
  }
  if (manager.anyFailedToInstall) exit(1);
}
