import assert from "node:assert";
import path from "node:path";

/** Puts each text through the bundler by itself. They go by their paths from `root`, where no such file has to be. */
export async function bundleEach(
  root: string,
  texts: Map<string, string>,
  config: Pick<Bun.BuildConfig, "define" | "external" | "minify">,
): Promise<Map<string, string>> {
  const files = Object.fromEntries(Array.from(texts, ([name, text]) => [path.join(root, name), text]));
  const { outputs, metafile } = await Bun.build({
    ...config,
    entrypoints: Object.keys(files),
    files,
    naming: "[name]-[hash].js",
    target: "bun",
    loader: { ".js": "ts" },
    metafile: true,
  });
  for (const [file, { imports }] of Object.entries(metafile!.inputs)) {
    const included = imports.find(({ external }) => !external);
    if (included?.path === "bun:wrap") throw new Error(`${file}: has syntax that needs a helper of the bundler`);
    if (included) throw new Error(`${file}: a built-in cannot import ${included.path}. See src/js/README.md`);
  }
  const byFile = new Map(outputs.map(output => [path.resolve(metafile!.outputs[output.path].entryPoint!), output]));
  const bundled = new Map<string, string>();
  for (const name of texts.keys()) {
    const output = byFile.get(path.join(root, name));
    assert(output, `the bundler made nothing of ${name}`);
    bundled.set(name, (await output.text()).replace(/\/\/ (@utf8 )?@bun\n/, ""));
  }
  return bundled;
}
