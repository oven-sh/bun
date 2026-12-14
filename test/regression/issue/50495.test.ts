import { describe } from "bun:test";
import { itBundled } from "../../bundler/expectBundled";

describe("bundler", () => {
  // https://github.com/oven-sh/bun/issues/50495
  // src/lazy.ts never calls its require(), but the call gives lib/impl.js an `__esm`
  // wrapper. lib/ns.js has no wrapper, so its chunk holds the top-level `init_impl()`.
  // The chunk of src/valuation.ts reads `Type.Create` from the chunk of lib/impl.js
  // and has to load the chunk of lib/ns.js first, whichever entry point loads it.
  itBundled("splitting/ChunkImportsInitOfReExportedNamespace", {
    files: {
      "/lib/impl.js": /* js */ `
        export const Metrics = { create: 0 };
        export function Create() {
          Metrics.create += 1;
          return { type: "object" };
        }
      `,
      "/lib/type.js": `export * from "./impl.js";`,
      "/lib/ns.js": `export { Create } from "./impl.js";`,
      "/lib/index.js": `export * as Type from "./ns.js";`,
      "/src/lazy.ts": `export const loadLazily = () => require("../lib/type.js");`,
      "/src/valuation.ts": /* js */ `
        import { Type } from "../lib/index.js";
        export const Valuation = Type.Create();
      `,
      "/src/detail.ts": /* js */ `
        import { Type } from "../lib/index.js";
        export const detail = () => Type.Create();
      `,
      "/src/mcp.ts": /* js */ `
        import { Metrics } from "../lib/impl.js";
        export const count = () => Metrics.create;
      `,
      "/src/page.ts": /* js */ `
        import { Valuation } from "./valuation";
        import { loadLazily } from "./lazy";
        export const page = () => ({ schema: Valuation, lazy: typeof loadLazily });
        export const loadMcp = () => import("./mcp");
        export const loadDetail = () => import("./detail");
        console.log("page", page().schema.type, page().lazy);
      `,
      "/src/index.ts": /* js */ `
        import { page } from "./page";
        console.log("index", page().schema.type);
      `,
      "/src/signin.ts": /* js */ `
        export const openDetail = () => import("./detail");
        export const openMcp = () => import("./mcp");
        console.log("signin");
      `,
    },
    entryPoints: ["/src/index.ts", "/src/page.ts", "/src/signin.ts"],
    splitting: true,
    outdir: "/out",
    target: "browser",
    format: "esm",
    run: [
      { file: "/out/index.js", stdout: "page object function\nindex object" },
      { file: "/out/page.js", stdout: "page object function" },
      { file: "/out/signin.js", stdout: "signin" },
    ],
  });
});
