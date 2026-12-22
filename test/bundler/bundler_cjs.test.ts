import { describe, expect } from "bun:test";
import { readdirSync } from "node:fs";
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
      // `default` is `module.exports`, as in Node.js. The lifted module keeps the
      // order of its `exports.x = ...` assignments, like `module.exports` would.
      stdout: '{"default":{"foo":"foo","bar":"bar"},"foo":"foo","bar":"bar"}',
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
  // ============================================================================
  // The named exports of `format: "cjs"` output, as Node's ESM loader sees them
  //
  // Node takes the named exports of a CommonJS file from a scan of its text,
  // made before it runs the file. The output names them in a statement that
  // never runs: `0 && (module.exports = { add: null, version: null });`.
  // Bun's runtime does not need that statement, so the importers run in Node.
  // ============================================================================

  // Prints the names Node's ESM loader gives for `file`, and the names that
  // `require(file)` has at run time.
  const logExportNames = (file: string) => /* js */ `
    import { createRequire } from "node:module";
    import * as star from "${file}";
    const names = ns => Object.keys(ns).filter(key => key !== "default" && key !== "module.exports").sort();
    const dynamic = await import("${file}");
    const required = createRequire(import.meta.url)("${file}");
    console.log(JSON.stringify({ star: names(star), dynamic: names(dynamic), required: names(required) }));
  `;
  const sameExportNames = (...names: string[]) => JSON.stringify({ star: names, dynamic: names, required: names });
  // Prints only the names Node's ESM loader gives for each file.
  const logScannedNames = (...files: string[]) => /* js */ `
    const names = ns => Object.keys(ns).filter(key => key !== "default" && key !== "module.exports").sort();
    console.log(JSON.stringify([${files.map(file => `names(await import("${file}"))`).join(", ")}]));
  `;

  for (const backend of ["cli", "api"] as const) {
    for (const minify of [false, true]) {
      itBundled(`cjs/NodeReadsExportNames_${backend}${minify ? "_minify" : ""}`, {
        files: {
          "/entry.mjs": /* js */ `
            export function add(a, b) { return a + b; }
            export const version = "1.2.3";
            export default "the default";
          `,
        },
        runtimeFiles: {
          "/named.mjs": /* js */ `
            import lib, { add, version } from "./out.cjs";
            console.log(add(1, 2), version, lib.default);
          `,
          "/names.mjs": logExportNames("./out.cjs"),
        },
        outfile: "/out.cjs",
        format: "cjs",
        target: "node",
        backend,
        minifySyntax: minify,
        minifyWhitespace: minify,
        minifyIdentifiers: minify,
        run: [
          { file: "/named.mjs", runtime: "node", stdout: "3 1.2.3 the default" },
          { file: "/names.mjs", runtime: "node", stdout: sameExportNames("add", "version") },
        ],
      });
    }
  }

  // Every name is written as `name: null`, as a JSON string unless it is an
  // ASCII identifier, and not as the shorthand `{ add, version }` that esbuild
  // writes. merve 1.0 (Node 24.14, 25.6 to 25.8) stops at a shorthand `get`,
  // cjs-module-lexer stops at a bare identifier newer than its Unicode tables,
  // and Bun's own loader rejects a shorthand `await`, so Bun loads the file
  // here too.
  itBundled("cjs/NodeReadsExportNamesThatAreNotPlainIdentifiers", {
    files: {
      "/entry.mjs": /* js */ `
        "use strict";
        const x = 1;
        export { x as class, x as let, x as static, x as await, x as get, x as "c-d", x as ünï, x as plain, x as "a\\"b\\\\c" };
      `,
    },
    runtimeFiles: {
      "/names.mjs": logExportNames("./out.cjs"),
    },
    outfile: "/out.cjs",
    format: "cjs",
    target: "node",
    onAfterBundle(api) {
      expect(api.readFile("/out.cjs")).toEndWith(
        `0 && (module.exports = { "a\\"b\\\\c": null, await: null, "c-d": null, class: null, get: null, let: null, plain: null, static: null, "ünï": null });\n`,
      );
    },
    run: ["node", "bun"].map(runtime => ({
      file: "/names.mjs",
      runtime: runtime as "node" | "bun",
      stdout: sameExportNames('a"b\\c', "await", "c-d", "class", "get", "let", "plain", "static", "ünï"),
    })),
  });

  // An entry point that something require()s gets an ESM wrapper, and the end
  // of the file calls that wrapper. The names follow the call.
  for (const minify of [false, true]) {
    itBundled(`cjs/NodeReadsExportNamesOfWrappedEntry${minify ? "_minify" : ""}`, {
      files: {
        "/entry.mjs": /* js */ `
          export const value = [1, 2, 3].map(n => n * 2);
          export function self() { return require("./entry.mjs"); }
        `,
      },
      runtimeFiles: {
        "/names.mjs": logExportNames("./out.cjs"),
      },
      outfile: "/out.cjs",
      format: "cjs",
      target: "node",
      minifyWhitespace: minify,
      onAfterBundle(api) {
        expect(api.readFile("/out.cjs")).toEndWith(
          minify
            ? `init_entry();0&&(module.exports={self:null,value:null});\n`
            : `init_entry();\n// Annotate the CommonJS export names for ESM import in node:\n0 && (module.exports = { self: null, value: null });\n`,
        );
      },
      run: { file: "/names.mjs", runtime: "node", stdout: sameExportNames("self", "value") },
    });
  }

  // The file of one entry point can print in the output of another. Each output
  // names the exports of its own entry point only.
  itBundled("cjs/NodeReadsExportNamesOfEachEntryPoint", {
    files: {
      "/a.ts": `import { b } from "./b.ts"; export const a = b + 1;`,
      "/b.ts": `export const b = 1; export const other = 2;`,
    },
    runtimeFiles: {
      "/names.mjs": logScannedNames("./out/a.js", "./out/b.js"),
    },
    entryPoints: ["/a.ts", "/b.ts"],
    outdir: "/out",
    format: "cjs",
    target: "node",
    run: { file: "/names.mjs", runtime: "node", stdout: `[["a"],["b","other"]]` },
  });

  // `export * from "ext"` of an external is `...require("ext")` in the
  // statement. Node then scans that file for its names.
  const externalStarFiles = {
    "/node_modules/ext/index.js": `exports.fromExt = 1;`,
    "/node_modules/ext2/index.js": `exports.fromExt2 = 2;`,
    "/names.mjs": logExportNames("./out.cjs"),
  };
  // https://github.com/oven-sh/bun/issues/13008
  for (const minified of [false, true]) {
    itBundled(`cjs/AssignmentMakesImplicitGlobal${minified ? "-minified" : ""}`, {
      files: {
        "/entry.mjs": /* js */ `
          import generate from "./generate.cjs";
          import "./reader.cjs";
          const strict = (() => { try { neverDeclared = 1; return "assigned"; } catch (e) { return e.name; } })();
          console.log(generate().ok, Generator.name, strict, generate.strictError);
        `,
        "/generate.cjs": /* js */ `
          module.exports = function () { return new Generator(); };
          Generator = function () { this.ok = true; };
          for (key in { a: 1, b: 2 }) {}
          for (item of [3, 4]) {}
          [first, { second = 6, third: [...third] }] = [5, { third: [7, 8] }];
          (function () { chained = nested = "in a function"; })();
          (function () {
            "use strict";
            try { alsoNeverDeclared = 1; } catch (e) { module.exports.strictError = e.name; }
          })();
        `,
        "/reader.cjs": `console.log(key, item, first, second, third, chained, nested, globalThis.nested);`,
      },
      minifySyntax: minified,
      minifyIdentifiers: minified,
      minifyWhitespace: minified,
      format: "esm",
      run: {
        stdout: `b 4 5 6 [ 7, 8 ] in a function in a function in a function\ntrue Generator ReferenceError ReferenceError`,
      },
    });
  }
  itBundled("cjs/AssignmentReachesExistingGlobal", {
    files: {
      "/entry.mjs": /* js */ `
        const log = [];
        Object.defineProperty(globalThis, "setting", { get: () => "old", set: value => log.push(value) });
        require("./lib.cjs");
        console.log(log.join(), Object.keys(globalThis).includes("local"));
      `,
      "/lib.cjs": `setting = "new"; var local; local = 1; exports = module.exports = { local };`,
    },
    format: "esm",
    run: { stdout: "new false" },
  });
  itBundled("cjs/AssignmentToDefinedPathMakesNoGlobal", {
    files: {
      "/entry.mjs": /* js */ `
        globalThis.config = {};
        require("./lib.cjs");
        console.log(config.level, "config.level" in globalThis);
      `,
      "/lib.cjs": `module.exports = 1; LEVEL = 2;`,
    },
    define: { LEVEL: "config.level" },
    format: "esm",
    run: { stdout: "2 false" },
  });
  // In Node.js, a value that throws leaves no global behind, and no value sees the global that it is for.
  for (const minified of [false, true]) {
    itBundled(`cjs/ImplicitGlobalIsMadeAfterItsValue${minified ? "-minified" : ""}`, {
      files: {
        "/entry.mjs": `import "./lib.cjs";`,
        "/lib.cjs": /* js */ `
          const nameOfError = callback => { try { callback(); return "none"; } catch (error) { return error.name; } };
          const fail = () => { throw new TypeError("fail"); };
          module.exports = 1;
          console.log(
            nameOfError(() => { a = fail(); }), "a" in globalThis,
            nameOfError(() => { [a] = fail(); }), "a" in globalThis,
            nameOfError(() => { for (a of fail()) {} }), "a" in globalThis,
          );
          b = "b" in globalThis;
          ({ c } = { c: "c" in globalThis });
          console.log(b, c);
          console.log(
            nameOfError(() => { d = d + 1; }),
            nameOfError(() => { d = d || 1; }),
            nameOfError(() => { d += 1; }),
            nameOfError(() => { d ||= 1; }),
            nameOfError(() => { d &&= 1; }),
            nameOfError(() => { d ??= 1; }),
            nameOfError(() => { d++; }),
            "d" in globalThis,
          );
          sum = 0;
          for (i = 0; i < 4; i++) { sum = sum + i; sum += 1; }
          function* values() { e = yield 1; return e; }
          const iterator = values();
          iterator.next();
          console.log(sum, i, iterator.next("sent").value, e);
          (async () => { f = await "awaited"; console.log(f); })();
          function Counter() { total = this.start + arguments[0]; return total; }
          console.log(Counter.call({ start: 1 }, 2), (inner = [total].concat(4)).length);
          shape = class {};
          named = () => {};
          console.log(shape.name, named.name);
          const where = () => new Error("here").stack.split("\\n").length;
          const direct = where();
          lines = where();
          console.log(lines === direct);
        `,
      },
      minifySyntax: minified,
      minifyIdentifiers: minified,
      minifyWhitespace: minified,
      format: "esm",
      run: {
        stdout: [
          "TypeError false TypeError false TypeError false",
          "false false",
          "ReferenceError ReferenceError ReferenceError ReferenceError ReferenceError ReferenceError ReferenceError false",
          "10 4 sent sent",
          "3 2",
          "shape named",
          "true",
          "awaited",
        ].join("\n"),
      },
    });
  }
  // The variable that holds a value meanwhile is shared by all assignments to the same name.
  itBundled("cjs/ImplicitGlobalValuesAreNotMixedUp", {
    files: {
      "/entry.mjs": `import "./lib.cjs";`,
      "/lib.cjs": /* js */ `
        module.exports = 1;
        const seen = [];
        const gates = [Promise.withResolvers(), Promise.withResolvers()];
        async function assign(i) {
          seen.push((shared = await gates[i].promise));
          seen.push(shared);
        }
        const both = [assign(0), assign(1)];
        console.log("shared" in globalThis);
        gates[1].resolve("second");
        gates[0].resolve("first");

        function* left() { yielded = yield "left here"; }
        function* finished() { yielded = yield "goes on"; }
        const iterator = left();
        iterator.next();
        console.log("yielded" in globalThis);
        const other = finished();
        other.next();
        other.next("other");
        console.log(yielded);
        iterator.return("unused");
        console.log(yielded);

        const nested = n => { deep = n === 0 ? "bottom" : nested(n - 1) + n; return deep; };
        console.log(nested(3), deep);
        Promise.all(both).then(() => console.log(seen.join()));
      `,
    },
    format: "esm",
    run: { stdout: "false\nfalse\nother\nother\nbottom123 bottom123\nsecond,second,first,first" },
  });
  itBundled("cjs/AssignmentMakesImplicitGlobalInCommonJSOutput", {
    files: {
      "/entry.cjs": `implicit = 1; console.log(implicit);`,
    },
    format: "cjs",
    outfile: "/out.cjs",
    onAfterBundle(api) {
      api.expectFile("/out.cjs").not.toContain("globalThis");
    },
    run: { stdout: "1" },
  });
  itBundled("cjs/NodeReadsExportNamesThroughExternalExportStar", {
    files: {
      "/entry.mjs": `export * from "ext"; export * from "ext2"; export const own = 1;`,
    },
    runtimeFiles: externalStarFiles,
    external: ["ext", "ext2"],
    outfile: "/out.cjs",
    format: "cjs",
    target: "node",
    onAfterBundle(api) {
      expect(api.readFile("/out.cjs")).toEndWith(
        `0 && (module.exports = { own: null, ...require("ext"), ...require("ext2") });\n`,
      );
    },
    run: { file: "/names.mjs", runtime: "node", stdout: sameExportNames("fromExt", "fromExt2", "own") },
  });
  for (const minify of [false, true]) {
    itBundled(`cjs/NodeReadsExportNamesThroughExternalExportStarOnly${minify ? "_minify" : ""}`, {
      files: {
        "/entry.mjs": `export * from "ext"; export * from "ext2"; export default 5;`,
      },
      runtimeFiles: externalStarFiles,
      external: ["ext", "ext2"],
      outfile: "/out.cjs",
      format: "cjs",
      target: "node",
      minifyWhitespace: minify,
      onAfterBundle(api) {
        expect(api.readFile("/out.cjs")).toEndWith(
          minify
            ? `0&&(module.exports={...require("ext"),...require("ext2")});\n`
            : `0 && (module.exports = { ...require("ext"), ...require("ext2") });\n`,
        );
      },
      run: { file: "/names.mjs", runtime: "node", stdout: sameExportNames("fromExt", "fromExt2") },
    });
  }
  itBundled("cjs/NodeReadsExportNamesWithLineLimit", {
    files: {
      "/entry.mjs": `export * from "ext"; export const first = 1, second = 2;`,
    },
    runtimeFiles: externalStarFiles,
    external: ["ext"],
    outfile: "/out.cjs",
    format: "cjs",
    target: "node",
    lineLimit: 32,
    onAfterBundle(api) {
      expect(api.readFile("/out.cjs")).toEndWith(`{ first: null,\nsecond: null,\n...require("ext") });\n`);
    },
    run: { file: "/names.mjs", runtime: "node", stdout: sameExportNames("first", "fromExt", "second") },
  });
  // The specifier is a JSON string too.
  itBundled("cjs/ExportNamesStatementQuotesSpecifier", {
    files: {
      "/entry.mjs": `export * from 'we"ird'; export const own = 1;`,
    },
    external: ['we"ird'],
    backend: "api",
    outfile: "/out.cjs",
    format: "cjs",
    target: "node",
    onAfterBundle(api) {
      expect(api.readFile("/out.cjs")).toEndWith(`0 && (module.exports = { own: null, ...require("we\\"ird") });\n`);
    },
  });

  // The names that `export *` of a bundled CommonJS file adds are only known at
  // run time. The statement names the rest.
  // https://github.com/oven-sh/bun/issues/14891
  // The function is the one of @protobufjs/inquire 1.1.0.
  const inquire = {
    "/entry.js": /* js */ `
      const inquire = require("./inquire.cjs");
      console.log(inquire("buffer")?.Buffer === Buffer, inquire("./missing.js"));
    `,
    "/inquire.cjs": /* js */ `
      module.exports = function inquire(moduleName) {
        try {
          var mod = eval("quire".replace(/^/,"re"))(moduleName);
          if (mod && (mod.length || Object.keys(mod).length)) return mod;
        } catch (e) {}
        return null;
      };
    `,
  };
  for (const target of ["bun", "node"] as const) {
    for (const minified of [false, true]) {
      itBundled(`cjs/DirectEvalSeesRequire-${target}${minified ? "-minified" : ""}`, {
        files: inquire,
        target,
        format: "esm",
        outfile: "/out.mjs",
        minifySyntax: minified,
        minifyIdentifiers: minified,
        minifyWhitespace: minified,
        run: { runtime: target, stdout: "true null" },
      });
    }
  }
  itBundled("cjs/DirectEvalSeesRequireCompile", {
    files: inquire,
    target: "bun",
    compile: true,
    run: { stdout: "true null" },
  });
  itBundled("cjs/DirectEvalSeesRequireSplitting", {
    files: {
      "/entry.js": /* js */ `
        const { default: inquire } = await import("./inquire.cjs");
        console.log(inquire("buffer").Buffer === Buffer);
      `,
      "/inquire.cjs": inquire["/inquire.cjs"],
    },
    target: "bun",
    splitting: true,
    outdir: "/out",
    run: { file: "/out/entry.js", stdout: "true" },
  });
  itBundled("cjs/DirectEvalSeesRequireOfItsFile", {
    files: {
      "/entry.js": /* js */ `
        console.log(require("./own.cjs"), require("./both.cjs"));
      `,
      "/own.cjs": /* js */ `
        var require = () => "own";
        module.exports = eval("require")("anything");
      `,
      "/both.cjs": /* js */ `
        var name = "buffer";
        module.exports = eval("require")(name) === require(name);
      `,
    },
    target: "bun",
    run: { stdout: "own true" },
  });
  itBundled("cjs/DirectEvalInBrowserBundleHasNoRequire", {
    files: {
      "/entry.js": `console.log(require("./probe.cjs"));`,
      "/probe.cjs": `module.exports = eval("typeof require");`,
    },
    target: "browser",
    format: "esm",
    outfile: "/out.mjs",
    run: { runtime: "node", stdout: "undefined" },
  });
  // Only the server's copy of the file gets one, and a page can't load the "node:module" that Node.js needs for it.
  for (const target of ["bun", "node"] as const) {
    itBundled(`cjs/DirectEvalInServerAndPage-${target}`, {
      files: {
        "/server.js": /* js */ `
          import page from "./index.html";
          import probe from "./probe.cjs";
          console.log(probe, typeof page.index);
        `,
        "/index.html": `<!DOCTYPE html><html><head><script type="module" src="./client.js"></script></head></html>`,
        "/client.js": `import probe from "./probe.cjs"; console.log(probe);`,
        "/probe.cjs": `module.exports = eval("typeof require");`,
      },
      entryPoints: ["/server.js"],
      outdir: "/out",
      target,
      format: "esm",
      onAfterBundle(api) {
        const scripts = readdirSync(api.outdir).filter(name => name.endsWith(".js"));
        const declaring = scripts.filter(name => api.readFile("/out/" + name).includes("var require = __require;"));
        expect(scripts).toHaveLength(2);
        expect(declaring).toEqual(target === "bun" ? ["server.js"] : []);
        for (const name of scripts) api.expectFile("/out/" + name).not.toContain("node:module");
      },
    });
  }
  itBundled("cjs/NodeReadsOwnExportNamesNextToBundledCommonJSExportStar", {
    files: {
      "/entry.mjs": `export * from "./dep.cjs"; export const own = 1;`,
      "/dep.cjs": `exports.fromDep = 1;`,
    },
    runtimeFiles: {
      "/names.mjs": logScannedNames("./out.cjs"),
    },
    outfile: "/out.cjs",
    format: "cjs",
    target: "node",
    onAfterBundle(api) {
      const out = api.readFile("/out.cjs");
      expect(out).toContain("__reExport(exports_entry, ");
      expect(out).toEndWith(`0 && (module.exports = { own: null });\n`);
    },
    run: { file: "/names.mjs", runtime: "node", stdout: `[["own"]]` },
  });

  // Node adds the names `default` and `module.exports` itself. Node 23.0 to 23.9
  // aborts when the scan gives them that name.
  itBundled("cjs/ExportNamesStatementLeavesOutModuleExports", {
    files: {
      "/entry.mjs": `export * from "./dep.mjs"; export const own = 1;`,
      "/dep.mjs": `const P = 1; export { P as "module.exports", P as depName };`,
    },
    runtimeFiles: {
      "/names.mjs": logScannedNames("./out.cjs"),
    },
    outfile: "/out.cjs",
    format: "cjs",
    target: "node",
    onAfterBundle(api) {
      expect(api.readFile("/out.cjs")).toEndWith(`0 && (module.exports = { depName: null, own: null });\n`);
    },
    run: { file: "/names.mjs", runtime: "node", stdout: `[["depName","own"]]` },
  });

  // No statement when there is nothing to name, and none for another target.
  for (const [name, options] of Object.entries({
    DefaultOnly: { files: { "/entry.mjs": `export default function f() { return 1; }` } },
    ModuleExportsOnly: { files: { "/entry.mjs": `const f = 1; export default f; export { f as "module.exports" };` } },
    NoExports: { files: { "/entry.mjs": `console.log("side effect");` } },
    CommonJSEntry: { files: { "/entry.cjs": `exports.a = 1; module.exports.b = 2;` } },
    TargetBrowser: { files: { "/entry.mjs": `export const a = 1;` }, target: "browser" },
  } as const)) {
    itBundled(`cjs/NoExportNamesStatement_${name}`, {
      outfile: "/out.cjs",
      format: "cjs",
      target: "node",
      ...options,
      onAfterBundle(api) {
        // Neither the `module.exports` form nor the `exports.name` one that a CommonJS entry point would get.
        expect(api.readFile("/out.cjs")).not.toContain("0 && (");
      },
    });
  }

  // Node cannot load a chunk that has the `@bun-cjs` wrapper, so that chunk
  // gets no statement. A chunk for Node without the wrapper gets one.
  for (const [name, options] of Object.entries({
    TargetBun: { target: "bun" },
    BunHashbang: { target: "node", files: { "/entry.mjs": `#!/usr/bin/env bun\nexport const a = 1;` } },
  } as const)) {
    itBundled(`cjs/ExportNamesStatementOnlyWithoutBunWrapper_${name}`, {
      files: { "/entry.mjs": `export const a = 1;` },
      outfile: "/out.cjs",
      format: "cjs",
      ...options,
      onAfterBundle(api) {
        const out = api.readFile("/out.cjs");
        expect(out).toContain("// @bun @bun-cjs");
        expect(out).not.toContain("0 && (");
      },
    });
  }
});

