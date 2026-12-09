"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { whileInstalling } from "../../../../rust/threads.ts";
import { ThrownInstallErrorError } from "../../../ahead.ts";
import { Subcommand } from "../../../install/package-manager.ts";
import { installWithManager as packageManagerInstallWithManagerInstallWithManager } from "../../../install/package-manager/install-with-manager.ts";
import { doInstallPackages, enableForceInstall } from "../../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../../install/package-manager/process-dependency-list.ts";
import { lookAtWhatIsInstalled } from "../package-install.ts";
import type { ContextData } from "../../../options-types/context.ts";

export function installWithManager(
  manager: PackageManager,
  ctx: ContextData,
  rootPackageJsonPath: Bytes,
  originalCwd: Bytes,
): true | ThrownInstallErrorError {
  return whileInstalling((): true | ThrownInstallErrorError => {
    const subcommand = manager.subcommand;
    const looks = !(subcommand === Subcommand.Dedupe || subcommand === Subcommand.Patch || subcommand === Subcommand.PatchCommit);
    if (doInstallPackages(manager.options.do_) && !enableForceInstall(manager.options.enable) && looks) lookAtWhatIsInstalled();
    return packageManagerInstallWithManagerInstallWithManager(manager, ctx, rootPackageJsonPath, originalCwd);
  });
}
