"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { ThrownInstallErrorError, errorName } from "../../install/error.ts";
import { loadLockfileFromCwd } from "../../install/package-manager.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { performSecurityScanForAll, printSecurityAdvisories } from "../../install/package-manager/security-scanner.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import { packageManagerCommandHandleLoadLockfileErrorsFor } from "./package-manager-command.ts";

export function scanCommandExecWithManager(manager: PackageManager, originalCwd: Bytes): void {
  if (manager.options.securityScanner === null) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: no security scanner configured\n`);
    printTintedTo(
      Destination.Stdout,
      c =>
        `\nTo use 'bun pm scan', configure a security scanner in bunfig.toml:\n  [install.security]\n  scanner = "${c.cyan}package_name${c.r}"\n\nSecurity scanners can be npm packages that export a scanner object.\n`,
    );
    exit(1);
  }
  const p = package_json_version_with_sha;
  printTintedTo(Destination.Stderr, c => `${c.r}${c.b}bun pm scan ${c.r}${c.d}v${p}${c.r}\n`);
  flush();
  const loadResult = loadLockfileFromCwd(manager, true);
  packageManagerCommandHandleLoadLockfileErrorsFor(loadResult, manager.options.logLevel, "scan");
  const result = performSecurityScanForAll(manager, originalCwd);
  if (result instanceof ThrownInstallErrorError) {
    errGeneric("Could not perform security scan (<d>{s}<r>)", [errorName(result.error)]);
    exit(1);
  }
  const securityScanResults = result;
  if (securityScanResults !== null) {
    // `defer { var results_mut = results; results_mut.deinit(); }` — Drop handles it.
    printSecurityAdvisories(manager, securityScanResults);
    if (securityScanResults.hasAdvisories()) exit(1);
    printTintedTo(Destination.Stdout, c => `${c.green}No advisories found${c.r}\n`);
  }
  exit(0);
}
