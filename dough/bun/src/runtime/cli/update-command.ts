"use on demand";
import { ThrownInstallErrorError } from "../../install/error.ts";
import { Subcommand } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import type { ContextData } from "../../options-types/context.ts";
import { updatePackageJsonAndInstallCatchError } from "./pm-update-package-json.ts";
import { updateInteractiveCommandExec } from "./update-interactive-command.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError } from "../error.ts";

export function updateCommandExec(ctx: ContextData): void {
  "use tool";
  const result = CommandLineArguments.parse(Subcommand.Update);
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  if (result.interactive) updateInteractiveCommandExec(ctx);
  else updatePackageJsonAndInstallCatchError(ctx, Subcommand.Update);
}
