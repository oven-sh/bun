// A program that imports an HTML file gets a manifest of the files for the browser, which Bun.serve makes routes of.
// They are bundled apart, because nothing that is done to the program's own code is right for them.

import { dirname, join, resolve } from "node:path";
import { GIVEN_DEFINES, GIVEN_LOADERS } from "./bunfig";
import { MACROS } from "./home";
import { failOnMacro } from "./tools";

export interface Pages {
  /** By the path of the page. */
  manifests: Map<string, object>;
  /** Loads each page as its manifest. */
  plugin: Bun.BunPlugin;
  files: Bun.BuildArtifact[];
}

/** The paths of those that a build has come across. Each has become an entry. */
export const pagesIn = ({ outputs }: Bun.BuildMetafile, entry: string) =>
  Object.entries(outputs)
    .flatMap(([name, { entryPoint }]) => (name.endsWith(".html") && entryPoint) || [])
    .map(name => resolve(name.replace(/ with \{.*\}$/, "")))
    .filter(path => path !== entry);

/** Follows page_bundles.rs. "embedded" is where the files are at run time. */
export async function bundlePages(paths: Set<string>, entry: string, embedded: string): Promise<Pages> {
  const [list, stub] = [[...paths], join(dirname(entry), "static-pages.mjs")];
  const imports = list.map(
    (path, n) => `export { default as p${n} } from ${JSON.stringify(path)} with { type: "html" };`,
  );
  const { success, outputs, logs } = await Bun.build({
    entrypoints: [stub],
    files: { [stub]: imports.join("") },
    root: dirname(entry),
    target: "bun",
    env: "disable",
    development: false,
    define: GIVEN_DEFINES,
    loader: GIVEN_LOADERS,
    publicPath: "/",
    naming: { entry: "[name]-[hash].[ext]" },
    ...MACROS,
    throw: false,
  });
  failOnMacro(logs);
  if (!success) throw new AggregateError(logs, logs.map(log => log.message).join("\n"));
  const place = (key: string, value: any) => (key === "index" || key === "path" ? join(embedded, value) : value);
  const literals = (await outputs[0].text()).match(/(?<= = __jsonParse\()".*"/g)!;
  const manifests = new Map(list.map((path, n) => [path, JSON.parse(JSON.parse(literals[n]), place)]));
  function setup(build: Bun.PluginBuilder) {
    // Unless a plugin has been asked about its name, a file is taken for a page before it is loaded.
    build.onResolve({ filter: /./ }, () => undefined);
    build.onLoad(
      { filter: RegExp(`^(${list.map(RegExp.escape).join("|")})$`) },
      ({ path, loader, with: attributes }) => {
        if ((attributes?.type ?? loader) === "html")
          return { contents: JSON.stringify(manifests.get(path)), loader: "json" };
      },
    );
  }
  const files = outputs.slice(1).map(file => Object.assign(file, { isOfPage: true }));
  return { manifests, plugin: { name: "pages", setup }, files };
}
