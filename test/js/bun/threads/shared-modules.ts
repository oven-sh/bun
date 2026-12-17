// A Thread gets its own copy of what a function of the app loads. What a package loads is shared, so the tests of shared modules
// load them from one.
import { tempDir } from "harness";

/** A package.json with this text makes its folder a package. */
export const manifest = `{ "name": "fixture" }`;

/** The entry point `launcher/<file>`, which loads `file`. It is all of the app, so the other files count as a package. */
export const launcherOf = (file: string) => ({
  [`launcher/${file}`]: file.endsWith(".cjs") ? `require("../${file}");` : `import "../${file}";`,
  "launcher/package.json": `{ "name": "launcher" }`,
});

/** Moves each `shared.import("./file")` and `shared.require("./file")` into a package. The entry point and the lines stay. */
export function withSharedLoads<Files extends Record<string, unknown>>(files: Files): Files {
  const result: Record<string, unknown> = { ...files };
  for (const [index, [name, text]] of Object.entries(files).entries()) {
    if (typeof text !== "string") continue;
    const isCommonJS = name.endsWith(".cjs");
    const loads: string[] = [];
    const replaced = text.replace(/\bshared\.(import|require)\("\.\/([^"]+)"\)/g, (_, how, path) => {
      const load = `load${loads.length}`;
      const head = isCommonJS ? `exports.${load} = function` : `export function ${load}`;
      loads.push(`${head}() { return ${how}("../${path}"); }`);
      return `shared.${load}()`;
    });
    if (!loads.length) continue;
    const path = `shared-loads/${index}.${isCommonJS ? "cjs" : "mjs"}`;
    result["shared-loads/package.json"] = manifest;
    result[path] = loads.join("\n");
    result[name] =
      (isCommonJS ? `const shared = require("./${path}");` : `import * as shared from "./${path}";`) + replaced;
  }
  return result as Files;
}

export const tempDirWithSharedLoads = (name: string, files: Record<string, string | Buffer>) =>
  tempDir(name, withSharedLoads(files));
