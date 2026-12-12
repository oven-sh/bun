import fs from "node:fs";
import path from "node:path";
import { census, censusOfText } from "../builtin-name-census.ts";
import { jscNames } from "../builtin-names.ts";
import { functionFiles, locate, sourceFiles } from "../builtins-manifest-model.ts";
import { readOptions, writeOutputs } from "../generator.ts";
import { isHidden } from "../helpers.ts";
import { enumDefines, globalsToPrefix, numberedClasses, numberedErrorCodes } from "../replacements.ts";
import type { SyntaxUses } from "./build-syntax.ts";
import { Problems } from "./declarations.ts";
import { serialize } from "./handover.ts";
import type { ModelEngineFile } from "./model.ts";
import { engineFlags, engineOptionsOf, exitWithError, loadEngine, ownBunRoot } from "./options.ts";
import { compareBytes } from "./paths.ts";
import { errorKinds, type IntrinsicPosition } from "./vocabulary.ts";

// The private names of src/aot/prelude. Plain Bun never runs that code, so src/js/builtins/BunBuiltinNames.h does not list them. The prelude alone reads and writes them, never native code.
const preludePrivateNames = ["nextPosition", "steppedText"];

function hostSourceFiles(bunRoot: string): string[] {
  const prelude = path.join(bunRoot, "src/aot/prelude");
  const preludeFiles = fs
    .readdirSync(prelude, { withFileTypes: true })
    .filter(entry => entry.isFile() && !isHidden(entry.name) && entry.name.endsWith(".ts"))
    .map(entry => entry.name)
    .sort(compareBytes);
  const library = [...sourceFiles, ...functionFiles].map(locate);
  return [...library, ...preludeFiles.map(name => path.join(prelude, name))];
}

export function collectSyntaxUses(bunRoot: string, engineFiles: readonly ModelEngineFile[]): SyntaxUses {
  const names = new Map<string, Set<IntrinsicPosition>>();
  const engineUses = engineFiles.flatMap(({ name, text }) => censusOfText(name, text));
  for (const { name, position } of [...census(hostSourceFiles(bunRoot)), ...engineUses]) {
    if (Object.hasOwn(enumDefines, name)) continue;
    const positions = names.get(name);
    if (positions === undefined) names.set(name, new Set([position]));
    else positions.add(position);
  }
  const bunNames = fs.readFileSync(path.join(bunRoot, "src/js/builtins/BunBuiltinNames.h"), "utf8");
  return {
    names,
    prefixedGlobals: [...globalsToPrefix, ...errorKinds, "USES_THREADS"],
    privateNames: [
      ...jscNames.private,
      ...Array.from(bunNames.matchAll(/^\s*macro\((\w+)\)/gm), match => match[1]),
      ...preludePrivateNames,
    ],
    modulePrivateNames: [
      ...Array.from(
        bunNames
          .slice(bunNames.indexOf("#define BUN_MODULE_PRIVATE_IDENTIFIERS_EACH_PROPERTY_NAME"))
          .matchAll(/^\s*macro\((\w+)\)/gm),
        match => match[1],
      ),
      ...preludePrivateNames,
    ],
    errorCodes: numberedErrorCodes,
    inheritableClasses: numberedClasses,
  };
}

async function main(): Promise<void> {
  const { output, ...flags } = readOptions({ ...engineFlags, output: "path" });
  const problems = new Problems();
  const { engineFiles } = await loadEngine(engineOptionsOf(flags), problems);
  problems.throwIfAny();
  writeOutputs(new Map([[output, serialize(collectSyntaxUses(ownBunRoot, engineFiles))]]));
}

if (import.meta.main) main().catch(exitWithError);
