// Bundles the dev server's runtimes (src/runtime/bake/hmr-runtime-*.ts).
import assert from "node:assert";
import { realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { readOptions, writeOutputs, type Outputs } from "./generator.ts";

const { codegenPath, debug, ...options } = readOptions({ sources: "path", codegenPath: "path", debug: "flag" });
// Bun 1.4.4 finds no key of `files` whose drive letter is in lower case.
const sources = realpathSync.native(options.sources);
// The comments of a bundle name its files from here.
process.chdir(sources);

async function bundle(config: Bun.BuildConfig): Promise<string> {
  const { outputs } = await Bun.build(config);
  assert(outputs.length === 1, `${config.entrypoints[0]} must bundle to a single file`);
  return outputs[0].text();
}

/** The globals of each runtime that become parameters of the function around it. */
const parameters = {
  client: ["unloadedModuleRegistry", "config"],
  server: ["unloadedModuleRegistry", "config", "server_exports", "$separateSSRGraph", "$importMeta"],
  error: [],
} as const;
type Runtime = keyof typeof parameters;

async function bundleRuntime(runtime: Runtime, overlayCss: string): Promise<string> {
  const side = runtime === "error" ? "client" : runtime;
  const target = side === "server" ? "bun" : "browser";
  let code = await bundle({
    entrypoints: [join(sources, `hmr-runtime-${runtime}.ts`)],
    define: {
      side: JSON.stringify(side),
      IS_ERROR_RUNTIME: String(runtime === "error"),
      IS_BUN_DEVELOPMENT: String(debug),
      OVERLAY_CSS: JSON.stringify(overlayCss),
    },
    minify: { syntax: !debug },
    target,
    drop: debug ? [] : ["ASSERT", "DEBUG"],
    conditions: [side],
  });
  const { exports } = new Bun.Transpiler({ loader: "js" }).scan(code);
  if (exports.length > 0) {
    throw new Error(
      `the runtime is the body of a function, but it exports ${exports.join(", ")}. A CommonJS module exports default.`,
    );
  }

  // A second pass is used to convert global variables into parameters, while
  // allowing for renaming to properly function when minification is enabled.
  const inNames = parameters[runtime].join(",");
  const secondPass = join(sources, `.runtime-${runtime}.generated.ts`);
  code = await bundle({
    entrypoints: [secondPass],
    files: { [secondPass]: runtime === "error" ? code : `__marker__;let ${inNames};__marker__(${inNames});\n${code};` },
    minify: !debug,
    drop: debug ? [] : ["DEBUG"],
    target,
  });
  code = code.replace(`// ${basename(secondPass)}`, "").trim();

  if (runtime !== "error") {
    let names = "";
    code = code
      .replace(/(\n?)\s*__marker__.*__marker__\((.+?)\);\s*/s, (_, newline, captured) => {
        names = captured;
        return newline;
      })
      .trim();
    const outNames = names.split(",").map(name => name.trim());
    assert(outNames.length === parameters[runtime].length, `expected names for ${inNames}, got ${names}`);

    if (debug) code = "\n  " + code.replace(/\n/g, "\n  ") + "\n";
    if (code.endsWith(";")) code = code.slice(0, -1);

    if (runtime === "server") {
      const [unloadedModuleRegistry, config, serverExports, separateSSRGraph, importMeta] = outNames;
      code = debug ? `${code}  return ${serverExports};\n` : `${code};return ${serverExports};`;
      code = code.replaceAll("import.meta", () => importMeta).replaceAll(importMeta + ".hot", "import.meta.hot");
      code = `let ${unloadedModuleRegistry}={},${config}={separateSSRGraph:${separateSSRGraph}},${serverExports};${code}`;
      const params = `${separateSSRGraph},${importMeta}`;
      code = debug ? `((${params}) => {${code}})\n` : `((${params})=>{${code}})\n`;
    } else {
      code = debug ? `(async (${names}) => {${code}})({\n` : `(async(${names})=>{${code}})({`;
    }
  }

  if (side === "client" && code.match(/\beval\(|,\s*eval\s*\)/)) {
    throw new Error(
      "eval is not allowed in the HMR runtime. there are problems in all " +
        "browsers regarding stack traces from eval'd frames and source maps. " +
        "you must find an alternative solution to your problem.",
    );
  }
  return code;
}

const overlayCss = await bundle({ entrypoints: [join(sources, "client/overlay.css")], minify: true });
const outputs: Outputs = new Map();
// The runtimes share files, and so the errors in them.
const failures = new Map<string, { error: unknown; runtimes: Runtime[] }>();
for (const runtime of Object.keys(parameters) as Runtime[]) {
  try {
    outputs.set(join(codegenPath, `bake.${runtime}.js`), await bundleRuntime(runtime, overlayCss));
  } catch (thrown) {
    for (const error of thrown instanceof AggregateError ? thrown.errors : [thrown]) {
      const key = Bun.inspect(error);
      if (!failures.has(key)) failures.set(key, { error, runtimes: [] });
      failures.get(key)!.runtimes.push(runtime);
    }
  }
}
for (const { error, runtimes } of failures.values()) {
  console.error(`While bundling the ${runtimes.join(" and ")} runtime of Bake:`);
  console.error(error);
}
if (failures.size > 0) process.exit(1);
writeOutputs(outputs);
