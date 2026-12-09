"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, enableColorFor, printStartEndStdout, printTintedTo, printTo } from "../../bun-core/output.ts";
import { zBoxAsZstr } from "../../bun-core/util.ts";
import { ThrownInstallErrorError } from "../../install/error.ts";
import { logMut } from "../../install/package-manager.ts";
import { getCacheDirectory } from "../../install/package-manager/package-manager-directories.ts";
import { logLevelIsVerbose } from "../../install/package-manager/package-manager-options.ts";
import { fetch } from "../../install/package-manager/populate-package-cache.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import type { ContextData } from "../../options-types/context.ts";
import { withoutTrailingSep } from "../../paths/index.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError } from "../error.ts";

export function exec(ctx: ContextData, pm: PackageManager, originalCwd: Bytes): void {
  "use tool";
  // False with `--silent` and `--no-summary`. Read it now, because `fetch` clears the flag.
  const printSummary = pm.options.shouldPrintCommandName();
  // Read before calling `fetch`, which sets `dryRun` for its own use.
  const dryRun = pm.options.dryRun;
  if (printSummary) {
    const p = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun pm fetch ${c.r}${c.d}v${p}${c.r}\n\n`);
    flush();
  }
  const startTime = ctx.startTime;
  const result = fetch(pm, ctx, originalCwd);
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  logMut(pm).print(errorWriter());
  if (logMut(pm).hasErrors() || pm.anyFailedToInstall) exit(1);
  // Nothing is linked or run here, so the scan is left to the command that links.
  if (pm.options.securityScanner !== null && logLevelIsVerbose(pm.options.logLevel)) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} packages are not scanned until ${c.b}bun install${c.r} runs the security scanner\n`,
    );
  }
  if (!printSummary) return;
  if (result.fetched > 0) {
    const p = dryRun ? "Would fetch" : "Fetched";
    const p2 = result.fetched === 1 ? "" : "s";
    const p3 = result.fetched;
    printTintedTo(Destination.Stdout, c => `${c.green}${p} ${p3} package${p2}${c.r} into cache `);
  } else if (result.alreadyCached > 0) {
    const p = result.alreadyCached === 1 ? "" : "s";
    const p2 = result.alreadyCached as u32;
    printTintedTo(Destination.Stdout, c => `${c.green}Done${c.r}! ${p2} package${p} already in cache `);
  } else if (enableColorFor(Destination.Stdout)) {
    printTo(Destination.Stdout, "\u001b[32mDone\u001b[0m! No packages to fetch ");
  } else {
    printTo(Destination.Stdout, "Done! No packages to fetch ");
  }
  printStartEndStdout(startTime, nanoTimestamp());
  printTintedTo(Destination.Stdout, c => `${c.r}\n`);
  const cacheDir: Bytes = withoutTrailingSep(zBoxAsZstr(getCacheDirectory(pm).path));
  printTintedTo(Destination.Stdout, c => `${c.d}Cache: ${asUtf8(cacheDir)}${c.r}\n`);
  flush();
}
