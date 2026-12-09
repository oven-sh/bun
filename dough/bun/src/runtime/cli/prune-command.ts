"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError } from "../../install/error.ts";
import { Subcommand, init } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { logLevelIsSilent } from "../../install/package-manager/package-manager-options.ts";
import { prune } from "../../install/prune.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError } from "../error.ts";

export function pruneCommandExec(ctx: ContextData): void {
  "use tool";
  const cli = CommandLineArguments.parse(Subcommand.Prune);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  // positionals[0] is "prune" itself
  if (cli.positionals.length > 1) {
    errGeneric("bun prune does not take arguments, it always prunes the whole node_modules");
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun prune --help' for more information\n`);
    exit(1);
  }
  const result = init(ctx, cli, Subcommand.Prune);
  if (result instanceof ThrownInstallErrorError) {
    if (result instanceof ThrownInstallErrorError && result.error.kind === ErrorKind.MissingPackageJSON) {
      if (!logLevelIsSilent(cli.logLevel)) errGeneric("missing package.json, nothing to prune");
      exit(1);
    }
    if (!(result instanceof ThrownInstallErrorError)) unreachable();
    const err: InstallErrorError = result.error;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(err));
  }
  const v = result;
  const manager = v[0];
  const originalCwd: Bytes = v[1];
  if (manager.options.shouldPrintCommandName()) {
    const p = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun prune ${c.r}${c.d}v${p}${c.r}\n\n`);
    flush();
  }
  const managerPrune = prune(manager, originalCwd);
  let e2: ThrownInstallErrorError;
  if (managerPrune instanceof ThrownInstallErrorError) {
    e2 = managerPrune;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  }
}
