import remapping, { type EncodedSourceMap } from "@ampproject/remapping";
import { transformAsync, transformRefreshAsync } from "@solidjs/compiler";
import type { BunPlugin } from "bun";

export interface SolidOptions {
  /** Enable Solid Refresh for browser bundles served by Bun's development server. */
  hmr?: boolean | undefined;
  /** Resolve Solid package exports in Bun.build and compile JSX and TSX in node_modules. */
  includeDependencies?: boolean | undefined;
  /** Embed the compiler map in each module for composeSourceMap(). Requires Bun's sourcesContent. */
  sourceMap?: boolean | undefined;
}

const marker = "//# bun-solid-source-map=";

// Bun rewrites direct import.meta.hot accesses. Passing the object to Solid's
// ESM runtime gives it a throwing proxy. Adapt only the generated footer,
// before the JSX transform can move it or add more statements.
function bridgeRefresh(code: string): string {
  const guard = "\nif (import.meta.hot) {\n\timport.meta.hot.accept(";
  const start = code.lastIndexOf(guard);
  if (start < 0) return code;

  // Bun's HMRModule.invalidate() throws. Both @refresh reload and Solid's
  // invalidation callback need a page reload instead.
  const offset = start + guard.length;
  const body = code.slice(offset);
  if (body.startsWith("() => import.meta.hot.invalidate()")) {
    return code.slice(0, offset) + body.replace("import.meta.hot.invalidate()", "globalThis.location.reload()");
  }
  if (!body.startsWith(");\n\t_$$refresh")) return code;
  const hot =
    "{ data: import.meta.hot.data, accept: cb => import.meta.hot.accept(cb), invalidate: () => globalThis.location.reload() }";
  return code.slice(0, offset) + body.replace('("vite", import.meta.hot,', '("vite", ' + hot + ",");
}

export function SolidPlugin({
  hmr = false,
  includeDependencies = false,
  sourceMap = false,
}: SolidOptions = {}): BunPlugin {
  return {
    name: "bun-plugin-solidjs",
    setup(builder) {
      const { config } = builder;
      if (includeDependencies && config) {
        const { conditions = [] } = config;
        const list = typeof conditions === "string" ? [conditions] : conditions;
        if (!list.includes("solid")) config.conditions = [...list, "solid"];
      }

      builder.onLoad({ filter: /\.[jt]sx$/ }, async args => {
        const { path } = args;
        const dependency = /[\\/]node_modules[\\/]/.test(path);
        if (dependency && !includeDependencies) return;

        // HTML imports have their own client graph. Runtime preloads have no build config.
        const server =
          "side" in args ? args.side === "server" : !config || config.target === "bun" || config.target === "node";
        const enableRefresh = hmr && !server && !dependency;
        const source = await Bun.file(path).text();
        const refresh = enableRefresh
          ? await transformRefreshAsync(source, {
              filename: path,
              bundler: "vite",
              importSource: "solid-js/refresh",
              sourceMap,
            })
          : null;
        const changed = refresh && refresh.code !== source;
        const compiled = await transformAsync(changed ? bridgeRefresh(refresh.code) : source, {
          filename: path,
          generate: server ? "ssr" : "dom",
          dev: enableRefresh,
          hydratable: true,
          sourceMap,
        });
        let contents = compiled.code;
        if (sourceMap) {
          // Solid returns no refresh map for untouched modules.
          if (!compiled.map || (changed && !refresh.map)) throw new Error(`Missing Solid source map for ${path}`);
          const map = refresh?.map ? remapping([compiled.map, refresh.map], () => null).toString() : compiled.map;
          // Keep each map with its own revision, including older hot updates.
          contents += "\n" + marker + Buffer.from(map).toString("base64");
        }
        return { contents, loader: path.endsWith(".jsx") ? "js" : "ts" };
      });
    },
  };
}

export default SolidPlugin();

type BundleMap = EncodedSourceMap & { debugId?: string };

/** Trace a Bun bundle map through Solid's transforms to the original JSX and TSX. */
export function composeSourceMap(outer: BundleMap): BundleMap {
  const maps = new Map<string, string>();
  outer.sources.forEach((source, index) => {
    if (!source || !/\.[jt]sx$/.test(source)) return;
    const content = outer.sourcesContent?.[index];
    if (!content) return;
    const offset = content.lastIndexOf("\n" + marker);
    if (offset >= 0) maps.set(source, content.slice(offset + 1 + marker.length));
  });
  if (!maps.size) return outer;
  const composed = remapping(outer, (source, context) => {
    if (context.depth !== 1) return null;
    const raw = maps.get(source);
    if (!raw) return null;
    const inner = JSON.parse(Buffer.from(raw, "base64").toString());
    // Solid uses absolute filenames. Preserve Bun's bundle-relative module paths.
    inner.sources = [source];
    context.source = "";
    return inner;
  });
  const { mappings } = composed;
  if (typeof mappings !== "string") throw new Error("Expected encoded source map mappings");
  return { ...outer, ...composed, mappings };
}
