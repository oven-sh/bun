"use on demand";
import { Subcommand } from "../../install/package-manager.ts";
import type { ContextData } from "../../options-types/context.ts";
import { updatePackageJsonAndInstallCatchError } from "./pm-update-package-json.ts";

export function patchCommitCommandExec(ctx: ContextData): void {
  "use tool";
  updatePackageJsonAndInstallCatchError(ctx, Subcommand.PatchCommit);
}