// In Node.js `require`, `__dirname` and `__filename` are parameters, which a `var` of the same name leaves as they are.
describe("a var named like a parameter of a CommonJS module", () => {
  for (const [name, source, expected] of [
    ["require", `var require; module.exports = typeof require + require("./dep.cjs");`, "functiondep"],
    [
      "a-list",
      `var requirejs, require, define; module.exports = typeof requirejs + require("./dep.cjs");`,
      "undefineddep",
    ],
    ["itself", `var require = require; module.exports = typeof require;`, "function"],
    ["a-default", `var require = require || (() => "own"); module.exports = require("fs").constants.F_OK;`, "0"],
    ["no-exports", `var require = require || (() => "own"); console.log(require("fs").constants.F_OK);`, "0\n{}"],
    ["or", `var require = require || (() => "own"); module.exports = require("./dep.cjs");`, "dep"],
    [
      "or-missing",
      `var require = require || (it => require("./missing")); module.exports = require("./dep.cjs");`,
      "dep",
    ],
    ["or-in-a-list", `var require = require || 1, dep = require("./dep.cjs"); module.exports = dep;`, "dep"],
    ["nullish", `var x = 1, require = require ?? null, y = 2; module.exports = require("./dep.cjs") + x + y;`, "dep12"],
    [
      "a-conditional",
      `var require = typeof require === "function" ? require : null; module.exports = require("./dep.cjs");`,
      "dep",
    ],
    [
      "and",
      `var require = "function" == typeof require && require; module.exports = typeof require + require("./dep.cjs");`,
      "functiondep",
    ],
    [
      "not-a-function",
      `var require = typeof require !== "function" ? x => "own " + x : require; module.exports = require("./dep.cjs");`,
      "dep",
    ],
    ["negated", `var require = !require ? null : require; module.exports = require("./dep.cjs");`, "dep"],
    [
      "or-in-a-loop",
      `for (var require = require || (x => require(x)); ; ) { module.exports = typeof require("fs"); break; }`,
      "object",
    ],
    [
      "or-then-a-function",
      `var require = require || 1; var require = x => "own " + x; module.exports = require("a");`,
      "own a",
    ],
    [
      "or-then-assigned",
      `var require = require || 1; require = x => "own " + x; module.exports = require("a");`,
      "own a",
    ],
    [
      "or-another-value",
      `var require = globalThis.missing || (x => "own " + x); module.exports = require("a");`,
      "own a",
    ],
    ["or-in-a-pattern", `var { require } = require || 1; module.exports = typeof require;`, "undefined"],
    [
      "or-in-a-function",
      `module.exports = (function () { var require = require || (x => "own " + x); return require("a"); })();`,
      "own a",
    ],
    [
      "a-function",
      `var first = typeof require; var require = x => "own " + x; module.exports = first + require("a");`,
      "functionown a",
    ],
    ["a-block", `if (false) { var require = 1; } module.exports = typeof require;`, "function"],
    ["a-property", `var require, r = {}; r.require = 1; module.exports = require("./dep.cjs") + r.require;`, "dep1"],
    ["dirname", `var __dirname, __filename; module.exports = typeof __dirname + typeof __filename;`, "stringstring"],
    [
      "own-function",
      `function require(x) { return "own " + x; } module.exports = require("./dep.cjs");`,
      "own ./dep.cjs",
    ],
    ["nested", `module.exports = (function () { var require; return typeof require; })();`, "undefined"],
    ["a-pattern", `var { require } = { require: x => "mine " + x }; module.exports = require("fs");`, "mine fs"],
    ["a-renamed-pattern", `var { a: require } = { a: x => "mine " + x }; module.exports = require("fs");`, "mine fs"],
    ["an-array-pattern", `var [require] = [x => "mine " + x]; module.exports = require("fs");`, "mine fs"],
    [
      "a-nested-pattern",
      `var { a: [, { require }] } = { a: [0, { require: x => "mine " + x }] }; module.exports = require("fs");`,
      "mine fs",
    ],
    ["a-comment", `var require /* not that one */ = x => "mine " + x; module.exports = require("fs");`, "mine fs"],
    ["for-of", `for (var require of [x => "mine " + x]); module.exports = require("fs");`, "mine fs"],
    [
      "for-of-a-pattern",
      `for (var { require } of [{ require: x => "mine " + x }]); module.exports = require("fs");`,
      "mine fs",
    ],
    ["for-in", `for (var require in { key: 1 }); module.exports = require;`, "key"],
    ["an-assigned-pattern", `var require; [require] = [x => "mine " + x]; module.exports = require("fs");`, "mine fs"],
    [
      "an-assigned-loop",
      `var require; for (require of [x => "mine " + x]); module.exports = require("fs");`,
      "mine fs",
    ],
    ["counted", `var require; require++; module.exports = String(require);`, "NaN"],
    ["only-in-a-comment", `/* require = 1 */ var require; module.exports = require("./dep.cjs");`, "dep"],
    ["in-a-block-of-a-loop", `for (var require; ;) { module.exports = require("./dep.cjs"); break; }`, "dep"],
  ]) {
    for (const minifyIdentifiers of [false, true]) {
      itBundled(`cjs/VarOfParameter-${name}${minifyIdentifiers ? "-minified" : ""}`, {
        target: "bun",
        minifyIdentifiers,
        files: {
          // Not beside the bundle, which would find "./dep.cjs" when it runs
          "/src/entry.cjs": `console.log(require("./file.cjs"));`,
          "/src/file.cjs": source,
          "/src/dep.cjs": `module.exports = "dep";`,
        },
        run: { stdout: expected },
      });
    }
  }
});

