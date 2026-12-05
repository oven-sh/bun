import { tokenizer } from "acorn";
import { describe, expect } from "bun:test";
import { readdirSync } from "fs";
import { SourceMap as NodeSourceMap } from "module";
import { SourceMapConsumer } from "source-map";
import { BundlerTestBundleAPI, itBundled } from "./expectBundled";

// The `names` array of a source map, and the name index that is the fifth
// field of a segment. The bundler names an identifier whose printed name is
// not the name in the source: a minified one, or one renamed out of a collision.
describe("bundler", () => {
  type RawSourceMap = { sources: string[]; sourcesContent: string[]; names: string[]; mappings: string };

  const identifierAt = (text: string) => text.match(/^[#$\w\u0080-\uffff]+/)?.[0] ?? text.slice(0, 1);

  /**
   * Every segment that has a name, as `printed=name`, in the order of the
   * output. Decoded by the "source-map" package, not by Bun. `printed` is the
   * identifier of the output at the segment, and the identifier of the source
   * at the segment follows when it is not the name.
   */
  async function namedSegments(api: BundlerTestBundleAPI, file: string) {
    const map: RawSourceMap = JSON.parse(api.readFile(file + ".map"));
    const generated = api.readFile(file).split("\n");
    const found: string[] = [];
    await SourceMapConsumer.with(map as any, null, consumer => {
      consumer.eachMapping(m => {
        if (m.name == null) return;
        const printed = identifierAt(generated[m.generatedLine - 1].slice(m.generatedColumn));
        // A name is only for an identifier that is printed under another name.
        expect(printed).not.toBe(m.name);
        const source = map.sourcesContent[map.sources.indexOf(m.source)].split("\n");
        const original = identifierAt(source[m.originalLine - 1].slice(m.originalColumn));
        found.push(`${printed}=${m.name}` + (original === m.name ? "" : ` (source: ${original})`));
      });
    });
    return { names: map.names, found, map };
  }

  /** How many segments of `mappings` have 1, 4 and 5 fields. */
  function fieldCounts(mappings: string) {
    const counts: Record<number, number> = {};
    for (const segment of mappings.split(/[;,]/)) {
      if (!segment) continue;
      // A base64 digit below 32 ends a field.
      const fields = [...segment].filter(c => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef".includes(c)).length;
      counts[fields] = (counts[fields] ?? 0) + 1;
    }
    return counts;
  }

  const minify = { minifyIdentifiers: true, minifySyntax: true, minifyWhitespace: true } as const;

  // https://github.com/oven-sh/bun/issues/49959
  itBundled("sourcemap/NamesOfMinifiedIdentifiers", {
    files: {
      "/input.ts": /* ts */ `export function computeTotal(items: number[]) {
  let runningSum = 0;
  for (const value of items) runningSum += value;
  return runningSum;
}

export function failLoudly() {
  throw new Error("boom");
}
`,
    },
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      expect(api.readFile("/out/input.js")).toStartWith(
        `function t(n){let o=0;for(let r of n)o+=r;return o}function u(){throw Error("boom")}export{t as computeTotal,u as failLoudly};`,
      );
      const { names, found, map } = await namedSegments(api, "/out/input.js");
      expect(names).toEqual(["computeTotal", "items", "runningSum", "value", "failLoudly"]);
      expect(found).toEqual([
        "t=computeTotal",
        "n=items",
        "o=runningSum",
        "r=value",
        "n=items",
        "o=runningSum",
        "r=value",
        "o=runningSum",
        "u=failLoudly",
      ]);

      // Bun's decoder reads the same name at `t`: line 0, column 9 of the output.
      const entry = new NodeSourceMap(map as any).findEntry(0, 9) as any;
      expect({ line: entry.originalLine, column: entry.originalColumn, name: entry.name }).toEqual({
        line: 0,
        column: 16,
        name: "computeTotal",
      });
    },
  });

  // Each file is printed on its own and counts its names from zero. The
  // linker joins them: a name index of b.js must not point into the names of
  // a.js, whether a file has no name at all (none.js, mid.js), a name on its
  // very first segment (first.js), or a last name that is not its highest
  // index (a.js ends on `shared`, its index 0).
  itBundled("sourcemap/NamesJoinedAcrossFiles", {
    files: {
      "/entry.js": /* js */ `
        import "./none.js";
        import { alpha, shared } from "./a.js";
        import "./mid.js";
        import "./first.js";
        import { beta } from "./b.js";
        console.log(alpha(shared), beta(shared));
      `,
      "/none.js": /* js */ `console.log("no identifier is renamed here");`,
      "/a.js": /* js */ `
        export const shared = [1, 2, 3];
        export function alpha(alphaArg) { return alphaArg.length; }
        alpha(shared);
      `,
      "/mid.js": /* js */ `console.log("nor here");`,
      "/first.js": /* js */ `firstFn(); function firstFn() { console.log("first"); }`,
      "/b.js": /* js */ `
        import { shared } from "./a.js";
        export function beta(betaArg) { return betaArg.concat(shared); }
      `,
    },
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      const { names, found, map } = await namedSegments(api, "/out/entry.js");
      expect(map.sources).toEqual(["../none.js", "../a.js", "../mid.js", "../first.js", "../b.js", "../entry.js"]);
      expect(names).toEqual([
        ...["shared", "alpha", "alphaArg"],
        ...["firstFn"],
        ...["beta", "betaArg", "shared"],
        ...["alpha", "shared", "beta"],
      ]);
      expect(found).toMatchInlineSnapshot(`
        [
          "o=shared",
          "e=alpha",
          "r=alphaArg",
          "r=alphaArg",
          "e=alpha",
          "o=shared",
          "n=firstFn",
          "n=firstFn",
          "t=beta",
          "r=betaArg",
          "r=betaArg",
          "o=shared",
          "e=alpha",
          "o=shared",
          "t=beta",
          "o=shared",
        ]
      `);
      // No name is off by the names of another file.
      for (const entry of found) expect(entry).not.toContain("(source:");
    },
  });

  // The statement or expression around an identifier often starts where the
  // identifier starts, and has already written the segment for that location.
  itBundled("sourcemap/NamesAtALocationThatAlreadyHasASegment", {
    files: {
      "/entry.js": /* js */ `
        function helperFn(index) { return index * 2; }
        const list = [1, 2, 3];
        let index = 1;
        helperFn(2);
        list[index];
        console.log({ index });
        const { alpha = index, beta: gamma } = globalThis;
        console.log(alpha, gamma, list, helperFn);
      `,
    },
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      const { names, found } = await namedSegments(api, "/out/entry.js");
      expect(api.readFile("/out/entry.js")).toStartWith(
        "function o(e){return e*2}var n=[1,2,3],l=1;o(2);n[l];console.log({index:l});var{alpha:t=l,beta:a}=globalThis;console.log(t,a,n,o);\n",
      );
      expect(names).toEqual(["helperFn", "index", "list", "alpha", "gamma"]);
      expect(found).toMatchInlineSnapshot(`
        [
          "o=helperFn",
          "e=index",
          "e=index",
          "n=list",
          "l=index",
          "o=helperFn",
          "n=list",
          "l=index",
          "l=index",
          "t=alpha",
          "l=index",
          "a=gamma",
          "t=alpha",
          "a=gamma",
          "n=list",
          "o=helperFn",
        ]
      `);
    },
  });

  itBundled("sourcemap/NamesOfDeclarationsAndUses", {
    files: {
      "/entry.js": /* js */ `
        import def, { named as aliased } from "external-pkg";
        outer: for (const item of [def, aliased]) { if (item) continue outer; break outer; }
        class Counter { #count = 0; inc() { this.#count++; return #count in this; } }
        const fnExpr = function namedExpr() { return namedExpr; };
        const ClassExpr = class NamedClass { static self = NamedClass; };
        try { throw 1; } catch (caught) { console.log(caught, Counter, fnExpr, ClassExpr); }
        const café = 1, $dollar = 2;
        console.log(café, $dollar);
        export default function defaultFn(arg0) { return arg0; }
      `,
    },
    external: ["external-pkg"],
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      const { names, found } = await namedSegments(api, "/out/entry.js");
      expect(api.readFile("/out/entry.js")).toStartWith(
        `import o,{named as s}from"external-pkg";t:for(let t of[o,s]){if(t)continue t;break t}class n{#t=0;inc(){return this.#t++,#t in this}}var a=function t(){return t},c=class t{static self=t};try{throw 1}catch(t){console.log(t,n,a,c)}var e=1,r=2;console.log(e,r);function l(t){return t}export{l as default};\n`,
      );
      expect(names).toMatchInlineSnapshot(`
        [
          "aliased",
          "outer",
          "item",
          "def",
          "Counter",
          "#count",
          "fnExpr",
          "namedExpr",
          "ClassExpr",
          "NamedClass",
          "caught",
          "café",
          "$dollar",
          "defaultFn",
          "arg0",
        ]
      `);
      expect(found).toMatchInlineSnapshot(`
        [
          "s=aliased (source: named)",
          "t=outer",
          "t=item",
          "o=def",
          "s=aliased",
          "t=item",
          "n=Counter",
          "#t=#count",
          "#t=#count",
          "#t=#count",
          "a=fnExpr",
          "t=namedExpr",
          "t=namedExpr",
          "c=ClassExpr",
          "t=NamedClass",
          "t=NamedClass",
          "t=caught",
          "t=caught",
          "n=Counter",
          "a=fnExpr",
          "c=ClassExpr",
          "e=café",
          "r=$dollar",
          "e=café",
          "r=$dollar",
          "l=defaultFn",
          "t=arg0",
          "t=arg0",
        ]
      `);
    },
  });

  // Without --minify the linker still renames: two files that declare the same
  // name, and `module` and `exports` in a CommonJS file of a CommonJS bundle.
  itBundled("sourcemap/NamesOfCollisionRenames", {
    files: {
      "/entry.js": /* js */ `
        import { helper } from "./a.js";
        import { helper as other } from "./b.js";
        console.log(helper(), other());
      `,
      "/a.js": /* js */ `export function helper() { return "a"; }`,
      "/b.js": /* js */ `export function helper() { return "b"; }`,
    },
    outdir: "/out",
    sourceMap: "external",
    async onAfterBundle(api) {
      const { names, found } = await namedSegments(api, "/out/entry.js");
      expect(names).toEqual(["helper", "helper"]);
      // The call site says "other" and is named after the function it calls, as in esbuild.
      expect(found).toEqual(["helper2=helper", "helper2=helper (source: other)"]);
    },
    run: { stdout: "a b" },
  });
  itBundled("sourcemap/NamesOfModuleAndExportsInCommonJS", {
    files: {
      "/entry.js": /* js */ `
        const lib = require("./lib.cjs");
        console.log(lib.named, lib.fn());
      `,
      "/lib.cjs": /* js */ `
        const module2 = 1, exports2 = 2;
        exports.named = module2 + exports2;
        module.exports.fn = function () { return exports.named; };
      `,
    },
    format: "cjs",
    outdir: "/out",
    sourceMap: "external",
    async onAfterBundle(api) {
      const { names, found } = await namedSegments(api, "/out/entry.js");
      expect(names).toEqual(["exports", "module"]);
      expect(found).toEqual(["exports3=exports", "module3=module", "exports3=exports"]);
    },
    run: { stdout: "3 3" },
  });

  // An import that is printed as a property of a namespace object. The
  // property is the name of the export. The segment names the import.
  itBundled("sourcemap/NamesOfImportsReadFromANamespace", {
    files: {
      "/entry.js": /* js */ `
        import { named as aliased, same } from "external-pkg";
        console.log(aliased, same);
      `,
    },
    external: ["external-pkg"],
    format: "cjs",
    outdir: "/out",
    sourceMap: "external",
    async onAfterBundle(api) {
      const { names, found } = await namedSegments(api, "/out/entry.js");
      expect(api.readFile("/out/entry.js")).toContain(
        "console.log(import_external_pkg.named, import_external_pkg.same);",
      );
      expect(names).toEqual(["aliased"]);
      expect(found).toEqual(["named=aliased"]);
    },
  });

  // `exports.named` of a CommonJS file that needs no wrapper is the variable
  // `$named`, which is also its name in a bundle that is not minified.
  itBundled("sourcemap/NamesOfCommonJSExportsWithoutAWrapper", {
    files: {
      "/entry.js": /* js */ `
        import { named } from "./lib.cjs";
        console.log(named());
      `,
      "/lib.cjs": /* js */ `exports.named = function () { return 1; };`,
    },
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      const { names, found } = await namedSegments(api, "/out/entry.js");
      expect(api.readFile("/out/entry.js")).toStartWith("var o=function(){return 1};console.log(o());");
      expect(names).toEqual(["$named", "$named"]);
      expect(found).toEqual(["o=$named (source: named)", "o=$named (source: named)"]);
    },
    run: { stdout: "1" },
  });

  // A CommonJS export that stays a property (here because a call reads
  // `this`) has one location, the property. `exports` is not named there.
  itBundled("sourcemap/NoNameForExportsAtAPropertyOfIt", {
    files: {
      "/entry.js": /* js */ `
        import { readsThis } from "./lib.cjs";
        console.log(readsThis());
      `,
      "/lib.cjs": /* js */ `
        exports.readsThis = function () { return this === exports; };
        console.log(exports.readsThis());
      `,
    },
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      const { found } = await namedSegments(api, "/out/entry.js");
      // `exports` in `this === exports`, and the namespace of the import statement.
      expect(found).toMatchInlineSnapshot(`
        [
          "t=exports",
          "T=import_lib (source: import)",
        ]
      `);
    },
    run: { stdout: "true\nfalse" },
  });

  // Names that the bundler makes up are recorded like any other.
  itBundled("sourcemap/NamesTheBundlerMakesUp", {
    files: {
      "/entry.ts": /* ts */ `
        import anonFn from "./anon-fn";
        import anonClass from "./anon-class";
        import anonExpr from "./anon-expr";
        enum Color { Red, Green }
        namespace Shapes { export const side = 4; }
        console.log(anonFn(), new anonClass(), anonExpr, Color.Green, Shapes.side);
      `,
      "/anon-fn.ts": /* ts */ `export default function () { return 1; }`,
      "/anon-class.ts": /* ts */ `export default class {}`,
      "/anon-expr.ts": /* ts */ `export default [1, 2].length;`,
    },
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      const { found } = await namedSegments(api, "/out/entry.js");
      expect(found).toMatchInlineSnapshot(`
        [
          "e=anon_fn_default (source: default)",
          "t=anon_class_default (source: default)",
          "o=anon_expr_default (source: [)",
          "r=Shapes",
          "n=Shapes",
          "n=Shapes (source: side)",
          "r=Shapes",
          "e=anon_fn_default (source: anonFn)",
          "t=anon_class_default (source: anonClass)",
          "o=anon_expr_default (source: anonExpr)",
          "r=Shapes",
        ]
      `);
    },
  });

  // The identifiers of a minified bundle that have no name: the default and
  // the star name of an import statement, the wrapper of a CommonJS file, the
  // object of `required.property` (its one segment is at `property`), the
  // label of `continue` and `break`, and the local name of an export clause.
  // All but the object are printed where the map has no segment, so a name
  // needs a new segment. A line that leaves this list is an improvement. A
  // new line is a regression.
  itBundled("sourcemap/MinifiedIdentifiersWithoutAName", {
    files: {
      "/entry.js": /* js */ `
        import defaultImport, * as starImport from "external-pkg";
        import { sameName } from "external-pkg";
        const required = require("./lib.cjs");
        const localValue = defaultImport(starImport, sameName, required.property);
        outerLabel: for (const loopItem of localValue) {
          if (loopItem) continue outerLabel;
          break outerLabel;
        }
        export { localValue as exportedValue };
      `,
      "/lib.cjs": /* js */ `module.exports = { property: 1 };`,
    },
    external: ["external-pkg"],
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      const generated = api.readFile("/out/entry.js");
      const map: RawSourceMap = JSON.parse(api.readFile("/out/entry.js.map"));
      const named = new Set<string>();
      await SourceMapConsumer.with(map as any, null, consumer => {
        consumer.eachMapping(m => {
          if (m.name != null) named.add(`${m.generatedLine}:${m.generatedColumn}`);
        });
      });
      // Every name of the source has four letters or more, and the minifier
      // needs at most two here.
      const withoutAName: string[] = [];
      const statement = generated.slice(generated.indexOf("import"), generated.indexOf("\n//# debugId"));
      const offset = generated.indexOf(statement);
      expect(generated.slice(0, offset)).not.toContain("\n");
      for (const token of tokenizer(statement, { ecmaVersion: "latest", sourceType: "module" })) {
        if (token.type.label !== "name" || token.value.length > 2 || ["as", "of"].includes(token.value)) continue;
        if (named.has(`1:${offset + token.start}`)) continue;
        const before = statement.slice(Math.max(0, token.start - 10), token.start);
        withoutAName.push(`${before}[${token.value}]${statement.slice(token.end, token.end + 6)}`);
      }
      expect(withoutAName).toMatchInlineSnapshot(`
        [
          "import [s],*as m",
          "ort s,*as [m] from"",
          "kg";var p=[t](),i=s",
          "),i=s(m,f,[p].prope",
          ")continue [o];break",
          "e o;break [o]}expor",
          " o}export{[i] as ex",
        ]
      `);
    },
  });

  // A bundle where every identifier keeps its name has the same map as before.
  itBundled("sourcemap/NoNamesWhenNothingIsRenamed", {
    files: {
      "/entry.js": /* js */ `
        import { helper } from "./a.js";
        function local(value) { return value + helper(); }
        console.log(local(1));
      `,
      "/a.js": /* js */ `export function helper() { return 1; }`,
    },
    outdir: "/out",
    sourceMap: "external",
    onAfterBundle(api) {
      const text = api.readFile("/out/entry.js.map");
      expect(text).toEndWith(`",\n  "names": []\n}`);
      const counts = fieldCounts(JSON.parse(text).mappings);
      expect(counts[5]).toBeUndefined();
      expect(counts[4]).toBeGreaterThan(10);
    },
  });

  // Code splitting without --minify names an identifier of another chunk
  // through a second table of names. A name that did not change is not recorded.
  itBundled("sourcemap/NoNamesWithSplittingWhenNothingIsRenamed", {
    files: {
      "/a.js": /* js */ `
        import { sharedHelper } from "./shared.js";
        console.log(sharedHelper("a"));
      `,
      "/b.js": /* js */ `
        import { sharedHelper } from "./shared.js";
        console.log(sharedHelper("b"));
      `,
      "/shared.js": /* js */ `export function sharedHelper(sharedArg) { return sharedArg; }`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    sourceMap: "external",
    onAfterBundle(api) {
      const maps = readdirSync(api.outdir).filter(file => file.endsWith(".map"));
      expect(maps.length).toBe(3);
      for (const file of maps) {
        const map: RawSourceMap = JSON.parse(api.readFile("/out/" + file));
        expect(map.names).toEqual([]);
        expect(fieldCounts(map.mappings)[5]).toBeUndefined();
      }
    },
    run: [
      { file: "/out/a.js", stdout: "a" },
      { file: "/out/b.js", stdout: "b" },
    ],
  });
  itBundled("sourcemap/NamesOfCollisionRenamesAcrossChunks", {
    files: {
      "/a.js": /* js */ `
        import { helper } from "./one.js";
        import { helper as other } from "./two.js";
        console.log("a", helper(), other());
      `,
      "/b.js": /* js */ `
        import { helper } from "./one.js";
        import { helper as other } from "./two.js";
        console.log("b", helper(), other());
      `,
      "/one.js": /* js */ `export function helper() { return 1; }`,
      "/two.js": /* js */ `export function helper() { return 2; }`,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    sourceMap: "external",
    async onAfterBundle(api) {
      const all: Record<string, string[]> = {};
      for (const file of readdirSync(api.outdir).filter(file => file.endsWith(".js"))) {
        const { found } = await namedSegments(api, "/out/" + file);
        all[file.replace(/-[a-z0-9]+\.js$/, "-[hash].js")] = found;
      }
      expect(all).toMatchInlineSnapshot(`
        {
          "a-[hash].js": [
            "helper2=helper",
          ],
          "a.js": [
            "helper2=helper (source: other)",
          ],
          "b.js": [
            "helper2=helper (source: other)",
          ],
        }
      `);
    },
    run: [
      { file: "/out/a.js", stdout: "a 1 2" },
      { file: "/out/b.js", stdout: "b 1 2" },
    ],
  });

  // With --splitting the path of a chunk replaces a placeholder after the map
  // is joined, and the linker shifts the columns of the segments behind it.
  // That pass has to step over a name index.
  itBundled("sourcemap/NamesWithSplitting", {
    files: {
      "/a.js": /* js */ `
        import { sharedHelper } from "./shared.js";
        export function fromA(argA) { return sharedHelper(argA) + 1; }
        import("./lazy.js").then(lazyModule => console.log(lazyModule.lazyValue, fromA(1)));
      `,
      "/b.js": /* js */ `
        import { sharedHelper } from "./shared.js";
        export function fromB(argB) { return sharedHelper(argB) + 2; }
        import("./lazy.js").then(lazyModule => console.log(lazyModule.lazyValue, fromB(2)));
      `,
      "/shared.js": /* js */ `
        export function sharedHelper(sharedArg) { return sharedArg * 2; }
      `,
      "/lazy.js": /* js */ `
        import { sharedHelper } from "./shared.js";
        const lazyLocal = sharedHelper(21);
        export const lazyValue = lazyLocal;
      `,
    },
    entryPoints: ["/a.js", "/b.js"],
    splitting: true,
    outdir: "/out",
    sourceMap: "external",
    ...minify,
    async onAfterBundle(api) {
      const outputs = readdirSync(api.outdir)
        .filter(file => file.endsWith(".js"))
        .sort();
      expect(outputs.length).toBe(4);
      const all: Record<string, string[]> = {};
      for (const file of outputs) {
        const { found } = await namedSegments(api, "/out/" + file);
        all[file.replace(/-[a-z0-9]+\.js$/, "-[hash].js")] = found;
      }
      expect(all).toMatchInlineSnapshot(`
        {
          "a-[hash].js": [
            "r=sharedHelper",
            "p=sharedArg",
            "p=sharedArg",
          ],
          "a.js": [
            "l=fromA",
            "t=argA",
            "r=sharedHelper",
            "t=argA",
            "t=lazyModule",
            "l=fromA",
          ],
          "b.js": [
            "l=fromB",
            "t=argB",
            "r=sharedHelper",
            "t=argB",
            "t=lazyModule",
            "l=fromB",
          ],
          "lazy-[hash].js": [
            "o=lazyLocal",
            "r=sharedHelper",
            "e=lazyValue",
            "o=lazyLocal",
          ],
        }
      `);
    },
    run: [
      { file: "/out/a.js", stdout: "42 3" },
      { file: "/out/b.js", stdout: "42 6" },
    ],
  });

  itBundled("sourcemap/NamesInAnInlineSourceMap", {
    files: {
      "/entry.js": /* js */ `
        function longFunctionName(longArgument) { return longArgument; }
        console.log(longFunctionName(1));
      `,
    },
    outdir: "/out",
    sourceMap: "inline",
    ...minify,
    onAfterBundle(api) {
      const url = api.readFile("/out/entry.js").match(/\/\/# sourceMappingURL=data:application\/json;base64,(.+)/);
      const map = JSON.parse(Buffer.from(url![1], "base64").toString());
      expect(map.names).toEqual(["longFunctionName", "longArgument"]);
      expect(fieldCounts(map.mappings)[5]).toBe(4);
    },
  });
});
