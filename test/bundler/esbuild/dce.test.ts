import { describe, expect } from "bun:test";
import { type BundlerTestInput, dedent, itBundled, itMinified } from "../expectBundled";

// Tests ported from:
// https://github.com/evanw/esbuild/blob/main/internal/bundler_tests/bundler_dce_test.go

// For debug, all files are written to $TEMP/bun-bundle-tests/dce

// To understand what `dce: true` is doing, see ../expectBundled.md's "dce: true" section

describe("bundler", () => {
  itBundled("dce/PackageJsonSideEffectsFalseKeepNamedImportES6", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log(foo)
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = 123
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    run: {
      stdout: "hello\n123",
    },
  });
  itBundled("dce/UnreferencedObjectLiteral", {
    files: {
      "/entry.js": /* js */ `
        ({
            0: 1,
            2: console.log("EFFECT1"),
        });
        ({
            0: 1,
            [console.log("EFFECT2")]: 2,
        });
      `,
    },
    run: {
      stdout: "EFFECT1\nEFFECT2",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseKeepNamedImportCommonJS", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log(foo)
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        exports.foo = 123
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    run: {
      stdout: "hello\n123",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseKeepStarImportES6", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import * as ns from "demo-pkg"
        console.log(JSON.stringify(ns))
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = 123
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    run: {
      stdout: 'hello\n{"foo":123}',
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseKeepStarImportCommonJS", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import * as ns from "demo-pkg"
        console.log(JSON.stringify(ns))
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        exports.foo = 123
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    run: {
      stdout: 'hello\n{"foo":123}',
    },
  });
  itBundled("dce/PackageJsonSideEffectsTrueKeepES6", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = "FAILED"
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": true
        }
      `,
    },
    dce: true,
    run: {
      stdout: "hello\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsTrueKeepCommonJS", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        exports.foo = 123
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": true
        }
      `,
    },
    dce: true,
    run: {
      stdout: "hello\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseKeepBareImportAndRequireES6", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg"
        require('demo-pkg')
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = 123
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "hello\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseKeepBareImportAndRequireCommonJS", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg"
        require('demo-pkg')
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        exports.foo = 123
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "hello\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseRemoveBareImportES6", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsIgnoredBareImportWarning", {
    files: {
      "/entry.js": /* js */ `
        import "none"
        import "none/style.css"
        import "some/pure.js"
        import "some/effect.js"
        import { unused } from "none/unused.js"
        import "none/used.js"
        export * from "none/used.js"
      `,
      "/node_modules/none/package.json": `{ "sideEffects": false }`,
      "/node_modules/none/index.js": `effect()`,
      "/node_modules/none/style.css": `a { color: red }`,
      "/node_modules/none/unused.js": `export let unused = effect()`,
      "/node_modules/none/used.js": `export let used = effect()`,
      "/node_modules/some/package.json": `{ "sideEffects": ["./effect.js"] }`,
      "/node_modules/some/pure.js": `effect()`,
      "/node_modules/some/effect.js": `import "none"; effect()`,
    },
    outdir: "/out",
    backend: "cli",
    bundleWarnings: {
      "/entry.js": [
        'Ignoring this import because "node_modules/none/index.js" was marked as having no side effects',
        'Ignoring this import because "node_modules/some/pure.js" was marked as having no side effects',
      ],
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseRemoveBareImportCommonJS", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        exports.foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseRemoveNamedImportES6", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseRemoveNamedImportCommonJS", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        exports.foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseRemoveStarImportES6", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import * as ns from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseRemoveStarImportCommonJS", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import * as ns from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        exports.foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayRemove", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": []
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeep", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log("hello")
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": ["./index.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "hello\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepUnnormalizedPath", {
    files: {
      "/entry.js": `import "{{root}}/src/./lib/a"; import "{{root}}/src//lib/b"; import "{{root}}/src/lib/../lib/c";`,
      "/src/lib/a.js": `console.log("a")`,
      "/src/lib/b.js": `console.log("b")`,
      "/src/lib/c.js": `console.log("c")`,
      "/package.json": `{ "name": "app", "sideEffects": ["./src/lib/a.js", "./src/lib/b.js", "./src/lib/c.js"] }`,
    },
    run: { stdout: "a\nb\nc" },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepMainUseModule", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-main.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-module.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "main": "index-main.js",
          "module": "index-module.js",
          "sideEffects": ["./index-main.js"]
        }
      `,
    },
    dce: true,
    mainFields: ["module"],
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepMainUseMain", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-main.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('this should be kept')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-module.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "main": "index-main.js",
          "module": "index-module.js",
          "sideEffects": ["./index-main.js"]
        }
      `,
    },
    dce: true,
    mainFields: ["main"],
    run: {
      stdout: "this should be kept\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepMainImplicitModule", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-main.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-module.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "main": "index-main.js",
          "module": "index-module.js",
          "sideEffects": ["./index-main.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepMainImplicitMain", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        import "./require-demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/src/require-demo-pkg.js": /* js */ `
        // This causes "index-main.js" to be selected
        require('demo-pkg')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-main.js": /* js */ `
        export const foo = "POSSIBLE_REMOVAL"
        console.log('this should be kept')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-module.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "main": "index-main.js",
          "module": "index-module.js",
          "sideEffects": ["./index-main.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "this should be kept\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepModuleUseModule", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-main.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-module.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('this should be kept')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "main": "index-main.js",
          "module": "index-module.js",
          "sideEffects": ["./index-module.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "this should be kept\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepModuleUseMain", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-main.js": /* js */ `
        export const foo = 123
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-module.js": /* js */ `
        export const foo = 123
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "main": "index-main.js",
          "module": "index-module.js",
          "sideEffects": ["./index-module.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "hello\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepModuleImplicitModule", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-main.js": /* js */ `
        export const foo = 123
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-module.js": /* js */ `
        export const foo = 123
        console.log('this should be kept')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "main": "index-main.js",
          "module": "index-module.js",
          "sideEffects": ["./index-module.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "this should be kept\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayKeepModuleImplicitMain", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        import "./require-demo-pkg"
        console.log('unused import')
      `,
      "/Users/user/project/src/require-demo-pkg.js": /* js */ `
        // This causes "index-main.js" to be selected
        require('demo-pkg')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-main.js": /* js */ `
        export const foo = "POSSIBLE_REMOVAL"
        console.log('this should be kept')
      `,
      "/Users/user/project/node_modules/demo-pkg/index-module.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "main": "index-main.js",
          "module": "index-module.js",
          "sideEffects": ["./index-module.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "this should be kept\nunused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayGlob", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg/keep/this/file"
        import "demo-pkg/remove/this/file"
      `,
      "/Users/user/project/node_modules/demo-pkg/keep/this/file.js": `console.log('this should be kept')`,
      "/Users/user/project/node_modules/demo-pkg/remove/this/file.js": `console.log('TEST FAILED')`,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": [
            "./ke?p/*/file.js",
            "./remove/this/file.j",
            "./re?ve/this/file.js"
          ]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "this should be kept",
    },
  });
  itBundled("dce/PackageJsonSideEffectsGlobBasicPattern", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import { used } from "demo-pkg/lib/used.js";
        import { unused } from "demo-pkg/lib/unused.js";
        import { effect } from "demo-pkg/effects/effect.js";
        console.log(used);
      `,
      "/Users/user/project/node_modules/demo-pkg/lib/used.js": `export const used = "used";`,
      "/Users/user/project/node_modules/demo-pkg/lib/unused.js": /* js */ `
        export const unused = "unused";
        console.log("should be tree-shaken");
      `,
      "/Users/user/project/node_modules/demo-pkg/effects/effect.js": /* js */ `
        console.log("side effect preserved");
        export const effect = "effect";
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": ["./effects/*.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "side effect preserved\nused",
    },
  });
  itBundled("dce/PackageJsonSideEffectsGlobQuestionMark", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import { file1 } from "demo-pkg/file1.js";
        import { file2 } from "demo-pkg/file2.js";
        import { fileAB } from "demo-pkg/fileAB.js";
        import { other } from "demo-pkg/other.js";
        console.log("done");
      `,
      "/Users/user/project/node_modules/demo-pkg/file1.js": /* js */ `
        console.log("file1 effect");
        export const file1 = "file1";
      `,
      "/Users/user/project/node_modules/demo-pkg/file2.js": /* js */ `
        console.log("file2 effect");
        export const file2 = "file2";
      `,
      "/Users/user/project/node_modules/demo-pkg/fileAB.js": /* js */ `
        console.log("fileAB effect");
        export const fileAB = "fileAB";
      `,
      "/Users/user/project/node_modules/demo-pkg/other.js": /* js */ `
        console.log("other effect");
        export const other = "other";
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": ["./file?.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "file1 effect\nfile2 effect\ndone",
    },
  });
  itBundled("dce/PackageJsonSideEffectsGlobBraceExpansion", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import { comp } from "demo-pkg/components/comp.js";
        import { util } from "demo-pkg/utils/util.js";
        import { other } from "demo-pkg/other/file.js";
        console.log("done");
      `,
      "/Users/user/project/node_modules/demo-pkg/components/comp.js": /* js */ `
        console.log("component effect");
        export const comp = "comp";
      `,
      "/Users/user/project/node_modules/demo-pkg/utils/util.js": /* js */ `
        console.log("utility effect");
        export const util = "util";
      `,
      "/Users/user/project/node_modules/demo-pkg/other/file.js": /* js */ `
        console.log("other effect");
        export const other = "other";
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": ["./{components,utils}/*.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "component effect\nutility effect\ndone",
    },
  });
  itBundled("dce/PackageJsonSideEffectsGlobMixedPatterns", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import { used } from "demo-pkg/lib/used.js";
        import { specific } from "demo-pkg/lib/specific.js";
        import { glob1 } from "demo-pkg/lib/glob/glob1.js";
        import { glob2 } from "demo-pkg/lib/glob/glob2.js";
        import { other } from "demo-pkg/lib/other.js";
        console.log(used);
      `,
      "/Users/user/project/node_modules/demo-pkg/lib/used.js": `export const used = "used";`,
      "/Users/user/project/node_modules/demo-pkg/lib/specific.js": /* js */ `
        console.log("specific side effect");
        export const specific = "specific";
      `,
      "/Users/user/project/node_modules/demo-pkg/lib/glob/glob1.js": /* js */ `
        console.log("glob1 side effect");
        export const glob1 = "glob1";
      `,
      "/Users/user/project/node_modules/demo-pkg/lib/glob/glob2.js": /* js */ `
        console.log("glob2 side effect");
        export const glob2 = "glob2";
      `,
      "/Users/user/project/node_modules/demo-pkg/lib/other.js": /* js */ `
        console.log("other side effect");
        export const other = "other";
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": ["./lib/specific.js", "./lib/glob/*.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "specific side effect\nglob1 side effect\nglob2 side effect\nused",
    },
  });
  itBundled("dce/PackageJsonSideEffectsGlobDeepPattern", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg/shallow.js";
        import "demo-pkg/components/effects/deep.js";
        import "demo-pkg/utils/helpers/effects/nested.js";
        console.log("done");
      `,
      "/Users/user/project/node_modules/demo-pkg/shallow.js": /* js */ `
        console.log("shallow side effect - should be tree shaken");
      `,
      "/Users/user/project/node_modules/demo-pkg/components/effects/deep.js": /* js */ `
        console.log("deep side effect - should be preserved");
      `,
      "/Users/user/project/node_modules/demo-pkg/utils/helpers/effects/nested.js": /* js */ `
        console.log("nested side effect - should be preserved");
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": ["./**/effects/*.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "deep side effect - should be preserved\nnested side effect - should be preserved\ndone",
    },
  });
  itBundled("dce/PackageJsonSideEffectsGlobExtensionPattern", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg/utils/util.js";
        import "demo-pkg/effects/main.effect.js";
        import "demo-pkg/effects/secondary.js";
        console.log("done");
      `,
      "/Users/user/project/node_modules/demo-pkg/utils/util.js": /* js */ `
        console.log("util side effect - should be tree shaken");
      `,
      "/Users/user/project/node_modules/demo-pkg/effects/main.effect.js": /* js */ `
        console.log("main effect - should be preserved");
      `,
      "/Users/user/project/node_modules/demo-pkg/effects/secondary.js": /* js */ `
        console.log("secondary effect - should be tree shaken");
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": ["./**/*.effect.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "main effect - should be preserved\ndone",
    },
  });
  itBundled("dce/PackageJsonSideEffectsGlobInvalidPattern", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import { lib } from "demo-pkg/lib/lib.js";
        console.log(lib);
      `,
      "/Users/user/project/node_modules/demo-pkg/lib/lib.js": /* js */ `
        console.log("lib side effect");
        export const lib = "lib";
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": ["./[unclosed.js", "./lib/*.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "lib side effect\nlib",
    },
  });
  itBundled("dce/PackageJsonSideEffectsGlobNoMatches", {
    todo: true, // The files are kept, as the package.json has no name
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "./components/comp.js";
        import "./utils/util.js";
        import "./root.js";
        console.log("done");
      `,
      "/Users/user/project/src/components/comp.js": /* js */ `
        console.log("component side effect");
      `,
      "/Users/user/project/src/utils/util.js": /* js */ `
        console.log("utility side effect - should be tree shaken");
      `,
      "/Users/user/project/src/root.js": /* js */ `
        console.log("root side effect - should be tree shaken");
      `,
      "/Users/user/project/package.json": /* json */ `
        {
          "sideEffects": ["src/components/*.js"]
        }
      `,
    },
    dce: true,
    run: {
      stdout: "component side effect\ndone",
    },
  });
  for (const [name, dir, manifests, kept] of [
    ["NameInAnyFolder", "pkg", { ".": { name: "pkg", sideEffects: ["a.js"] } }, "a.js lib/a.js"],
    ["GlobInAnyFolder", "pkg", { ".": { name: "pkg", sideEffects: ["*.css.js"] } }, "lib/b.css.js"],
    ["PathInOneFolder", "pkg", { ".": { name: "pkg", sideEffects: ["./a.js"] } }, "a.js"],
    ["GlobSyntaxInFileName", "pkg", { ".": { name: "pkg", sideEffects: ["./lib/[id].js"] } }, "lib/[id].js"],
    ["GlobSyntaxInBareName", "pkg", { ".": { name: "pkg", sideEffects: ["[id].js"] } }, "lib/[id].js"],
    ["GlobSyntaxInPackagePath", "[pkg]", { ".": { name: "pkg", sideEffects: ["./*.js"] } }, "a.js"],
    [
      "NegatedGlob",
      "pkg",
      { ".": { name: "pkg", sideEffects: ["./a.js", "!**/*.other.js"] } },
      "a.js lib/a.js lib/b.css.js lib/[id].js",
    ],
    ["PathThroughParent", "pkg", { ".": { name: "pkg", sideEffects: ["../pkg/a.js"] } }, "a.js"],
    ["GlobThroughParent", "pkg", { ".": { name: "pkg", sideEffects: ["../**/a.js"] } }, "a.js lib/a.js"],
    ["AllOfParent", "pkg", { ".": { name: "pkg", sideEffects: ["../**"] } }, "a.js lib/a.js lib/b.css.js lib/[id].js"],
    ["NoName", "pkg", { ".": { sideEffects: false } }, "a.js lib/a.js lib/b.css.js lib/[id].js"],
    ["FolderSaysNothing", "pkg", { ".": { name: "pkg", sideEffects: ["./a.js"] }, lib: { type: "module" } }, "a.js"],
    [
      "FolderSaysTrue",
      "node_modules/pkg",
      { ".": { name: "pkg", sideEffects: false }, lib: { sideEffects: true } },
      "lib/a.js lib/b.css.js lib/[id].js",
    ],
    [
      "StopsAtNodeModules",
      "node_modules/pkg",
      { "../..": { name: "app", sideEffects: false }, ".": {} },
      "a.js lib/a.js lib/b.css.js lib/[id].js",
    ],
    [
      "FolderOnlyHasTheName",
      "node_modules/pkg",
      { ".": { name: "pkg", sideEffects: ["./a.js"] }, lib: { name: "pkg", type: "module" } },
      "a.js lib/a.js lib/b.css.js lib/[id].js",
    ],
    [
      "VendoredFiles",
      "node_modules/pkg/dist/node_modules/dep",
      { "../../..": { name: "pkg", sideEffects: false }, lib: {} },
      "lib/a.js lib/b.css.js lib/[id].js",
    ],
    [
      "VendoredFilesUnderAList",
      "node_modules/pkg/dist/node_modules/dep",
      { "../../..": { name: "pkg", sideEffects: ["../*/dist/**"] } },
      "a.js lib/a.js lib/b.css.js lib/[id].js",
    ],
    ...[
      ["TopLevel", "node_modules/dep", "../.."],
      ["Isolated", "node_modules/.bun/dep@1/node_modules/dep", "../../../../.."],
      ["Nested", "node_modules/app/node_modules/dep", "../.."],
    ].map(
      ([name, dir, app]) =>
        [
          `NoManifest${name}`,
          dir,
          { [app]: { name: "app", sideEffects: false } },
          "a.js lib/a.js lib/b.css.js lib/[id].js",
        ] as const,
    ),
  ] as const) {
    const files = ["a.js", "lib/a.js", "lib/b.css.js", "lib/[id].js"];
    itBundled(`dce/PackageJsonSideEffects${name}`, {
      files: Object.fromEntries([
        ["/entry.js", files.map(file => `import "./${dir}/${file}";`).join("\n")],
        ...files.map(file => [`/${dir}/${file}`, `console.log("${file}")`]),
        ...Object.entries(manifests).map(([at, json]) => [`/${dir}/${at}/package.json`, JSON.stringify(json)]),
      ]),
      run: { stdout: kept.replaceAll(" ", "\n") },
    });
  }
  itBundled("dce/PackageJsonSideEffectsArrayCopiedIntoFolder", {
    files: {
      "/entry.js": `import "pkg/setup"; import { unused } from "pkg/other"`,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "exports": { "./*": "./esm/*.js" }, "sideEffects": ["./esm/setup*.js"] }`,
      "/node_modules/pkg/esm/package.json": `{ "sideEffects": ["./esm/setup*.js"] }`,
      "/node_modules/pkg/esm/setup.js": `console.log("setup")`,
      "/node_modules/pkg/esm/other.js": `export const unused = console.log("other")`,
    },
    run: { stdout: "setup" },
  });
  itBundled("dce/PackageJsonSideEffectsArrayListsModuleButNotMain", {
    files: {
      "/entry.js": `import "pkg"`,
      "/node_modules/pkg/main.js": `console.log("main")`,
      "/node_modules/pkg/module.js": `console.log("module")`,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "main": "main.js", "module": "module.js", "sideEffects": ["./module.js"] }`,
    },
    run: { stdout: "module" },
  });
  itBundled("dce/PackageJsonSideEffectsNestedDirectoryRemove", {
    todo: true, // The files are kept, as the package.json has no name
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg/a/b/c"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
      "/Users/user/project/node_modules/demo-pkg/a/b/c/index.js": /* js */ `
        export const foo = "TEST FAILED"
        console.log('TEST FAILED')
      `,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsKeepExportDefaultExpr", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import foo from "demo-pkg"
        console.log(foo)
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": `export default exprWithSideEffects()`,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    runtimeFiles: {
      "/test.js": /* js */ `
        globalThis.exprWithSideEffects = () => 1;
        await import('./out');
      `,
    },
    run: {
      file: "/test.js",
      stdout: "1",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseNoWarningInNodeModulesESBuildIssue999", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg"
        console.log('used import')
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        import "demo-pkg2"
        console.log('unused import')
      `,
      "/Users/user/project/node_modules/demo-pkg2/index.js": /* js */ `
        export const foo = "FAILED"
        console.log('FAILED')
      `,
      "/Users/user/project/node_modules/demo-pkg2/package.json": /* json */ `
        {
          "sideEffects": false
        }
      `,
    },
    dce: true,
    run: {
      stdout: "unused import\nused import",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseIntermediateFilesUnused", {
    files: {
      "/Users/user/project/src/entry.js": `import {foo} from "demo-pkg"`,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export {foo} from "./foo.js"
        throw 'REMOVE THIS'
      `,
      "/Users/user/project/node_modules/demo-pkg/foo.js": `export const foo = 123`,
      "/Users/user/project/node_modules/demo-pkg/package.json": `{ "sideEffects": false }`,
    },
    dce: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toBe("");
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseIntermediateFilesUsed", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "demo-pkg"
        console.log(foo)
      `,
      "/Users/user/project/node_modules/demo-pkg/index.js": /* js */ `
        export {foo} from "./foo.js"
        console.log('hello')
      `,
      "/Users/user/project/node_modules/demo-pkg/foo.js": `export const foo = 123`,
      "/Users/user/project/node_modules/demo-pkg/package.json": `{ "sideEffects": false }`,
    },
    dce: true,
    run: {
      stdout: "hello\n123",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseIntermediateFilesChainAll", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "a"
        console.log(foo)
      `,
      "/Users/user/project/node_modules/a/index.js": `export {foo} from "b"`,
      "/Users/user/project/node_modules/a/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/b/index.js": /* js */ `
        export {foo} from "c"
        console.log('hello')
      `,
      "/Users/user/project/node_modules/b/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/c/index.js": `export {foo} from "d"`,
      "/Users/user/project/node_modules/c/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/d/index.js": `export const foo = 123`,
      "/Users/user/project/node_modules/d/package.json": `{ "sideEffects": false }`,
    },
    dce: true,
    run: {
      stdout: "hello\n123",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseIntermediateFilesChainOne", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "a"
        console.log(foo)
      `,
      "/Users/user/project/node_modules/a/index.js": `export {foo} from "b"`,
      "/Users/user/project/node_modules/b/index.js": /* js */ `
        export {foo} from "c"
        console.log('hello')
      `,
      "/Users/user/project/node_modules/b/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/c/index.js": `export {foo} from "d"`,
      "/Users/user/project/node_modules/d/index.js": `export const foo = 123`,
    },
    dce: true,
    run: {
      stdout: "hello\n123",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseIntermediateFilesDiamond", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import {foo} from "a"
        console.log(foo)
      `,
      "/Users/user/project/node_modules/a/index.js": /* js */ `
        export * from "b1"
        export * from "b2"
      `,
      "/Users/user/project/node_modules/b1/index.js": /* js */ `
        export {foo} from "c"
        console.log('hello 1')
      `,
      "/Users/user/project/node_modules/b1/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/b2/index.js": /* js */ `
        export {foo} from "c"
        console.log('hello 2')
      `,
      "/Users/user/project/node_modules/b2/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/c/index.js": `export {foo} from "d"`,
      "/Users/user/project/node_modules/d/index.js": `export const foo = 123`,
    },
    dce: true,
    run: {
      stdout: "hello 1\nhello 2\n123",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseOneFork", {
    files: {
      "/Users/user/project/src/entry.js": `import("a").then(x => console.log(x.foo))`,
      "/Users/user/project/node_modules/a/index.js": `export {foo} from "b"`,
      "/Users/user/project/node_modules/b/index.js": /* js */ `
        export {foo, bar} from "c"
        export {baz} from "d"
      `,
      "/Users/user/project/node_modules/b/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/c/index.js": /* js */ `
        export let foo = "foo"
        export let bar = "bar"
      `,
      "/Users/user/project/node_modules/d/index.js": `export let baz = "baz"`,
    },
    dce: true,
    run: {
      stdout: "foo",
    },
  });
  itBundled("dce/PackageJsonSideEffectsFalseAllFork", {
    files: {
      "/Users/user/project/src/entry.js": `import("a").then(x => console.log(x.foo))`,
      "/Users/user/project/node_modules/a/index.js": `export {foo} from "b"`,
      "/Users/user/project/node_modules/b/index.js": /* js */ `
        export {foo, bar} from "c"
        export {baz} from "d"
      `,
      "/Users/user/project/node_modules/b/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/c/index.js": /* js */ `
        export let foo = "foo"
        export let bar = "bar"
      `,
      "/Users/user/project/node_modules/c/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/d/index.js": `export let baz = "baz"`,
      "/Users/user/project/node_modules/d/package.json": `{ "sideEffects": false }`,
    },
    dce: true,
    run: {
      stdout: "foo",
    },
  });
  itBundled("dce/JSONLoaderRemoveUnused", {
    files: {
      "/entry.js": /* js */ `
        import unused from "./example.json"
        console.log('unused import')
      `,
      "/example.json": `{"data": "FAILED"}`,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/TextLoaderRemoveUnused", {
    files: {
      "/entry.js": /* js */ `
        import unused from "./example.txt"
        console.log('unused import')
      `,
      "/example.txt": `TEST FAILED`,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
  });
  itBundled("dce/Base64LoaderRemoveUnused", {
    files: {
      "/entry.js": /* js */ `
        import unused from "./example.data"
        console.log('unused import')
      `,
      "/example.data": `TEST FAILED`,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
    loader: {
      ".data": "base64",
    },
  });
  itBundled("dce/DataURLLoaderRemoveUnused", {
    files: {
      "/entry.js": /* js */ `
        import unused from "./example.data"
        console.log('unused import')
      `,
      "/example.data": `TEST FAILED`,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
    loader: {
      ".data": "dataurl",
    },
  });
  itBundled("dce/FileLoaderRemoveUnused", {
    todo: true,
    files: {
      "/entry.js": /* js */ `
        import unused from "./example.data"
        console.log('unused import')
      `,
      "/example.data": `TEST FAILED`,
    },
    dce: true,
    run: {
      stdout: "unused import",
    },
    assetNaming: "[name].[ext]",
    outdir: "/out",
    loader: {
      ".data": "file",
    },
    onAfterBundle(api) {
      const fs = require("fs");
      expect(fs.readdirSync(api.outdir)).toEqual(["entry.js"]);
    },
  });
  itBundled("dce/RemoveUnusedImportMeta", {
    files: {
      "/entry.js": /* js */ `
        function foo() {
          console.log(import.meta.url, import.meta.path, 'FAILED')
        }
        console.log('foo is unused')
      `,
    },
    dce: true,
    run: {
      stdout: "foo is unused",
    },
  });
  for (const { minify, emitDCEAnnotations, name } of [
    { minify: false, emitDCEAnnotations: false, name: "dce/RemoveUnusedPureCommentCalls" },
    { minify: true, emitDCEAnnotations: false, name: "dce/RemoveUnusedPureCommentCallsMinify" },
    { minify: true, emitDCEAnnotations: true, name: "dce/RemoveUnusedPureCommentCallsMinifyExplitOn" },
  ]) {
    itBundled(name, {
      // in this test, the bundler must drop all `_yes` variables entirely, and then
      // preserve the pure comments in the same way esbuild does
      files: {
        "/entry.js": /* js */ `
          function bar() {}
          let bare = foo(bar);

          let at_yes = /* @__PURE__ */ foo(bar);
          let at_no = /* @__PURE__ */ foo(bar());
          let new_at_yes = /* @__PURE__ */ new foo(bar);
          let new_at_no = /* @__PURE__ */ new foo(bar());

          let nospace_at_yes = /*@__PURE__*/ foo(bar);
          let nospace_at_no = /*@__PURE__*/ foo(bar());
          let nospace_new_at_yes = /*@__PURE__*/ new foo(bar);
          let nospace_new_at_no = /*@__PURE__*/ new foo(bar());

          let num_yes = /* #__PURE__ */ foo(bar);
          let num_no = /* #__PURE__ */ foo(bar());
          let new_num_yes = /* #__PURE__ */ new foo(bar);
          let new_num_no = /* #__PURE__ */ new foo(bar());

          let nospace_num_yes = /*#__PURE__*/ foo(bar);
          let nospace_num_no = /*#__PURE__*/ foo(bar());
          let nospace_new_num_yes = /*#__PURE__*/ new foo(bar);
          let nospace_new_num_no = /*#__PURE__*/ new foo(bar());

          let dot_yes = /* @__PURE__ */ foo(sideEffect()).dot(bar);
          let dot_no = /* @__PURE__ */ foo(sideEffect()).dot(bar());
          let new_dot_yes = /* @__PURE__ */ new foo(sideEffect()).dot(bar);
          let new_dot_no = /* @__PURE__ */ new foo(sideEffect()).dot(bar());

          let nested_yes = [1, /* @__PURE__ */ foo(bar), 2];
          let nested_no = [1, /* @__PURE__ */ foo(bar()), 2];
          let new_nested_yes = [1, /* @__PURE__ */ new foo(bar), 2];
          let new_nested_no = [1, /* @__PURE__ */ new foo(bar()), 2];

          let single_at_yes = // @__PURE__
            foo(bar);
          let single_at_no = // @__PURE__
            foo(bar());
          let new_single_at_yes = // @__PURE__
            new foo(bar);
          let new_single_at_no = // @__PURE__
            new foo(bar());

          let single_num_yes = // #__PURE__
            foo(bar);
          let single_num_no = // #__PURE__
            foo(bar());
          let new_single_num_yes = // #__PURE__
            new foo(bar);
          let new_single_num_no = // #__PURE__
            new foo(bar());

          let bad_no = /* __PURE__ */ foo(bar);
          let new_bad_no = /* __PURE__ */ new foo(bar);

          let parens_no = (/* @__PURE__ */ foo)(bar);
          let new_parens_no = new (/* @__PURE__ */ foo)(bar);

          let exp_no = /* @__PURE__ */ foo() ** foo();
          let new_exp_no = /* @__PURE__ */ new foo() ** foo();
        `,
      },
      minifyWhitespace: minify,
      emitDCEAnnotations: emitDCEAnnotations,
      backend: "cli",
      onAfterBundle(api) {
        const code = api.readFile("/out.js");
        expect(code).not.toContain("_yes"); // should not contain any *_yes variables
        expect(code).toContain(minify ? "var bare=foo(bar)" : "var bare = foo(bar)");
        const keep = [
          ["at_no", true],
          ["new_at_no", true],
          ["nospace_at_no", true],
          ["nospace_new_at_no", true],
          ["num_no", true],
          ["new_num_no", true],
          ["nospace_num_no", true],
          ["nospace_new_num_no", true],
          ["dot_no", true],
          ["new_dot_no", true],
          ["nested_no", true],
          ["new_nested_no", true],
          ["single_at_no", true],
          ["new_single_at_no", true],
          ["single_num_no", true],
          ["new_single_num_no", true],
          ["parens_no", false],
          ["new_parens_no", false],
          ["exp_no", true],
          ["new_exp_no", true],
        ];
        for (const [name, pureComment] of keep) {
          const regex = new RegExp(`${name}\\s*=[^\/\n;]*(\\/\\*[^\/\n;]*?PURE[^\/\n;]*?\\*\\/)?`, "g");
          const match = regex.exec(code)!;
          expect(match).toBeTruthy(); // should contain ${name}

          if ((emitDCEAnnotations || !minify) && pureComment) {
            expect(match[1], "should contain pure comment for " + name).toBeTruthy();
          } else {
            expect(match[1], "should not contain pure comment for " + name).toBeFalsy();
          }
        }
      },
    });
  }
  itBundled("dce/TreeShakingReactElements", {
    development: true,
    files: {
      "/entry.jsx": /* jsx */ `
        function Foo() {}
  
        let DROP_a = <div/>
        let DROP_b = <Foo>{DROP_a}</Foo>
        let DROP_c = <>{DROP_b}</>
  
        let d = <div/>
        let e = <Foo>{d}</Foo>
        let f = <>{e}</>
        console.log(JSON.stringify(f))
      `,

      "/node_modules/react/index.js": `export const Fragment = 'F'`,
      "/node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = (a,b) => [a,b]; export const Fragment = 'F'`,
    },
    jsx: {
      runtime: "automatic",
    },
    target: "bun",
    dce: true,
    run: {
      stdout: `["F",{"children":[null,{"children":["div",{}]}]}]`,
    },
  });
  itBundled("dce/DeadCodeFollowingJump", {
    files: {
      "/entry.js": /* js */ `
        function testReturn() {
          if (true) return y + z()
          if (FAIL) return FAIL
          if (x) { var y }
          function z() { KEEP_ME() }
          return FAIL
        }
  
        function testThrow() {
          if (true) throw y + z()
          if (FAIL) return FAIL
          if (x) { var y }
          function z() { KEEP_ME() }
          return FAIL
        }
  
        function testBreak() {
          while (true) {
            if (true) {
              y + z()
              break
            }
            if (FAIL) return FAIL
            if (x) { var y }
            function z() { KEEP_ME() }
            return FAIL
          }
        }
  
        function testContinue() {
          while (true) {
            if (true) {
              y + z()
              continue
            }
            if (FAIL) return FAIL
            if (x) { var y }
            function z() { KEEP_ME() }
            return FAIL
          }
        }
  
        function testStmts() {
          return [a, b, c, d, e, f, g, h, i]
  
          while (x) { var a }
          while (FAIL) { let FAIL }
  
          do { var b } while (x)
          do { let FAIL } while (FAIL)
  
          for (var c; ;) ;
          for (let FAIL; ;) ;
  
          for (var d in x) ;
          for (let FAIL in FAIL) ;
  
          for (var e of x) ;
          for (let FAIL of FAIL) ;
  
          if (x) { var f }
          if (FAIL) { let FAIL }
  
          if (x) ; else { var g }
          if (FAIL) ; else { let FAIL }
  
          { var h }
          { let FAIL }
  
          x: { var i }
          x: { let FAIL }
        }
  
        testReturn()
        testThrow()
        testBreak()
        testContinue()
        testStmts()
      `,
    },
    dce: true,
    minifySyntax: true,
  });
  itBundled("dce/RequireInDeadCodeThatStays", {
    files: {
      "/entry.js": /* js */ `
        switch (MODE) {
          case "a": switch (require("./REMOVE").b()) { case 1: } break;
          default: console.log("default");
        }
        if (MODE === "a") if (require("./REMOVE").b) { async function f() {} }
      `,
    },
    define: { MODE: '"b"' },
    dce: true,
    run: { stdout: "default" },
  });
  itMinified("dce/FileWithOnlyDeadExportsIsCommonJS", {
    files: {
      "/entry.js": /* js */ `
        import a, { open } from "./case"
        import b from "./catch"
        import c from "./argument"
        import d from "./index"
        import e from "./require"
        console.log(JSON.stringify([a, typeof open, b, c, d, e]))
        if (PLATFORM === "win32") module.exports = a
      `,
      "/case.js": `switch (PLATFORM) { case "win32": module.exports = require("./missing") }`,
      "/catch.js": `try {} catch { exports.open = 1 }`,
      "/argument.js": `switch (PLATFORM) { case "win32": Object.assign(exports, { open: 1 }) }`,
      "/index.js": `switch (PLATFORM) { case "win32": module["exports"] = 1 }`,
      "/require.js": `switch (PLATFORM) { case "win32": require("./missing") }`,
    },
    define: { PLATFORM: '"linux"' },
    onAfterBundle: api => api.expectFile("/out.js").not.toContain("require_entry"),
    run: { stdout: `[{},"undefined",{},{},{},{}]` },
  });
  itMinified("dce/MinifiedNullCheckIsRemoved", {
    files: {
      "/entry.js": /* js */ `
        let a = console.log()
        let REMOVE_1 = a === null || a === undefined
        let REMOVE_2 = a !== null && a !== undefined ? [a] : "REMOVE"
      `,
    },
    dce: true,
  });
  for (const minifySyntax of [false, true]) {
    itBundled(`dce/FileWithImportsAndOnlyDeadExportsIsCommonJS${minifySyntax ? "Minified" : ""}`, {
      files: {
        "/entry.js": /* js */ `
          import a from "./case"
          import b from "./catch"
          switch (PLATFORM) { case "win32": require("./missing") }
          console.log(JSON.stringify([a, b]))
        `,
        "/case.js": `import "./empty"; switch (PLATFORM) { case "win32": module.exports = 1 }`,
        "/catch.js": `import "./empty"; try {} catch { factory(exports) }`,
        "/empty.js": ``,
      },
      define: { PLATFORM: '"linux"' },
      minifySyntax,
      run: { stdout: "[{},{}]" },
    });
  }
  itBundled("dce/FileWithImportsAndDeadModuleUseIsESM", {
    files: {
      "/entry.js": /* js */ `
        import { a } from "./await"
        switch (PLATFORM) { case "win32": if (false && module.hot) a(); module.require("fs") }
        console.log(a)
      `,
      "/await.js": `export const a = await 1`,
    },
    define: { PLATFORM: '"linux"' },
    run: { stdout: "1" },
  });
  for (const minifySyntax of [false, true]) {
    for (const use of [
      "if (DEBUG) register(module)",
      "if (!DEBUG) register(); else register(exports)",
      "DEBUG && register(module)",
      "register(!DEBUG || module)",
      "register(MODE ?? module)",
      "register(DEBUG ? exports : 0)",
      "register(!DEBUG ? 0 : module)",
      "console.debug(module)",
      "DEV: register(module)",
    ]) {
      itBundled(`dce/DeadBranchInDeadClauseKeepsNamedExports${minifySyntax ? "Minified" : ""}-${use}`, {
        files: {
          "/entry.js": `export * from "./case"; export * from "./catch"`,
          "/case.js": `exports.a = 1; switch (MODE) { case "win32": ${use} }`,
          "/catch.js": `exports.b = 2; try {} catch { ${use} }`,
        },
        define: { MODE: '"linux"', DEBUG: "false" },
        drop: ["console"],
        dropLabels: ["DEV"],
        minifySyntax,
        runtimeFiles: { "/test.js": `import { a, b } from "./out.js"; console.log(a, b)` },
        run: { file: "/test.js", stdout: "1 2" },
      });
    }
  }
  itBundled("dce/DeadCodeInsideEmptyTry", {
    files: {
      "/entry.js": /* js */ `
        try { foo() } catch { require('./a') } finally { require('./b') }
        try {} catch { require('./c') } finally { require('./d') }
      `,
      "/a.js": `console.log("a")`,
      "/b.js": `console.log("b")`,
      "/c.js": `TEST FAILED`,
      "/d.js": `console.log("d")`,
    },
    run: { stdout: "a\nb\nd" },
  });
  for (const minifySyntax of [false, true]) {
    itBundled(`dce/DeadCodeInsideUnusedCases${minifySyntax ? "Minified" : ""}`, {
      files: {
        "/entry.js": /* js */ `
          var log = [], x = 0
          switch (x) { case 0: log.push(1); break; case 1: log.push(0) }
          switch (1) { case 0: require('./FAIL'); break; case 1: log.push(2); break; case 1: require('./FAIL') }
          switch (0) { case 1: require('./FAIL'); break; default: log.push(3) }
          switch (0) { default: require('./FAIL'); break; case 0: log.push(4) }
          switch (0) { case x: { log.push(5); break } case (() => x)(): case 0: break; case x: default: require('./FAIL') }
          for (x of [0]) switch (1) { case 0: require('./FAIL'); continue; case 1: log.push(6); continue; case 2: require('./FAIL') }
          switch ('b') { case 'a': require('./FAIL'); case 'b': case 'c': log.push(7); case 'd': log.push(8); break; case 'e': require('./FAIL') }
          switch (1) { case 0: function* nine() { yield 9 } case 1: log.push(...nine()) }
          console.log(log.join(""))
        `,
      },
      minifySyntax,
      minifyRestructure: minifySyntax,
      run: { stdout: "123456789" },
    });
  }
  itBundled("dce/RemoveTrailingReturn", {
    files: {
      "/entry.js": /* js */ `
        function foo() {
          if (a) b()
          return
        }
        function bar() {
          if (a) b()
          return KEEP_ME
        }
        export default [
          foo,
          bar,
          function () {
            if (a) b()
            return
          },
          function () {
            if (a) b()
            return KEEP_ME
          },
          () => {
            if (a) b()
            return
          },
          () => {
            if (a) b()
            return KEEP_ME
          },
        ]
      `,
    },
    minifyRestructure: true,
    dce: true,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect([...code.matchAll(/return/g)]).toHaveLength(2); // should remove 3 trailing returns and the arrow function return
    },
  });
  itBundled("dce/ImportReExportOfNamespaceImport", {
    files: {
      "/Users/user/project/entry.js": /* js */ `
        import * as ns from 'pkg'
        console.log(ns.foo)
      `,
      "/Users/user/project/node_modules/pkg/index.js": /* js */ `
        export { default as foo } from './foo'
        export { default as bar } from './bar'
      `,
      "/Users/user/project/node_modules/pkg/package.json": `{ "sideEffects": false }`,
      "/Users/user/project/node_modules/pkg/foo.js": `module.exports = 123`,
      "/Users/user/project/node_modules/pkg/bar.js": `module.exports = 'FAILED'`,
    },
    dce: true,
    run: {
      stdout: "123",
    },
  });
  itBundled("dce/TreeShakingImportIdentifier", {
    files: {
      "/entry.js": /* js */ `
        import * as a from './a'
        new a.Keep().x().y()
      `,
      "/a.js": /* js */ `
        import * as b from './b'
        export class Keep extends b.Base { y() { console.log(2); return this; } }
        export class REMOVE extends b.Base { y() { console.log(3); return this; } }
      `,
      "/b.js": `export class Base { x() { console.log(1); return this; } }`,
    },
    dce: true,
    dceKeepMarkerCount: false,
    run: {
      stdout: "1\n2",
    },
  });
  itBundled("dce/TreeShakingObjectProperty", {
    files: {
      "/entry.js": /* js */ `
        let remove1 = { x: 'x' }
        let remove2 = { x() {} }
        let remove3 = { get x() {} }
        let remove4 = { set x(_) {} }
        let remove5 = { async x() {} }
        let remove6 = { ['x']: 'x' }
        let remove7 = { ['x']() {} }
        let remove8 = { get ['x']() {} }
        let remove9 = { set ['x'](_) {} }
        let remove10 = { async ['x']() {} }
        let remove11 = { [0]: 'x' }
        let remove12 = { [null]: 'x' }
        let remove13 = { [undefined]: 'x' }
        let remove14 = { [false]: 'x' }
        let remove15 = { [0n]: 'x' }
        let remove16 = { toString() {} }
  
        let keep1 = { x }
        let keep2 = { x: x }
        let keep3 = { ...x }
        let keep4 = { [x]: 'x' }
        let keep5 = { [x]() {} }
        let keep6 = { get [x]() {} }
        let keep7 = { set [x](_) {} }
        let keep8 = { async [x]() {} }
        let keep9 = { [{ toString() {} }]: 'x' }
      `,
    },
    treeShaking: true,
    dce: true,
  });
  itBundled("dce/TreeShakingClassProperty", {
    files: {
      "/entry.js": /* js */ `
        let remove1 = class { x }
        let remove2 = class { x = x }
        let remove3 = class { x() {} }
        let remove4 = class { get x() {} }
        let remove5 = class { set x(_) {} }
        let remove6 = class { async x() {} }
        let remove7 = class { ['x'] = x }
        let remove8 = class { ['x']() {} }
        let remove9 = class { get ['x']() {} }
        let remove10 = class { set ['x'](_) {} }
        let remove11 = class { async ['x']() {} }
        let remove12 = class { [0] = 'x' }
        let remove13 = class { [null] = 'x' }
        let remove14 = class { [undefined] = 'x' }
        let remove15 = class { [false] = 'x' }
        let remove16 = class { [0n] = 'x' }
        let remove17 = class { toString() {} }
        
        let keep1 = class { [x] = 'x' }
        let keep2 = class { [x]() {} }
        let keep3 = class { get [x]() {} }
        let keep4 = class { set [x](_) {} }
        let keep5 = class { async [x]() {} }
        let keep6 = class { [{ toString() { console.log(1); } }] = 'x' }
        let keep7 = class { [{ toString() {} }] = 'x' }
      `,
    },
    treeShaking: true,
    dce: true,
  });
  itBundled("dce/TreeShakingClassStaticProperty", {
    files: {
      "/entry.js": /* js */ `
        let remove1 = class { static x }
        let remove3 = class { static x() {} }
        let remove4 = class { static get x() {} }
        let remove5 = class { static set x(_) {} }
        let remove6 = class { static async x() {} }
        let remove8 = class { static ['x']() {} }
        let remove9 = class { static get ['x']() {} }
        let remove10 = class { static set ['x'](_) {} }
        let remove11 = class { static async ['x']() {} }
        let remove12 = class { static [0] = 'x' }
        let remove13 = class { static [null] = 'x' }
        let remove14 = class { static [undefined] = 'x' }
        let remove15 = class { static [false] = 'x' }
        let remove16 = class { static [0n] = 'x' }
        let remove17 = class { static toString() {} }
  
        let keep1 = class { static x = x }
        let keep2 = class { static ['x'] = x }
        let keep3 = class { static [x] = 'x' }
        let keep4 = class { static [x]() {} }
        let keep5 = class { static get [x]() {} }
        let keep6 = class { static set [x](_) {} }
        let keep7 = class { static async [x]() {} }
        let keep8 = class { static [{ toString() { console.log(1); } }] = 'x' }
        let keep9 = class { static [{ toString() {} }] = 'x' }
      `,
    },
    treeShaking: true,
    dce: true,
  });
  // https://github.com/oven-sh/bun/issues/20866
  itBundled("dce/TreeShakingClassPrivateProperty", {
    files: {
      "/entry.js": /* js */ `
        let remove1 = class { #x }
        let remove2 = class { #x = x }
        let remove3 = class { #x() {} }
        let remove4 = class { get #x() {} }
        let remove5 = class { set #x(_) {} }
        let remove6 = class { async #x() {} }
        let remove7 = class { static #x }
        let remove8 = class { static #x = 1 }
        let remove9 = class { static #x() {} }
        let remove10 = class { static get #x() {} }
        let remove11 = class { static set #x(_) {} }

        let keep1 = class { static #x = x }
        let keep2 = class { #x; static { x() } }
      `,
    },
    treeShaking: true,
    dce: true,
  });
  // https://github.com/oven-sh/bun/issues/20866
  itBundled("dce/TreeShakingClassPrivatePropertyDeclaration", {
    files: {
      "/entry.js": /* js */ `
        class REMOVE1 { #x }
        class REMOVE2 { #x = x }
        class REMOVE3 { #x() {} }
        class REMOVE4 { static #x }
        class REMOVE5 { static #x = 1 }
        class REMOVE6 { static #x() {} }

        class KEEP1 { static #x = x }
      `,
    },
    dce: true,
  });
  // Sibling of edgecase/TsEnumKeyedLiteralObjectTreeShaking#31755 for classes:
  // the computed-key check must unwrap EInlinedEnum before is_primitive_literal.
  itBundled("dce/TreeShakingClassEnumKey", {
    files: {
      "/entry.ts": /* ts */ `
        import { A } from './lib';
        console.log(JSON.stringify(A));
      `,
      "/lib.ts": /* ts */ `
        export enum A { FOO, BAR }
        export const unusedInstanceREMOVE = class { [A.FOO]() {} };
        export const unusedStaticREMOVE = class { static [A.BAR] = 1 };
      `,
    },
    dce: true,
    dceKeepMarkerCount: false,
    run: {
      stdout: `{"0":"FOO","1":"BAR","FOO":0,"BAR":1}`,
    },
  });
  itBundled("dce/TreeShakingClassComputedKeyIsTheClass", {
    files: {
      "/entry.js": /* js */ `
        const dec = () => {}
        try { class A { static [A] = 0 } } catch (e) { console.log(e.name) }
        try { @dec class B { static [B] = 0 } } catch (e) { console.log(e.name) }
        try { (@dec class C { [C.a.b]() {} }) } catch (e) { console.log(e.name) }
        class D { [(globalThis.getD = () => D, 0)]() {} }
        console.log(getD().name)
      `,
    },
    backend: "cli",
    bundleWarnings: {
      "/entry.js": ["A", "B", "C"].map(name => `Accessing class "${name}" before initialization will throw`),
    },
    run: { stdout: "ReferenceError\nReferenceError\nReferenceError\nD" },
  });
  // https://github.com/oven-sh/bun/issues/40114
  // A computed class member key that is a side-effect-free reference (a local
  // const, an import item) must not block tree-shaking of the class.
  itBundled("dce/TreeShakingClassComputedKeyReference", {
    files: {
      "/entry.js": /* js */ `
        import { used } from './lib';
        console.log(used);
      `,
      "/lib.js": /* js */ `
        import * as Other from './other';
        export const used = 1;
        const TypeId = '~lib/TypeId';
        class REMOVE1 { [TypeId]; }
        class REMOVE2 { [TypeId] = 'x' }
        class REMOVE3 { [TypeId]() {} }
        class REMOVE4 { static [TypeId] = 'x' }
        class REMOVE5 {
          [TypeId];
          [Other.TypeId];
          constructor() {
            this[TypeId] = TypeId;
            this[Other.TypeId] = Other.TypeId;
          }
        }
        export const makeREMOVE5 = () => new REMOVE5();
        let keep1 = class { [unboundKEEP] = 'x' };
      `,
      "/other.js": /* js */ `
        export const TypeId = '~other/TypeId';
        export const REMOVE6 = 'only the tree-shaken class references this module';
      `,
    },
    treeShaking: true,
    dce: true,
    dceKeepMarkerCount: 2,
  });
  itBundled("dce/TreeShakingUnaryOperators", {
    files: {
      "/entry.js": /* js */ `
        // These operators may have side effects
        let keep;
        +keep;
        -keep;
        ~keep;
        ++keep;
        --keep;
        keep++;
        keep--;
  
        // These operators never have side effects
        let REMOVE;
        !REMOVE;
        void REMOVE;
        delete REMOVE;
      `,
    },
    format: "iife",
    dce: true,
  });
  itBundled("dce/TreeShakingBinaryOperators", {
    files: {
      "/entry.js": /* js */ `
        // These operators may have side effects
        let keep, keep2;
        keep + keep2;
        keep - keep2;
        keep * keep2;
        keep / keep2;
        keep % keep2;
        keep ** keep2;
        keep < keep2;
        keep <= keep2;
        keep > keep2;
        keep >= keep2;
        keep in keep2;
        keep instanceof keep2;
        keep << keep2;
        keep >> keep2;
        keep >>> keep2;
        keep == keep2;
        keep != keep2;
        keep | keep2;
        keep & keep2;
        keep ^ keep2;
        keep = keep2;
        keep += keep2;
        keep -= keep2;
        keep *= keep2;
        keep /= keep2;
        keep %= keep2;
        keep **= keep2;
        keep <<= keep2;
        keep >>= keep2;
        keep >>>= keep2;
        keep |= keep2;
        keep &= keep2;
        keep ^= keep2;
        keep ??= keep2;
        keep ||= keep2;
        keep &&= keep2;
  
        // These operators never have side effects
        let REMOVE, REMOVE2;
        REMOVE === REMOVE2;
        REMOVE !== REMOVE2;
        REMOVE, REMOVE2;
        REMOVE ?? REMOVE2;
        REMOVE || REMOVE2;
        REMOVE && REMOVE2;
      `,
    },
    dce: true,
    format: "iife",
  });
  itBundled("dce/TreeShakingNoBundleESM", {
    files: {
      "/entry.js": /* js */ `
        function keep() {}
        function REMOVE() {}
        keep()
      `,
    },
    format: "esm",
    bundling: false,
    treeShaking: true,
    dce: true,
  });
  itBundled("dce/TreeShakingNoBundleKeepsExports", {
    files: {
      "/entry.ts": /* ts */ `
        import { basename } from "node:path"
        function remove1() { return remove2 + basename("") }
        const remove2 = Symbol(), one = String(1)
        enum remove3 { a }
        enum E { a = 2 }
        class Base { three = 3 }
        function four() { return 4 }
        export function a() { return one }
        export { E as b }
        export class c extends Base {}
        export var d
        var d = four
        export default 5
      `,
    },
    bundling: false,
    treeShaking: true,
    dce: true,
    runtimeFiles: {
      "/test.js": `import e, { a, b, c, d } from "./out.js"; console.log(a(), b.a, new c().three, d(), e)`,
    },
    run: { file: "/test.js", stdout: "1 2 3 4 5" },
  });
  for (const backend of ["cli", "api"] as const) {
    itBundled(`dce/TreeShakingFalse-${backend}`, {
      files: { "/entry.js": `function keep() {}` },
      treeShaking: false,
      backend,
      dce: true,
    });
  }
  itBundled("dce/TreeShakingNoBundleKeepsFunctionInTry", {
    files: {
      "/entry.js": /* js */ `
        try { function keep() { return 1 } } catch {}
        try { function REMOVE() {} } catch {}
        console.log(keep())
      `,
    },
    outfile: "/out.cjs",
    dce: true,
    treeShaking: true,
    bundling: false,
    run: { stdout: "1" },
  });
  itBundled("dce/TreeShakingNoBundleCJS", {
    files: {
      "/entry.js": /* js */ `
        function keep() {}
        function REMOVE() {}
        keep()
      `,
    },
    dce: true,
    format: "cjs",
    treeShaking: true,
    bundling: false,
  });
  itBundled("dce/RemovedModuleGuardDoesNotMakeCommonJS", {
    files: {
      "/entry.js": `go(); if (typeof module !== "undefined" && TEST) module.exports = Object.create(null);`,
    },
    define: { TEST: "false" },
    minifySyntax: true,
    minifyWhitespace: true,
    onAfterBundle: api => api.expectFile("/out.js").toBe("go();\n"),
  });
  itMinified("dce/RemovedCallStillCountsItsUses", {
    files: {
      "/entry.js": /* js */ `
        import tools from "./tools.js";
        const a = await import("./a.js");
        (function () { if (PRODUCTION) return; console.log(a.en) })();
        const b = await import("./b.js");
        /* @__NO_SIDE_EFFECTS__ */ function define(it) { return it }
        define({ title: () => b.en });
        console.log(JSON.stringify([tools, a["FR".toLowerCase()], Object.keys(b)]));
      `,
      "/tools.js": `import "./empty.js"; (function () { if (PRODUCTION) return; module.exports = { a: 1 } })()`,
      "/empty.js": ``,
      "/a.js": `export const en = 1, fr = 2`,
      "/b.js": `export const en = 1, fr = 2`,
    },
    define: { PRODUCTION: "true" },
    run: { stdout: `[{},2,["en","fr"]]` },
  });
  itBundled("dce/VarOnlyUsedInBlockThatRedeclaresIt", {
    files: {
      "/entry.js": /* js */ `
        var config = (function () { return { retries: 3 } })();
        var total = 0;
        var REMOVE = 1;
        var REMOVE = 2;
        if (Date) { var config = config || {}; console.log(config.retries) }
        for (const n of [1]) { var total; { var total = total + n; console.log(total) } }
      `,
    },
    dce: true,
    run: { stdout: "3\n1" },
  });
  itBundled("dce/TreeShakingNoBundleIIFE", {
    files: {
      "/entry.js": /* js */ `
        function keep() {}
        function REMOVE() {}
        keep()
      `,
    },
    dce: true,
    format: "iife",
    treeShaking: true,
    bundling: false,
  });
  itBundled("dce/NestedVarWithNameOfTopLevelFunction", {
    files: {
      "/entry.js": /* js */ `
        function unused() {} { var unused = 1 }
        function read() {} { console.log(typeof read); var read = 2 }
        label: function labeled() {} { var labeled = 3 }
        function braceless() {} if (Date) var braceless = 4;
        console.log(read, labeled, braceless);
      `,
    },
    outfile: "/out.mjs",
    run: { stdout: "function\n2 3 4" },
  });
  itBundled("dce/NestedVarWithNameOfOverwrittenLabeledFunction", {
    files: {
      "/entry.js": /* js */ `
        a: function unused() {} function unused() {} { var unused = 1 }
        b: function read() { return 1 } function read() { return 2 } { console.log(read()); var read = 3 }
        console.log(read);
      `,
    },
    outfile: "/out.mjs",
    run: ["/entry.js", "/out.mjs"].map(file => ({ file, runtime: "node", stdout: "2\n3" })),
  });
  const varsWithNamesOfFunctions = /* js */ `
    console.log(typeof top, twice(), afterLabel(), beforeLabel());
    function top() {} var top = 1;
    var before = 2, middle = 3, after = 4; function middle() {}
    function pattern() {} var { pattern, other = 6 } = { pattern: 5 };
    function constant() {} if (true) var constant = 7;
    function twice() { return "first" } if (Date) var twice = 8; function twice() { return "last" }
    a: function afterLabel() { return "label" } function afterLabel() { return "plain" } { var afterLabel = 9 }
    function beforeLabel() { return "plain" } var beforeLabel; b: function beforeLabel() { return "label" }
    function unread() {} if (Date) var unread = 1; var unread;
    console.log(top, before, middle, after, pattern, other, constant, twice, afterLabel);
  `;
  for (const [name, options] of Object.entries({
    "": {},
    "Minified": { minifySyntax: true, minifyIdentifiers: true },
    "Restructured": { minifyRestructure: true },
    "WithoutTreeShaking": { treeShaking: false, minifySyntax: true },
  })) {
    itBundled("dce/TopLevelVarWithNameOfTopLevelFunction" + name, {
      files: { "/entry.js": varsWithNamesOfFunctions },
      ...options,
      outfile: "/out.mjs",
      run: { stdout: "function last plain label\n1 2 3 4 5 6 7 8 9" },
    });
  }
  itBundled("dce/TopLevelVarWithNameOfTopLevelFunctionInESMWrapper", {
    files: {
      "/entry.js": `console.log("entry"); require("./lazy.mjs")`,
      "/lazy.mjs": `import "./script.js"`,
      "/script.js": varsWithNamesOfFunctions,
    },
    outfile: "/out.mjs",
    run: { stdout: "entry\nfunction last plain label\n1 2 3 4 5 6 7 8 9" },
  });
  itBundled("dce/TopLevelVarWithNameOfTopLevelFunctionInEntryPointThatIsLoadedLazily", {
    files: {
      "/entry.js": `import("./lazy.mjs").then(() => console.log("done"))`,
      "/lazy.mjs": `import "./script.js"; console.log("lazy")`,
      "/script.js": `function f() {} var f = 1`,
    },
    entryPoints: ["/entry.js", "/script.js"],
    entryNaming: "[name].mjs",
    treeShaking: false,
    run: [{ file: "/out/entry.mjs", stdout: "lazy\ndone" }, { file: "/out/script.mjs" }],
  });
  for (const format of ["esm", "cjs", "iife"] as const) {
    itBundled("dce/TopLevelVarWithNameOfAsyncFunctionInLazyFile/" + format, {
      files: {
        "/entry.js": `require("./lazy.mjs")`,
        "/lazy.mjs": `import "./script.js"`,
        "/script.js": /* js */ `
          console.log(typeof f, typeof g);
          var f = 1, g = 2;
          async function f() {} function* g() {}
          console.log(f, g);
        `,
      },
      format,
      outfile: format === "esm" ? "/out.mjs" : "/out.cjs",
      run: { stdout: "function function\n1 2" },
    });
  }
  const clash = `function f() {} var f = 1; console.log(f);`;
  for (const [name, files] of Object.entries<Record<string, string>>({
    Export: { "/entry.js": `${clash} export {}` },
    ExportDefault: { "/entry.js": `export default ${clash}` },
    Import: { "/entry.js": `import "node:fs"; ${clash}` },
    ImportMeta: { "/entry.js": `${clash} console.log(import.meta.url)` },
    TopLevelAwait: { "/entry.js": `${clash} await 0` },
    Extension: { "/entry.js": `import "./a.mjs"`, "/a.mjs": clash },
    PackageType: { "/entry.js": clash, "/package.json": `{ "type": "module" }` },
  })) {
    itBundled("dce/TopLevelVarWithNameOfTopLevelFunctionInModuleStaysAnError" + name, {
      files,
      target: "node",
      outfile: "/out.mjs",
      run: { runtime: "node", error: "SyntaxError: Identifier 'f' has already been declared" },
    });
  }
  itBundled("dce/TopLevelVarWithNameOfTopLevelFunctionInScriptWithDefinedImportMeta", {
    files: { "/entry.js": `${clash} console.log(typeof URL_OF_BUNDLE)` },
    define: { URL_OF_BUNDLE: "import.meta.url" },
    outfile: "/out.mjs",
    run: { stdout: "1\nstring" },
  });
  for (const format of ["esm", "cjs"] as const) {
    itBundled("dce/VarInCatchWithNameOfTopLevelFunction/" + format, {
      files: {
        "/entry.js": /* js */ `
          function mode() { return "native" }
          var Base = globalThis.MissingBase;
          try { class Probe extends Base {} } catch (e) { var mode = function () { return "fallback" } }
          console.log(mode());
        `,
      },
      format,
      outfile: format === "esm" ? "/out.mjs" : "/out.cjs",
      run: { stdout: "fallback" },
    });
  }
  for (const format of ["esm", "cjs"] as const) {
    itBundled("dce/FunctionAndVarWithNameOfCommonJSParameter/" + format, {
      files: {
        "/entry.js": /* js */ `
          function __dirname() { return 1 } function __filename() { return 2 } function require() { return 3 }
          console.log(__dirname(), __filename(), require());
          var __dirname, __filename = 4, require;
          console.log(__filename);
        `,
      },
      format,
      outfile: format === "esm" ? "/out.mjs" : "/out.cjs",
      run: { stdout: "1 2 3\n4" },
    });
  }
  itBundled("dce/TopLevelVarOutlivesUnusedFunctionOfItsName", {
    files: {
      "/entry.js": /* js */ `
        function kept() { return "REMOVE" } var kept = console.log("kept");
        function REMOVE() {} var REMOVE = 1;
        function read() {} var read = 2;
        console.log(read);
      `,
    },
    dce: true,
    outfile: "/out.mjs",
    run: { stdout: "kept\n2" },
  });
  itMinified("dce/VarInConstantIfWithoutBraces", {
    files: {
      "/entry.js": `if (ON) var unused = "REMOVE"; console.log(require("./lib.js").get())`,
      "/lib.js": `if (ON) var a = [1]; if (Date) if (ON) var b = 2; export function get() { return a + b }`,
    },
    define: { ON: "true" },
    dce: true,
    run: { stdout: "12" },
  });
  itBundled("dce/NoBundleKeepsWhatAnUnusedClassRuns", {
    files: {
      "/entry.js": /* js */ `
        const key = { toString() { console.log("toString"); return "x" } };
        !class { static [key] = -1n };
        void class { [key]() {} };
        try { !class extends key {} } catch (e) { console.log(e.name) }
      `,
    },
    bundling: false,
    run: { stdout: "toString\ntoString\nTypeError" },
  });
  itBundled("dce/TreeShakingInESMWrapper", {
    files: {
      "/entry.js": /* js */ `
        import {keep1} from './lib'
        console.log(JSON.stringify([keep1(), require('./cjs')]))
      `,
      "/cjs.js": /* js */ `
        import {keep2} from './lib'
        export default keep2()
      `,
      "/lib.js": /* js */ `
        export let keep1 = () => 'keep1'
        export let keep2 = () => 'keep2'
        export let REMOVE = () => 'REMOVE'
      `,
    },
    format: "esm",
    dce: true,
    dceKeepMarkerCount: false,
    run: {
      stdout: '["keep1",{"default":"keep2"}]',
    },
  });
  itBundled("dce/DCETypeOf", {
    files: {
      "/entry.js": /* js */ `
        // These should be removed because they have no side effects
        typeof x_REMOVE
        typeof v_REMOVE
        typeof f_REMOVE
        typeof g_REMOVE
        typeof a_REMOVE
        var v_REMOVE
        function f_REMOVE() {}
        function* g_REMOVE() {}
        async function a_REMOVE() {}
  
        // TODO: These technically have side effects due to TDZ, but this is not currently handled
        typeof c_remove
        typeof l_remove
        typeof s_remove
        const c_remove = 0
        let l_remove
        class s_remove {}
      `,
    },
    format: "esm",
    dce: true,
  });
  itBundled("dce/DCETypeOfEqualsString", {
    files: {
      "/entry.js": /* js */ `
        var hasBar = typeof REMOVE !== 'undefined'
        if (false) console.log(hasBar)
      `,
    },
    format: "iife",
    dce: true,
  });
  itBundled("dce/DCETypeOfEqualsStringMangle", {
    files: {
      "/entry.js": /* js */ `
        // Everything here should be removed as dead code due to tree shaking
        var REMOVE1 = typeof REMOVE2 !== 'undefined'
        if (false) console.log(REMOVE1)
      `,
    },
    format: "iife",
    minifySyntax: true,
    dce: true,
  });
  itBundled("dce/DCETypeOfEqualsStringGuardCondition", {
    files: {
      "/entry.js": /* js */ `
        // Everything here should be removed as dead code due to tree shaking
        var REMOVE_1 = typeof x !== 'undefined' ? x : null
        var REMOVE_1 = typeof x != 'undefined' ? x : null
        var REMOVE_1 = typeof x === 'undefined' ? null : x
        var REMOVE_1 = typeof x == 'undefined' ? null : x
        var REMOVE_1 = typeof x !== 'undefined' && x
        var REMOVE_1 = typeof x != 'undefined' && x
        var REMOVE_1 = typeof x === 'undefined' || x
        var REMOVE_1 = typeof x == 'undefined' || x
        var REMOVE_1 = 'undefined' !== typeof x ? x : null
        var REMOVE_1 = 'undefined' != typeof x ? x : null
        var REMOVE_1 = 'undefined' === typeof x ? null : x
        var REMOVE_1 = 'undefined' == typeof x ? null : x
        var REMOVE_1 = 'undefined' !== typeof x && x
        var REMOVE_1 = 'undefined' != typeof x && x
        var REMOVE_1 = 'undefined' === typeof x || x
        var REMOVE_1 = 'undefined' == typeof x || x
  
        // Everything here should be removed as dead code due to tree shaking
        var REMOVE_2 = typeof x === 'object' ? x : null
        var REMOVE_2 = typeof x == 'object' ? x : null
        var REMOVE_2 = typeof x !== 'object' ? null : x
        var REMOVE_2 = typeof x != 'object' ? null : x
        var REMOVE_2 = typeof x === 'object' && x
        var REMOVE_2 = typeof x == 'object' && x
        var REMOVE_2 = typeof x !== 'object' || x
        var REMOVE_2 = typeof x != 'object' || x
        var REMOVE_2 = 'object' === typeof x ? x : null
        var REMOVE_2 = 'object' == typeof x ? x : null
        var REMOVE_2 = 'object' !== typeof x ? null : x
        var REMOVE_2 = 'object' != typeof x ? null : x
        var REMOVE_2 = 'object' === typeof x && x
        var REMOVE_2 = 'object' == typeof x && x
        var REMOVE_2 = 'object' !== typeof x || x
        var REMOVE_2 = 'object' != typeof x || x
  
        // Everything here should be kept as live code because it has side effects
        var keep_1 = typeof x !== 'object' ? x : null
        var keep_1 = typeof x != 'object' ? x : null
        var keep_1 = typeof x === 'object' ? null : x
        var keep_1 = typeof x == 'object' ? null : x
        var keep_1 = typeof x !== 'object' && x
        var keep_1 = typeof x != 'object' && x
        var keep_1 = typeof x === 'object' || x
        var keep_1 = typeof x == 'object' || x
        var keep_1 = 'object' !== typeof x ? x : null
        var keep_1 = 'object' != typeof x ? x : null
        var keep_1 = 'object' === typeof x ? null : x
        var keep_1 = 'object' == typeof x ? null : x
        var keep_1 = 'object' !== typeof x && x
        var keep_1 = 'object' != typeof x && x
        var keep_1 = 'object' === typeof x || x
        var keep_1 = 'object' == typeof x || x
  
        // Everything here should be kept as live code because it has side effects
        var keep_2 = typeof x !== 'undefined' ? y : null
        var keep_2 = typeof x != 'undefined' ? y : null
        var keep_2 = typeof x === 'undefined' ? null : y
        var keep_2 = typeof x == 'undefined' ? null : y
        var keep_2 = typeof x !== 'undefined' && y
        var keep_2 = typeof x != 'undefined' && y
        var keep_2 = typeof x === 'undefined' || y
        var keep_2 = typeof x == 'undefined' || y
        var keep_2 = 'undefined' !== typeof x ? y : null
        var keep_2 = 'undefined' != typeof x ? y : null
        var keep_2 = 'undefined' === typeof x ? null : y
        var keep_2 = 'undefined' == typeof x ? null : y
        var keep_2 = 'undefined' !== typeof x && y
        var keep_2 = 'undefined' != typeof x && y
        var keep_2 = 'undefined' === typeof x || y
        var keep_2 = 'undefined' == typeof x || y
  
        // Everything here should be kept as live code because it has side effects
        var keep_3 = typeof x !== 'undefined' ? null : x
        var keep_3 = typeof x != 'undefined' ? null : x
        var keep_3 = typeof x === 'undefined' ? x : null
        var keep_3 = typeof x == 'undefined' ? x : null
        var keep_3 = typeof x !== 'undefined' || x
        var keep_3 = typeof x != 'undefined' || x
        var keep_3 = typeof x === 'undefined' && x
        var keep_3 = typeof x == 'undefined' && x
        var keep_3 = 'undefined' !== typeof x ? null : x
        var keep_3 = 'undefined' != typeof x ? null : x
        var keep_3 = 'undefined' === typeof x ? x : null
        var keep_3 = 'undefined' == typeof x ? x : null
        var keep_3 = 'undefined' !== typeof x || x
        var keep_3 = 'undefined' != typeof x || x
        var keep_3 = 'undefined' === typeof x && x
        var keep_3 = 'undefined' == typeof x && x
      `,
    },
    format: "iife",
    dce: true,
  });
  itBundled("dce/DCETypeOfCompareStringGuardCondition", {
    files: {
      "/entry.js": /* js */ `
        // Everything here should be removed as dead code due to tree shaking
        var REMOVE_1 = typeof x <= 'u' ? x : null
        var REMOVE_1 = typeof x < 'u' ? x : null
        var REMOVE_1 = typeof x >= 'u' ? null : x
        var REMOVE_1 = typeof x > 'u' ? null : x
        var REMOVE_1 = typeof x <= 'u' && x
        var REMOVE_1 = typeof x < 'u' && x
        var REMOVE_1 = typeof x >= 'u' || x
        var REMOVE_1 = typeof x > 'u' || x
        var REMOVE_1 = 'u' >= typeof x ? x : null
        var REMOVE_1 = 'u' > typeof x ? x : null
        var REMOVE_1 = 'u' <= typeof x ? null : x
        var REMOVE_1 = 'u' < typeof x ? null : x
        var REMOVE_1 = 'u' >= typeof x && x
        var REMOVE_1 = 'u' > typeof x && x
        var REMOVE_1 = 'u' <= typeof x || x
        var REMOVE_1 = 'u' < typeof x || x
  
        // Everything here should be kept as live code because it has side effects
        var keep_1 = typeof x <= 'u' ? y : null
        var keep_1 = typeof x < 'u' ? y : null
        var keep_1 = typeof x >= 'u' ? null : y
        var keep_1 = typeof x > 'u' ? null : y
        var keep_1 = typeof x <= 'u' && y
        var keep_1 = typeof x < 'u' && y
        var keep_1 = typeof x >= 'u' || y
        var keep_1 = typeof x > 'u' || y
        var keep_1 = 'u' >= typeof x ? y : null
        var keep_1 = 'u' > typeof x ? y : null
        var keep_1 = 'u' <= typeof x ? null : y
        var keep_1 = 'u' < typeof x ? null : y
        var keep_1 = 'u' >= typeof x && y
        var keep_1 = 'u' > typeof x && y
        var keep_1 = 'u' <= typeof x || y
        var keep_1 = 'u' < typeof x || y
  
        // Everything here should be kept as live code because it has side effects
        var keep_2 = typeof x <= 'u' ? null : x
        var keep_2 = typeof x < 'u' ? null : x
        var keep_2 = typeof x >= 'u' ? x : null
        var keep_2 = typeof x > 'u' ? x : null
        var keep_2 = typeof x <= 'u' || x
        var keep_2 = typeof x < 'u' || x
        var keep_2 = typeof x >= 'u' && x
        var keep_2 = typeof x > 'u' && x
        var keep_2 = 'u' >= typeof x ? null : x
        var keep_2 = 'u' > typeof x ? null : x
        var keep_2 = 'u' <= typeof x ? x : null
        var keep_2 = 'u' < typeof x ? x : null
        var keep_2 = 'u' >= typeof x || x
        var keep_2 = 'u' > typeof x || x
        var keep_2 = 'u' <= typeof x && x
        var keep_2 = 'u' < typeof x && x
      `,
    },
    format: "iife",
    minifySyntax: true,
    dce: true,
  });
  itBundled("dce/RemoveUnusedImports", {
    files: {
      "/entry.js": /* js */ `
        import REMOVE1 from 'a'
        import * as REMOVE2 from 'b'
        import {REMOVE3} from 'c'
      `,
    },
    minifyRestructure: true,
    dce: true,
    external: ["a", "b", "c"],
    onAfterBundle(api) {
      api.expectFile("/out.js").toBe(
        dedent`
          // entry.js
          import"a";
          import"b";
          import"c";
        ` + "\n",
      );
    },
  });
  itBundled("dce/RemoveUnusedImportsEval", {
    files: {
      "/entry.js": /* js */ `
        import keep_a from 'a'
        import * as keep_b from 'b'
        import {keep_c} from 'c'
        eval('foo(keep_a, keep_b, keep_c)')
      `,
    },
    minifySyntax: true,
    bundling: false,
    dce: true,
  });
  itBundled("dce/RemoveUnusedImportsEvalTS", {
    files: {
      "/entry.ts": /* ts */ `
        import drop_a from 'a'
        import * as drop_b from 'b'
        import {drop_c} from 'c'
        eval('foo(a, b, c)')
      `,
    },
    dce: true,
    minifySyntax: true,
    bundling: false,
  });
  itBundled("dce/DCEClassStaticBlocks", {
    files: {
      "/entry.ts": /* ts */ `
        class A_REMOVE {
          static {}
        }
        class B_REMOVE {
          static { 123 }
        }
        class C_REMOVE {
          static { /* @__PURE__*/ foo() }
        }
        class D_REMOVE {
          static { try {} catch {} }
        }
        class E_REMOVE {
          static { try { /* @__PURE__*/ foo() } catch {} }
        }
        class F_REMOVE {
          static { try { 123 } catch { 123 } finally { 123 } }
        }
  
        class A_keep {
          static { foo }
        }
        class B_keep {
          static { this.foo }
        }
        class C_keep {
          static { try { foo } catch {} }
        }
        class D_keep {
          static { try {} finally { foo } }
        }
      `,
    },
    dce: true,
  });
  itBundled("dce/DCEVarExports", {
    files: {
      "/a.js": /* js */ `
        var foo = { keep: 123 }
        module.exports = foo
      `,
      "/b.js": /* js */ `
        var exports = { keep: 123 }
        module.exports = exports
      `,
      "/c.js": /* js */ `
        var module = { keep: 123 }
        exports.foo = module
      `,
    },
    dce: true,
    entryPoints: ["/a.js", "/b.js", "/c.js"],
  });
  itBundled("dce/DCETemplateLiteral", {
    files: {
      "/entry.js":
        "var remove;\n" +
        "var alsoKeep;\n" +
        "let a = `${keep}`\n" +
        "let remove2 = `${123}`\n" +
        "let c = `${keep ? 1 : 2n}`\n" +
        "let remove3 = `${remove ? 1 : 2n}`\n" +
        "let e = `${alsoKeep}`\n",
    },
    dce: true,
  });
  for (const [name, { remove, keep }] of Object.entries({
    SymbolInstances: {
      remove: ["{ *[Symbol.iterator]() {} }", "{ *[Symbol['iterator']]() {} }", "class { [Symbol['iterator']] }"],
      keep: [
        "{ [Symbol.iterator]: 0, [x]: 0 }",
        "{ [Symbol.wtf]: 0 }",
        "class { [Symbol['wtf']] }",
        "{ [x.iterator]: 0 }",
      ],
    },
    SymbolCtorCall: {
      remove: ["Symbol()", "Symbol(undefined)", "Symbol(123n)", "Symbol('abc')", "Symbol(typeof x)"],
      keep: ["Symbol({})", "Symbol(/./)", "Symbol(x)", "new Symbol('abc')", "Symbol(...[])", "Symbol(x() ? 'a' : 'b')"],
    },
    KnownCalls: {
      remove: ["Object.create(null)", "Object.create({ a: 1 })", "RegExp.escape('a')"],
      keep: ["Object.create(0)", "Object.create({ a: x })", "Object.create(null, null)", "RegExp.escape(0)"],
    },
    KnownGlobals: {
      remove: ["[Array.fromAsync, JSON.isRawJSON, JSON.rawJSON, Map.groupBy, Math.sumPrecise, RegExp.escape]"],
      keep: ["SharedArrayBuffer", "class extends Iterator {}"],
    },
    NegatedBigints: { remove: ["-1n", "[-1n]"], keep: ["+1n", "-x"] },
    ArraySpread: { remove: ["[...[1, ...[2]]]"], keep: ["[...[x]]", "[...{}]"] },
    IIFE: {
      remove: [
        "(() => {})()",
        "((a, b = 1) => a)(0)",
        "((a, b = a, c = () => c) => {})()",
        "(function () { class A {} return A })()",
      ],
      keep: [
        "(() => { x() })()",
        "(() => {})(x)",
        "((a = x()) => {})()",
        "((a = a) => {})()",
        "((a = typeof a) => {})()",
        "(function (a = [b], b) {})()",
        "(([a]) => {})()",
        "(() => { throw 0 })()",
        "(async () => ({ get then() { x() } }))()",
      ],
    },
  })) {
    itBundled(`dce/DCEOf${name}`, {
      files: {
        "/entry.js": [
          ...remove.map((value, i) => `var remove${i} = ${value};`),
          ...keep.map((value, i) => `var keep${i} = ${value};`),
        ].join("\n"),
      },
      dce: true,
    });
  }
  for (const minifySyntax of [false, true]) {
    itBundled(`dce/LastIIFEIsTheResultOfAScript${minifySyntax ? "Minified" : ""}`, {
      files: {
        "/arrow.js": `(() => "REMOVE")(); (() => { const links = page.links(); return { links, title: page.title } })()`,
        "/pure.js": `(function () { return typeof page !== "undefined" })()`,
        "/followed.ts": `(() => { return typeof run })();; function run() {} type A = 1; export {}; /*! legal */`,
      },
      entryPoints: ["/arrow.js", "/pure.js", "/followed.ts"],
      outdir: "/out",
      minifySyntax,
      minifyRestructure: minifySyntax,
      dce: true,
      runtimeFiles: {
        "/test.js": /* js */ `
          globalThis.page = { links: () => 1, title: 2 }
          for (const name of ["arrow", "pure", "followed"])
            console.log(JSON.stringify((0, eval)(await Bun.file(import.meta.dir + "/out/" + name + ".js").text())))
        `,
      },
      run: { file: "/test.js", stdout: '{"links":1,"title":2}\ntrue\n"function"' },
    });
    const scripts = [
      `{ IIFE }`,
      `page(), IIFE`,
      `page && IIFE`,
      `page ? IIFE : 0`,
      `page(); if (page) IIFE`,
      `switch (page) { default: IIFE }`,
      `label: { IIFE } var unused = (() => "REMOVE")()`,
      `function id(a) { return a } if (page) id(typeof page)`,
      `/* @__NO_SIDE_EFFECTS__ */ function f() { return typeof page } page(), f()`,
      `function empty() {} String(page); empty()`,
      `String(page); (() => {})()`,
    ].map((code, i) => [`/${i}.js`, code.replace("IIFE", "(() => { return typeof page })()")]);
    itBundled(`dce/NestedIIFEIsTheResultOfAScript${minifySyntax ? "Minified" : ""}`, {
      files: Object.fromEntries(scripts),
      entryPoints: scripts.map(([name]) => name),
      outdir: "/out",
      minifySyntax,
      minifyRestructure: minifySyntax,
      dce: true,
      runtimeFiles: {
        "/test.js": /* js */ `
          globalThis.page = () => {}
          for (let i = 0; i < ${scripts.length}; i++)
            console.log((0, eval)(await Bun.file(import.meta.dir + "/out/" + i + ".js").text()))
        `,
      },
      run: {
        file: "/test.js",
        stdout: scripts.map(([, code]) => (code.includes("typeof") ? "function" : "undefined")).join("\n"),
      },
    });
  }
  itBundled("dce/DCEOfDestructuring", {
    files: {
      "/entry.js": /* js */ `
        // Identifier bindings
        var remove1
        var remove2 = null
        var KEEP1 = x

        // Array patterns over an array literal use the built-in array iterator
        // and are side-effect free
        var [remove3] = []
        var [remove4 = 0] = [null]
        var [remove5, , remove6] = [null, undefined, 0]
        var [...remove7] = []
        var [KEEP2] = x
        var [KEEP3 = x] = [null]
        var [[KEEP4]] = [[]]
        var [{ KEEP5 }] = [{}]
        var [KEEP6] = {}

        // Object patterns over an object literal are side-effect free when
        // every key names a data property of the literal
        var { remove8 } = { remove8: 1 }
        var { remove9 = 0 } = { remove9: 1 }
        var { remove10: remove11 } = { remove10: 1 }
        var { remove12 } = { remove12() {} }
        var { remove13, remove14 } = { remove13: 1, remove14: 2, other: 3 }
        var { remove15 } = { get remove15() { return 1 }, remove15: 1 }
        var { remove16: { remove17 } } = { remove16: { remove17: 1 } }
        var { remove18: [remove19] } = { remove18: [1] }

        // Anything else in an object pattern can invoke a getter
        var { KEEP7 } = {}
        var { KEEP8 = 0 } = {}
        var { KEEP9 } = x
        var { KEEP10: { KEEP11 } } = {}
        var { ...KEEP12 } = {}
        var { KEEP13 } = { get KEEP13() { return 1 } }
        var { KEEP14 } = { KEEP14: 1, get KEEP14() { return 1 } }
        var { KEEP15 } = { __proto__: null }
        var { KEEP16 } = { other: 1 }
        var { ["KEEP17"]: KEEP18 } = { KEEP17: 1 }
        var { ...KEEP19 } = { KEEP20: 1 }
        var { KEEP21: { KEEP22 } } = { KEEP21: undefined }
        var { KEEP23: [KEEP24] } = { KEEP23: null }
        var { "0": KEEP25 } = { "0": 1, get 0() { return 2 } }
      `,
    },
    dce: true,
  });
  itBundled("dce/DCEOfDestructuringSideEffects", {
    files: {
      "/entry.js": /* js */ `
        const obj = { get x() { console.log("EFFECT1"); return 1 } }
        const { x } = obj
        const { y } = { get y() { console.log("EFFECT2"); return 2 } }
        const iter = { [Symbol.iterator]() { console.log("EFFECT3"); return [][Symbol.iterator]() } }
        const [a] = iter
        const [[b]] = [iter]
        const [{ x: c }] = [obj]
        export function used() {}
      `,
    },
    run: {
      stdout: "EFFECT1\nEFFECT2\nEFFECT3\nEFFECT3\nEFFECT1",
    },
  });
  itBundled("dce/DCEOfDestructuringOfImportNamespace", {
    files: {
      "/entry.js": /* js */ `
        import * as ns from './lib.js'
        import * as cjs from './cjs.js'
        import { sub } from './reexport.js'
        import * as ns2 from './lib3.js'

        // An unused destructuring of a module namespace reads like a member
        // access and is side-effect free
        const { removeMe1 } = ns
        const { shorthand: removeMe2, other: removeMe3 } = ns
        var { x: removeMe4 } = cjs
        let { inner: removeMe5 } = sub

        // Anything that can run user code must stay
        const { [KEEP0]: KEEP1 } = ns2
        const { ...KEEP2 } = ns2
        const { nested: { KEEP3 } } = ns2
        const { withDefault: KEEP4 = keep4() } = ns2
        const plain = keep5()
        const { KEEP6 } = plain
      `,
      "/lib.js": /* js */ `
        export const removeMe1 = 1
        export const shorthand = 2, other = 3
      `,
      "/cjs.js": /* js */ `
        exports.x = 1
      `,
      "/reexport.js": /* js */ `
        export * as sub from './lib2.js'
      `,
      "/lib2.js": /* js */ `
        export const inner = 7
      `,
      "/lib3.js": /* js */ `
        export const nested = { a: 6 }, withDefault = 5
      `,
    },
    dce: true,
  });
  itBundled("dce/DestructuringOfImportNamespaceRuntime", {
    files: {
      "/entry.js": /* js */ `
        import * as ns from './lib.js'
        const { one, two: renamed } = ns
        const { unused } = ns
        console.log(one(), renamed)
      `,
      "/lib.js": /* js */ `
        export function one() { return 1 }
        export const two = 2
        export const unused = 3
      `,
    },
    run: {
      stdout: "1 2",
    },
  });
  itBundled("dce/DCEOfDestructuringOfUnwrappedRequire", {
    files: {
      "/entry.js": /* js */ `
        export {}
        const { x: removeMe1 } = require('react')
        KEEP1()
      `,
      "/node_modules/react/index.js": /* js */ `
        exports.x = 1
      `,
      "/node_modules/react/package.json": `{ "name": "react", "version": "19.0.0" }`,
    },
    dce: true,
  });
  // A direct eval() pins every symbol-declaring part: the eval'd code can
  // reference the destructured binding by name.
  itBundled("dce/DestructuringOfImportNamespaceDirectEval", {
    files: {
      "/entry.js": /* js */ `
        import * as ns from './lib.js'
        const { helper } = ns
        eval('helper()')
      `,
      "/lib.js": /* js */ `
        export function helper() { console.log("HELPER RAN") }
      `,
    },
    run: {
      stdout: "HELPER RAN",
    },
  });
  // A `for (var ns of ...)` head re-initializes the lifted namespace local
  // without an assignment the parser records, so a hoisted symbol is never
  // treated as a namespace and the destructuring stays.
  itBundled("dce/DestructuringOfForOfReboundUnwrappedRequire", {
    files: {
      "/entry.js": /* js */ `
        export {}
        var ns = require('react')
        for (var ns of [{ get x() { console.log("EFFECT") } }]) {}
        const { x } = ns
        console.log("entry")
      `,
      "/node_modules/react/index.js": /* js */ `
        exports.x = 1
      `,
      "/node_modules/react/package.json": `{ "name": "react", "version": "19.0.0" }`,
    },
    run: {
      stdout: "EFFECT\nentry",
    },
  });
  // A lifted require() namespace is an ordinary local. When user code
  // rebinds it, the value can hold getters, so the destructuring must stay.
  itBundled("dce/DestructuringOfReboundUnwrappedRequire", {
    files: {
      "/entry.js": /* js */ `
        export {}
        var ns = require('react')
        ns = { get x() { console.log("EFFECT"); return 2 } }
        const { x } = ns
        console.log("entry")
      `,
      "/node_modules/react/index.js": /* js */ `
        exports.x = 1
      `,
      "/node_modules/react/package.json": `{ "name": "react", "version": "19.0.0" }`,
    },
    run: {
      stdout: "EFFECT\nentry",
    },
  });
  itBundled("dce/TreeShakingLoweredClassStaticField", {
    files: {
      "/entry.js": /* js */ `
        class REMOVE_ME {
          static x = 'x'
          static y = 'y'
          static z = 'z'
        }
        function REMOVE_ME_TOO() {
          new REMOVE_ME()
        }
        class KeepMe1 {
          static x = 'x'
          static y = sideEffects()
          static z = 'z'
        }
        class KeepMe2 {
          static x = 'x'
          static y = 'y'
          static z = 'z'
        }
        new KeepMe2()
      `,
    },
    dce: true,
    dceKeepMarkerCount: 9,
    unsupportedJSFeatures: ["class-field"],
  });
  itBundled("dce/TreeShakingLoweredClassStaticFieldMinified", {
    files: {
      "/entry.js": /* js */ `
        class REMOVE_ME {
          static x = 'x'
          static y = 'y'
          static z = 'z'
        }
        function REMOVE_ME_TOO() {
          new REMOVE_ME()
        }
        class KeepMe1 {
          static x = 'x'
          static y = sideEffects()
          static z = 'z'
        }
        class KeepMe2 {
          static x = 'x'
          static y = 'y'
          static z = 'z'
        }
        new KeepMe2()
      `,
    },
    dce: true,
    dceKeepMarkerCount: 9,
    unsupportedJSFeatures: ["class-field"],
    minifySyntax: true,
  });
  itBundled("dce/TreeShakingLoweredClassStaticFieldAssignment", {
    files: {
      "/entry.ts": /* ts */ `
        class KeepMe1 {
          static x = 'x'
          static y = 'y'
          static z = 'z'
        }
        class KeepMe2 {
          static x = 'x'
          static y = sideEffects_keep()
          static z = 'z'
        }
        class KeepMe3 {
          static x = 'x'
          static y = 'y'
          static z = 'z'
        }
        new KeepMe3()
      `,
    },
    unsupportedJSFeatures: ["class-field"],
    dce: true,
    dceKeepMarkerCount: 14,
  });
  itBundled("dce/InlineIdentityFunctionCalls", {
    files: {
      "/identity.js": /* js */ `
        function DROP(x) { return x }
        console.log(DROP(1))
        DROP(foo())
        DROP(1)
        resultOfScript()
      `,
      "/identity-last.js": /* js */ `
        function DROP(x) { return [x] }
        function DROP(x) { return x }
        console.log(DROP(1))
        DROP(foo())
        DROP(1)
        resultOfScript()
      `,
      "/identity-cross-module.js": /* js */ `
        import { DROP } from './identity-cross-module-def'
        console.log(DROP(1))
        DROP(foo())
        DROP(1)
        resultOfScript()
      `,
      "/identity-cross-module-def.js": `export function DROP(x) { return x }`,
      "/identity-no-args.js": /* js */ `
        function keep(x) { return x }
        console.log(keep())
        keep()
      `,
      "/identity-two-args.js": /* js */ `
        function keep(x) { return x }
        console.log(keep(1, 2))
        keep(1, 2)
      `,
      "/identity-first.js": /* js */ `
        function keep(x) { return x }
        function keep(x) { return [x] }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/identity-generator.js": /* js */ `
        function* keep(x) { return x }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/identity-async.js": /* js */ `
        async function keep(x) { return x }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/reassign.js": /* js */ `
        function keep(x) { return x }
        keep = reassigned
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/reassign-inc.js": /* js */ `
        function keep(x) { return x }
        keep++
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/reassign-div.js": /* js */ `
        function keep(x) { return x }
        keep /= reassigned
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/reassign-array.js": /* js */ `
        function keep(x) { return x }
        [keep] = reassigned
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/reassign-object.js": /* js */ `
        function keep(x) { return x }
        ({keep} = reassigned)
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/not-identity-two-args.js": /* js */ `
        function keep(x, y) { return x }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/not-identity-default.js": /* js */ `
        function keep(x = foo()) { return x }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/not-identity-array.js": /* js */ `
        function keep([x]) { return x }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/not-identity-object.js": /* js */ `
        function keep({x}) { return x }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/not-identity-rest.js": /* js */ `
        function keep(...x) { return x }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/not-identity-return.js": /* js */ `
        function keep(x) { return [x] }
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
    },
    entryPoints: [
      "/identity.js",
      "/identity-last.js",
      "/identity-first.js",
      "/identity-generator.js",
      "/identity-async.js",
      "/identity-cross-module.js",
      "/identity-no-args.js",
      "/identity-two-args.js",
      "/reassign.js",
      "/reassign-inc.js",
      "/reassign-div.js",
      "/reassign-array.js",
      "/reassign-object.js",
      "/not-identity-two-args.js",
      "/not-identity-default.js",
      "/not-identity-array.js",
      "/not-identity-object.js",
      "/not-identity-rest.js",
      "/not-identity-return.js",
    ],
    dce: true,
    minifyRestructure: true,
    dceKeepMarkerCount: {
      "/out/identity-first.js": 4,
    },
  });
  for (const [name, declaration, reactCompiler] of [
    ["Require", `const { devLog } = require("./log.js");`, false],
    ["DynamicImport", `const { devLog } = await import("./log.js");`, false],
    ["ReactCompilerImport", `import { devLog } from "./log.js";`, true],
    ["ReactCompilerLocal", `function devLog() {}`, true],
  ] as const) {
    itBundled(`dce/InlineEmptyFunctionCallOf${name}`, {
      files: {
        "/entry.jsx": `${declaration} devLog("REMOVE"); console.log("done");`,
        "/log.js": `export function devLog() {}`,
      },
      reactCompiler,
      minifyRestructure: true,
      dce: true,
      run: { stdout: "done" },
    });
  }
  itBundled("dce/InlineEmptyFunctionCallWithDeepArgument", {
    files: {
      "/entry.js": /* js */ `
        function REMOVE() {}
        let n = 0;
        const deep = REMOVE(n++, ${Array(150).fill("n++").join(" + ")}, n *= 2);
        const spread = REMOVE(${Array(150).fill("n++").join(" + ")}, ...(function* () { n *= 2 })());
        console.log(deep, spread, n);
      `,
    },
    minifyRestructure: true,
    dce: true,
    run: { stdout: "undefined undefined 904" },
  });
  itBundled("dce/InlineEmptyFunctionCalls", {
    files: {
      "/empty.js": /* js */ `
        function DROP() {}
        console.log(DROP(foo(), bar()))
        console.log(DROP(foo(), 1))
        console.log(DROP(1, foo()))
        console.log(DROP(1))
        console.log(DROP())
        DROP(foo(), bar())
        DROP(foo(), 1)
        DROP(1, foo())
        DROP(1)
        DROP()
        resultOfScript()
      `,
      "/empty-comma.js": /* js */ `
        function DROP() {}
        console.log((DROP(), DROP(), foo()))
        console.log((DROP(), foo(), DROP()))
        console.log((foo(), DROP(), DROP()))
        for (DROP(); DROP(); DROP()) DROP();
        DROP(), DROP(), foo();
        DROP(), foo(), DROP();
        foo(), DROP(), DROP();
        resultOfScript()
      `,
      "/empty-if-else.js": /* js */ `
        function DROP() {}
        if (foo) { let bar = baz(); bar(); bar() } else DROP();
        resultOfScript()
      `,
      "/empty-last.js": /* js */ `
        function DROP() { return x }
        function DROP() { return }
        console.log(DROP())
        DROP()
        resultOfScript()
      `,
      "/empty-cross-module.js": /* js */ `
        import { DROP } from './empty-cross-module-def'
        console.log(DROP())
        DROP()
        resultOfScript()
      `,
      "/empty-cross-module-def.js": `export function DROP() {}`,
      "/empty-first.js": /* js */ `
        function keep() { return }
        function keep() { return x }
        console.log(keep())
        keep(foo())
        keep(1)
      `,
      "/empty-generator.js": /* js */ `
        function* keep() {}
        console.log(keep())
        keep(foo())
        keep(1)
      `,
      "/empty-async.js": /* js */ `
        async function keep() {}
        console.log(keep())
        keep(foo())
        keep(1)
      `,
      "/reassign.js": /* js */ `
        function keep() {}
        keep = reassigned
        console.log(keep())
        keep(foo())
        keep(1)
      `,
      "/reassign-inc.js": /* js */ `
        function keep() {}
        keep++
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/reassign-div.js": /* js */ `
        function keep() {}
        keep /= reassigned
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/reassign-array.js": /* js */ `
        function keep() {}
        [keep] = reassigned
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
      "/reassign-object.js": /* js */ `
        function keep() {}
        ({keep} = reassigned)
        console.log(keep(1))
        keep(foo())
        keep(1)
      `,
    },
    entryPoints: [
      "/empty.js",
      "/empty-comma.js",
      "/empty-if-else.js",
      "/empty-last.js",
      "/empty-cross-module.js",
      "/empty-first.js",
      "/empty-generator.js",
      "/empty-async.js",
      "/reassign.js",
      "/reassign-inc.js",
      "/reassign-div.js",
      "/reassign-array.js",
      "/reassign-object.js",
    ],
    minifyRestructure: true,
    dce: true,
    dceKeepMarkerCount: {
      "/out/empty-first.js": 4,
    },
  });
  itBundled("dce/InlineFunctionCallBehaviorChanges", {
    files: {
      // At the time of writing, using a template string here triggered a bug in bun's transpiler
      // making it impossible to run the test.
      "/entry.js":
        "function empty_REMOVE() { }\n" +
        "function id_REMOVE(x) { return x }\n" +
        "\n" +
        "export let shouldBeWrapped = [\n" +
        "  id_REMOVE(foo.bar)(),\n" +
        "  id_REMOVE(foo[bar])(),\n" +
        "  id_REMOVE(foo?.bar)(),\n" +
        "  id_REMOVE(foo?.[bar])(),\n" +
        "\n" +
        "  (empty_REMOVE(), foo.bar)(),\n" +
        "  (empty_REMOVE(), foo[bar])(),\n" +
        "  (empty_REMOVE(), foo?.bar)(),\n" +
        "  (empty_REMOVE(), foo?.[bar])(),\n" +
        "\n" +
        "  id_REMOVE(eval)(),\n" +
        "  id_REMOVE(eval)?.(),\n" +
        "  (empty_REMOVE(), eval)(),\n" +
        "  (empty_REMOVE(), eval)?.(),\n" +
        "\n" +
        "  id_REMOVE(foo.bar)``,\n" +
        "  id_REMOVE(foo[bar])``,\n" +
        "  id_REMOVE(foo?.bar)``,\n" +
        "  id_REMOVE(foo?.[bar])``,\n" +
        "\n" +
        "  (empty_REMOVE(), foo.bar)``,\n" +
        "  (empty_REMOVE(), foo[bar])``,\n" +
        "  (empty_REMOVE(), foo?.bar)``,\n" +
        "  (empty_REMOVE(), foo?.[bar])``,\n" +
        "\n" +
        "  delete id_REMOVE(foo),\n" +
        "  delete id_REMOVE(foo.bar),\n" +
        "  delete id_REMOVE(foo[bar]),\n" +
        "  delete id_REMOVE(foo?.bar),\n" +
        "  delete id_REMOVE(foo?.[bar]),\n" +
        "\n" +
        "  delete (empty_REMOVE(), foo),\n" +
        "  delete (empty_REMOVE(), foo.bar),\n" +
        "  delete (empty_REMOVE(), foo[bar]),\n" +
        "  delete (empty_REMOVE(), foo?.bar),\n" +
        "  delete (empty_REMOVE(), foo?.[bar]),\n" +
        "\n" +
        "  delete empty_REMOVE(),\n" +
        "]\n" +
        "\n" +
        "export let shouldNotBeWrapped = [\n" +
        "  id_REMOVE(foo)(),\n" +
        "  (empty_REMOVE(), foo)(),\n" +
        "\n" +
        "  id_REMOVE(foo)``,\n" +
        "  (empty_REMOVE(), foo)``,\n" +
        "]\n" +
        "\n" +
        "export let shouldNotBeDoubleWrapped = [\n" +
        "  delete (empty_REMOVE(), foo(), foo()),\n" +
        "  delete id_REMOVE((foo(), bar())),\n" +
        "]",
    },
    minifyRestructure: true,
    dce: true,
  });
  for (const minifySyntax of [false, true]) {
    itBundled(`dce/FeatureTestInTry${minifySyntax ? "Minified" : ""}`, {
      files: {
        "/entry.js": /* js */ `
          function noop() {}
          RegExp.escape = undefined
          try { RegExp.escape("") } catch { console.log("call") }
          try { (function () { return document })() } catch { console.log("iife") }
          try { noop(document) } catch { console.log("argument") }
          try { document } catch { console.log("read") }
        `,
      },
      minifySyntax,
      minifyRestructure: minifySyntax,
      target: "bun",
      run: { stdout: "call\niife\nargument\nread" },
    });
  }
  itBundled("dce/InlineFunctionCallKeepsDeadZone", {
    files: {
      "/entry.js": /* js */ `
        function empty_REMOVE() {}
        function id_REMOVE(x) { return x }
        {
          for (const read of [() => { empty_REMOVE(a) }, () => { id_REMOVE(b) }, () => { empty_REMOVE([C]) }])
            try { read() } catch (e) { console.log(e.name) }
          let a = []
          const b = []
          class C {}
        }
      `,
    },
    target: "bun",
    minifyRestructure: true,
    dce: true,
    run: { stdout: "ReferenceError\nReferenceError\nReferenceError" },
  });
  itBundled("dce/InlineFunctionCallKeepsSemantics", {
    files: {
      "/entry.js": /* js */ `
        import { id_REMOVE as id, empty_REMOVE as empty, live, setLive } from "./lib.js"
        import { evaluated } from "./eval.js"
        const o = { x: 1, isThis() { return this === o } }, none = o.none
        const attempt = fn => { try { return fn() } catch (e) { return e.name } }
        console.log(id(o.isThis)(), (empty(), o.isThis)\`\`, delete id(o.x), empty([delete id(o.x)]), o.x)
        console.log(attempt(() => typeof id(missing)), attempt(() => id(none?.x).y), id(eval)("typeof attempt"))
        console.log(id(none || null) ?? 1, id(-o.x) ** 2, (() => id({ o }))().o.x, new (id(attempt(() => Set)))().size)
        for (const _ of [0]) empty()

        function withDefault(a = console.log("default")) {}
        function redeclared() {
          function f() {}
          var f = () => console.log("var")
          f()
        }
        setLive(() => console.log("live"))
        withDefault(), redeclared(), evaluated(), live()
      `,
      "/eval.js": /* js */ `
        export function evaluated() {
          function f() {}
          eval("f = () => console.log('eval')")
          f()
        }
      `,
      "/lib.js": /* js */ `
        export function id_REMOVE(x) { return x }
        export function empty_REMOVE() {}
        export function live() {}
        export function setLive(fn) { live = fn }
      `,
    },
    minifyRestructure: true,
    dce: true,
    run: {
      stdout: "false false true undefined 1\nReferenceError TypeError undefined\n1 1 1 0\ndefault\nvar\neval\nlive",
    },
  });
  for (const [kind, lib, read] of [
    ["Const", `export const a = 3, b = 6, s = "foo", t = "bar"`, "lib."],
    ["Enum", `export enum E { a = 3, b = 6, s = "foo", t = "bar" }`, "lib.E."],
  ]) {
    const cases = {
      "[+#b, -#b, ~#b, !#b]": "[6,-6,-7,!1]",
      "[#a + #b, #a - #b, #a * #b, #b << 1, #a | #b]": "[9,-3,18,12,7]",
      "[#a < #b, #a == #b, #s !== #t]": "[!0,!1,!0]",
      "[#a && x, #a || x, #a ?? x, #s == 'bar' ? x : y]": "[x,3,3,y]",
      "[#s + #t, `${#a}${#s}`, `${x}${#s}`]": '["foobar","3foo",`${x}foo`]',
      "{ [#a]: x[#s], [#s]: x?.[#t] }": "{3:x.foo,foo:x?.bar}",
    };
    itBundled(`dce/CrossModuleConstantFolding${kind}Operators`, {
      files: {
        "/entry.ts": [`import * as lib from "./lib"`, ...Object.keys(cases).map(it => `f(${it})`), "if (!#a) g()"]
          .join("\n")
          .replaceAll("#", read),
        "/lib.ts": lib,
      },
      minifyRestructure: true,
      minifyWhitespace: true,
      onAfterBundle: api =>
        api.expectFile("/out.js").toBe(
          Object.values(cases)
            .map(it => `f(${it});`)
            .join("") + "\n",
        ),
    });
  }
  itBundled("dce/CrossModuleInliningKeepsAUsedFileWithSideEffectsFalse", {
    files: {
      "/entry.js": /* js */ `
        import { init } from "pkg/empty.js"
        import define from "pkg/identity.js"
        import { loaded } from "pkg/const.js"
        import { one_REMOVE, id_REMOVE } from "pkg/pure.js"
        init()
        console.log(define(loaded), id_REMOVE(one_REMOVE))
      `,
      "/node_modules/pkg/package.json": `{ "sideEffects": ["./polyfill.js"] }`,
      "/node_modules/pkg/empty.js": `console.log("empty"); export function init() {}`,
      "/node_modules/pkg/identity.js": `import "./polyfill.js"; export default function (x) { return x }`,
      "/node_modules/pkg/polyfill.js": `console.log("polyfill")`,
      "/node_modules/pkg/const.js": `export const loaded = true; console.log("const")`,
      "/node_modules/pkg/pure.js": `export const one_REMOVE = 1; export function id_REMOVE(x) { return x }`,
    },
    minifyRestructure: true,
    dce: true,
    run: { stdout: "empty\npolyfill\nconst\ntrue 1" },
  });
  for (const [name, entry, splitting] of [
    ["Import", `import "./app.js"`, false],
    ["Require", `require("./app.js")`, false],
    ["Splitting", `await import("./app.js")`, true],
  ] as const) {
    itBundled(`dce/CrossModuleInliningKeepsTheFilesOnTheWay${name}`, {
      files: {
        "/entry.js": entry,
        "/app.js": /* js */ `
          import { id_REMOVE } from "pkg/barrel.js"
          import { one_REMOVE } from "pkg/star.js"
          import * as ns from "pkg/imports.js"
          ns.empty_REMOVE()
          console.log(id_REMOVE(one_REMOVE))
        `,
        "/node_modules/pkg/package.json": `{ "sideEffects": ["./setup*.js"] }`,
        "/node_modules/pkg/barrel.js": `import "./setup1.js"; export { id_REMOVE } from "./id.js"`,
        "/node_modules/pkg/id.js": `export function id_REMOVE(x) { return x }`,
        "/node_modules/pkg/star.js": `export * from "./setup2.js"`,
        "/node_modules/pkg/imports.js": `import { x } from "./setup3.js"; export function empty_REMOVE() {}`,
        "/node_modules/pkg/setup1.js": `console.log("setup1")`,
        "/node_modules/pkg/setup2.js": `export const one_REMOVE = 1; console.log("setup2")`,
        "/node_modules/pkg/setup3.js": `export let x; console.log("setup3")`,
      },
      minifyRestructure: true,
      splitting,
      outdir: "/out",
      dce: !splitting,
      run: { file: "/out/entry.js", stdout: "setup1\nsetup2\nsetup3\n1" },
    });
  }
  itMinified("dce/CrossModuleInliningLoadsTheSharedChunk", {
    files: {
      "/a.js": `import { init } from "pkg"; init()`,
      "/b.js": `import { init } from "pkg"; init()`,
      "/node_modules/pkg/package.json": `{ "sideEffects": false }`,
      "/node_modules/pkg/index.js": `console.log("pkg"); export function init() {}`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    run: { file: "/out/a.js", stdout: "pkg" },
  });
  itBundled("dce/CrossModuleInliningWithSplitting", {
    files: {
      "/a.js": /* js */ `
        import { one, long, id } from "./barrel.js"
        const ns = await import("./b.js"), { one: loaded } = await import("./lib.js")
        console.log(JSON.stringify([{ one }, one.toFixed(1), long, [one].map(id), ns, loaded]))
      `,
      "/b.js": `import { one, id } from "./lib.js"; export { one }; export default id(one) + one`,
      "/barrel.js": `export * from "./lib.js"`,
      "/lib.js": `export const one = 1, long = "long"; export function id(x) { return x }`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    minifyRestructure: true,
    onAfterBundle: api => api.expectFile("/out/b.js").toContain("= 2;"),
    run: { file: "/out/a.js", stdout: `[{"one":1},"1.0","long",[1],{"default":2,"one":1},1]` },
  });
  itMinified("dce/CrossModuleInliningKeepsHashConstructorComputed", {
    files: {
      "/entry.js": /* js */ `
        import { HASH } from "./lib"
        console.log(...Object.keys(new class { [HASH + "constructor"] }))
      `,
      "/lib.js": `export const HASH = "#"`,
    },
    run: { stdout: "#constructor" },
  });
  itMinified("dce/CrossModuleInliningDoesNotNameAFunction", {
    files: {
      "/entry.js": /* js */ `
        import { ON, identity } from "./lib"
        const all = { a: identity(class {}), b: ON ? () => {} : null, c: ON && function () {} }
        console.log(JSON.stringify(Object.values(all).map(it => it.name)))
      `,
      "/lib.js": `export const ON = true; export function identity(a) { return a }`,
    },
    run: { stdout: `["","",""]` },
  });
  itMinified("dce/CrossModuleInliningKeepsWhatDirectEvalReads", {
    files: {
      "/entry.js": /* js */ `
        import { ONE, identity } from "./lib"
        console.log(identity(ONE), eval("identity(ONE)"))
      `,
      "/lib.js": `export const ONE = 1; export function identity(a) { return a }`,
    },
    run: { stdout: "1 1" },
  });
  itBundled("dce/InlineFunctionCallForInitDecl", {
    files: {
      "/entry.js": /* js */ `
        function empty_REMOVE() {}
        function id_REMOVE(x) { return x }
  
        for (var y = empty_REMOVE(); false; ) ;
        for (var z = id_REMOVE(123); false; ) ;
      `,
    },
    minifyRestructure: true,
    dce: true,
  });
  // The harness takes one entry point with `bundling: false`.
  function itTranspiledEach(
    id: string,
    opts: { files: Record<string, string>; keepMarkerCounts: Record<string, number> },
  ) {
    for (const [file, code] of Object.entries(opts.files)) {
      itBundled(id + file.replace("/", "-"), {
        files: { [file]: code },
        // Without bundling, constants are only inlined for Bun
        target: "bun",
        bundling: false,
        minifySyntax: true,
        dce: true,
        dceKeepMarkerCount: opts.keepMarkerCounts[file],
      });
    }
  }
  itTranspiledEach("dce/ConstValueInliningNoBundle", {
    files: {
      "/top-level.js": /* js */ `
        // These should be kept because they are top-level and tree shaking is not enabled
        const n_keep = null
        const u_keep = undefined
        const i_keep = 1234567
        const f_keep = 123.456
        const s_keep = ''
  
        // Values should still be inlined
        console.log(
          // These are doubled to avoid the "inline const/let into next statement if used once" optimization
          n_keep, n_keep,
          u_keep, u_keep,
          i_keep, i_keep,
          f_keep, f_keep,
          s_keep, s_keep,
        )
      `,
      "/nested-block.js": /* js */ `
        {
          const REMOVE_n = null
          const REMOVE_u = undefined
          const REMOVE_i = 1234567
          const REMOVE_f = 123.456
          const REMOVE_s = ''
          console.log(
            // These are doubled to avoid the "inline const/let into next statement if used once" optimization
            REMOVE_n, REMOVE_n,
            REMOVE_u, REMOVE_u,
            REMOVE_i, REMOVE_i,
            REMOVE_f, REMOVE_f,
            REMOVE_s, REMOVE_s,
          )
        }
      `,
      "/nested-function.js": /* js */ `
        function nested() {
          const REMOVE_n = null
          const REMOVE_u = undefined
          const REMOVE_i = 1234567
          const REMOVE_f = 123.456
          const REMOVE_s = ''
          console.log(
            // These are doubled to avoid the "inline const/let into next statement if used once" optimization
            REMOVE_n, REMOVE_n,
            REMOVE_u, REMOVE_u,
            REMOVE_i, REMOVE_i,
            REMOVE_f, REMOVE_f,
            REMOVE_s, REMOVE_s,
          )
        }
        console.log(nested())
      `,
      "/namespace-export.ts": /* ts */ `
        namespace ns {
          const x_REMOVE = 1
          export const y_keep = 2
          console.log(
            x_REMOVE, x_REMOVE,
            y_keep, y_keep,
          )
        }
      `,
      "/comment-before.js": /* js */ `
        {
          //! comment
          const REMOVE = 1
          x = [REMOVE, REMOVE]
        }
      `,
      "/directive-before.js": /* js */ `
        function nested() {
          'directive'
          const REMOVE = 1
          x = [REMOVE, REMOVE]
        }
      `,
      "/semicolon-before.js": /* js */ `
        {
          ;
          const REMOVE = 1
          x = [REMOVE, REMOVE]
        }
      `,
      "/debugger-before.js": /* js */ `
        {
          debugger
          const REMOVE = 1
          x = [REMOVE, REMOVE]
        }
      `,
      "/type-before.ts": /* ts */ `
        {
          declare let x
          const REMOVE = 1
          x = [REMOVE, REMOVE]
        }
      `,
      "/exprs-before.js": /* js */ `
        function nested() {
          const x = [, '', {}, 0n, /./, function() {}, () => {}]
          const y_REMOVE = 1
          function foo() {
            return y_REMOVE
          }
          console.log(foo)
        }
        console.log(nested());
      `,
      "/disabled-tdz.js": /* js */ `
        console.log(foo())
        const x_keep = 1
        function foo() {
          return x_keep
        }
      `,
      "/backwards-reference-top-level.js": /* js */ `
        const x = y
        const y = 1
        console.log(
          x, x,
          y, y,
        )
      `,
      "/backwards-reference-nested-function.js": /* js */ `
        function foo() {
          const x = y
          const y = 1
          console.log(
            x, x,
            y, y,
          )
        }
        console.log(foo())
      `,
    },
    keepMarkerCounts: { "/top-level.js": 5, "/namespace-export.ts": 1, "/disabled-tdz.js": 2 },
  });
  itBundled("dce/ConstValueInliningBundle", {
    files: {
      "/exported-entry.js": /* js */ `
        const x_REMOVE = 1
        export const y_keep = 2
        console.log(
          x_REMOVE,
          y_keep,
        )
      `,
      "/re-exported-entry.js": /* js */ `
        import { x_REMOVE, y_keep } from './re-exported-constants'
        console.log(x_REMOVE, y_keep)
        export { y_keep }
      `,
      "/re-exported-constants.js": /* js */ `
        export const x_REMOVE = 1
        export const y_keep = 2
      `,
      "/re-exported-2-entry.js": `export { y_keep } from './re-exported-2-constants'`,
      "/re-exported-2-constants.js": /* js */ `
        export const x_REMOVE = 1
        export const y_keep = 2
      `,
      "/re-exported-star-entry.js": `export * from './re-exported-star-constants'`,
      "/re-exported-star-constants.js": /* js */ `
        export const x_keep = 1
        export const y_keep = 2
      `,
      "/cross-module-entry.js": /* js */ `
        import { x_REMOVE, y_keep } from './cross-module-constants'
        console.log(x_REMOVE, y_keep)
      `,
      "/cross-module-constants.js": /* js */ `
        export const x_REMOVE = 1
        foo()
        export const y_keep = 1
        export function foo() {
          return [x_REMOVE, y_keep]
        }
      `,
      "/print-shorthand-entry.js": /* js */ `
        import { foo, _bar } from './print-shorthand-constants'
        // The inlined constants must still be present in the output! We don't
        // want the printer to use the shorthand syntax here to refer to the
        // name of the constant itself because the constant declaration is omitted.
        console.log({ foo, _bar })
      `,
      "/print-shorthand-constants.js": /* js */ `
        export const foo = 123
        export const _bar = -321
      `,
      "/circular-import-entry.js": `import './circular-import-constants'`,
      "/circular-import-constants.js": /* js */ `
        export const foo = 123 // Inlining should be prevented by the cycle
        export function bar() {
          return foo
        }
        import './circular-import-cycle'
      `,
      "/circular-import-cycle.js": /* js */ `
        import { bar } from './circular-import-constants'
        console.log(bar()) // This accesses "foo" before it's initialized
      `,
      "/circular-re-export-entry.js": /* js */ `
        import { baz } from './circular-re-export-constants'
        console.log(baz)
      `,
      "/circular-re-export-constants.js": /* js */ `
        export const foo = 123 // Inlining should be prevented by the cycle
        export function bar() {
          return foo
        }
        export { baz } from './circular-re-export-cycle'
      `,
      "/circular-re-export-cycle.js": /* js */ `
        export const baz = 0
        import { bar } from './circular-re-export-constants'
        console.log(bar()) // This accesses "foo" before it's initialized
      `,
      "/circular-re-export-star-entry.js": `import './circular-re-export-star-constants'`,
      "/circular-re-export-star-constants.js": /* js */ `
        export const foo = 123 // Inlining should be prevented by the cycle
        export function bar() {
          return foo
        }
        export * from './circular-re-export-star-cycle'
      `,
      "/circular-re-export-star-cycle.js": /* js */ `
        import { bar } from './circular-re-export-star-constants'
        console.log(bar()) // This accesses "foo" before it's initialized
      `,
      "/non-circular-export-entry.js": /* js */ `
        import { foo, bar } from './non-circular-export-constants'
        console.log(foo, bar())
      `,
      "/non-circular-export-constants.js": /* js */ `
        const foo = 123 // Inlining should be prevented by the cycle
        function bar() {
          return foo
        }
        export { foo, bar }
      `,
    },
    entryPoints: [
      "/exported-entry.js",
      "/re-exported-entry.js",
      "/re-exported-2-entry.js",
      "/re-exported-star-entry.js",
      "/cross-module-entry.js",
      "/print-shorthand-entry.js",
      "/circular-import-entry.js",
      "/circular-re-export-entry.js",
      "/circular-re-export-star-entry.js",
      "/non-circular-export-entry.js",
    ],
    format: "esm",
    minifyRestructure: true,
    dce: true,
    dceKeepMarkerCount: {
      "/out/re-exported-entry.js": 2,
      "/out/re-exported-2-entry.js": 2,
      "/out/re-exported-star-entry.js": 4,
      "/out/cross-module-entry.js": 3,
    },
  });
  itBundled("dce/ConstValueInliningAssign", {
    files: {
      "/const-assign.js": /* js */ `
        const x = 1
        x = 2
      `,
      "/const-update.js": /* js */ `
        const x = 1
        x += 2
      `,
    },
    entryPoints: ["/const-assign.js", "/const-update.js"],
    bundleErrors: {
      "/const-update.js": [`Cannot assign to "x" because it is a constant`],
      "/const-assign.js": [`Cannot assign to "x" because it is a constant`],
    },
  });
  itMinified("dce/ConstValueInliningInFirstCase", {
    files: {
      "/entry.js": /* js */ `
        import { upper } from "./macro.js" with { type: "macro" }
        switch (process.argv.length > 0) {
          case false:
          case true:
            const REMOVE_text = "a", REMOVE_path = "./b.js", shared = 1
            console.log(upper(REMOVE_text), require(REMOVE_path), shared)
          default:
            console.log(shared)
        }
      `,
      "/macro.js": `export const upper = text => text.toUpperCase()`,
      "/b.js": `module.exports = "b"`,
    },
    outfile: "/out/entry.js",
    backend: "cli",
    dce: true,
    run: ["/entry.js", "/out/entry.js"].map(file => ({ file, partialStdout: "A b 1\n1" })),
  });
  itMinified("dce/ConstValueInliningRespectsScoping", {
    files: {
      "/entry.cjs": /* js */ `
        function test(fn) {
          try { console.log(fn()) } catch (e) { console.log(e.name) }
        }
        test(() => { switch (test.length) { case 0: const x = 0; case 1: return x } })
        test(() => { const x = 0; return (function () { eval("var x = 1"); return x })() })
        test(() => { const x = 0; return (function () { eval("var x = 2"); { return (() => x)() } })() })
        test(() => { const x = 0; with ({ x: 3 }) return x })
        module.exports = {}
      `,
    },
    outfile: "/out.cjs",
    format: "cjs",
    run: ["/entry.cjs", "/out.cjs"].map(file => ({ file, stdout: "ReferenceError\n1\n2\n3" })),
  });
  itTranspiledEach("dce/ConstValueInliningDirectEval", {
    files: {
      "/top-level-no-eval.js": /* js */ `
        const keep = 1
        console.log(keep, evil('x')) // inline the 1 here
      `,
      "/top-level-eval.js": /* js */ `
        const keep = 1
        console.log(keep, eval('x')) // inline the 1 but keep the const def
      `,
      "/nested-no-eval.js": /* js */ `
        (() => {
          const remove = 1
          console.log(remove, evil('x')) // inline the 1 here and remove the const def
        })()
      `,
      "/nested-eval.js": /* js */ `
        (() => {
          const keep = 1
          console.log(keep, eval('x')) // inline the 1 but keep the const def
        })()
      `,
      "/ts-namespace-no-eval.ts": /* ts */ `
        namespace y {
          export const keep = 1
          console.log(keep, evil('x')) // inline the 1 here
        }
      `,
      "/ts-namespace-eval.ts": /* ts */ `
        namespace z {
          export const keep = 1
          console.log(keep, eval('x'))
        }
      `,
    },
    keepMarkerCounts: {
      "/top-level-no-eval.js": 1,
      "/top-level-eval.js": 1,
      "/nested-eval.js": 1,
      "/ts-namespace-no-eval.ts": 1,
      "/ts-namespace-eval.ts": 1,
    },
  });
  itBundled("dce/CrossModuleConstantFolding", {
    files: {
      "/enum-constants.ts": /* ts */ `
        export enum remove {
          a = 3,
          b = 6,
        }
      `,
      "/enum-entry.ts": /* ts */ `
        import { remove as x } from './enum-constants'
        console.log([
          +x.b,
          -x.b,
          ~x.b,
          !x.b,
          typeof x.b,
        ], [
          x.a + x.b,
          x.a - x.b,
          x.a * x.b,
          x.a / x.b,
          x.a % x.b,
          x.a ** x.b,
        ], [
          x.a < x.b,
          x.a > x.b,
          x.a <= x.b,
          x.a >= x.b,
          x.a == x.b,
          x.a != x.b,
          x.a === x.b,
          x.a !== x.b,
        ], [
          x.b << 1,
          x.b >> 1,
          x.b >>> 1,
        ], [
          x.a & x.b,
          x.a | x.b,
          x.a ^ x.b,
        ], [
          x.a && x.b,
          x.a || x.b,
          x.a ?? x.b,
        ])
      `,
      "/const-constants.js": /* js */ `
        export const a = 3
        export const b = 6
      `,
      "/const-entry.js": /* js */ `
        import { a, b } from './const-constants'
        console.log([
          +b,
          -b,
          ~b,
          !b,
          typeof b,
        ], [
          a + b,
          a - b,
          a * b,
          a / b,
          a % b,
          a ** b,
        ], [
          a < b,
          a > b,
          a <= b,
          a >= b,
          a == b,
          a != b,
          a === b,
          a !== b,
        ], [
          b << 1,
          b >> 1,
          b >>> 1,
        ], [
          a & b,
          a | b,
          a ^ b,
        ], [
          a && b,
          a || b,
          a ?? b,
        ])
      `,
      "/nested-constants.ts": /* ts */ `
        export const a = 2
        export const b = 4
        export const c = 8
        export enum remove {
          a = 16,
          b = 32,
          c = 64,
        }
      `,
      "/nested-entry.ts": /* ts */ `
        import { a, b, c, remove as x } from './nested-constants'
        console.log({
          'should be 4': ~(~a & ~b) & (b | c),
          'should be 32': ~(~x.a & ~x.b) & (x.b | x.c),
        })
      `,
    },
    entryPoints: ["/enum-entry.ts", "/const-entry.js", "/nested-entry.ts"],
    dce: true,
  });
  itBundled("dce/MultipleDeclarationTreeShaking", {
    files: {
      "/var2.js": /* js */ `
        var x = 1
        console.log(x)
        var x = 2
      `,
      "/var3.js": /* js */ `
        var x = 1
        console.log(x)
        var x = 2
        console.log(x)
        var x = 3
      `,
      "/function2.js": /* js */ `
        function x() { return 1 }
        console.log(x())
        function x() { return 2 }
      `,
      "/function3.js": /* js */ `
        function x() { return 1 }
        console.log(x())
        function x() { return 2 }
        console.log(x())
        function x() { return 3 }
      `,
    },
    entryPoints: ["/var2.js", "/var3.js", "/function2.js", "/function3.js"],
    dce: true,
    treeShaking: true,
    minifySyntax: false,
    run: [
      { file: "/out/var2.js", stdout: "1" },
      { file: "/out/var3.js", stdout: "1\n2" },
      { file: "/out/function2.js", stdout: "2" },
      { file: "/out/function3.js", stdout: "3\n3" },
    ],
  });
  itBundled("dce/MultipleDeclarationTreeShakingMinifySyntax", {
    files: {
      "/var2.js": /* js */ `
        var x = 1
        console.log(x)
        var x = 2
      `,
      "/var3.js": /* js */ `
        var x = 1
        console.log(x)
        var x = 2
        console.log(x)
        var x = 3
      `,
      "/function2.js": /* js */ `
        function x() { return "REMOVE" }
        console.log(x())
        function x() { return 2 }
      `,
      "/function3.js": /* js */ `
        function x() { return "REMOVE" }
        console.log(x())
        function x() { return "REMOVE" }
        console.log(x())
        function x() { return 3 }
      `,
    },
    entryPoints: ["/var2.js", "/var3.js", "/function2.js", "/function3.js"],
    dce: true,
    treeShaking: true,
    minifySyntax: true,
    run: [
      { file: "/out/var2.js", stdout: "1" },
      { file: "/out/var3.js", stdout: "1\n2" },
      { file: "/out/function2.js", stdout: "2" },
      { file: "/out/function3.js", stdout: "3\n3" },
    ],
  });
  itBundled("dce/MultipleDeclarationTreeShakingExport", {
    files: {
      "/entry.js": `import { a, b } from "./lib.js"; console.log(a, b)`,
      "/lib.js": `export var a, b = 1; var a = 2, b`,
    },
    run: { stdout: "2 1" },
  });
  // [declaration of `f` with # for the comment, whether its calls are pure]
  const noSideEffectsDeclarations = [
    ["# function f(x) { log(x) }", true],
    ["//# __NO_SIDE_EFFECTS__\nfunction f(x) { log(x) }", false],
    ["// @__NO_SIDE_EFFECTS__\nasync function f(x) { log(x) }", true],
    ["/**\n * Text.\n * @__NO_SIDE_EFFECTS__\n */ export function f(x) { log(x) }", true],
    ["export # function f(x) { log(x) }", true],
    ["# export default function f(x) { log(x) }", true],
    ["export default # async function f(x) { log(x) }", true],
    ["# const f = x => log(x)", true],
    ["# export const f = function (x) { log(x) }", true],
    ["const g = 0, f = # async x => log(x)", true],
    ["# const g = () => {}, f = x => log(x)", false],
    ["# let f = x => log(x)", false],
    ["var f = # x => log(x)", false],
    ["# log.x; function f(x) { log(x) }", false],
  ] as const;
  for (const ignoreDCEAnnotations of [false, true]) {
    const stdout = (ignore: boolean) =>
      noSideEffectsDeclarations
        .flatMap(([, pure], i) => (pure && !ignore ? [i, "part"] : [i, "call", "var", "part", "tag,"]))
        .join("\n");
    itBundled(`dce/NoSideEffectsCommentUnusedCalls${ignoreDCEAnnotations ? "IgnoreAnnotations" : ""}`, {
      files: {
        "/entry.js": noSideEffectsDeclarations.map((_, i) => `import "./${i}.js"`).join("\n"),
        ...Object.fromEntries(
          noSideEffectsDeclarations.map(([code], i) => [
            `/${i}.js`,
            `const log = x => console.log(String(x));
            ${code.replace(/(?<!\/)#/, "/* #__NO_SIDE_EFFECTS__ */")};
            f("call", log(${i}));
            var unused = f("var");
            f\`tag\${log("part")}\`;`,
          ]),
        ),
      },
      ignoreDCEAnnotations,
      run: [{ stdout: stdout(ignoreDCEAnnotations) }, { file: "/entry.js", stdout: stdout(true) }],
    });
  }
  const replacementsOfF = [
    "f = g",
    "f &&= g",
    "(f) = g",
    "\\u0066 = g",
    "[[f = g]] = [[]]",
    "[...[f]] = [g]",
    "({ f = g } = {})",
    "({ a: { f } } = { a: { f: g } })",
    "for (f of [g]);",
    "for ([f] of [[g]]);",
    "var f = g",
    "{ var f = g }",
    "{ function f(x) { g(x) } }",
    `eval ("f = g")`,
    `@eval("f = g, it => it") class A {}`,
  ].flatMap(code => [`# ${code};`, `${code}; #`]);
  itBundled("dce/NoSideEffectsCommentLeftBehindAsLegalComment", {
    files: {
      "/entry.js": `import "./lib.js"`,
      "/lib.js": /* js */ `
        /*! #__NO_SIDE_EFFECTS__ */
        function install() { console.log("installed") }
        install();

        /* @preserve @__NO_SIDE_EFFECTS__ */
        function start() { console.log("started") }
        start();

        // @__NO_SIDE_EFFECTS__ @license MIT
        function stop() { console.log("stopped") }
        stop();

        /*! #__NO_SIDE_EFFECTS__ */
        // @__NO_SIDE_EFFECTS__
        function define() { console.log("REMOVE") }
        define();
      `,
    },
    dce: true,
    run: { stdout: "installed\nstarted\nstopped" },
  });
  itBundled("dce/NoSideEffectsCommentOnReplacedFunction", {
    files: {
      "/entry.js": replacementsOfF.map((_, i) => `require("./${i}.cjs");`).join("\n"),
      ...Object.fromEntries(
        replacementsOfF.map((code, i) => [
          `/${i}.cjs`,
          `var g = console.log; ${code.replace("#", "/* @__NO_SIDE_EFFECTS__ */ function f() {}")} f(${i});`,
        ]),
      ),
    },
    format: "cjs",
    run: { stdout: replacementsOfF.map((_, i) => i).join("\n") },
  });
  for (const [name, code, define] of [
    ["PostIncrement", "f++", {}],
    ["PostDecrement", "f--", {}],
    ["PreIncrement", "++f", {}],
    ["PreDecrement", "--f", {}],
    ["Define", "X = g", { X: "f" }],
    ["DotDefine", "a.b = g", { "a.b": "f" }],
    ["DefinedEval", `run("f = g")`, { run: "eval" }],
  ] as const) {
    itBundled(`dce/NoSideEffectsCommentOnFunctionReplacedBy${name}`, {
      files: { "/entry.js": `/* @__NO_SIDE_EFFECTS__ */ function f() {} ${code}; f("kept"); last();` },
      define,
      onAfterBundle: api => api.expectFile("/out.js").toContain(`f("kept")`),
    });
  }
  for (const bundling of [true, false]) {
    itBundled(`dce/NoSideEffectsCommentOnReassignedFunction${bundling ? "" : "NoBundle"}`, {
      files: {
        "/entry.js": /* js */ `
          /* @__NO_SIDE_EFFECTS__ */ function f() {}
          /* @__NO_SIDE_EFFECTS__ */ function other() { console.log("REMOVE"); }
          other();
          replace();
          f(1);
          /* @__PURE__ */ f("REMOVE");
          function replace() { [f] = [console.log]; }
          console.log(2);
        `,
      },
      bundling,
      minifySyntax: true,
      minifyRestructure: !bundling,
      run: { stdout: "1\n2" },
    });
  }
  itBundled("dce/NoSideEffectsComment", {
    files: {
      "/entry.ts": /* ts */ `
        /* #__NO_SIDE_EFFECTS__ */ export function* a() {}
        /* #__NO_SIDE_EFFECTS__ */ export const b = async () => {}, c = () => {}
        /* #__NO_SIDE_EFFECTS__ */ declare function d(): void
        /* #__NO_SIDE_EFFECTS__ */ export default function () {}
        d(/* #__NO_SIDE_EFFECTS__ */ function () {})
      `,
    },
    bundling: false,
    onAfterBundle(api) {
      api.expectFile("/out.js").toBe(
        dedent`
        // @__NO_SIDE_EFFECTS__
        export function* a() {}
        export const b = /* @__NO_SIDE_EFFECTS__ */ async () => {}, c = () => {};
        // @__NO_SIDE_EFFECTS__
        export default function () {}
        d(/* @__NO_SIDE_EFFECTS__ */ function() {});
      ` + "\n",
      );
    },
  });
  itMinified("dce/PureCallsWithSpread", {
    files: {
      // this changes to "[...args]"
      "/entry.js": /* js */ `
        /* @__PURE__ */ REMOVE(...args);
        /* @__PURE__ */ new REMOVE(...args);
      `,
    },
    dce: true,
    onAfterBundle(api) {
      const code = api.readFile("/out.js");
      expect([...code.matchAll(/\[\.\.\.args\]/g)]).toHaveLength(2); // spread should be preserved
    },
  });
  itBundled("dce/PureCallsWithSpreadIterateInOrder", {
    files: {
      "/entry.jsx": /* js */ `
        function* items(name) { console.log(name); }
        /* @__PURE__ */ REMOVE(console.log("a"), ...items("b"), 1, ...items("c"));
        /* @__PURE__ */ new REMOVE(...items("d"), /* @__PURE__ */ REMOVE(...items("e")));
        <div>{...items("f")}</div>;
      `,
    },
    jsx: { runtime: "classic" },
    dce: true,
    run: { stdout: "a\nb\nc\nd\ne\nf" },
  });
  itBundled("dce/TopLevelFunctionInliningWithSpread", {
    files: {
      "/entry.js": /* js */ `
        function empty1_remove() {}
        function empty2_remove() {}
        function empty3_remove() {}
  
        function identity1(x) { return x }
        function identity2_remove(x) { return x }
        function identity3(x) { return x }
  
        empty1_remove()
        empty2_remove(args)
        empty3_remove(...args)
  
        identity1()
        identity2_remove(args)
        identity3(...args)
      `,
      "/inner.js": /* js */ `
        export function empty1_remove() {}
        export function empty2_remove() {}
        export function empty3_remove() {}
  
        export function identity1(x) { return x }
        export function identity2_remove(x) { return x }
        export function identity3(x) { return x }
      `,
      "/entry-outer.js": /* js */ `
        import {
          empty1_remove,
          empty2_remove,
          empty3_remove,
  
          identity1,
          identity2_remove,
          identity3,
        } from './inner.js'
  
        empty1_remove()
        empty2_remove(args)
        empty3_remove(...args)
  
        identity1()
        identity2_remove(args)
        identity3(...args)
      `,
    },
    dce: true,
    entryPoints: ["/entry.js", "/entry-outer.js"],
    minifyRestructure: true,

    runtimeFiles: {
      "/test.js": /* js */ `
        globalThis.args = {
          [Symbol.iterator]() {
            console.log('spread')
            return {
              next() {
                return { done: true, value: undefined }
              }
            }
          }
        };

        await import('./out/entry.js');
        console.log('---')
        await import('./out/entry-outer.js');
      `,
    },
    run: {
      file: "/test.js",
      stdout: "spread\nspread\n---\nspread\nspread",
    },
  });
  itBundled("dce/NestedFunctionInliningWithSpread", {
    files: {
      "/entry.js": /* js */ `
        function empty1() {}
        function empty2() {}
        function empty3() {}
  
        function identity1(x) { return x }
        function identity2(x) { return x }
        function identity3(x) { return x }
  
        check(
          empty1(),
          empty2(args),
          empty3(...args),
  
          identity1(),
          identity2(args),
          identity3(...args),
        )
      `,
      "/inner.js": /* js */ `
        export function empty1() {}
        export function empty2() {}
        export function empty3() {}
  
        export function identity1(x) { return x }
        export function identity2(x) { return x }
        export function identity3(x) { return x }
      `,
      "/entry-outer.js": /* js */ `
        import {
          empty1,
          empty2,
          empty3,
  
          identity1,
          identity2,
          identity3,
        } from './inner.js'
  
        check(
          empty1(),
          empty2(args),
          empty3(...args),
  
          identity1(),
          identity2(args),
          identity3(...args),
        )
      `,
    },
    entryPoints: ["/entry.js", "/entry-outer.js"],
  });
  // im confused what this is testing. cross platform slash? there is none?? not even in the go source
  itBundled("dce/PackageJsonSideEffectsFalseCrossPlatformSlash", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg/foo"
        import "demo-pkg/bar"
      `,
      "/Users/user/project/node_modules/demo-pkg/foo.js": `console.log('foo')`,
      "/Users/user/project/node_modules/demo-pkg/bar/index.js": `console.log('bar')`,
      "/Users/user/project/node_modules/demo-pkg/package.json": /* json */ `
        {
          "sideEffects": [
            "**/foo.js",
            "bar/index.js"
          ]
        }
      `,
    },
    run: {
      stdout: "foo\nbar",
    },
  });
  itBundled("dce/PackageJsonSideEffectsArrayBackslash", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import "demo-pkg/a/index.js"
        import "demo-pkg/b/index.js"
        import "demo-pkg/c/index.js"
        import "demo-pkg/d/index.js"
      `,
      "/Users/user/project/node_modules/demo-pkg/a/index.js": `console.log('a')`,
      "/Users/user/project/node_modules/demo-pkg/b/index.js": `console.log('b')`,
      "/Users/user/project/node_modules/demo-pkg/c/index.js": `console.log('c')`,
      "/Users/user/project/node_modules/demo-pkg/d/index.js": `console.log('d')`,
      "/Users/user/project/node_modules/demo-pkg/package.json": JSON.stringify({
        sideEffects: ["a\\index.js", "\\b\\index.js", "/c\\index.js"],
      }),
    },
    run: {
      stdout: "a\nb\nc",
    },
  });
  itBundled("dce/CallWithNoArg", {
    files: {
      "/entry.js": /* js */ `
        /* @__PURE__ */ noSideEffects();
      `,
    },
    run: {
      stdout: "",
    },
  });
  itBundled("dce/ConstructWithNoArg", {
    files: {
      "/entry.js": /* js */ `
        /* @__PURE__ */ new NoSideEffects();
      `,
    },
    run: {
      stdout: "",
    },
  });
  itBundled("dce/IgnoreAnnotations", {
    files: {
      "/entry.js": /* js */ `
        function noSideEffects() { console.log("PASS"); }
        /* @__PURE__ */ noSideEffects(1);
      `,
    },
    ignoreDCEAnnotations: true,
    run: {
      stdout: "PASS",
    },
  });
  itBundled("dce/IgnoreAnnotationsDoesNotApplyToRuntime", {
    files: {
      "/entry.js": /* js */ `
        import("./other.js").then(m => Object.keys(m));
      `,
      "/other.js": /* js */ `
        export function foo() { }
      `,
    },
    ignoreDCEAnnotations: true,
    onAfterBundle(api) {
      // These symbols technically have side effects, and we use dce annotations
      // to let them tree-shake User-specified --ignore-annotations should not
      // apply to our code.
      api.expectFile("/out.js").not.toContain("__dispose");
      api.expectFile("/out.js").not.toContain("__asyncDispose");
      api.expectFile("/out.js").not.toContain("__require");

      // This assertion catches if the bundler changes in that the runtime is no
      // longer included. If this fails, just adjust the code snippet so some
      // part of runtime.js is used
      api.expectFile("/out.js").toContain("__defProp");
    },
  });
  const keepsCSS = (...selectors: string[]): Partial<BundlerTestInput> => ({
    external: ["react"],
    outdir: "/out",
    onAfterBundle: api => expect<unknown>(api.readFile("/out/test.css").match(/^\w+/gm)).toEqual(selectors),
  });
  itBundled("dce/TreeShakingJSWithAssociatedCSS", {
    files: {
      "/project/test.jsx": /* jsx */ `
        import { Button } from 'pkg/button'
        import { Menu } from 'pkg/menu'
        render(<Button/>)
      `,
      "/project/node_modules/pkg/button.js": /* js */ `
        import './button.css'
        export let Button
      `,
      "/project/node_modules/pkg/button.css": `button { color: red }`,
      "/project/node_modules/pkg/menu.js": /* js */ `
        import './menu.css'
        export let Menu
      `,
      "/project/node_modules/pkg/menu.css": `menu { color: green }`,
    },
    ...keepsCSS("button", "menu"),
  });
  itBundled("dce/TreeShakingJSWithAssociatedCSSReExportSideEffectsFalse", {
    files: {
      "/project/test.jsx": /* jsx */ `
        import { Button } from 'pkg'
        render(<Button/>)
      `,
      "/project/node_modules/pkg/entry.js": `export { Button } from './components'`,
      "/project/node_modules/pkg/package.json": /* json */ `
        {
        "main": "./entry.js",
        "sideEffects": false
      }
      `,
      "/project/node_modules/pkg/components.jsx": /* jsx */ `
        require('./button.css')
        export const Button = () => <button/>
      `,
      "/project/node_modules/pkg/button.css": `button { color: red }`,
    },
    ...keepsCSS("button"),
  });
  itBundled("dce/TreeShakingJSWithAssociatedCSSReExportSideEffectsFalseOnlyJS", {
    files: {
      "/project/test.jsx": /* jsx */ `
        import { Button } from 'pkg'
        render(<Button/>)
      `,
      "/project/node_modules/pkg/entry.js": `export { Button } from './components'`,
      "/project/node_modules/pkg/package.json": /* json */ `
        {
        "main": "./entry.js",
        "sideEffects": ["*.css"]
      }
      `,
      "/project/node_modules/pkg/components.jsx": /* jsx */ `
        require('./button.css')
        export const Button = () => <button/>
      `,
      "/project/node_modules/pkg/button.css": `button { color: red }`,
    },
    ...keepsCSS("button"),
  });
  itBundled("dce/TreeShakingJSWithAssociatedCSSExportStarSideEffectsFalse", {
    files: {
      "/project/test.jsx": /* jsx */ `
        import { Button } from 'pkg'
        render(<Button/>)
      `,
      "/project/node_modules/pkg/entry.js": `export * from './components'`,
      "/project/node_modules/pkg/package.json": /* json */ `
        {
        "main": "./entry.js",
        "sideEffects": false
      }
      `,
      "/project/node_modules/pkg/components.jsx": /* jsx */ `
        require('./button.css')
        export const Button = () => <button/>
      `,
      "/project/node_modules/pkg/button.css": `button { color: red }`,
    },
    ...keepsCSS("button"),
  });
  itBundled("dce/TreeShakingJSWithAssociatedCSSExportStarSideEffectsFalseOnlyJS", {
    files: {
      "/project/test.jsx": /* jsx */ `
        import { Button } from 'pkg'
        render(<Button/>)
      `,
      "/project/node_modules/pkg/entry.js": `export * from './components'`,
      "/project/node_modules/pkg/package.json": /* json */ `
        {
        "main": "./entry.js",
        "sideEffects": ["*.css"]
      }
      `,
      "/project/node_modules/pkg/components.jsx": /* jsx */ `
        require('./button.css')
        export const Button = () => <button/>
      `,
      "/project/node_modules/pkg/button.css": `button { color: red }`,
    },
    ...keepsCSS("button"),
  });
  itBundled("dce/TreeShakingJSWithAssociatedCSSUnusedNestedImportSideEffectsFalse", {
    files: {
      "/project/test.jsx": /* jsx */ `
        import { Button } from 'pkg/button'
        render(<Button/>)
      `,
      "/project/node_modules/pkg/package.json": /* json */ `
        {
        "sideEffects": false
      }
      `,
      "/project/node_modules/pkg/button.jsx": /* jsx */ `
        import styles from './styles'
        export const Button = () => <button/>
      `,
      "/project/node_modules/pkg/styles.js": /* js */ `
        import './styles.css'
        export default {}
      `,
      "/project/node_modules/pkg/styles.css": `button { color: red }`,
    },
    ...keepsCSS("button"),
  });
  itBundled("dce/TreeShakingJSWithAssociatedCSSUnusedNestedImportSideEffectsFalseOnlyJS", {
    files: {
      "/project/test.jsx": /* jsx */ `
        import { Button } from 'pkg/button'
        render(<Button/>)
      `,
      "/project/node_modules/pkg/package.json": /* json */ `
        {
          "sideEffects": ["*.css"]
        }
      `,
      "/project/node_modules/pkg/button.jsx": /* jsx */ `
        import styles from './styles'
        export const Button = () => <button/>
      `,
      "/project/node_modules/pkg/styles.js": /* js */ `
        import './styles.css'
        export default {}
      `,
      "/project/node_modules/pkg/styles.css": `button { color: red }`,
    },
    ...keepsCSS("button"),
  });
});
