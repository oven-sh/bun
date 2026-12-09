"use on demand";
import { ThrownInstallErrorError, runTasks as packageManagerRunTasksRunTasks } from "../../../ahead.ts";
import { type LogLevel, doInstallPackages } from "../../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../../install/package-manager/process-dependency-list.ts";
import type { Caller } from "../../../install/package-manager/run-tasks.ts";
import { giveUp } from "../package-install.ts";

/** Who gives up closes the directories that are being linked into. */
export function runTasks(
  manager: PackageManager,
  caller: Caller,
  installPeer: boolean,
  logLevel: LogLevel,
): true | ThrownInstallErrorError {
  const result = packageManagerRunTasksRunTasks(manager, caller, installPeer, logLevel);
  if (result instanceof ThrownInstallErrorError || !doInstallPackages(manager.options.do_)) giveUp();
  if (result instanceof ThrownInstallErrorError) return result;
  return true;
}
