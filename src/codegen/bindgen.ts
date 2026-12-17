#!/usr/bin/env bun
// emitBindgen() in scripts/build/codegen.ts runs it.

import assert from "node:assert";
import path from "node:path";
import { readBuiltinUses } from "../../scripts/build/trim/builtin-uses.ts";
import {
  analyze,
  cppClasses,
  cppCounts,
  cppHeader,
  cppSource,
  cppTables,
  dts,
  rustForCrate,
  type SchemaFile,
} from "./bindgen-emit.ts";
import { loadSchemaFile, sortTypes } from "./bindgen-load.ts";
import { Guards } from "./builtins/guards.ts";
import { readOptions, writeOutputs, type Outputs } from "./generator.ts";

const { sources, typesOnly, codegenPath, typesPath, builtinUses } = readOptions({
  /** `<crate>=<a.bind.ts>` */
  sources: "list",
  /** `<b.bind.ts>` */
  typesOnly: "list?",
  codegenPath: "path",
  typesPath: "path",
  /** engine-directory.ts reads it. */
  engineDirectory: "path?",
  builtinUses: "path?",
});
/** Without the table of built-ins nothing is guarded, and nothing compiles the C++. */
const guards = new Guards(builtinUses ? readBuiltinUses(builtinUses) : { entries: [] });

const allFiles: SchemaFile[] = [];
for (const source of sources.sort()) allFiles.push(await loadSchemaFile(source));
allFiles.forEach(sortTypes);
/** What this build compiles. The types describe every schema. */
const files = allFiles.filter(file => !typesOnly.includes(`${file.origin.stem}.bind.ts`));
const owners = new Map<string, string>();
for (const file of files) {
  for (const { name } of [...file.types, ...file.natives]) {
    assert(!owners.has(name), `${owners.get(name)}.bind.ts and ${file.origin.stem}.bind.ts both export a type ${name}`);
    owners.set(name, file.origin.stem);
  }
  for (const { exportName } of file.functions) {
    if (!exportName) continue;
    assert(
      !owners.has(exportName),
      `export: ${exportName} is in ${owners.get(exportName)}.bind.ts and ${file.origin.stem}.bind.ts`,
    );
    owners.set(exportName, file.origin.stem);
  }
}
const tables = analyze(files);

/** What a schema is found to get wrong only as text is made of it. */
function emit<T>(file: SchemaFile, text: (file: SchemaFile, guards: Guards) => T): T {
  try {
    return text(file, guards);
  } catch (error) {
    throw new Error(`${file.origin.stem}.bind.ts: ${(error as Error).message}`, { cause: error });
  }
}
const outputs: Outputs = new Map();
for (const file of files) {
  outputs.set(path.join(codegenPath, `Generated${file.origin.namespace}.h`), emit(file, cppHeader));
  outputs.set(path.join(codegenPath, `Generated${file.origin.namespace}.cpp`), emit(file, cppSource));
}
outputs.set(path.join(codegenPath, "GeneratedBindings+Tables.h"), cppTables(tables));
outputs.set(path.join(codegenPath, "GeneratedBindings+Counts.h"), cppCounts(tables));
outputs.set(path.join(codegenPath, "GeneratedBindings+Classes.h"), cppClasses(tables));
for (const [crate, crateFiles] of Map.groupBy(files, file => file.origin.crate)) {
  outputs.set(path.join(codegenPath, `generated_bindgen_${crate}.rs`), rustForCrate(crateFiles));
}
outputs.set(path.join(typesPath, "Bindgen.d.ts"), dts(allFiles));
writeOutputs(outputs);
