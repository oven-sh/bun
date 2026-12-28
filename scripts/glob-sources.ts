/**
 * Source list globbing.
 *
 * `globAllSources()` is called on every configure — new/deleted files are
 * picked up automatically. All patterns expand in a single pass so there's
 * one consistent filesystem snapshot; callers receive a plain struct, no
 * filesystem reads thereafter.
 *
 * Also runnable as a CLI to print a single list (for run-clang-format.sh,
 * ad-hoc inspection):
 *
 *   bun scripts/glob-sources.ts cxx    # one .cpp path per line
 *   bun scripts/glob-sources.ts        # list available fields
 */

import { globSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assert } from "./build/error.ts";

/** What the lists start with. `cfg.cwd` can be another name for it: a junction, a substituted drive. */
export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface SourcePattern {
  paths: string[];
  exclude?: string[];
}

/**
 * Source patterns. Field name → glob patterns (relative to repo root).
 *
 * To add a new source list: add an entry here. The `Sources` type and
 * `globAllSources()` pick it up automatically.
 */
const patterns = {
  /** `packages/bun-error/*` — error overlay page */
  bunError: {
    paths: ["packages/bun-error/*.{json,ts,tsx,css}"],
  },
  /** `*.string-map.ts` — input to generate-string-map codegen */
  stringMaps: {
    paths: ["src/**/*.string-map.ts"],
  },
  /** `src/node-fallbacks/*.js` */
  nodeFallbacks: {
    paths: ["src/node-fallbacks/*.js"],
  },
  /** built-in modules bundled at build time */
  js: {
    paths: ["src/js/**/*.{js,ts}", "src/install/PackageManager/scanner-entry.ts"],
  },
  /** declarations that go into the archive of Bun's own sources */
  bunTypes: {
    paths: ["packages/bun-types/**/*.d.ts"],
  },
  /** Bun's own declarations for the table of built-ins */
  builtinsTableDeclarations: {
    paths: ["src/codegen/builtins/host/*.builtins.ts"],
  },
  /** built-ins the AoT compiler implements in TypeScript, read by that generator */
  aotPrelude: {
    paths: ["src/aot/prelude/*.ts"],
  },
  /** native code that can load a runtime module, scanned by the generator of the table of built-ins */
  nativeModuleLoadSites: {
    paths: ["src/jsc/bindings/**/*.{cpp,h}", "src/jsc/modules/**/*.{cpp,h}", "src/runtime/**/*.{cpp,h}"],
  },
  /** Rust that can call a function of the runtime's JavaScript, scanned by that generator beside the C++ above */
  nativeCallSites: {
    paths: ["src/jsc/**/*.rs", "src/runtime/**/*.rs", "src/uws/**/*.rs", "src/*_jsc/**/*.rs"],
  },
  /** declarations of what `--trim` can remove */
  removableFeatures: {
    paths: ["src/trim/features/*.def"],
  },
  /** hashed by generate-static-tier-sources.ts, and again by packages/bun-static/src/checkout.ts */
  staticTier: {
    paths: [
      "src/jsc/bindings/static_tier/**/*.{cpp,h}",
      "src/jsc/bindings/BunStatic*.{cpp,h}",
      "src/jsc/bindings/ErrorCode.ts",
      "src/jsc/webcore/*static_tier.rs",
      "src/runtime/**/*static_*.rs",
      "src/runtime/server/static_tier/*.rs",
    ],
  },
  /** one page per lint rule, read by generate-lint-docs.ts */
  lintRuleDocs: {
    paths: ["docs/lint/rules/*/**/*.mdx"],
  },
  /** server-rendering runtime bundled into binary */
  bakeRuntime: {
    paths: ["src/runtime/bake/*.ts", "src/runtime/bake/*/*.{ts,css}"],
    exclude: ["src/runtime/bake/generated.ts"],
  },
  /** bindgen input */
  bindgen: {
    paths: ["src/**/*.bind.ts"],
  },
  /**
   * all `*.rs` + workspace manifests — implicit inputs to the cargo step.
   * `rust-toolchain.toml` is included so a nightly bump re-plans the crate graph.
   * `.html` under `src/runtime/` is embedded with `include_bytes!` (e.g. the
   * dev error page template), so edits to it must re-run cargo too.
   */
  rust: {
    paths: [
      "src/**/*.rs",
      "src/**/Cargo.toml",
      "src/runtime/**/*.html",
      "Cargo.toml",
      "Cargo.lock",
      "rust-toolchain.toml",
    ],
  },
  /** all `*.cpp` compiled into bun (bindings, webcore, v8 shim, usockets) */
  cxx: {
    paths: [
      "src/io/*.cpp",
      "src/jsc/modules/*.cpp",
      "src/jsc/bindings/*.cpp",
      "src/jsc/bindings/Bindgen/*.cpp",
      "src/jsc/bindings/webcore/*.cpp",
      "src/jsc/bindings/webcore/streams/*.cpp",
      "src/jsc/bindings/sqlite/*.cpp",
      "src/jsc/bindings/static_tier/natives/*.cpp",
      "src/jsc/bindings/node/*.cpp",
      "src/jsc/bindings/node/crypto/*.cpp",
      "src/jsc/bindings/node/http/*.cpp",
      "src/jsc/bindings/v8/*.cpp",
      "src/jsc/bindings/v8/shim/*.cpp",
      "src/runtime/webview/*.cpp",
      "src/runtime/bake/*.cpp",
      "src/uws_sys/*.cpp",
      "src/simdutf_sys/*.cpp",
      "src/jsc/bindings/vm/*.cpp",
      "packages/bun-usockets/src/*.cpp",
      "packages/bun-usockets/src/crypto/*.cpp",
    ],
  },
  /** the native tests of the AoT compiler that ask bun's table of built-ins: compiled like `cxx`, linked into testaot alone */
  aotNativeTests: {
    paths: ["test/aot/native/*.cpp"],
  },
  /** all `*.c` compiled into bun (usockets, uv polyfills) */
  c: {
    paths: [
      "packages/bun-usockets/src/*.c",
      "packages/bun-usockets/src/eventing/*.c",
      "src/jsc/bindings/uv-polyfills.c",
    ],
  },
} satisfies Record<string, SourcePattern>;

