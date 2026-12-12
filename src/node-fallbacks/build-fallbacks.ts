import { builtinModules } from "node:module";
import { basename, join } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import { readOptions, writeOutputs, type Outputs } from "../codegen/generator.ts";

const { outputPath, sources } = readOptions({ outputPath: "path", sources: "paths" });
// The comments of a bundle name its files from here.
process.chdir(import.meta.dirname);

const names = sources.map(source => basename(source));
const outputs: Outputs = new Map();

for (const name of names) {
  const {
    outputs: [output],
  } = await Bun.build({
    entrypoints: [name],
    define: { "process.env.NODE_DEBUG": "false", "process.env.READABLE_STREAM": "'enable'", global: "globalThis" },
    minify: { syntax: true, whitespace: true },
    format: name.includes("stream") ? "cjs" : "esm",
    target: "node",
    external: builtinModules.concat(names.filter(other => other !== name)).flatMap(b => [`node:${b}`, b]),
  });

  // This is very brittle. But that should be okay for our usecase
  let outfile = (await output.text())
    .replaceAll("__require(", "require(")
    .replaceAll("import.meta.url", "''")
    .replaceAll("createRequire", "")
    .replaceAll("global.process", "require('process')")
    .trim();

  while (outfile.startsWith("import{")) {
    outfile = outfile.slice(outfile.indexOf(";") + 1);
  }

  if (outfile.includes('"node:module"')) {
    console.log(outfile);
    throw new Error("Unexpected import in " + name);
  }

  if (outfile.includes("import.meta")) {
    throw new Error("Unexpected import.meta in " + name);
  }

  if (outfile.includes(".$apply")) {
    throw new Error("$apply is not supported in browsers (while building " + name + ")");
  }

  if (outfile.includes(".$call")) {
    throw new Error("$call is not supported in browsers (while building " + name + ")");
  }

  if (
    outfile.includes("$isObject(") ||
    outfile.includes("$isPromise(") ||
    outfile.includes("$isUndefinedOrNull(") ||
    outfile.includes("$newPromiseCapability(")
  ) {
    throw new Error("Unsupported function in " + name);
  }

  const bytes = Buffer.from(outfile);
  outputs.set(join(outputPath, name), bytes);
  // Release builds embed the zstd-compressed copy (see
  // src/resolver/node_fallbacks.rs) so the ~1 MB of polyfill text doesn't
  // sit uncompressed in the binary; debug builds keep reading the plain
  // `.js` at runtime.
  outputs.set(
    join(outputPath, `${name}.zst`),
    zstdCompressSync(bytes, { params: { [constants.ZSTD_c_compressionLevel]: 19 } }),
  );
}

const reactRefresh = await Bun.build({
  entrypoints: ["node_modules/react-refresh/cjs/react-refresh-runtime.development.js"],
  target: "browser",
  format: "cjs",
  minify: true,
  define: { "process.env.NODE_ENV": '"development"' },
});
outputs.set(join(outputPath, "react-refresh.js"), Buffer.from(await reactRefresh.outputs[0].arrayBuffer()));

writeOutputs(outputs);
