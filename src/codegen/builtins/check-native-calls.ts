// Holds the native sources to the callers that host/ lists. The table does not depend on what they contain.
import { globSources } from "../../../scripts/glob-sources.ts";
import { readOptions, writeOutputs } from "../generator.ts";
import { checkNativeCalls } from "./collect-registrations.ts";
import { Problems } from "./declarations.ts";
import { hostDeclarationFiles, loadDeclarationFiles } from "./load-declaration-files.ts";
import { exitWithError, ownBunRoot } from "./options.ts";

export async function checkNativeCallsIn(bunRoot: string, problems: Problems): Promise<void> {
  const written = await loadDeclarationFiles(hostDeclarationFiles(bunRoot), "Host", bunRoot);
  const nativeFiles = [...globSources("nativeModuleLoadSites"), ...globSources("nativeCallSites")];
  checkNativeCalls(bunRoot, nativeFiles, written, problems);
}

async function main(): Promise<void> {
  const { stamp } = readOptions({ stamp: "path", /** engine-directory.ts reads it. */ engineDirectory: "path?" });
  const problems = new Problems();
  await checkNativeCallsIn(ownBunRoot, problems);
  problems.throwIfAny();
  writeOutputs(new Map([[stamp, ""]]));
}

if (import.meta.main) main().catch(exitWithError);
