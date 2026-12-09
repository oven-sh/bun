"use on demand";
import { letters } from "dough";
import { package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { ErrorKind as InstallErrorErrorKind, ThrownInstallErrorError } from "../../install/error.ts";
import { Subcommand, init } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { updatePackageJsonAndInstallWithManager } from "../../install/package-manager/update-package-jsonand-install.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { installWithManager } from "../../model/install/package-manager-real/install-with-manager.ts";
import type { ContextData } from "../../options-types/context.ts";
import { LOG } from "./index.ts";
import { analyzeDependenciesAndInstall } from "./pm-update-package-json.ts";
import {
  ErrorKind as RuntimeErrorErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorFromInstallErrorError,
} from "../error.ts";

export function installCommandExec(ctx: ContextData): void {
  "use tool";
  try {
    install(ctx);
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    installCommandHandleError(e.error);
  }
}

/** Out of line, so that the hot `bun install` dispatch in `exec` stays small in `.text`. */
export function installCommandHandleError(e: RuntimeErrorError): void {
  "use cold";
  if (
    e.kind === RuntimeErrorErrorKind.Install &&
    (e.value.kind === InstallErrorErrorKind.InstallFailed || e.value.kind === InstallErrorErrorKind.InvalidPackageJSON)
  ) {
    const log = LOG.value!;
    log.print(errorWriter());
    exit(1);
  }
  throw new ThrownRuntimeErrorError(e);
}

function install(ctx: ContextData): void {
  "use noinline";
  const cli = CommandLineArguments.parse(Subcommand.Install);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  if (cli.analyze) {
    analyzeDependenciesAndInstall(ctx, cli, letters("install"), installWithCli);
    return;
  }
  installWithCli(ctx, cli);
}

function installWithCli(ctx: ContextData, cli: Pinned<CommandLineArguments>): void {
  "use noinline";
  const subcommand = cli.positionals.length > 1 ? Subcommand.Add : Subcommand.Install;
  // TODO(dylan-conway): print `bun install <version>` or `bun add <version>` before logs from `init`.
  // and cleanup install/add subcommand usage
  let e: ThrownInstallErrorError;
  const result = init(ctx, cli, Subcommand.Install);
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const [manager, originalCwd] = result;
  // switch to `bun add <package>`
  if ((subcommand as Subcommand) === Subcommand.Add) {
    manager.subcommand = Subcommand.Add;
    if (manager.options.shouldPrintCommandName()) {
      const p = package_json_version_with_sha;
      printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun add ${c.r}${c.d}v${p}${c.r}\n`);
      flush();
    }
    const result = updatePackageJsonAndInstallWithManager(manager, ctx, originalCwd);
    let e: ThrownInstallErrorError;
    if (result instanceof ThrownInstallErrorError) {
      e = result;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
    }
    return;
  }
  if (manager.options.shouldPrintCommandName()) {
    const p = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun install ${c.r}${c.d}v${p}${c.r}\n`);
    flush();
  }
  const result2 = installWithManager(manager, ctx, manager.rootPackageJsonPath, originalCwd);
  let e2: ThrownInstallErrorError;
  if (result2 instanceof ThrownInstallErrorError) {
    e2 = result2;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  }
  if (manager.anyFailedToInstall) exit(1);
}
