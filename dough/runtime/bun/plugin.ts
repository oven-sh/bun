import type { BunPlugin } from "bun";
import { readFileSync } from "node:fs";
import { compile, hostForBun, isDough, root, stubs } from "./unit.ts";

/** For the runtime and for the bundler. What is found later is compiled then, and runs as TypeScript if it needs what has been loaded. */
export function dough(entries: string[], isNative: boolean, leavesC = false): BunPlugin {
  return {
    name: "dough",
    setup(build) {
      build.onResolve({ filter: /^dough$/ }, () => ({ path: root + "/dough.ts" }));
      if (!isNative) return;
      const bundles = build.config?.entrypoints !== undefined;
      const code = (name: string) => ({ path: (name === "host" ? hostForBun() : name) + (bundles ? ".c" : ".image.c"), external: leavesC });
      if (bundles) build.onResolve({ filter: /^dough:/ }, ({ path }) => code(path.slice(6)));
      else build.onResolve({ filter: /^/, namespace: "dough" }, ({ path }) => code(path));
      compile(entries);
      build.onLoad({ filter: /\.m?ts$/ }, ({ path }) => {
        if (!stubs.has(path) && !/^\/(runtime|compiler)\//.test(path.replace(root, "")) && isDough(readFileSync(path, "utf8"))) compile([path]);
        const contents = stubs.get(path);
        return contents ? { contents, loader: "ts" } : undefined;
      });
    },
  };
}
