import type { BuildOutput } from "bun";
import { describe, expect } from "bun:test";
import { basename } from "node:path";
import { itBundled } from "./expectBundled";

// Tests for CommonJS <> ESM interop, specifically the __toESM helper behavior.
//
// `__toESM(mod, isNodeMode)` builds the ESM view of a CommonJS module. The
// bundler picks `isNodeMode` from the module type of the *importing* file, the
// same way esbuild does. The syntax the importer uses does not matter.
//
// - `.mjs`, `.mts`, or a `.js`/`.ts` file under package.json `"type": "module"`:
//   isNodeMode=1. The default import is the whole `module.exports`, as in
//   Node. `__esModule` is ignored.
// - Every other importer (`.js`, `.ts`, no package.json `"type"`, or
//   `"type": "commonjs"`): isNodeMode=0. When `module.exports.__esModule` is
//   truthy and `module.exports` has its own `default` property, the default
//   import is `module.exports.default`. Otherwise it is the whole
//   `module.exports`. This matches `bun run`. esbuild matches it too, except
//   that it gives `undefined` when the `default` property is missing.
//
// A bare `require()` never goes through `__toESM`.

describe("bundler", () => {
  // ============================================================================
  // Tests with a `.js` importer and no package.json "type"
  // These use isNodeMode=0, which honors __esModule
  // ============================================================================

  // Test 1: import with __esModule marker - honored
  itBundled("cjs/__toESM_import_syntax_with_esModule", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.__esModule = true;
        exports.default = { value: 'default export' };
        exports.named = 'named export';
      `,
    },
    run: {
      // The importer is a `.js` file with no package.json "type", so
      // isNodeMode=0 and the default import is `exports.default`
      stdout: '{"value":"default export"}',
    },
  });

  // Test 2: import WITHOUT __esModule marker
  itBundled("cjs/__toESM_import_syntax_without_esModule", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.foo = 'foo';
        exports.bar = 'bar';
      `,
    },
    run: {
      // Same behavior - entire module wrapped as default
      stdout: '{"foo":"foo","bar":"bar"}',
    },
  });

  // `require()` of an ES module returns its export named "module.exports", as `bun run` does.
  itBundled("cjs/require_of_module_exports_export", {
    files: {
      "/entry.js": /* js */ `
        const make = require('./make.mjs');
        const { name } = require('./named.mjs');
        console.log(make('a'), new (require('./class.mjs'))().x, name, require('./plain.mjs').make('b'));
      `,
      "/make.mjs": /* js */ `
        function make(x) { return 'made ' + x; }
        export default make;
        export { make as 'module.exports' };
      `,
      "/named.mjs": /* js */ `
        const exported = { name: 'inner' };
        export const name = 'outer';
        export { exported as 'module.exports' };
      `,
      "/class.mjs": /* js */ `
        class C { x = 1 }
        export { C as 'module.exports' };
      `,
      "/plain.mjs": /* js */ `
        export function make(x) { return 'plain ' + x; }
      `,
    },
    run: { stdout: "made a 1 inner plain b" },
  });

  // Test 3: import with module.exports = function
  itBundled("cjs/__toESM_import_syntax_function", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(lib.name + ':' + lib());
      `,
      "/lib.cjs": /* js */ `
        module.exports = function myFunc() { return 'result'; };
      `,
    },
    run: {
      stdout: "myFunc:result",
    },
  });

  // Test 4: import with module.exports = primitive
  itBundled("cjs/__toESM_import_syntax_primitive", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(lib);
      `,
      "/lib.cjs": /* js */ `
        module.exports = 42;
      `,
    },
    run: {
      stdout: "42",
    },
  });

  // Test 5: import with named + default
  itBundled("cjs/__toESM_import_syntax_named_and_default", {
    files: {
      "/entry.js": /* js */ `
        import lib, { foo } from './lib.cjs';
        console.log(JSON.stringify({ default: lib, named: foo }));
      `,
      "/lib.cjs": /* js */ `
        exports.foo = 'foo value';
        exports.bar = 'bar value';
      `,
    },
    run: {
      stdout: '{"default":{"foo":"foo value","bar":"bar value"},"named":"foo value"}',
    },
  });

  // Test 6: Namespace import (import *)
  itBundled("cjs/__toESM_import_syntax_namespace", {
    files: {
      "/entry.js": /* js */ `
        import * as lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.foo = 'foo';
        exports.bar = 'bar';
      `,
    },
    run: {
      // Namespace import only gets the CJS exports as-is, no default wrapper.
      // The lifted module keeps the order of its `exports.x = ...` assignments,
      // like `module.exports` would.
      stdout: '{"foo":"foo","bar":"bar"}',
    },
  });

  // ============================================================================
  // Tests with different targets
  // Target doesn't affect isNodeMode - it's based on the importer's module type.
  // The fixture assigns `module.exports` so the module keeps its CommonJS
  // wrapper and the default import goes through __toESM.
  // ============================================================================

  // Test 7: target=node
  itBundled("cjs/__toESM_target_node", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        module.exports = { x: 1, y: 2 };
      `,
    },
    target: "node",
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("__toESM(");
    },
    run: {
      stdout: '{"x":1,"y":2}',
    },
  });

  // Test 8: target=browser
  itBundled("cjs/__toESM_target_browser", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        module.exports = { x: 1, y: 2 };
      `,
    },
    target: "browser",
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("__toESM(");
    },
    run: {
      stdout: '{"x":1,"y":2}',
    },
  });

  // Test 9: target=bun
  itBundled("cjs/__toESM_target_bun", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        module.exports = { x: 1, y: 2 };
      `,
    },
    target: "bun",
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("__toESM(");
    },
    run: {
      stdout: '{"x":1,"y":2}',
    },
  });

  // ============================================================================
  // Tests with different output formats
  // Output format doesn't affect isNodeMode either
  // ============================================================================

  // Test 10: format=esm
  itBundled("cjs/__toESM_format_esm", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.__esModule = true;
        exports.default = 'the default';
        exports.other = 'other';
      `,
    },
    format: "esm",
    run: {
      // __esModule honored: the `.js` importer has no package.json "type"
      stdout: '"the default"',
    },
  });

  // Test 11: format=cjs with import syntax
  itBundled("cjs/__toESM_format_cjs_with_import", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.__esModule = true;
        exports.default = 'the default';
        exports.other = 'other';
      `,
    },
    format: "cjs",
    run: {
      // Output format does not change isNodeMode either
      stdout: '"the default"',
    },
  });

  // ============================================================================
  // Tests for .mjs files re-exporting from .cjs
  // ============================================================================

  // Test 12: .mjs re-exporting default from CJS
  itBundled("cjs/__toESM_mjs_reexport", {
    files: {
      "/entry.js": /* js */ `
        import lib from './wrapper.mjs';
        console.log(JSON.stringify(lib));
      `,
      "/wrapper.mjs": /* js */ `
        export { default } from './lib.cjs';
      `,
      "/lib.cjs": /* js */ `
        exports.foo = 'foo';
        exports.bar = 'bar';
      `,
    },
    run: {
      stdout: '{"foo":"foo","bar":"bar"}',
    },
  });

  // Test 13: .mjs re-exporting with __esModule (ignored: the importer is .mjs)
  itBundled("cjs/__toESM_mjs_reexport_with_esModule", {
    files: {
      "/entry.js": /* js */ `
        import lib from './wrapper.mjs';
        console.log(JSON.stringify(lib));
      `,
      "/wrapper.mjs": /* js */ `
        export { default } from './lib.cjs';
      `,
      "/lib.cjs": /* js */ `
        exports.__esModule = true;
        exports.default = { value: 'from cjs' };
        exports.other = 'other';
      `,
    },
    run: {
      // The file that imports lib.cjs is wrapper.mjs, so isNodeMode=1 and the
      // entire module is the default, as in Node
      stdout: '{"__esModule":true,"default":{"value":"from cjs"},"other":"other"}',
    },
  });

  // Test 14: Deep re-export chain
  itBundled("cjs/__toESM_deep_reexport_chain", {
    files: {
      "/entry.js": /* js */ `
        import lib from './layer1.mjs';
        console.log(JSON.stringify(lib));
      `,
      "/layer1.mjs": /* js */ `
        export { default } from './layer2.mjs';
      `,
      "/layer2.mjs": /* js */ `
        export { default } from './lib.cjs';
      `,
      "/lib.cjs": /* js */ `
        exports.deep = 'value';
      `,
    },
    run: {
      stdout: '{"deep":"value"}',
    },
  });

  // Test 15: Re-export with rename
  itBundled("cjs/__toESM_reexport_with_rename", {
    files: {
      "/entry.js": /* js */ `
        import { myDefault } from './wrapper.mjs';
        console.log(JSON.stringify(myDefault));
      `,
      "/wrapper.mjs": /* js */ `
        export { default as myDefault } from './lib.cjs';
      `,
      "/lib.cjs": /* js */ `
        exports.x = 1;
      `,
    },
    run: {
      stdout: '{"x":1}',
    },
  });

  // ============================================================================
  // Edge cases
  // ============================================================================

  // Test 16: CJS with a property named "default" but no __esModule
  itBundled("cjs/__toESM_default_prop_no_esModule", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.default = 'I am a prop named default';
        exports.other = 'other';
      `,
    },
    run: {
      // Entire module wrapped, including the .default property
      stdout: '{"default":"I am a prop named default","other":"other"}',
    },
  });

  // Test 17: Mixed import styles
  itBundled("cjs/__toESM_mixed_import_styles", {
    files: {
      "/entry.js": /* js */ `
        import defaultExport from './lib.cjs';
        import { foo } from './lib.cjs';
        import * as namespace from './lib.cjs';
        console.log(JSON.stringify({
          default: defaultExport,
          named: foo,
          namespace: namespace
        }));
      `,
      "/lib.cjs": /* js */ `
        exports.foo = 'foo';
        exports.bar = 'bar';
      `,
    },
    run: {
      // The default import is held as a value, so the module keeps its
      // CommonJS wrapper and the namespace goes through __toESM, as in Node.
      stdout:
        '{"default":{"foo":"foo","bar":"bar"},"named":"foo","namespace":{"default":{"foo":"foo","bar":"bar"},"foo":"foo","bar":"bar"}}',
    },
  });

  // Test 18: __esModule with non-true value
  itBundled("cjs/__toESM_esModule_non_true", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.__esModule = 'truthy';
        exports.default = { value: 'default' };
        exports.other = 'other';
      `,
    },
    run: {
      // __toESM tests __esModule for truthiness, like esbuild
      stdout: '{"value":"default"}',
    },
  });

  // Test 19: __esModule = false
  itBundled("cjs/__toESM_esModule_false", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.__esModule = false;
        exports.default = { value: 'ignored' };
        exports.foo = 'foo';
      `,
    },
    run: {
      // A falsy __esModule means the entire module is the default
      stdout: '{"__esModule":false,"default":{"value":"ignored"},"foo":"foo"}',
    },
  });

  // Test 20: module.exports with __esModule
  itBundled("cjs/__toESM_module_exports_with_esModule", {
    files: {
      "/entry.js": /* js */ `
        import lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        module.exports = {
          __esModule: true,
          default: { value: 'nested' },
          other: 'prop'
        };
      `,
    },
    run: {
      // __esModule on a replaced module.exports is honored too
      stdout: '{"value":"nested"}',
    },
  });

  // Test 21: Input=ESM, output=CJS, importing CJS with __esModule and named imports
  // This test covers printing __toESM when output format is CJS and the input
  // uses ESM syntax to import both default and named exports from CJS with __esModule
  itBundled("cjs/__toESM_input_esm_output_cjs_wrapper_print", {
    files: {
      "/entry.js": /* js */ `
        import lib, { named } from "./lib.cjs";
        console.log(JSON.stringify({ default: lib, named }));
      `,
      "/lib.cjs": /* js */ `
        exports.__esModule = true;
        exports.default = { value: "default" };
        exports.named = "named export";
      `,
    },
    format: "cjs",
    run: {
      // default gets `exports.default`, named gets the named property
      stdout: '{"default":{"value":"default"},"named":"named export"}',
    },
  });

  // Test 22: Star import with __esModule
  itBundled("cjs/__toESM_star_import_with_esModule", {
    files: {
      "/entry.js": /* js */ `
        import * as lib from './lib.cjs';
        console.log(JSON.stringify(lib));
      `,
      "/lib.cjs": /* js */ `
        exports.__esModule = true;
        exports.default = 'default';
        exports.named = 'named';
      `,
    },
    run: {
      // Star import gets the exports as-is, no wrapper
      stdout: '{"__esModule":true,"default":"default","named":"named"}',
    },
  });

  // Test 23: Practical example - importing lodash-like library
  itBundled("cjs/__toESM_practical_lodash_style", {
    files: {
      "/entry.js": /* js */ `
        import _ from './lodash.cjs';
        import { map } from './lodash.cjs';
        console.log(JSON.stringify({
          hasMap: typeof _.map === 'function',
          same: _.map === map
        }));
      `,
      "/lodash.cjs": /* js */ `
        exports.map = function(arr, fn) { return arr.map(fn); };
        exports.filter = function(arr, fn) { return arr.filter(fn); };
      `,
    },
    run: {
      // Default gets entire module, named import gets specific function
      // Both reference the same function
      stdout: '{"hasMap":true,"same":true}',
    },
  });

  // ============================================================================
  // Nullish module.exports: __toESM must not pass null/undefined to
  // Object.getOwnPropertyNames or the bundle throws at import time.
  // ============================================================================

  // Test 24: module.exports = null, format=esm
  itBundled("cjs/__toESM_module_exports_null", {
    files: {
      "/entry.js": /* js */ `
        import z from "./z.cjs";
        console.log("z is", z);
      `,
      "/z.cjs": /* js */ `
        module.exports = null;
      `,
    },
    target: "node",
    format: "esm",
    outfile: "/out.mjs",
    run: {
      stdout: "z is null",
    },
  });

  // Test 25: module.exports = null, format=cjs
  itBundled("cjs/__toESM_module_exports_null_format_cjs", {
    files: {
      "/entry.js": /* js */ `
        import z from "./z.cjs";
        console.log("z is", z);
      `,
      "/z.cjs": /* js */ `
        module.exports = null;
      `,
    },
    target: "node",
    format: "cjs",
    run: {
      stdout: "z is null",
    },
  });

  // Test 26: module.exports = undefined
  itBundled("cjs/__toESM_module_exports_undefined", {
    files: {
      "/entry.js": /* js */ `
        import u from "./u.cjs";
        console.log("u is", u);
      `,
      "/u.cjs": /* js */ `
        module.exports = undefined;
      `,
    },
    target: "node",
    format: "esm",
    outfile: "/out.mjs",
    run: {
      stdout: "u is undefined",
    },
  });

  // ============================================================================
  // The __commonJS wrapper must be a regular function (not an arrow) so a
  // top-level `arguments` reference in a CJS body has a binding in ESM output.
  // ============================================================================

  // Test 27: top-level `arguments` inside a CJS module
  itBundled("cjs/__commonJS_top_level_arguments", {
    files: {
      "/entry.js": /* js */ `
        import tag from "./args.cjs";
        console.log(tag);
      `,
      "/args.cjs": /* js */ `
        module.exports = Object.prototype.toString.call(arguments);
      `,
    },
    target: "node",
    format: "esm",
    outfile: "/out.mjs",
    run: {
      stdout: "[object Arguments]",
    },
  });

  // ============================================================================
  // A bundled file that starts with "use strict" keeps the directive as the
  // first statement of its __commonJS or __esm wrapper in cjs and iife output.
  // The directive of a chunk's own entry point is at the top of that chunk.
  //
  // node runs the node-target bundles. bun loads a bundle with no CommonJS marker
  // as an ES module, where each file is strict without its directive.
  // ============================================================================

  const strictPackage = {
    "/node_modules/ext/package.json": `{ "name": "ext", "version": "1.0.0", "main": "index.js" }`,
    "/node_modules/ext/index.js": /* js */ `
      "use strict";
      exports.self = function () { return this === undefined ? "strict" : "SLOPPY"; };
      exports.frozen = function () {
        try { Object.freeze({ x: 1 }).x = 2; return "SLOPPY: no throw"; } catch (e) { return "strict: " + e.name; }
      };
      exports.caller = function () {
        try { return "SLOPPY: " + typeof exports.caller.caller; } catch (e) { return "strict: " + e.name; }
      };
    `,
  };
  const logStrictPackage = /* js */ `
    const f = ext.self;
    console.log(f(), "|", ext.frozen(), "|", ext.caller());
  `;
  const directiveFirstIn = (wrapper: string) => new RegExp(`${wrapper}\\(function\\([^)]*\\) \\{\\s*"use strict";`);

  for (const format of ["cjs", "iife"] as const) {
    itBundled(`cjs/UseStrictInCommonJSWrapper_format_${format}`, {
      files: {
        "/entry.mjs": `import ext from "ext";` + logStrictPackage,
        ...strictPackage,
      },
      target: "node",
      format,
      onAfterBundle(api) {
        const code = api.readFile("/out.js");
        expect(code).not.toStartWith('"use strict"');
        expect(code).toMatch(directiveFirstIn("require_ext = __commonJS"));
      },
      run: { runtime: "node", stdout: "strict | strict: TypeError | strict: TypeError" },
    });
  }

  itBundled("cjs/UseStrictInCommonJSWrapper_commonjs_entry", {
    files: {
      "/entry.cjs": `const ext = require("ext");` + logStrictPackage,
      ...strictPackage,
    },
    backend: "cli",
    target: "node",
    format: "cjs",
    run: { runtime: "node", stdout: "strict | strict: TypeError | strict: TypeError" },
  });

  // Each file exports whether its own body ran in strict mode.
  const isStrict = `(function () { return this === undefined; })()`;
  const strictAndSloppyFiles = {
    "/entry.mjs": /* js */ `
      import strict from "./strict.cjs";
      import sloppy from "./sloppy.cjs";
      import { unwrapped } from "./unwrapped.mjs";
      console.log(strict, sloppy, unwrapped);
    `,
    "/strict.cjs": `"use strict";\nmodule.exports = ${isStrict};`,
    "/sloppy.cjs": `module.exports = ${isStrict};`,
    // No wrapper: the file gets no directive and runs in the mode of the chunk.
    "/unwrapped.mjs": `"use strict";\nexport const unwrapped = ${isStrict};`,
  };

  // bun runs these two. The `// @bun` pragma makes bun run the text as printed, and the bytecode is compiled from it.
  for (const bytecode of [false, true]) {
    itBundled(`cjs/UseStrictInCommonJSWrapper_target_bun${bytecode ? "_bytecode" : ""}`, {
      files: strictAndSloppyFiles,
      target: "bun",
      format: "cjs",
      bytecode,
      outdir: "/out",
      outputPaths: ["/out/entry.js"],
      onAfterBundle(api) {
        const code = api.readFile("/out/entry.js");
        expect(code).toStartWith("// @bun ");
        expect(code).toMatch(directiveFirstIn("require_strict = __commonJS"));
        expect(code.split('"use strict"')).toHaveLength(2);
      },
      run: { stdout: "true false false" },
    });
  }

  itBundled("cjs/UseStrictInCommonJSWrapper_minify", {
    files: strictAndSloppyFiles,
    target: "node",
    format: "cjs",
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: true,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).toMatch(/\(function\([^)]*\)\{"use strict";/);
      expect(code.split('"use strict"')).toHaveLength(2);
    },
    run: { runtime: "node", stdout: "true false false" },
  });

  // ESM output is strict everywhere, so the directive is not printed.
  itBundled("cjs/UseStrictInCommonJSWrapper_format_esm", {
    files: strictAndSloppyFiles,
    target: "node",
    format: "esm",
    outfile: "/out.mjs",
    onAfterBundle(api) {
      api.expectFile("/out.mjs").not.toContain("use strict");
    },
    run: { stdout: "true true true" },
  });

  // The linker inserts the init_*() calls of wrapped imports at the start of the wrapper body.
  // A directive after them is a plain string statement.
  const wrappedDependency = {
    "/dep.mjs": /* js */ `
      console.log("dep");
      export const dep = 1;
    `,
  };
  itBundled("cjs/UseStrictBeforeInitCallsInCommonJSWrapper", {
    files: {
      "/entry.js": /* js */ `
        const mixed = require("./mixed.js");
        console.log(mixed.strict, mixed.dep);
      `,
      "/mixed.js": /* js */ `
        "use strict";
        import { dep } from "./dep.mjs";
        module.exports = { strict: ${isStrict}, dep };
      `,
      ...wrappedDependency,
    },
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      api
        .expectFile("/out.js")
        .toMatch(/require_mixed = __commonJS\(function\([^)]*\) \{\s*"use strict";\s*init_dep\(\);/);
    },
    run: { runtime: "node", stdout: "dep\ntrue 1" },
  });
  itBundled("cjs/UseStrictBeforeInitCallsInEsmWrapper", {
    files: {
      "/entry.js": /* js */ `
        const lib = require("./lib.mjs");
        console.log(lib.strict, lib.dep);
      `,
      "/lib.mjs": /* js */ `
        "use strict";
        import { dep } from "./dep.mjs";
        export const strict = ${isStrict};
        export { dep };
      `,
      ...wrappedDependency,
    },
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      api.expectFile("/out.js").toMatch(/init_lib = __esm\(\(\) => \{\s*"use strict";\s*init_dep\(\);/);
    },
    run: { runtime: "node", stdout: "dep\ntrue 1" },
  });

  // Every statement of this ES module is hoisted out of the __esm closure, so the
  // parser made no wrapper symbol for it. No closure is printed for the directive.
  itBundled("cjs/UseStrictEsmFileWithoutWrapperSymbol", {
    files: {
      "/entry.cjs": /* js */ `
        const lib = require("./lib.mjs");
        console.log(lib.one());
      `,
      "/lib.mjs": /* js */ `
        "use strict";
        export function one() { return 1; }
      `,
    },
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).not.toContain("use strict");
      expect(code).not.toContain("__esm(");
    },
    run: { runtime: "node", stdout: "1" },
  });

  // The import statement gives this ES module a wrapper symbol, and each of its
  // statements is hoisted. The closure holds the directive alone, as in esbuild.
  itBundled("cjs/UseStrictAloneInEsmWrapper", {
    files: {
      "/entry.cjs": /* js */ `
        const lib = require("./lib.mjs");
        console.log(lib.one());
      `,
      "/lib.mjs": /* js */ `
        "use strict";
        import "./other.mjs";
        export function one() { return 1; }
      `,
      "/other.mjs": `export const other = 2;`,
    },
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      api.expectFile("/out.js").toMatch(/var init_lib = __esm\(\(\) => \{\s*"use strict";\s*\}\);/);
    },
    run: { runtime: "node", stdout: "1" },
  });

  // b.cjs is an entry point and a wrapped dependency of a.cjs. In a.js its directive
  // is inside its wrapper. In its own chunk the directive is at the top.
  itBundled("cjs/UseStrictEntryPointRequiredByOtherEntryPoint", {
    files: {
      "/a.cjs": /* js */ `
        const b = require("./b.cjs");
        console.log("a", ${isStrict}, "b", b);
      `,
      "/b.cjs": `"use strict";\nmodule.exports = ${isStrict};`,
    },
    entryPoints: ["/a.cjs", "/b.cjs"],
    outdir: "/out",
    outputPaths: ["/out/a.js", "/out/b.js"],
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      const a = api.readFile("/out/a.js");
      expect(a).not.toStartWith('"use strict"');
      expect(a).toMatch(directiveFirstIn("require_b = __commonJS"));
      const b = api.readFile("/out/b.js");
      expect(b).toStartWith('"use strict";\n');
      expect(b.split('"use strict"')).toHaveLength(2);
    },
    run: { file: "/out/a.js", runtime: "node", stdout: "a false b true" },
  });

  // dep.cjs requires the entry point back, so the entry point is wrapped too. Its
  // directive is printed once, at the top of the chunk, and not inside its wrapper.
  itBundled("cjs/UseStrictOfWrappedEntryPointStaysAtChunkTop", {
    files: {
      "/entry.cjs": /* js */ `
        "use strict";
        exports.entry = ${isStrict};
        exports.dep = require("./dep.cjs").dep;
        console.log(exports.entry, exports.dep);
      `,
      "/dep.cjs": /* js */ `
        "use strict";
        require("./entry.cjs");
        exports.dep = ${isStrict};
      `,
    },
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect(code).toStartWith('"use strict";\n');
      expect(code).toMatch(directiveFirstIn("require_dep = __commonJS"));
      expect(code).not.toMatch(directiveFirstIn("require_entry = __commonJS"));
      expect(code.split('"use strict"')).toHaveLength(3);
    },
    run: { runtime: "node", stdout: "true true" },
  });

  // The mode of each kind of file that starts with "use strict", in one bundle.
  // The entry point, a file with no wrapper, and a function that is hoisted out
  // of an __esm closure run in the mode of the chunk, as in esbuild.
  const strictEsm = `"use strict";\nexport const top = ${isStrict};\nexport function fn() { return this === undefined; }`;
  const modeTableFiles = {
    "/entry.mjs": /* js */ `
      import cjsImported from "./cjs-imported.cjs";
      import cjsNoDirective from "./cjs-no-directive.cjs";
      import * as esmImported from "./esm-imported.mjs";
      import "./script-imported.js";
      const cjsRequired = require("./cjs-required.cjs");
      const esmRequired = require("./esm-required.mjs");
      require("./script-required.js");
      const call = f => f();
      const rows = {
        "entry": ${isStrict},
        "import cjs": cjsImported.top,
        "import cjs, no directive": cjsNoDirective.top,
        "import esm": esmImported.top,
        "import esm, function": call(esmImported.fn),
        "import script": globalThis.scriptImported,
        "require cjs": cjsRequired.top,
        "require esm": esmRequired.top,
        "require esm, function": call(esmRequired.fn),
        "require script": globalThis.scriptRequired,
      };
      for (const row in rows) console.log(row + ": " + (rows[row] ? "strict" : "sloppy"));
    `,
    "/cjs-imported.cjs": `"use strict";\nexports.top = ${isStrict};`,
    "/cjs-no-directive.cjs": `exports.top = ${isStrict};`,
    "/cjs-required.cjs": `"use strict";\nexports.top = ${isStrict};`,
    "/esm-imported.mjs": strictEsm,
    "/esm-required.mjs": strictEsm,
    "/script-imported.js": `"use strict";\nglobalThis.scriptImported = ${isStrict};`,
    "/script-required.js": `"use strict";\nglobalThis.scriptRequired = ${isStrict};`,
  };
  const modeTable = [
    "entry: sloppy",
    "import cjs: strict",
    "import cjs, no directive: sloppy",
    "import esm: sloppy",
    "import esm, function: sloppy",
    "import script: sloppy",
    "require cjs: strict",
    "require esm: strict",
    "require esm, function: sloppy",
    "require script: strict",
  ].join("\n");
  for (const format of ["cjs", "iife"] as const) {
    itBundled(`cjs/UseStrictModeTable_format_${format}`, {
      files: modeTableFiles,
      target: "node",
      format,
      run: { runtime: "node", stdout: modeTable },
    });
  }
  // bun loads a `.cjs` file as CommonJS and gives the same table as node.
  itBundled("cjs/UseStrictModeTable_run_by_bun", {
    files: modeTableFiles,
    target: "node",
    format: "cjs",
    outfile: "/out.cjs",
    run: { stdout: modeTable },
  });

  // Test 28: export * from an external package whose module.exports is null.
  // CJS output emits __reExport(exports, require("ext"), module.exports) with
  // the raw require() result, so __reExport itself must tolerate null.
  itBundled("cjs/__reExport_external_null_module_exports", {
    files: {
      "/entry.js": /* js */ `
        export * from "ext";
        console.log("loaded ok");
      `,
    },
    runtimeFiles: {
      "/node_modules/ext/index.js": /* js */ `module.exports = null;`,
    },
    external: ["ext"],
    target: "node",
    format: "cjs",
    run: {
      stdout: "loaded ok",
    },
  });

  // ============================================================================
  // An `import` of a file with a top-level await, in a file whose closure is
  // not an async function
  //
  // A `__commonJS` closure is a plain function. The `import` would be printed
  // as `await init_x()` at the top of the importing file. That does not parse
  // there, so the build fails.
  // ============================================================================

  const tlaFile = `await 0;\nexport const t = 1;`;
  const importsTLAFile = `import { t } from "./tla.js";\nmodule.exports = { t };`;
  const logDefaultT = `import c from "./c.js";\nconsole.log(c.t);`;
  // Tree shaking removes this package when nothing reads its exports.
  const shakeableTLAPackage = {
    "/node_modules/pkg/package.json": `{ "name": "pkg", "main": "index.js", "sideEffects": false }`,
    "/node_modules/pkg/index.js": tlaFile,
  };

  const importOfTLAError = (importer: string, tla: string, dependency = "imported file") =>
    `This import is not allowed because "${importer}" is bundled as CommonJS and the ${dependency} "${tla}" contains a top-level await`;
  const commonJSBecause = (name: "module" | "exports") => ({
    message: `This file is CommonJS because '${name}' was used`,
    at: null,
  });
  const commonJSRemedy = (specifier: string) => ({
    message: `CommonJS modules are loaded synchronously and cannot wait for a top-level await. Use "export" in place of "module.exports" and "exports", or call import("${specifier}") in an async function`,
    at: null,
  });
  // `file:line:column` of a log or of a note
  const logPosition = (position: { file: string; line: number; column: number } | null) =>
    position && `${basename(position.file)}:${position.line}:${position.column}`;
  const logsOf = (build: BuildOutput) =>
    build.logs.map((log: any) => ({
      level: log.level,
      message: log.message,
      at: logPosition(log.position),
      notes: log.notes.map((note: any) => ({ message: note.message, at: logPosition(note.position) })),
    }));
  // The error for an import of "./tla.js" at `line:column` of `importer`, a file that uses `module`
  const importOfTLALog = (importer: string, at: string, tla = "tla.js", because: "module" | "exports" = "module") => ({
    level: "error",
    message: importOfTLAError(importer, tla),
    at: `${importer}:${at}`,
    notes: [
      { message: `The top-level await in ${tla} is here:`, at: `${tla}:1:1` },
      commonJSBecause(because),
      commonJSRemedy(`./${tla}`),
    ],
  });

  itBundled("cjs/tla_import_module_exports", {
    files: {
      "/entry.js": `import dep from "./mixed.js";\nconsole.log(dep.read());`,
      "/mixed.js": `import { cfg } from "./tla.js";\nmodule.exports = { read: () => cfg.v };`,
      "/tla.js": `const v = await Promise.resolve("ready");\nexport const cfg = { v };`,
    },
    target: "bun",
    bundleErrors: {
      "/mixed.js": [
        'This import is not allowed because "mixed.js" is bundled as CommonJS and the imported file "tla.js" contains a top-level await',
      ],
    },
    onAfterApiBundle(build) {
      expect(build.success).toBe(false);
      expect(logsOf(build)).toEqual([
        {
          level: "error",
          message:
            'This import is not allowed because "mixed.js" is bundled as CommonJS and the imported file "tla.js" contains a top-level await',
          at: "mixed.js:1:21",
          notes: [
            { message: "The top-level await in tla.js is here:", at: "tla.js:1:11" },
            { message: "This file is CommonJS because 'module' was used", at: null },
            {
              message:
                'CommonJS modules are loaded synchronously and cannot wait for a top-level await. Use "export" in place of "module.exports" and "exports", or call import("./tla.js") in an async function',
              at: null,
            },
          ],
        },
      ]);
    },
  });

  // `bun build`, with the source map tasks that a failed build has to wait for
  itBundled("cjs/tla_import_module_exports_cli", {
    backend: "cli",
    sourceMap: "inline",
    files: {
      "/entry.js": logDefaultT,
      "/c.js": importsTLAFile,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
  });

  itBundled("cjs/tla_import_module_exports_compile", {
    compile: true,
    files: {
      "/entry.js": logDefaultT,
      "/c.js": importsTLAFile,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
  });

  // The build fails as a whole: the file of `b.js` would not parse.
  itBundled("cjs/tla_import_one_of_two_entry_points", {
    files: {
      "/a.js": `console.log("a");`,
      "/b.js": logDefaultT,
      "/c.js": importsTLAFile,
      "/tla.js": tlaFile,
    },
    entryPoints: ["/a.js", "/b.js"],
    outdir: "/out",
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(build.outputs).toEqual([]);
      expect(logsOf(build)).toEqual([importOfTLALog("c.js", "1:19")]);
    },
  });

  // Without `splitting` each entry point has its own copy of `c.js`. The error is logged once.
  itBundled("cjs/tla_import_file_of_two_entry_points", {
    files: {
      "/a.js": logDefaultT,
      "/b.js": logDefaultT,
      "/c.js": importsTLAFile,
      "/tla.js": tlaFile,
    },
    entryPoints: ["/a.js", "/b.js"],
    outdir: "/out",
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([importOfTLALog("c.js", "1:19")]);
    },
  });

  // `exports.t = t` alone is lifted to `export { t }`. A default import of the
  // file brings the `__commonJS` closure back.
  itBundled("cjs/tla_import_lifted_file_with_default_import", {
    files: {
      "/entry.js": logDefaultT,
      "/c.js": `import { t } from "./tla.js";\nexports.t = t;`,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([importOfTLALog("c.js", "1:19", "tla.js", "exports")]);
    },
  });

  itBundled("cjs/tla_import_entry_point", {
    files: {
      "/entry.js": importsTLAFile,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/entry.js": [importOfTLAError("entry.js", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([importOfTLALog("entry.js", "1:19")]);
    },
  });

  // With `splitting`, the file that would not parse is a chunk that loads later.
  for (const splitting of [false, true]) {
    itBundled(`cjs/tla_import_file_loaded_with_import_call${splitting ? "_splitting" : ""}`, {
      files: {
        "/entry.js": `const c = await import("./c.js");\nconsole.log(c.default.t);`,
        "/c.js": importsTLAFile,
        "/tla.js": tlaFile,
      },
      splitting,
      outdir: "/out",
      bundleErrors: {
        "/c.js": [importOfTLAError("c.js", "tla.js")],
      },
      onAfterApiBundle(build) {
        expect(logsOf(build)).toEqual([importOfTLALog("c.js", "1:19")]);
      },
    });
  }

  // One note for each `import` on the way to the `await`. An `import()` is not
  // on the way: the chain of `mid.js` goes through `mid2.js`, not `near.js`.
  itBundled("cjs/tla_import_transitive", {
    files: {
      "/entry.js": logDefaultT,
      "/c.js": `import { t } from "./mid.js";\nmodule.exports = { t };`,
      "/mid.js": `export { t } from "./mid2.js";\nexport const near = () => import("./near.js");`,
      "/mid2.js": `export { t } from "./tla.js";`,
      "/near.js": `await 0;\nexport const n = 1;`,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/c.js": [
        'This import is not allowed because "c.js" is bundled as CommonJS and the transitive dependency "tla.js" contains a top-level await',
      ],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([
        {
          level: "error",
          message: importOfTLAError("c.js", "tla.js", "transitive dependency"),
          at: "c.js:1:19",
          notes: [
            { message: "The file mid.js imports the file mid2.js here:", at: "mid.js:1:19" },
            { message: "The file mid2.js imports the file tla.js here:", at: "mid2.js:1:19" },
            { message: "The top-level await in tla.js is here:", at: "tla.js:1:1" },
            commonJSBecause("module"),
            commonJSRemedy("./mid.js"),
          ],
        },
      ]);
    },
  });

  // Of two imports at the same distance from an `await`, the notes take the first one in
  // the file. `entry.js` imports `tla2.js` first, so the bundler sees it before `tla.js`.
  itBundled("cjs/tla_import_transitive_two_awaits", {
    files: {
      "/entry.js": `import "./tla2.js";\n` + logDefaultT,
      "/c.js": `import { t } from "./mid.js";\nmodule.exports = { t };`,
      "/mid.js": `export { t } from "./tla.js";\nimport "./tla2.js";`,
      "/tla.js": tlaFile,
      "/tla2.js": `await 0;`,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js", "transitive dependency")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([
        {
          level: "error",
          message: importOfTLAError("c.js", "tla.js", "transitive dependency"),
          at: "c.js:1:19",
          notes: [
            { message: "The file mid.js imports the file tla.js here:", at: "mid.js:1:19" },
            { message: "The top-level await in tla.js is here:", at: "tla.js:1:1" },
            commonJSBecause("module"),
            commonJSRemedy("./mid.js"),
          ],
        },
      ]);
    },
  });

  // One error for each import of a module with top-level await, and none for `plain.js`.
  // The two would be printed as one `await __promiseAll([...])`.
  itBundled("cjs/tla_import_two_modules", {
    files: {
      "/entry.js": `import c from "./c.js";\nconsole.log(c.t, c.u, c.p);`,
      "/c.js": `import { t } from "./tla.js";\nimport { p } from "./plain.js";\nimport { u } from "./tla2.js";\nmodule.exports = { t, u, p };`,
      "/plain.js": `console.log("plain");\nexport const p = 3;`,
      "/tla.js": tlaFile,
      "/tla2.js": `await 0;\nexport const u = 2;`,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js"), importOfTLAError("c.js", "tla2.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([importOfTLALog("c.js", "1:19"), importOfTLALog("c.js", "3:19", "tla2.js")]);
    },
  });

  // One error for the one import that would wait. The others only start a file, or are not
  // in the bundle: a builtin, a package that tree shaking removes, and `export *`.
  itBundled("cjs/tla_import_beside_imports_that_do_not_wait", {
    files: {
      "/entry.js": `import c from "./c.js";\nconsole.log(c.t);`,
      "/c.js": [
        `import { sep } from "node:path";`,
        `import { t as unused } from "pkg";`,
        `export * from "./star.js";`,
        `import { t } from "./tla.js";`,
        `exports.t = t + sep;`,
        `Object.keys(exports);`,
      ].join("\n"),
      "/star.js": `await 0;\nexport const s = 1;`,
      "/tla.js": tlaFile,
      ...shakeableTLAPackage,
    },
    target: "bun",
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([importOfTLALog("c.js", "4:19", "tla.js", "exports")]);
    },
  });

  // `Object.keys(exports)` keeps these two files CommonJS with their `export`:
  // the bundler drops the `export` and keeps the import of the file.
  itBundled("cjs/tla_import_export_from", {
    files: {
      "/entry.js": `import c from "./c.js";\nconsole.log(c.a);`,
      "/c.js": `export { t } from "./tla.js";\nexports.a = 1;\nObject.keys(exports);`,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([importOfTLALog("c.js", "1:19", "tla.js", "exports")]);
    },
  });

  itBundled("cjs/tla_import_export_star_as", {
    files: {
      "/entry.js": `import c from "./c.js";\nconsole.log(c.a);`,
      "/c.js": `export * as ns from "./tla.js";\nexports.a = 1;\nObject.keys(exports);`,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([importOfTLALog("c.js", "1:21", "tla.js", "exports")]);
    },
  });

  // `require("react")` is unwrapped to an `import` of the package.
  itBundled("cjs/tla_import_unwrapped_require", {
    files: {
      "/entry.js": `import c from "./c.js";\nconsole.log(c.v);`,
      "/c.js": `const React = require("react");\nmodule.exports = { v: React.version };`,
      "/node_modules/react/package.json": `{ "name": "react", "version": "19.0.0", "main": "index.js", "type": "module" }`,
      "/node_modules/react/index.js": `await 0;\nexport const version = "19";`,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "node_modules/react/index.js")],
    },
  });

  // TypeScript's `export =` is `module.exports =`.
  itBundled("cjs/tla_import_typescript_export_assignment", {
    files: {
      "/entry.js": `import c from "./c.ts";\nconsole.log(c.t);`,
      "/c.ts": `import { t } from "./tla.js";\nexport = { t };`,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/c.ts": [importOfTLAError("c.ts", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([importOfTLALog("c.ts", "1:19")]);
    },
  });

  // A direct eval can read `module` and `exports`: without an `export`, the
  // file is CommonJS for the bundler. node and `bun run` load it as an ES module.
  itBundled("cjs/tla_import_direct_eval", {
    files: {
      "/entry.js": `import "./c.js";`,
      "/c.js": `import { t } from "./tla.js";\nconsole.log(eval("t"));`,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "tla.js")],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([
        {
          level: "error",
          message: importOfTLAError("c.js", "tla.js"),
          at: "c.js:1:19",
          notes: [
            { message: "The top-level await in tla.js is here:", at: "tla.js:1:1" },
            { message: 'This file is CommonJS because it has a direct eval and no "export"', at: null },
            {
              message:
                'CommonJS modules are loaded synchronously and cannot wait for a top-level await. Add an "export" to this file, or call import("./tla.js") in an async function',
              at: null,
            },
          ],
        },
      ]);
    },
  });

  // Tree shaking decides whether the import is in the bundle.

  // The package stays in the bundle when its export is read.
  itBundled("cjs/tla_import_used_export_of_shakeable_package", {
    files: {
      "/entry.js": logDefaultT,
      "/c.js": `import { t } from "pkg";\nmodule.exports = { t };`,
      ...shakeableTLAPackage,
    },
    bundleErrors: {
      "/c.js": [importOfTLAError("c.js", "node_modules/pkg/index.js")],
    },
  });

  // The export is not read: the import is not in the bundle. `plain.js` is, and runs.
  itBundled("cjs/tla_import_unused_export_of_shakeable_package", {
    files: {
      "/entry.js": logDefaultT,
      "/c.js": `import { t } from "pkg";\nimport "./plain.js";\nmodule.exports = { t: 5 };`,
      "/plain.js": `console.log("plain");`,
      ...shakeableTLAPackage,
    },
    run: {
      stdout: "plain\n5",
    },
  });

  // The package is in the bundle for `entry.js`. The import in `c.js` is still unused.
  itBundled("cjs/tla_import_unused_export_of_package_used_elsewhere", {
    files: {
      "/entry.js": `import c from "./c.js";\nimport { t } from "pkg";\nconsole.log(c.v, t);`,
      "/c.js": `import { t } from "pkg";\nmodule.exports = { v: 5 };`,
      ...shakeableTLAPackage,
    },
    run: {
      stdout: "5 1",
    },
  });

  // `tla.ts` is in the bundle for `entry.js`. The import in `c.ts` names a type only.
  itBundled("cjs/tla_import_type_only", {
    files: {
      "/entry.js": `import c from "./c.ts";\nimport { t } from "./tla.ts";\nconsole.log(c.t, t);`,
      "/c.ts": `import { T } from "./tla.ts";\nconst x: T = 5;\nmodule.exports = { t: x };`,
      "/tla.ts": `await 0;\nexport const t = 1;\nexport type T = number;`,
    },
    run: {
      stdout: "5 1",
    },
  });

  // The CommonJS file is not in the bundle: nothing reads `c`.
  itBundled("cjs/tla_import_in_unused_file_of_shakeable_package", {
    files: {
      "/entry.js": `import { a } from "pkg";\nconsole.log(a);`,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "main": "index.js", "sideEffects": false }`,
      "/node_modules/pkg/index.js": `export const a = "a";\nexport { default as c } from "./c.js";`,
      "/node_modules/pkg/c.js": importsTLAFile,
      "/node_modules/pkg/tla.js": tlaFile,
    },
    run: {
      stdout: "a",
    },
  });

  // The next tests build: no `await` is inside a `__commonJS` closure.

  // Every importer reads `exports.t` by name: the file stays lifted to an ES module.
  itBundled("cjs/tla_import_lifted_exports_file", {
    files: {
      "/entry.js": `import { t } from "./c.js";\nconsole.log(t);`,
      "/c.js": `import { t } from "./tla.js";\nexports.t = t;`,
      "/tla.js": tlaFile,
    },
    run: {
      stdout: "1",
    },
  });

  itBundled("cjs/tla_import_of_sync_file_beside_tla_file", {
    files: {
      "/entry.js": `import { t } from "./tla.js";\nimport c from "./c.js";\nconsole.log(t, c.p);`,
      "/c.js": `import { p } from "./plain.js";\nmodule.exports = { p };`,
      "/plain.js": `export const p = 2;`,
      "/tla.js": tlaFile,
    },
    run: {
      stdout: "1 2",
    },
  });

  // The `require()` error is reported first, and alone.
  itBundled("cjs/tla_import_file_loaded_with_require", {
    files: {
      "/entry.js": `const c = require("./c.js");\nconsole.log(c.t);`,
      "/c.js": importsTLAFile,
      "/tla.js": tlaFile,
    },
    bundleErrors: {
      "/entry.js": [
        'This require call is not allowed because the transitive dependency "tla.js" contains a top-level await',
      ],
    },
    onAfterApiBundle(build) {
      expect(build.logs.length).toBe(1);
    },
  });

  // An `__esm` closure that is not async
  //
  // On this import cycle the linker does not mark `s.js` as a file that waits
  // for another one, so the closure of `s.js` is a plain arrow function. The
  // `await init_q()` for its import would not parse there.
  itBundled("cjs/tla_import_in_sync_esm_wrapper_on_import_cycle", {
    files: {
      "/entry.js": `const m = await import("./p.js");\nconsole.log(m.p(), globalThis.order);`,
      "/p.js": `import { q } from "./q.js";\nimport { t } from "./t.js";\nglobalThis.order += "p";\nexport const p = () => q() + t;`,
      "/q.js": `import { s } from "./s.js";\nimport { r } from "./r.js";\nglobalThis.order += "q";\nexport const q = () => s() + r();`,
      "/r.js": `import { p } from "./p.js";\nglobalThis.order += "r";\nexport const r = () => "r";\nexport const viaP = () => p;`,
      "/s.js": `import { q } from "./q.js";\nglobalThis.order = "s";\nexport const s = () => "s";\nexport const viaQ = () => q;`,
      "/t.js": `globalThis.order += "t";\nexport const t = await Promise.resolve("t");`,
    },
    bundleErrors: {
      "/s.js": [
        'This import cannot be bundled because "s.js" is on an import cycle with "q.js" and the transitive dependency "t.js" contains a top-level await',
      ],
    },
    onAfterApiBundle(build) {
      expect(logsOf(build)).toEqual([
        {
          level: "error",
          message:
            'This import cannot be bundled because "s.js" is on an import cycle with "q.js" and the transitive dependency "t.js" contains a top-level await',
          at: "s.js:1:19",
          notes: [
            { message: "The file q.js imports the file r.js here:", at: "q.js:2:19" },
            { message: "The file r.js imports the file p.js here:", at: "r.js:1:19" },
            { message: "The file p.js imports the file t.js here:", at: "p.js:2:19" },
            { message: "The top-level await in t.js is here:", at: "t.js:2:18" },
            {
              message: 'This is a limit of the bundler. To avoid it, call import("./q.js") in an async function',
              at: null,
            },
          ],
        },
      ]);
    },
  });

  // `import()` of a CommonJS file is a promise of its namespace, also when the
  // linker marks the file as one that waits: for an import that is not in the
  // bundle, and for `export *`, which only starts the other file.
  for (const [name, commonJSFile] of [
    ["unused_import", `import { t } from "pkg";\nexports.own = "c";\nObject.keys(exports);`],
    ["export_star", `export * from "./tla.js";\nexports.own = "c";\nObject.keys(exports);`],
  ]) {
    itBundled(`cjs/tla_import_call_of_commonjs_file_with_${name}`, {
      files: {
        "/entry.js": `const loading = import("./c.js");\nconsole.log(typeof loading.then);\nconst c = await loading;\nconsole.log(c.own, c.default.own);`,
        "/c.js": commonJSFile,
        "/tla.js": tlaFile,
        ...shakeableTLAPackage,
      },
      run: {
        stdout: "function\nc c",
      },
    });
  }

  // ============================================================================
  // isNodeMode follows the importer's module type: the file extension first,
  // then the nearest package.json "type". One test per importer kind.
  //
  // `dep.cjs` sets the marker with Object.defineProperty, the way TypeScript
  // and Babel emit it. `typeof d` tells the two interops apart: "function" is
  // `exports.default`, "object" is the whole `module.exports`.
  // ============================================================================

  const esModuleDep = /* js */ `
    "use strict";
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.named = 1;
    exports.default = function theDefault() {};
  `;
  const logDefaultAndNamed = /* js */ `
    import d, { named } from "./dep.cjs";
    console.log(typeof d, named);
  `;

  // Test 29: a `.ts` importer gets `exports.default`, the same as `bun run`
  itBundled("cjs/__toESM_ts_importer_honors_esModule", {
    files: {
      "/entry.ts": logDefaultAndNamed,
      "/dep.cjs": esModuleDep,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("__toESM(require_dep())");
    },
    run: {
      stdout: "function 1",
    },
  });

  // Test 30: a `.mjs` importer gets the whole `module.exports`, as in Node
  itBundled("cjs/__toESM_mjs_importer_node_mode", {
    files: {
      "/entry.mjs": logDefaultAndNamed,
      "/dep.cjs": esModuleDep,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("__toESM(require_dep(), 1)");
    },
    run: {
      stdout: "object 1",
    },
  });

  // Test 31: `.mts` behaves like `.mjs`
  itBundled("cjs/__toESM_mts_importer_node_mode", {
    files: {
      "/entry.mts": logDefaultAndNamed,
      "/dep.cjs": esModuleDep,
    },
    run: {
      stdout: "object 1",
    },
  });

  // Test 32: package.json "type": "module" makes a `.ts` importer ESM.
  itBundled("cjs/__toESM_type_module_importer_node_mode", {
    files: {
      "/entry.ts": logDefaultAndNamed,
      "/dep.cjs": esModuleDep,
      "/package.json": `{ "name": "app", "type": "module" }`,
    },
    run: {
      stdout: "object 1",
    },
  });

  // Test 33: package.json "type": "commonjs" keeps the `__esModule` interop
  itBundled("cjs/__toESM_type_commonjs_importer_honors_esModule", {
    files: {
      "/entry.js": logDefaultAndNamed,
      "/dep.cjs": esModuleDep,
      "/package.json": `{ "name": "app", "type": "commonjs" }`,
    },
    run: {
      stdout: "function 1",
    },
  });

  // Test 34: the `.mjs` extension wins over package.json "type": "commonjs"
  itBundled("cjs/__toESM_mjs_importer_overrides_type_commonjs", {
    files: {
      "/entry.mjs": logDefaultAndNamed,
      "/dep.cjs": esModuleDep,
      "/package.json": `{ "name": "app", "type": "commonjs" }`,
    },
    run: {
      stdout: "object 1",
    },
  });

  // Test 35: the rule applies per file. A `.ts` entry and a `.mjs` file that
  // import the same CJS module each see their own interop.
  itBundled("cjs/__toESM_per_importer_module_type", {
    files: {
      "/entry.ts": /* ts */ `
        import d from "./dep.cjs";
        import { fromMjs } from "./other.mjs";
        console.log(typeof d, typeof fromMjs);
      `,
      "/other.mjs": /* js */ `
        import d from "./dep.cjs";
        export const fromMjs = d;
      `,
      "/dep.cjs": esModuleDep,
    },
    run: {
      stdout: "function object",
    },
  });

  const dynamicImportLog = /* js */ `
    const m = await import("./dep.cjs");
    console.log(typeof m.default, m.named);
  `;

  // Test 36: dynamic import of a bundled CJS module, `.ts` importer
  itBundled("cjs/__toESM_dynamic_import_ts_importer", {
    files: {
      "/entry.ts": dynamicImportLog,
      "/dep.cjs": esModuleDep,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("__toESM(require_dep())");
    },
    run: {
      stdout: "function 1",
    },
  });

  // Test 37: dynamic import of a bundled CJS module, `.mjs` importer
  itBundled("cjs/__toESM_dynamic_import_mjs_importer", {
    files: {
      "/entry.mjs": dynamicImportLog,
      "/dep.cjs": esModuleDep,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("__toESM(require_dep(), 1)");
    },
    run: {
      stdout: "object 1",
    },
  });

  // Test 38: with splitting, the CJS module lands in its own chunk and the
  // importer unwraps it with `.then((m) => __toESM(m.default))`
  itBundled("cjs/__toESM_splitting_dynamic_import_ts_importer", {
    files: {
      "/entry.ts": dynamicImportLog,
      "/dep.cjs": esModuleDep,
    },
    splitting: true,
    outdir: "/out",
    onAfterBundle(api) {
      api.expectFile("/out/entry.js").toContain("__toESM(m.default))");
    },
    run: {
      file: "/out/entry.js",
      stdout: "function 1",
    },
  });

  // Test 39: the same with a `.mjs` importer
  itBundled("cjs/__toESM_splitting_dynamic_import_mjs_importer", {
    files: {
      "/entry.mjs": dynamicImportLog,
      "/dep.cjs": esModuleDep,
    },
    splitting: true,
    outdir: "/out",
    outputPaths: ["/out/entry.js"],
    onAfterBundle(api) {
      api.expectFile("/out/entry.js").toContain("__toESM(m.default,1))");
    },
    run: {
      file: "/out/entry.js",
      stdout: "object 1",
    },
  });

  const externalImportLog = /* js */ `
    import d, { named } from "ext";
    console.log(typeof d, named);
  `;
  const externalRuntimeFiles = {
    "/node_modules/ext/package.json": `{ "name": "ext", "main": "index.js" }`,
    "/node_modules/ext/index.js": esModuleDep,
  };

  // Test 40: an external CJS dependency in CJS output, `.ts` importer
  itBundled("cjs/__toESM_external_require_ts_importer", {
    files: {
      "/entry.ts": externalImportLog,
    },
    runtimeFiles: externalRuntimeFiles,
    external: ["ext"],
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain('__toESM(require("ext"))');
    },
    run: {
      stdout: "function 1",
    },
  });

  // Test 41: an external CJS dependency in CJS output, `.mjs` importer
  itBundled("cjs/__toESM_external_require_mjs_importer", {
    files: {
      "/entry.mjs": externalImportLog,
    },
    runtimeFiles: externalRuntimeFiles,
    external: ["ext"],
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain('__toESM(require("ext"), 1)');
    },
    run: {
      stdout: "object 1",
    },
  });

  // ============================================================================
  // Files reached through a package.json "exports" map. The matched "import" or
  // "require" condition is not a module type. Only the extension and the
  // nearest package.json "type" are.
  // ============================================================================

  const cjsDepFiles = {
    "/node_modules/cjs-dep/package.json": `{ "name": "cjs-dep", "main": "index.js" }`,
    "/node_modules/cjs-dep/index.js": esModuleDep,
  };
  const reexportDefault = /* js */ `
    import d from "cjs-dep";
    export default d;
  `;
  const logTypeofDefault = /* ts */ `
    import x from "pkg";
    console.log(typeof x);
  `;

  // Test 42: "fake ESM" reached through the "import" condition of a package
  // without "type" honors __esModule, like esbuild and `bun run`
  itBundled("cjs/__toESM_exports_import_condition_without_type", {
    files: {
      "/entry.ts": logTypeofDefault,
      "/node_modules/pkg/package.json": `{
        "name": "pkg",
        "exports": { "import": "./esm/index.js", "require": "./cjs/index.js" }
      }`,
      "/node_modules/pkg/esm/index.js": reexportDefault,
      "/node_modules/pkg/cjs/index.js": /* js */ `module.exports = require("cjs-dep").default;`,
      ...cjsDepFiles,
    },
    run: {
      stdout: "function",
    },
  });

  // Test 43: the same package with "type": "module" gets Node's interop
  itBundled("cjs/__toESM_exports_import_condition_type_module", {
    files: {
      "/entry.ts": logTypeofDefault,
      "/node_modules/pkg/package.json": `{
        "name": "pkg",
        "type": "module",
        "exports": { "import": "./esm/index.js", "require": "./cjs/index.js" }
      }`,
      "/node_modules/pkg/esm/index.js": reexportDefault,
      "/node_modules/pkg/cjs/index.js": /* js */ `module.exports = require("cjs-dep").default;`,
      ...cjsDepFiles,
    },
    run: {
      stdout: "object",
    },
  });

  // Test 44: a nested package.json with "type": "module" next to the resolved
  // file makes it ESM, whatever the package root says
  itBundled("cjs/__toESM_exports_nested_type_module", {
    files: {
      "/entry.ts": logTypeofDefault,
      "/node_modules/pkg/package.json": `{
        "name": "pkg",
        "exports": { "import": "./esm/index.js", "require": "./cjs/index.js" }
      }`,
      "/node_modules/pkg/esm/package.json": `{ "type": "module" }`,
      "/node_modules/pkg/esm/index.js": reexportDefault,
      "/node_modules/pkg/cjs/index.js": /* js */ `module.exports = require("cjs-dep").default;`,
      ...cjsDepFiles,
    },
    run: {
      stdout: "object",
    },
  });

  // Test 45: a `.mjs` file is ESM even inside a "type": "commonjs" package
  itBundled("cjs/__toESM_exports_mjs_in_type_commonjs_package", {
    files: {
      "/entry.ts": logTypeofDefault,
      "/node_modules/pkg/package.json": `{
        "name": "pkg",
        "type": "commonjs",
        "exports": { "import": "./index.mjs", "require": "./index.cjs" }
      }`,
      "/node_modules/pkg/index.mjs": reexportDefault,
      "/node_modules/pkg/index.cjs": /* js */ `module.exports = require("cjs-dep").default;`,
      ...cjsDepFiles,
    },
    run: {
      stdout: "object",
    },
  });

  // ============================================================================
  // A module that sets `__esModule` and has no own `default` property.
  // TypeScript and Babel emit this shape for a file with only named exports
  // (rxjs, redis, mobx). `bun run` and Node give the whole `module.exports` as
  // the default import. The bundle gives the same, for every importer.
  // ============================================================================

  const namedOnlyFiles = {
    "/node_modules/named-only/package.json": `{ "name": "named-only", "main": "index.js" }`,
    "/node_modules/named-only/index.js": /* js */ `
      "use strict";
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.named = 1;
    `,
  };
  // `bun run` prints "object true true true 1" for this file.
  const logNamedOnly = /* js */ `
    import d, * as ns from "named-only";
    import { named } from "named-only";
    const m = await import("named-only");
    console.log(typeof d, d === require("named-only"), ns.default === d, m.default === d, named);
  `;

  // Test 46: a `.js` importer
  itBundled("cjs/__toESM_esModule_without_default_js_importer", {
    files: {
      "/entry.js": logNamedOnly,
      ...namedOnlyFiles,
    },
    run: {
      stdout: "object true true true 1",
    },
  });

  // Test 47: a `.ts` importer with target=node
  itBundled("cjs/__toESM_esModule_without_default_ts_importer_target_node", {
    files: {
      "/entry.ts": logNamedOnly,
      ...namedOnlyFiles,
    },
    target: "node",
    run: {
      stdout: "object true true true 1",
    },
  });

  // Test 48: a `.mjs` importer uses Node's interop and gets the same value
  itBundled("cjs/__toESM_esModule_without_default_mjs_importer", {
    files: {
      "/entry.mjs": logNamedOnly,
      ...namedOnlyFiles,
    },
    run: {
      stdout: "object true true true 1",
    },
  });

  // Test 49: an external dependency in CJS output, `.ts` importer
  itBundled("cjs/__toESM_esModule_without_default_external_require", {
    files: {
      "/entry.ts": /* ts */ `
        import d, { named } from "named-only";
        console.log(typeof d, d === require("named-only"), named);
      `,
    },
    runtimeFiles: namedOnlyFiles,
    external: ["named-only"],
    target: "node",
    format: "cjs",
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain('__toESM(require("named-only"))');
    },
    run: {
      stdout: "object true 1",
    },
  });

  // Test 50: a `.js` importer under package.json "type": "commonjs"
  itBundled("cjs/__toESM_esModule_without_default_type_commonjs_importer", {
    files: {
      "/entry.js": logNamedOnly,
      "/package.json": `{ "name": "app", "type": "commonjs" }`,
      ...namedOnlyFiles,
    },
    run: {
      stdout: "object true true true 1",
    },
  });

  // Test 51: a dynamic import with no static import of the module
  itBundled("cjs/__toESM_esModule_without_default_dynamic_import_only", {
    files: {
      "/entry.ts": /* ts */ `
        const m = await import("named-only");
        console.log(typeof m.default, m.default?.named, m.named);
      `,
      ...namedOnlyFiles,
    },
    run: {
      stdout: "object 1 1",
    },
  });

  // Test 52: an own `default` property is the default export even when its
  // value is falsy. `bun run` prints "undefined 0" too.
  itBundled("cjs/__toESM_esModule_with_falsy_default", {
    files: {
      "/entry.js": /* js */ `
        import a from "./a.cjs";
        import b from "./b.cjs";
        console.log(a, b);
      `,
      "/a.cjs": /* js */ `
        Object.defineProperty(exports, "__esModule", { value: true });
        exports.default = undefined;
        exports.named = 1;
      `,
      "/b.cjs": /* js */ `
        Object.defineProperty(exports, "__esModule", { value: true });
        exports.default = 0;
        exports.named = 1;
      `,
    },
    run: {
      stdout: "undefined 0",
    },
  });

  // ============================================================================
  // The nearest package.json decides "type", with or without a "name". A dual
  // package marks its ESM build with a nameless `dist/esm/package.json` that
  // holds only `{ "type": "module" }`. Node and esbuild read that file whatever
  // the path that reached it.
  //
  // `seen` tells the interops apart: Node's gives the whole `module.exports`
  // ("object/function"), the other gives `exports.default` ("function/undefined").
  // ============================================================================

  const seenFromCjsDep = /* js */ `
    import d from "cjs-dep";
    export const seen = typeof d + "/" + typeof d.default;
  `;
  const logSeen = /* ts */ `
    import { seen } from "pkg";
    console.log(seen);
  `;

  // Test 53: the nested marker is reached through "main"
  itBundled("cjs/__toESM_nested_nameless_type_module_via_main", {
    files: {
      "/entry.ts": logSeen,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "main": "./dist/esm/index.js" }`,
      "/node_modules/pkg/dist/esm/package.json": `{ "type": "module" }`,
      "/node_modules/pkg/dist/esm/index.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    target: "node",
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("__toESM(require_cjs_dep(), 1)");
    },
    run: {
      stdout: "object/function",
    },
  });

  // Test 54: a nested package.json with a "name" counts the same way
  itBundled("cjs/__toESM_nested_named_type_module_via_main", {
    files: {
      "/entry.ts": logSeen,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "main": "./dist/esm/index.js" }`,
      "/node_modules/pkg/dist/esm/package.json": `{ "name": "pkg-esm", "type": "module" }`,
      "/node_modules/pkg/dist/esm/index.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    run: {
      stdout: "object/function",
    },
  });

  // Test 55: the nameless marker, reached through "module"
  itBundled("cjs/__toESM_nested_nameless_type_module_via_module_field", {
    files: {
      "/entry.ts": logSeen,
      "/node_modules/pkg/package.json": `{
        "name": "pkg",
        "main": "./dist/cjs/index.js",
        "module": "./dist/esm/index.js"
      }`,
      "/node_modules/pkg/dist/cjs/index.js": /* js */ `exports.seen = "cjs build";`,
      "/node_modules/pkg/dist/esm/package.json": `{ "type": "module" }`,
      "/node_modules/pkg/dist/esm/index.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    run: {
      stdout: "object/function",
    },
  });

  // Test 56: the nameless marker, reached through a relative path
  itBundled("cjs/__toESM_nested_nameless_type_module_via_relative_path", {
    files: {
      "/entry.ts": /* ts */ `
        import { seen } from "./lib/esm/index.js";
        console.log(seen);
      `,
      "/package.json": `{ "name": "app" }`,
      "/lib/esm/package.json": `{ "type": "module" }`,
      "/lib/esm/index.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    run: {
      stdout: "object/function",
    },
  });

  // Test 57: the marker applies to every file below it, not only to the
  // directory that holds it
  itBundled("cjs/__toESM_nested_nameless_type_module_in_subdirectory", {
    files: {
      "/entry.ts": logSeen,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "main": "./dist/esm/index.js" }`,
      "/node_modules/pkg/dist/esm/package.json": `{ "type": "module" }`,
      "/node_modules/pkg/dist/esm/index.js": /* js */ `export { seen } from "./inner/seen.js";`,
      "/node_modules/pkg/dist/esm/inner/seen.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    run: {
      stdout: "object/function",
    },
  });

  // Test 58: a project package.json with "type" and no "name" counts too
  itBundled("cjs/__toESM_nameless_project_type_module", {
    files: {
      "/entry.ts": logDefaultAndNamed,
      "/dep.cjs": esModuleDep,
      "/package.json": `{ "type": "module" }`,
    },
    run: {
      stdout: "object 1",
    },
  });

  // Test 59: the nearest package.json wins. A nameless "type": "commonjs"
  // marker below a "type": "module" package keeps the __esModule interop.
  itBundled("cjs/__toESM_nested_nameless_type_commonjs_under_type_module", {
    files: {
      "/entry.ts": logSeen,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "type": "module", "main": "./dist/cjs/index.js" }`,
      "/node_modules/pkg/dist/cjs/package.json": `{ "type": "commonjs" }`,
      "/node_modules/pkg/dist/cjs/index.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    run: {
      stdout: "function/undefined",
    },
  });

  // Test 60: the nearest package.json is the scope even when it has no "type".
  // The lookup does not continue to the "type": "module" package root.
  itBundled("cjs/__toESM_nearest_package_json_without_type_is_the_scope", {
    files: {
      "/entry.ts": logSeen,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "type": "module", "main": "./dist/index.js" }`,
      "/node_modules/pkg/dist/package.json": `{ "sideEffects": false }`,
      "/node_modules/pkg/dist/index.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    run: {
      stdout: "function/undefined",
    },
  });

  // Test 61: the lookup does not stop at a node_modules directory. A package
  // without a package.json of its own takes the "type" of the one above it.
  itBundled("cjs/__toESM_nameless_type_module_above_node_modules", {
    files: {
      "/entry.ts": logSeen,
      "/package.json": `{ "type": "module" }`,
      "/node_modules/pkg/index.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    run: {
      stdout: "object/function",
    },
  });

  // Test 62: only the file in the bundle decides. With the default target,
  // "module" wins and "main" is the fallback for require(). The fallback's
  // package.json does not give the "module" file its "type".
  itBundled("cjs/__toESM_type_from_module_field_not_main_fallback", {
    files: {
      "/entry.ts": logSeen,
      "/node_modules/pkg/package.json": `{
        "name": "pkg",
        "main": "./lib/index.js",
        "module": "./esm/index.js"
      }`,
      "/node_modules/pkg/lib/package.json": `{ "type": "module" }`,
      "/node_modules/pkg/lib/index.js": /* js */ `export const seen = "main build";`,
      "/node_modules/pkg/esm/index.js": seenFromCjsDep,
      ...cjsDepFiles,
    },
    run: {
      stdout: "function/undefined",
    },
  });
});
