// Prints the path of each property that native code fills with a value that nothing describes, as a JSON array.
// values-of-properties.test.ts runs it with --prebuilt-generated=<dir>, and with --engine-directory=<dir> for src/codegen/engine-directory.ts.
import { basename, resolve } from "node:path";
import { crateOf } from "../../../scripts/build/codegen.ts";
import { globAllSources } from "../../../scripts/glob-sources.ts";
import { undescribedProperties } from "../../../src/codegen/builtins/check-dependencies.ts";
import { buildTable } from "../../../src/codegen/builtins/index.ts";
import { compareBytes } from "../../../src/codegen/builtins/paths.ts";

const flag = "--prebuilt-generated=";
const prebuiltGenerated = process.argv.find(argument => argument.startsWith(flag))?.slice(flag.length);
if (prebuiltGenerated === undefined) throw new Error(`${flag}<dir> is missing`);

const schemas = globAllSources().bindgen;
// The options of a build without assertions, as src/codegen/builtins/index.ts reads them off its command line.
const { model } = await buildTable({
  bunRoot: resolve(import.meta.dir, "..", "..", ".."),
  javaScriptCore: null,
  prebuiltGenerated: resolve(prebuiltGenerated),
  target: "Linux",
  bindgenSources: schemas.map(schema => `${crateOf(schema)}=${schema}`).sort(compareBytes),
  typesOnly: schemas.filter(schema => schema.endsWith("_test.bind.ts")).map(schema => basename(schema)),
});
console.log(JSON.stringify(undescribedProperties(model).map(builtin => builtin.text)));