describe("a fallback for require in a .js file", () => {
  const declaration = `var require = require || (x => "own " + x);`;
  const call = `console.log(require("./missing"));`;
  for (const [name, source] of [
    ["", call],
    ["WithComment", `${call} /* exports.a */ typeof module;`],
    ["WithDeadExports", `if (process.env.NODE_ENV === "test") module.exports = 1; ${call}`],
    ["WithParameters", `(function (module, exports) { exports.a = module; })({}, {}); ${call}`],
    ["WithConst", `const module = { exports: 1 }; module.exports; ${call}`],
    ["WithFunction", `function exports() {} exports.a = 1; ${call}`],
    ["WithArrow", `((module, exports) => { exports.a = module; })({}, {}); ${call}`],
  ]) {
    itBundled(`cjs/RequireWithFallbackInScript${name}`, {
      files: { "/src/entry.js": `${declaration} ${source}` },
      run: { stdout: "own ./missing" },
    });
  }
  itBundled("cjs/RequireWithFallbackAndModule", {
    files: {
      "/src/entry.js": `${declaration} console.log(require("./dep.js")); module.exports = 1;`,
      "/src/dep.js": `module.exports = "dep";`,
    },
    run: { stdout: "dep" },
  });
  // As ESM it has no wrapper, so its `require` is the fallback.
  for (const [format, expected] of [
    ["esm", "own ./dep.js own inner"],
    ["cjs", "dep undefined"],
    ["iife", "dep undefined"],
  ] as const) {
    itBundled(`cjs/RequireWithFallbackAndExports-${format}`, {
      files: {
        "/src/entry.js": `
          ${declaration}
          exports.dep = require("./dep.js");
          let inner;
          try { inner = require("inner"); } catch {}
          console.log(exports.dep, inner);
        `,
        "/src/dep.js": `module.exports = "dep";`,
      },
      format,
      run: { stdout: expected },
    });
  }
  itBundled("cjs/RequireWithFallbackOfMissingFile", {
    files: {
      "/src/entry.js": `
        ${declaration}
        module.exports = { dep: require("./dep.js") };
        if (typeof window !== "undefined") console.log(require("inner"), require.resolve("./inner"));
        try { require("./missing"); } catch { console.log("caught"); }
        console.log(module.exports.dep, (() => { try { return require.resolve("./missing"); } catch { return "caught"; } })());
        require("./missing");
      `,
      "/src/dep.js": `module.exports = "dep";`,
    },
    run: { stdout: "caught\ndep caught", exitCode: 1, error: "Cannot find module './missing'" },
  });
  itBundled("cjs/RequireWithFallbackOfMissingFileAlone", {
    files: {
      "/src/entry.js": `try { console.log(require("./lib.js")); } catch { console.log("caught"); }`,
      "/src/lib.js": `${declaration} module.exports = require("./missing");`,
    },
    run: { stdout: "caught" },
  });
  itBundled("cjs/RequireWithFallbackInModule", {
    files: { "/src/entry.js": `${declaration} console.log(require("./missing")); export {};` },
    run: { stdout: "own ./missing" },
  });
});