/**
 * All globbed source lists. Each field is absolute paths, sorted.
 * Derived from `patterns` — add a pattern there and it appears here.
 */
export type Sources = { [K in keyof typeof patterns]: string[] };

/**
 * Glob all source lists. Called once per configure.
 */
export function globAllSources(): Sources {
  const fields = Object.keys(patterns) as (keyof Sources)[];
  return Object.fromEntries(fields.map(field => [field, globSources(field)])) as Sources;
}

export function globSources(field: keyof Sources): string[] {
  const spec: SourcePattern = patterns[field];
  const excludeExact = new Set<string>();
  const excludePrefix: string[] = [];
  for (const ex of (spec.exclude ?? []).map(normalize)) {
    if (ex.endsWith("/**"))
      excludePrefix.push(ex.slice(0, -2)); // keep trailing '/'
    else excludeExact.add(ex);
  }
  const files: string[] = [];
  for (const pattern of spec.paths) {
    for (const rel of globSync(pattern, { cwd: root, exclude: isInstalled })) {
      const normalized = normalize(rel);
      if (excludeExact.has(normalized)) continue;
      if (excludePrefix.some(p => normalized.startsWith(p))) continue;
      files.push(resolve(root, normalized));
    }
  }

  files.sort((a, b) => a.localeCompare(b));
  assert(files.length > 0, `Source list '${field}' matched nothing`, {
    file: import.meta.url,
    hint: `Patterns: ${spec.paths.join(", ")}`,
  });

  return files;
}

/** src/node-fallbacks has one, once the build has run. */
const isInstalled = (path: string): boolean => basename(path) === "node_modules";

/** Forward slashes, no leading ./ — for exclude-set comparisons. */
function normalize(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

// ───────────────────────────────────────────────────────────────────────────
// CLI — print one source list to stdout.
// ───────────────────────────────────────────────────────────────────────────

if (process.argv[1] === import.meta.filename) {
  const arg = process.argv[2];
  const sources = globAllSources();
  const print = (list: string[]) => {
    for (const abs of list) console.log(relative(root, abs).replaceAll("\\", "/"));
  };

  if (arg === "--all") {
    for (const list of Object.values(sources)) print(list);
  } else if (arg && arg in sources) {
    print(sources[arg as keyof Sources]);
  } else {
    const msg = arg ? `unknown field '${arg}'` : "usage: bun scripts/glob-sources.ts <field>|--all";
    console.error(`${msg}\nfields: ${Object.keys(sources).join(", ")}`);
    process.exit(1);
  }
}