describe("a var named __dirname or __filename", () => {
  // node:path of a browser bundle splits at "/" alone.
  const ownFolder = String.raw`__dirname.split(/[\\/]/).pop()`;
  const withoutPath = [
    [
      "a-value",
      `var __dirname = "/own", __filename = "/own/a.js"; module.exports = __dirname + __filename;`,
      "/own/own/a.js",
    ],
    ["assigned-later", `var __dirname; __dirname = "/own"; module.exports = __dirname;`, "/own"],
    ["a-closure", `var __dirname = "/own"; module.exports = (() => __dirname)();`, "/own"],
    ["a-function", `var __dirname = "/own"; module.exports = f(); function f() { return __dirname; }`, "/own"],
    ["after-a-call", `var now = Date.now(); var __dirname = "/own"; module.exports = __dirname;`, "/own"],
    ["a-computed-value", `var __dirname = ["", "own"].join("/"); module.exports = __dirname;`, "/own"],
    ["no-exports", `var __dirname = "/own"; console.log(__dirname);`, "/own\n{}"],
  ];
  const withPath = [
    ["no-value", `var __dirname; module.exports = ${ownFolder};`, "own-folder"],
    [
      "read-first",
      `var first = ${ownFolder}; var __dirname = "/own"; module.exports = first + __dirname;`,
      "own-folder/own",
    ],
    ["or", `var __dirname = __dirname || "/own"; module.exports = ${ownFolder};`, "own-folder"],
    [
      "typeof",
      `var __dirname = typeof __dirname === "string" ? ${ownFolder} : "/own"; module.exports = __dirname;`,
      "own-folder",
    ],
    ["joined", `var __dirname = require("path").join(__dirname, "sub"); module.exports = ${ownFolder};`, "sub"],
    ["appended", `var __dirname; __dirname += "/sub"; module.exports = ${ownFolder};`, "sub"],
    ["a-condition", `if (Date.now() < 0) { var __dirname = "/own"; } module.exports = ${ownFolder};`, "own-folder"],
    ["a-loop", `for (var __dirname of []); module.exports = ${ownFolder};`, "own-folder"],
    [
      "a-hoisted-function",
      `var first = f(); var __dirname = "/own"; module.exports = first + __dirname; function f() { return ${ownFolder}; }`,
      "own-folder/own",
    ],
    ["a-pattern", `var { __dirname } = { __dirname: "/own" }; module.exports = __dirname;`, "/own"],
    ["an-assigned-pattern", `var __dirname; [__dirname] = ["/own"]; module.exports = __dirname;`, "/own"],
    ["for-in", `for (var __filename in { own: 1 }); module.exports = __filename;`, "own"],
  ];
  for (const [rows, hasPath] of [
    [withoutPath, false],
    [withPath, true],
  ] as const) {
    for (const [name, source, expected] of rows) {
      for (const target of ["browser", "node", "bun"] as const) {
        itBundled(`cjs/VarOfPath-${name}-${target}`, {
          target,
          files: {
            "/entry.js": `console.log(require("./own-folder/file.cjs"));`,
            "/own-folder/file.cjs": source,
          },
          onAfterBundle(api) {
            if (hasPath) return;
            const withoutComments = api.readFile("/out.js").replace(/^\/\/.*$/gm, "");
            expect(withoutComments).not.toContain("own-folder");
          },
          run: { stdout: expected },
        });
      }
    }
  }
});

describe("a CommonJS module that import()s itself and throws", () => {
  for (const minifySyntax of [false, true]) {
    itBundled(`cjs/ThrowingModuleImportsItself${minifySyntax ? "-minified" : ""}`, {
      target: "bun",
      minifySyntax,
      minifyWhitespace: minifySyntax,
      minifyIdentifiers: minifySyntax,
      files: {
        "/entry.cjs": `
          try { require("./throws.cjs"); } catch {}
          try { require("./throws.cjs"); } catch {}
        `,
        "/throws.cjs": `
          console.log("runs");
          import("./throws.cjs").catch(error => console.log(error.message));
          throw new Error("thrown");
        `,
      },
      run: { stdout: "runs\nruns\nruns\nthrown\nthrown\nthrown" },
    });
  }
});
