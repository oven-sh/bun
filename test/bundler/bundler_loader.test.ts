import { fileURLToPath, Loader } from "bun";
import { describe, expect } from "bun:test";
import { isWindows } from "harness";
import fs, { readdirSync } from "node:fs";
import { join } from "path";
import { itBundled } from "./expectBundled";

describe("bundler", async () => {
  for (let target of ["bun", "node"] as const) {
    describe(`${target} loader`, async () => {
      itBundled("bun/loader-yaml-file", {
        target,
        files: {
          "/entry.ts": /* js */ `
        import hello from './hello.notyaml' with {type: "yaml"};
        console.write(JSON.stringify(hello));
      `,
          "/hello.notyaml": `hello: world`,
        },
        run: { stdout: '{"hello":"world"}' },
      });
      // A file that is a script anyway is one module, whatever language an import names.
      for (const [extension, type] of [
        ["js", "js"],
        ["js", "jsx"],
        ["mjs", "js"],
        ["ts", "ts"],
        ["tsx", "ts"],
        ["js", "ts"],
      ]) {
        itBundled(`${target}/loader-script-type-on-${extension}-as-${type}-is-one-module`, {
          target,
          files: {
            "/entry.js": /* js */ `
          import { id } from "./state.${extension}";
          import { id as typed } from "./state.${extension}" with { type: "${type}" };
          const later = await import("./state.${extension}", { with: { type: "${type}" } });
          console.log(id, typed, later.id);
        `,
            [`/state.${extension}`]: `globalThis.runs = (globalThis.runs ?? 0) + 1; export const id = globalThis.runs;`,
          },
          run: { stdout: "1 1 1" },
        });
      }

      itBundled("bun/loader-text-file", {
        target,
        outfile: "",
        outdir: "/out",

        files: {
          "/entry.ts": /* js */ `
        import hello from './hello.foo' with {type: "text"};
        console.log(hello);
      `,
          "/hello.foo": "Hello, world!",
        },
        run: { stdout: "Hello, world!" },
      });
      itBundled("bun/loader-json-file", {
        target,
        files: {
          "/entry.ts": /* js */ `
        import hello from './hello.notjson' with {type: "json"};
        console.write(JSON.stringify(hello));
      `,
          "/hello.notjson": JSON.stringify({ hello: "world" }),
        },
        run: { stdout: '{"hello":"world"}' },
      });
      itBundled("bun/loader-toml-file", {
        target,
        files: {
          "/entry.ts": /* js */ `
        import hello from './hello.nottoml' with {type: "toml"};
        console.write(JSON.stringify(hello));
      `,
          "/hello.nottoml": `hello = "world"`,
        },
        run: { stdout: '{"hello":"world"}' },
      });
      // The Temporal reference is a real unbound symbol: a user binding named
      // Temporal in the same bundle gets renamed instead of capturing the
      // `Temporal.*.from` calls the TOML module compiles to.
      itBundled("bun/loader-toml-datetime-shadowed-temporal-global", {
        target,
        files: {
          "/entry.ts": /* js */ `
        import cfg from './config.toml';
        var Temporal = "shadowed";
        console.write(Temporal + " " + cfg.ld.toString());
      `,
          "/config.toml": `ld = 1979-05-27`,
        },
        run: { stdout: "shadowed 1979-05-27" },
      });
      // The realistic collision: another module in the chunk imports a
      // Temporal polyfill binding. The import gets renamed and the TOML
      // module's calls still resolve to the native global.
      itBundled("bun/loader-toml-datetime-imported-temporal-binding", {
        target,
        files: {
          "/entry.ts": /* js */ `
        import { Temporal } from './polyfill.js';
        import cfg from './config.toml';
        console.write(Temporal.tag + " " + (cfg.ld instanceof globalThis.Temporal.PlainDate) + " " + cfg.ld.toString());
      `,
          "/polyfill.js": `export const Temporal = { tag: "polyfill" };`,
          "/config.toml": `ld = 1979-05-27`,
        },
        run: { stdout: "polyfill true 1979-05-27" },
      });
      itBundled("bun/loader-toml-datetime-no-bundle", {
        target,
        bundling: false,
        entryPoints: ["/config.toml"],
        files: {
          "/config.toml": `d = 1979-05-27\n[t]\nat = 1979-05-27T00:32:00-07:00`,
        },
        run: true,
        onAfterBundle(api) {
          const code = api.readFile("/out.js");
          expect(code).toContain('Temporal.PlainDate.from("1979-05-27")');
          expect(code).toContain('Temporal.Instant.from("1979-05-27T00:32:00-07:00")');
        },
      });
      // TOML date/time values bundle as Temporal construction calls; the
      // bundled module yields the same values Bun.TOML.parse returns.
      itBundled("bun/loader-toml-datetime", {
        target,
        files: {
          "/entry.ts": /* js */ `
        import cfg, { lt } from './config.toml';
        console.write(JSON.stringify([
          cfg.odt instanceof Temporal.Instant, cfg.odt.toString(),
          cfg.ldt instanceof Temporal.PlainDateTime, cfg.ldt.toString(),
          cfg.ld instanceof Temporal.PlainDate, cfg.ld.toString(),
          lt instanceof Temporal.PlainTime, lt.toString(),
          cfg.tbl.arr[0].toString(),
        ]));
      `,
          "/config.toml": `odt = 1979-05-27T00:32:00-07:00\nldt = 1979-05-27 07:32\nld = 1979-05-27\nlt = 07:32:00.500\n[tbl]\narr = [ 07:32:00 ]`,
        },
        run: {
          stdout:
            '[true,"1979-05-27T07:32:00Z",true,"1979-05-27T07:32:00",true,"1979-05-27",true,"07:32:00.5","07:32:00"]',
        },
      });
      itBundled("bun/loader-text-file", {
        target,
        files: {
          "/entry.ts": /* js */ `
        import hello from './hello.json' with {type: "text"};
        console.write(hello);
      `,
          "/hello.json": JSON.stringify({ hello: "world" }),
        },
        run: { stdout: '{"hello":"world"}' },
      });
      itBundled("bun/loader-xml-file", {
        target,
        files: {
          "/entry.ts": /* js */ `
        import doc from './hello.notxml' with {type: "xml"};
        import byExtension, { greeting } from './hello.xml';
        console.write(JSON.stringify([doc, byExtension, greeting]));
      `,
          "/hello.notxml": `<hello to="world">hi <b>there</b></hello>`,
          "/hello.xml": `<?xml version="1.0"?><!DOCTYPE greeting [<!ENTITY w "world">]><greeting __proto__="1"><to>&w;</to><to>you</to></greeting>`,
        },
        run: {
          stdout:
            '[{"hello":{"@to":"world","#text":"hi ","b":"there"}},{"greeting":{"@__proto__":"1","to":["world","you"]}},{"@__proto__":"1","to":["world","you"]}]',
        },
      });
      // One file imported under two `with { type }` loaders is two modules
      // with two values. The bundler used to key modules by path alone, so the
      // first loader won for every import of the file.
      // The plugin variant resolves every import through the onResolve
      // fallback path (a plugin that matches but defers to the default resolver).
      // Its first import takes the other path: onResolve returns aliased.json.
      // That module stays keyed by path and takes the loader of its extension,
      // so the import attribute has no effect there yet. The plain import that
      // follows must be the parsed object, whatever the aliased import gets.
      for (const withPlugin of [false, true]) {
        const deferred: string[] = [];
        itBundled(`bun/loader-same-file-under-two-import-attributes${withPlugin ? "-plugin" : ""}`, {
          target,
          outdir: "/out",
          files: {
            "/entry.ts": /* js */ `
          ${
            withPlugin
              ? `import aliased from 'alias:aliased' with { type: 'text' };
          import aliasedObj from './aliased.json';`
              : `const aliased = '', aliasedObj = { k: 2 };`
          }
          import { readFileSync } from 'node:fs';
          import { join } from 'node:path';
          import obj from './data.json';
          import { text, cfg as cfgFromAsText } from './as-text';
          import * as shadow from './as-text';
          const dynamicText = (await import('./data.json', { with: { type: 'text' } })).default;
          const dynamicObj = (await import('./data.json')).default;
          // At runtime these two still share one module (#32999).
          import pageText from './page.html' with { type: 'text' };
          import pageFile from './page.html' with { type: 'file' };
          // Two importers of one (path, loader) pair share one module: the same object.
          import cfg from './cfg.txt' with { type: 'json' };
          console.write(JSON.stringify([
            typeof obj, obj.j,
            typeof text, text,
            dynamicText === text, dynamicObj === obj, shadow.text === text,
            pageText,
            pageFile !== pageText, readFileSync(join(import.meta.dirname, pageFile), 'utf8') === pageText,
            cfg.c, cfg === cfgFromAsText,
            aliased != null, typeof aliasedObj, aliasedObj.k,
          ]));
        `,
            "/as-text.ts": /* js */ `
          import text from './data.json' with { type: 'text' };
          import cfg from './cfg.txt' with { type: 'json' };
          export { text, cfg };
        `,
            "/data.json": `{"j":1}`,
            "/aliased.json": `{"k":2}`,
            "/cfg.txt": `{"c":3}`,
            "/page.html": `<p>hi</p>`,
          },
          plugins: withPlugin
            ? builder => {
                builder.onResolve({ filter: /^alias:aliased$/ }, args => ({
                  path: join(args.importer, "../aliased.json"),
                }));
                builder.onResolve({ filter: /.*/ }, args => {
                  deferred.push(args.path);
                  return undefined;
                });
              }
            : undefined,
          onAfterBundle() {
            if (withPlugin) {
              expect(deferred).toEqual(
                expect.arrayContaining(["./data.json", "./as-text", "./page.html", "./cfg.txt", "./aliased.json"]),
              );
            }
          },
          run: {
            stdout: '["object",1,"string","{\\"j\\":1}",true,true,true,"<p>hi</p>",true,true,3,true,true,"object",2]',
          },
        });
      }
    });
  }

  // An HTML import from a server build turns into a manifest module plus a
  // browser entry point that the linker finds again by path, so it stays keyed
  // by path even when `with { type: "html" }` is not the path's default loader.
  itBundled("bun/loader-html-type-attribute-on-non-html-extension", {
    target: "bun",
    outdir: "/out",
    files: {
      "/entry.ts": /* js */ `
      import page from './page.htm' with { type: 'html' };
      console.write(JSON.stringify([typeof page.index, page.files.some(f => f.path === page.index)]));
    `,
      "/page.htm": `<!DOCTYPE html><html><head></head><body><h1>hi</h1></body></html>`,
    },
    run: { stdout: '["string",true]' },
  });

  // The two imports sit in one module, so they meet in one resolve queue, and
  // the import with the attribute comes first. The second run entry runs the
  // source file: `bun run` gives the same two values.
  itBundled("bun/loader-same-file-under-two-import-attributes-in-one-module", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
        import asText from "./data.json" with { type: "text" };
        import asJson from "./data.json";
        console.log(JSON.stringify({ text: asText.trim(), json: asJson }));
      `,
      "/data.json": `{"a":1}`,
    },
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      expect(out).toContain("// data.json with { type: 'text' }\n");
      expect(out).toContain("// data.json\n");
    },
    run: [
      { stdout: '{"text":"{\\"a\\":1}","json":{"a":1}}' },
      { file: "/entry.ts", stdout: '{"text":"{\\"a\\":1}","json":{"a":1}}' },
    ],
  });

  // The text request used to be folded into the entry point's own JS module:
  // `No matching export in "entry.ts" for import "default"`.
  itBundled("bun/loader-entry-point-imports-itself-as-text", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
        import source from "./entry.ts" with { type: "text" };
        console.log(typeof source, source.includes('with { type: "text" }'));
      `,
    },
    run: [{ stdout: "string true" }, { file: "/entry.ts", stdout: "string true" }],
  });

  // A stylesheet's url() takes the file as an asset, and a script imports the
  // same file as text. The url() used to get the text module:
  // `data:text/plain;base64,...`, which no browser renders as an image.
  itBundled("bun/loader-css-url-and-text-import-of-one-file", {
    target: "bun",
    outdir: "/out",
    files: {
      "/entry.js": /* js */ `
        import svg from "./icon.svg" with { type: "text" };
        import "./style.css";
        console.log(typeof svg, svg.startsWith("<svg"));
      `,
      "/style.css": `.a { background: url("./icon.svg"); }`,
      "/icon.svg": `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`,
    },
    onAfterBundle(api) {
      expect(api.readFile("/out/entry.css")).toContain("data:image/svg+xml;base64,");
    },
    run: { stdout: "string true" },
  });

  // A package with `module` and `main`: `require()` makes every import of it use the `main` file.
  // The text of the `module` file is another module. It used to become the exports of the `main` file.
  itBundled("bun/loader-text-import-of-a-package-that-is-also-required", {
    target: "browser",
    files: {
      "/entry.js": /* js */ `
        import text from "pkg" with { type: "text" };
        import "./required.js";
        console.log(typeof text, String(text).trim());
      `,
      "/required.js": `console.log(require("pkg").from);`,
      "/node_modules/pkg/package.json": JSON.stringify({ name: "pkg", main: "./main.js", module: "./module.js" }),
      "/node_modules/pkg/main.js": `exports.from = "main";`,
      "/node_modules/pkg/module.js": `export const from = "module";`,
    },
    run: { stdout: 'main\nstring export const from = "module";' },
  });

  // package.json and tsconfig.json are jsonc by default. `with { type: "json" }`
  // on one of them is not a second loader: as before, there is one module.
  itBundled("bun/loader-package-json-with-type-json", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
        import pkg from "./package.json" with { type: "json" };
        import { name } from "./other";
        console.log(pkg.name, name);
      `,
      "/other.ts": /* js */ `
        import pkg from "./package.json";
        export const name = pkg.name;
      `,
      "/package.json": `{"name":"only-once"}`,
    },
    onAfterBundle(api) {
      expect(api.readFile("/out.js").split("only-once").length - 1).toBe(1);
    },
    run: { stdout: "only-once only-once" },
  });

  // shim.txt loaded as js is a `module.exports = require()` redirect to
  // target.js. The redirect belongs to that module alone: a later plain import
  // of shim.txt still gets the text module.
  itBundled("bun/loader-commonjs-redirect-under-a-type-attribute", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        import viaShim from "./shim.txt" with { type: "js" };
        import later from "./later1.js";
        console.log(viaShim.value, later);
      `,
      "/shim.txt": `module.exports = require("./target.js");`,
      "/target.js": `module.exports = { value: "from target" };`,
      "/later1.js": `export { default } from "./later2.js";`,
      "/later2.js": `export { default } from "./later3.js";`,
      "/later3.js": /* js */ `
        import text from "./shim.txt";
        export default typeof text;
      `,
    },
    run: { stdout: "from target string" },
  });

  // `bun run` cuts a specifier at its "?" before it resolves it. The bundler resolves the
  // specifier as written first, and then without its query. `?raw` and `?url` are the text
  // and file loaders, so each is one module with the `with { type }` import of the same file.
  itBundled("bun/import-query-raw-and-url", {
    target: "bun",
    outdir: "/out",
    files: {
      "/entry.js": /* js */ `
        import raw from "./shader.glsl?raw";
        import text from "./shader.glsl" with { type: "text" };
        import url from "./logo.png?url";
        import file from "./logo.png" with { type: "file" };
        import source from "./lib.js?raw";
        import { value } from "./lib.js";
        import extra from "./shader.glsl?raw&v=2";
        console.log(JSON.stringify([raw, raw === text, extra === raw, url === file, typeof url, source, value]));
      `,
      "/shader.glsl": "void main(){}",
      "/logo.png": "PNG",
      "/lib.js": "export const value = 42;",
    },
    onAfterBundle(api) {
      const out = api.readFile("/out/entry.js");
      expect(out.split("void main(){}").length - 1).toBe(1);
      expect(out.match(/^\/\/ .*$/gm)).toEqual([
        "// @bun",
        "// shader.glsl",
        "// logo.png",
        "// lib.js with { type: 'text' }",
        "// lib.js",
        "// entry.js",
      ]);
      expect(readdirSync(api.outdir).filter(name => name.endsWith(".png"))).toHaveLength(1);
    },
    run: { stdout: '["void main(){}",true,true,true,"string","export const value = 42;",42]' },
  });

  // As at runtime, the `type` attribute picks the loader. The query then only names a module of its own.
  itBundled("bun/import-query-with-type-attribute", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        import parsed from "./data.json?raw" with { type: "json" };
        import text from "./worker.js?worker" with { type: "text" };
        console.log(JSON.stringify([parsed, text]));
      `,
      "/data.json": `{"a":1}`,
      "/worker.js": `postMessage(1);`,
    },
    run: { stdout: '[{"a":1},"postMessage(1);"]' },
  });

  // Like the runtime and esbuild, each query gives the file a module of its own.
  itBundled("bun/import-query-module-identity", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        import { count as plain } from "./counter.js";
        import { count as a } from "./counter.js?a";
        import { count as b } from "./counter.js?b";
        import { count as aAgain } from "./other.js";
        const dynamic = await import("./counter.js?dynamic");
        const required = require("./counter.js?required");
        export * as star from "./counter.js?star";
        console.log(plain, a, b, aAgain, dynamic.count, required.count, typeof require.resolve("./counter.js?resolved"));
      `,
      "/other.js": `export { count } from "./counter.js?a";`,
      "/counter.js": /* js */ `
        globalThis.instances = (globalThis.instances ?? 0) + 1;
        export const count = globalThis.instances;
      `,
    },
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      for (const name of ["counter.js", "counter.js?a", "counter.js?b", "counter.js?dynamic", "counter.js?required"]) {
        expect(out.split(`// ${name}\n`).length - 1).toBe(1);
      }
    },
    run: [{ stdout: "1 2 3 2 5 6 string" }, { file: "/entry.js", stdout: "1 2 3 2 5 6 string" }],
  });

  // The specifier as written wins: only a specifier that names nothing is cut.
  (isWindows ? itBundled.skip : itBundled)("bun/import-query-file-with-question-mark-in-its-name", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        import literal from "./lit?x.js";
        console.log(literal);
      `,
      "/lit?x.js": `export default "the file lit?x.js";`,
      "/lit.js": `export default "the file lit.js";`,
    },
    run: { stdout: "the file lit?x.js" },
  });

  itBundled("bun/import-query-package-and-alias-specifiers", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        import pkg from "pkg?v=1";
        import css from "pkg/style.css?raw";
        import aliased from "#alias/a.txt?raw";
        import hashDir from "./dir#1/a.txt?raw";
        console.log(JSON.stringify([pkg, css, aliased, hashDir]));
      `,
      "/package.json": `{ "name": "app", "imports": { "#alias/*": "./src/*" } }`,
      "/src/a.txt": "aliased",
      "/dir#1/a.txt": "in dir#1",
      "/dir.js": `export default "the wrong file";`,
      "/node_modules/pkg/package.json": `{ "name": "pkg", "exports": { ".": "./index.js", "./style.css": "./style.css" } }`,
      "/node_modules/pkg/index.js": `export default "pkg";`,
      "/node_modules/pkg/style.css": `a{color:red}`,
    },
    run: { stdout: '["pkg","a{color:red}","aliased","in dir#1"]' },
  });

  // An import of a package with "main" and "module" uses the "main" file when the package
  // is also required (dual package hazard). The query is part of that match.
  itBundled("bun/import-query-dual-package", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        import a from "pkg-a?x";
        import b from "pkg-b?x";
        console.log(a, require("pkg-a?x"), b, require("pkg-b"));
      `,
      "/node_modules/pkg-a/package.json": `{ "main": "./main.js", "module": "./module.js" }`,
      "/node_modules/pkg-a/main.js": `module.exports = "main";`,
      "/node_modules/pkg-a/module.js": `export default "module";`,
      "/node_modules/pkg-b/package.json": `{ "main": "./main.js", "module": "./module.js" }`,
      "/node_modules/pkg-b/main.js": `module.exports = "main";`,
      "/node_modules/pkg-b/module.js": `export default "module";`,
    },
    run: { stdout: "main main module main" },
  });

  // Each query is a chunk of its own. The chunks have the same content, and still get different names.
  itBundled("bun/import-query-splitting", {
    target: "bun",
    splitting: true,
    outdir: "/out",
    files: {
      "/entry.js": /* js */ `
        const a = await import("./x.js?v=1");
        const b = await import("./x.js?v=2");
        const plain = await import("./x.js");
        console.log(a.x, b.x, plain.x, a === b, a === plain);
      `,
      "/x.js": "export const x = 1;",
    },
    run: { stdout: "1 1 1 false false" },
  });

  // Two modules of one copied file give one asset, and each exports a path that names it.
  itBundled("bun/import-query-on-a-copied-file", {
    target: "bun",
    outdir: "/out",
    files: {
      "/entry.js": /* js */ `
        import { readFileSync } from "node:fs";
        import { join } from "node:path";
        import one from "./logo.png?v=1";
        import two from "./logo.png?v=2";
        import plain from "./logo.png";
        console.log([one, two, plain].map(path => readFileSync(join(import.meta.dirname, path.split("?")[0]), "utf8")).join());
      `,
      "/logo.png": "PNG",
    },
    onAfterBundle(api) {
      expect(readdirSync(api.outdir).filter(name => name.endsWith(".png"))).toHaveLength(1);
    },
    run: { stdout: "PNG,PNG,PNG" },
  });

  // An external pattern sees the specifier as written, and the output keeps it.
  itBundled("bun/import-query-external", {
    target: "bun",
    external: ["./x.js?v=2", "*?url"],
    files: {
      "/entry.js": /* js */ `
        import { x as bundled } from "./x.js?v=1";
        import { x as external } from "./x.js?v=2";
        import url from "./logo.png?url";
        console.log(bundled, external, url);
      `,
      "/x.js": "export const x = 1;",
      "/logo.png": "PNG",
    },
    onAfterBundle(api) {
      const out = api.readFile("/out.js");
      expect(out.match(/^import .*$/gm)).toEqual([
        'import { x as external } from "./x.js?v=2";',
        'import url from "./logo.png?url";',
      ]);
      expect(out).toContain("// x.js?v=1\n");
    },
  });

  // A suffix whose module reads the file at runtime has no module in a bundle yet. The build says so.
  itBundled("bun/import-query-unsupported-suffixes", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        import A from "./worker.js?worker";
        import B from "./worker.js?sharedworker";
        import C from "./worker.js?worker&url";
        import D from "./mod.wasm?init";
        import E from "./style.css?inline";
        import F from "./logo.png?inline";
        console.log(A, B, C, D, E, F);
      `,
      "/worker.js": `postMessage(1);`,
      "/mod.wasm": "\0asm",
      "/style.css": `a{color:red}`,
      "/logo.png": "PNG",
    },
    bundleErrors: {
      "/entry.js": [
        `The bundler does not support the "?worker" suffix of "./worker.js?worker". Worker bundling is tracked in https://github.com/oven-sh/bun/issues/18601`,
        `The bundler does not support the "?sharedworker" suffix of "./worker.js?sharedworker". Worker bundling is tracked in https://github.com/oven-sh/bun/issues/18601`,
        `The bundler does not support the "?worker" suffix of "./worker.js?worker&url". Worker bundling is tracked in https://github.com/oven-sh/bun/issues/18601`,
        `The bundler does not support the "?init" suffix of "./mod.wasm?init". For the URL of a copy of the file, use "?url" or with { type: "file" }`,
        `The bundler does not support the "?inline" suffix of "./style.css?inline". For the text of the file, use "?raw" or with { type: "text" }`,
        `The bundler does not support the "?inline" suffix of "./logo.png?inline". The "dataurl" loader is tracked in https://github.com/oven-sh/bun/issues/20917`,
      ],
    },
  });

  // A require() in a try block does not fail the build, whatever the reason it has no module.
  itBundled("bun/import-query-in-try-block", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        let found, unsupported = "no error", missing = "no error";
        try { found = require("./x.js?v=1").x; } catch {}
        try { require("./x.js?worker"); } catch { unsupported = "threw"; }
        try { require("./missing.js?v=1"); } catch { missing = "threw"; }
        console.log(found, unsupported, missing);
      `,
      "/x.js": "exports.x = 1;",
    },
    run: { stdout: "1 threw threw" },
  });

  // A builtin is not a file: with a query it names nothing, as at runtime. Neither is a module that the build leaves outside.
  for (const target of ["browser", "node", "bun"] as const) {
    itBundled(`${target}/import-query-on-a-builtin-or-an-external`, {
      target,
      external: ["pkg", "./x.js"],
      files: {
        "/entry.js": /* js */ `
          import fs from "fs?x";
          import path from "path?x";
          import pkg from "pkg?x";
          import { x } from "./x.js?v=1";
          import missing from "not-installed?x";
          console.log(fs, path, pkg, x, missing);
        `,
        "/x.js": "export const x = 1;",
        "/node_modules/pkg/package.json": `{ "name": "pkg", "main": "./index.js" }`,
        "/node_modules/pkg/index.js": `module.exports = "pkg";`,
      },
      bundleErrors: {
        "/entry.js": [
          `Could not resolve: "fs?x". A path with a query names a file to bundle, and "fs" is a builtin or an external module`,
          `Could not resolve: "path?x". A path with a query names a file to bundle, and "path" is a builtin or an external module`,
          `Could not resolve: "pkg?x". A path with a query names a file to bundle, and "pkg" is a builtin or an external module`,
          `Could not resolve: "./x.js?v=1". A path with a query names a file to bundle, and "./x.js" is a builtin or an external module`,
          `Could not resolve: "not-installed?x". Maybe you need to "bun install"?`,
        ],
      },
    });
  }

  itBundled("bun/import-query-missing-file", {
    target: "bun",
    files: {
      "/entry.js": /* js */ `
        import a from "./missing.txt?raw";
        import b from "./missing.js?v=1";
        console.log(a, b);
      `,
    },
    bundleErrors: {
      "/entry.js": [`Could not resolve: "./missing.txt?raw"`, `Could not resolve: "./missing.js?v=1"`],
    },
  });

  itBundled("bun/loader-text-file", {
    target: "bun",
    outfile: "",
    outdir: "/out",

    files: {
      "/entry.ts": /* js */ `
    import first from './1.boo' with {type: "text"};
    import second from './2.boo' with {type: "text"};
    console.write(first + second);
  `,
      "/1.boo": "'`Hello, \nworld!`",
      "/2.boo": "`${Hello}\n, world!`'",
    },
    run: {
      stdout: "'`Hello, \nworld!``${Hello}\n, world!`'",
    },
  });

  itBundled("bun/loader-json-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.json';
    const out = [
      Object.getPrototypeOf(data) === Object.prototype,
      Object.hasOwn(data, "__proto__"),
      data.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.json": `{"__proto__": {"x": 1}, "a": 2}`,
    },
    run: { stdout: '[true,true,null,"{\\"__proto__\\":{\\"x\\":1},\\"a\\":2}"]' },
  });

  itBundled("bun/loader-toml-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.toml';
    const out = [
      Object.getPrototypeOf(data) === Object.prototype,
      Object.hasOwn(data, "__proto__"),
      data.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.toml": `a = 2\n[__proto__]\nx = 1\n`,
    },
    run: { stdout: '[true,true,null,"{\\"a\\":2,\\"__proto__\\":{\\"x\\":1}}"]' },
  });

  itBundled("bun/loader-yaml-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.yaml';
    const out = [
      Object.getPrototypeOf(data) === Object.prototype,
      Object.hasOwn(data, "__proto__"),
      data.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.yaml": `__proto__:\n  x: 1\na: 2\n`,
    },
    run: { stdout: '[true,true,null,"{\\"__proto__\\":{\\"x\\":1},\\"a\\":2}"]' },
  });

  itBundled("bun/loader-jsonc-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.jsonc';
    const out = [
      Object.getPrototypeOf(data) === Object.prototype,
      Object.hasOwn(data, "__proto__"),
      data.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.jsonc": `// jsonc\n{"__proto__": {"x": 1}, "a": 2,}`,
    },
    run: { stdout: '[true,true,null,"{\\"__proto__\\":{\\"x\\":1},\\"a\\":2}"]' },
  });

  itBundled("bun/loader-json5-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.json5';
    const out = [
      Object.getPrototypeOf(data) === Object.prototype,
      Object.hasOwn(data, "__proto__"),
      data.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.json5": `{__proto__: {x: 1}, a: 2}`,
    },
    run: { stdout: '[true,true,null,"{\\"__proto__\\":{\\"x\\":1},\\"a\\":2}"]' },
  });

  itBundled("bun/loader-json-nested-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.json';
    const nested = data.nested;
    const out = [
      Object.getPrototypeOf(nested) === Object.prototype,
      Object.hasOwn(nested, "__proto__"),
      nested.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.json": `{"nested": {"__proto__": {"x": 1}, "a": 2}}`,
    },
    run: { stdout: '[true,true,null,"{\\"nested\\":{\\"__proto__\\":{\\"x\\":1},\\"a\\":2}}"]' },
  });

  itBundled("bun/loader-toml-inline-table-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.toml';
    const out = [
      Object.getPrototypeOf(data) === Object.prototype,
      Object.hasOwn(data, "__proto__"),
      data.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.toml": `a = 2\n"__proto__" = { x = 1 }\n`,
    },
    run: { stdout: '[true,true,null,"{\\"a\\":2,\\"__proto__\\":{\\"x\\":1}}"]' },
  });

  itBundled("bun/loader-yaml-flow-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.yaml';
    const out = [
      Object.getPrototypeOf(data) === Object.prototype,
      Object.hasOwn(data, "__proto__"),
      data.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.yaml": `{__proto__: {x: 1}, a: 2}\n`,
    },
    run: { stdout: '[true,true,null,"{\\"__proto__\\":{\\"x\\":1},\\"a\\":2}"]' },
  });

  itBundled("bun/loader-yaml-boolean-keys-minify-syntax", {
    target: "bun",
    minifySyntax: true,
    files: {
      "/entry.ts": /* js */ `
    import data from './data.yaml';
    console.write(JSON.stringify(data));
  `,
      "/data.yaml": `true: t\nfalse: f\nok: 1\n`,
    },
    run: { stdout: `{"true":"t","false":"f","ok":1}` },
  });
  itBundled("bun/loader-yaml-non-string-keys-no-bundle", {
    target: "bun",
    bundling: false,
    entryPoints: ["/data.yaml"],
    files: {
      "/data.yaml": `true: t\n~: tilde\n1: one\n1.5: f\n-1: neg\n.inf: i\n.nan: n\n[a, b]: seq\n{x: 1}: map\nok: 1\n`,
    },
    runtimeFiles: {
      "/test.js": /* js */ `
    import data, * as ns from './out.js';
    console.write(JSON.stringify(data) + " " + JSON.stringify(Object.keys(ns)));
  `,
    },
    run: {
      file: "/test.js",
      stdout: `{"1":"one","true":"t","null":"tilde","1.5":"f","-1":"neg","Infinity":"i","NaN":"n","a,b":"seq","[object Object]":"map","ok":1} ["default","ok"]`,
    },
  });

  itBundled("bun/loader-xml-proto-key-is-own-property", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './data.xml';
    const out = [
      Object.getPrototypeOf(data.r) === Object.prototype,
      Object.hasOwn(data.r, "__proto__"),
      data.r.x,
      JSON.stringify(data),
    ];
    console.write(JSON.stringify(out));
  `,
      "/data.xml": `<r><__proto__><x>1</x></__proto__><a>2</a></r>`,
    },
    run: { stdout: '[true,true,null,"{\\"r\\":{\\"__proto__\\":{\\"x\\":\\"1\\"},\\"a\\":\\"2\\"}}"]' },
  });

  itBundled("bun/loader-xml-entry-point", {
    target: "bun",
    outfile: "",
    outdir: "/out",
    files: {
      "/feed.xml": `<?xml version="1.0"?><feed><entry id="1">one</entry><entry id="2">two</entry></feed>`,
    },
    entryPoints: ["/feed.xml"],
    entryNaming: "[dir]/[name]-[hash].[ext]",
    onAfterBundle(api) {
      const jsFile = readdirSync(api.outdir).find(x => x.endsWith(".js"))!;
      const module = require(join(api.outdir, jsFile));
      expect(module.default).toStrictEqual({
        feed: {
          entry: [
            { "@id": "1", "#text": "one" },
            { "@id": "2", "#text": "two" },
          ],
        },
      });
    },
  });

  itBundled("bun/loader-xml-syntax-error", {
    target: "bun",
    files: {
      "/entry.ts": /* js */ `
    import data from './bad.xml';
    console.log(data);
  `,
      "/bad.xml": `<config>\n  <port>8080</bad>\n</config>`,
    },
    bundleErrors: {
      "/bad.xml": ["Expected closing tag </port> but found </bad>"],
    },
  });

  // The CSS-modules lazy export builds its object through `E::Object::put`.
  itBundled("bun/loader-css-module-proto-class-is-own-property", {
    target: "bun",
    outdir: "/out",
    files: {
      "/entry.ts": /* js */ `
    import styles from './styles.module.css';
    const out = [
      Object.getPrototypeOf(styles) === Object.prototype,
      Object.hasOwn(styles, "__proto__"),
      typeof styles.a === "string",
    ];
    console.write(JSON.stringify(out));
  `,
      "/styles.module.css": `.__proto__ { color: red; }\n.a { color: blue; }\n`,
    },
    run: { stdout: "[true,true,true]" },
  });

  itBundled("bun/wasm-is-copied-to-outdir", {
    target: "bun",
    outdir: "/out",

    files: {
      "/entry.ts": /* js */ `
    import wasm from './add.wasm';
    import { join } from 'path';
    const { instance } = await WebAssembly.instantiate(await Bun.file(join(import.meta.dir, wasm)).arrayBuffer());
    console.log(instance.exports.add(1, 2));
  `,
      "/add.wasm": fs.readFileSync(join(import.meta.dir, "fixtures", "add.wasm")),
    },
    run: {
      stdout: "3",
    },
  });

  // (a Windows checkout may have given the fixture CRLF line endings; the harness compares LF-normalized output)
  const moon = (
    await Bun.file(
      fileURLToPath(import.meta.resolve("../js/bun/util/text-loader-fixture-text-file.backslashes.txt")),
    ).text()
  ).replaceAll("\r\n", "\n");

  // https://github.com/oven-sh/bun/issues/3449
  itBundled("bun/loader-text-file-#3449", {
    target: "bun",
    outfile: "",
    outdir: "/out",

    files: {
      "/entry.ts": /* js */ `
    import first from './1.boo' with {type: "text"};
    console.write(first);
  `,
      "/1.boo": moon,
    },
    run: {
      stdout: moon,
    },
  });

  const loaders: Loader[] = ["wasm", "json", "file" /* "napi" */, "text"];
  const exts = ["wasm", "json", "lmao" /*  ".node" */, "txt"];
  for (let i = 0; i < loaders.length; i++) {
    const loader = loaders[i];
    const ext = exts[i];
    itBundled(`bun/loader-copy-file-entry-point-with-onLoad-${loader}`, {
      target: "bun",
      outdir: "/out",
      files: {
        [`/entry.${ext}`]: /* js */ `{ "hello": "friends" }`,
      },
      entryNaming: "[dir]/[name]-[hash].[ext]",
      plugins(builder) {
        builder.onLoad({ filter: new RegExp(`.${loader}$`) }, async ({ path }) => {
          const result = await Bun.file(path).text();
          return { contents: result, loader };
        });
      },
      onAfterBundle(api) {
        const jsFile = readdirSync(api.outdir).find(x => x.endsWith(".js"))!;
        const module = require(join(api.outdir, jsFile));

        if (loader === "json") {
          expect(module.default).toStrictEqual({ hello: "friends" });
        } else if (loader === "text") {
          expect(module.default).toStrictEqual('{ "hello": "friends" }');
        } else {
          api.assertFileExists(join("out", module.default));
        }
      },
    });
  }

  for (let i = 0; i < loaders.length; i++) {
    const loader = loaders[i];
    const ext = exts[i];
    itBundled(`bun/loader-copy-file-entry-point-${loader}`, {
      target: "bun",
      outfile: "",
      outdir: "/out",
      files: {
        [`/entry.${ext}`]: /* js */ `{ "hello": "friends" }`,
      },
      entryNaming: "[dir]/[name]-[hash].[ext]",
      onAfterBundle(api) {
        const jsFile = readdirSync(api.outdir).find(x => x.endsWith(".js"))!;
        const module = require(join(api.outdir, jsFile));

        if (loader === "json") {
          expect(module.default).toStrictEqual({ hello: "friends" });
        } else if (loader === "text") {
          expect(module.default).toStrictEqual('{ "hello": "friends" }');
        } else {
          api.assertFileExists(join("out", module.default));
        }
      },
    });
  }

  // `import addon from "./addon.node"` prints as `__require("./addon-[hash].node")`
  // in ESM output, so the chunk has to define the runtime helper.
  itBundled("bun/loader-napi-esm-runtime-require", {
    target: "bun",
    format: "esm",
    outdir: "/out",
    files: {
      "/entry.ts": /* js */ `
        import addon from "./addon.node";
        export default addon;
      `,
      "/addon.node": "not a real addon",
    },
    onAfterBundle(api) {
      const js = api.readFile("/out/entry.js");
      expect(js).toContain("var __require = import.meta.require;");
      expect(js).toMatch(/__require\("\.\/addon-[a-z0-9]+\.node"\)/);
    },
  });

  itBundled("loader/AssetEntryPointInlinedByStylesheet", {
    backend: "cli",
    outdir: "/out",
    entryPoints: ["/logo.png", "/style.css"],
    outputPaths: ["/out/logo.js", "/out/style.css"],
    files: {
      "/logo.png": "png bytes",
      "/style.css": `body { background: url("./logo.png"); }`,
    },
    onAfterBundle(api) {
      const png = readdirSync(api.outdir).find(x => x.endsWith(".png"))!;
      expect(api.readFile(join("/out", png))).toBe("png bytes");
      expect(api.readFile("/out/logo.js")).toContain(`"./${png}"`);
      expect(api.readFile("/out/style.css")).toContain(`url("data:image/png;base64,`);
    },
  });

  describe("handles empty files", () => {
    for (const target of ["bun", "node", "browser"] as const) {
      itBundled(`${target}/loader-empty-text-file`, {
        target: target,
        files: {
          "/entry.ts": /* js */ `
          import empty from './empty.txt' with {type: "text"};
          console.write(JSON.stringify(empty));
        `,
          "/empty.txt": "",
        },
        run: { stdout: '""' },
      });

      itBundled(`${target}/loader-empty-file-loader`, {
        target: target,
        outdir: "/out",
        files: {
          "/entry.ts": /* js */ `
          import empty from './empty.txt' with {type: "file"};
          export default empty;
        `,
          "/empty.txt": "",
        },
        onAfterBundle(api) {
          const jsFile = readdirSync(api.outdir).find(x => x.endsWith(".js"))!;
          const module = require(join(api.outdir, jsFile));
          api.assertFileExists(join("out", module.default));
        },
      });
    }
  });

  // Lazy-export modules (JSON, TOML, CSS modules, ...) used to crash the
  // printer when bundled with the dev server's module format.
  // https://github.com/oven-sh/bun/issues/31943
  describe("internal_bake_dev lazy exports", () => {
    itBundled("bake-dev/loader-json-default-import", {
      format: "internal_bake_dev",
      files: {
        "/entry.ts": /* js */ `
          import data from "./data.json";
          console.log(data.value);
        `,
        "/data.json": `{"value": 1}`,
      },
      onAfterBundle(api) {
        const output = api.readFile("/out.js");
        expect(output).toContain('"data.json"(hmr, module, exports) {');
        expect(output).toContain("module.exports = { value: 1 }");
        expect(output).toContain("import_data.default.value");
      },
    });

    itBundled("bake-dev/loader-json-named-and-star-import", {
      format: "internal_bake_dev",
      files: {
        "/entry.ts": /* js */ `
          import { value } from "./data.json";
          import * as ns from "./data.json";
          console.log(value, ns.value);
        `,
        "/data.json": `{"value": 1}`,
      },
      onAfterBundle(api) {
        const output = api.readFile("/out.js");
        expect(output).toContain('"data.json"(hmr, module, exports) {');
        expect(output).toContain("module.exports = { value: 1 }");
      },
    });

    itBundled("bake-dev/loader-json-require", {
      format: "internal_bake_dev",
      files: {
        "/entry.ts": /* js */ `
          const data = require("./data.json");
          console.log(data.value);
        `,
        "/data.json": `{"value": 1}`,
      },
      onAfterBundle(api) {
        const output = api.readFile("/out.js");
        expect(output).toContain('"data.json"(hmr, module, exports) {');
        expect(output).toContain("module.exports = { value: 1 }");
      },
    });

    itBundled("bake-dev/loader-json-entry-point", {
      format: "internal_bake_dev",
      files: {
        "/data.json": `{"value": 1}`,
      },
      entryPoints: ["/data.json"],
      onAfterBundle(api) {
        const output = api.readFile("/out.js");
        expect(output).toContain('"data.json"(hmr, module, exports) {');
        expect(output).toContain("module.exports = { value: 1 }");
      },
    });

    itBundled("bake-dev/loader-jsonc-default-import", {
      format: "internal_bake_dev",
      files: {
        "/entry.ts": /* js */ `
          import data from "./data.jsonc";
          console.log(data.value);
        `,
        "/data.jsonc": `{
          // comment
          "value": 1,
        }`,
      },
      onAfterBundle(api) {
        const output = api.readFile("/out.js");
        expect(output).toContain('"data.jsonc"(hmr, module, exports) {');
        expect(output).toContain("module.exports = {");
        expect(output).toContain("value: 1");
      },
    });

    itBundled("bake-dev/loader-toml-default-import", {
      format: "internal_bake_dev",
      files: {
        "/entry.ts": /* js */ `
          import data from "./data.toml";
          console.log(data.value);
        `,
        "/data.toml": `value = 1`,
      },
      onAfterBundle(api) {
        const output = api.readFile("/out.js");
        expect(output).toContain('"data.toml"(hmr, module, exports) {');
        expect(output).toContain("module.exports = {");
        expect(output).toContain("value: 1");
        expect(output).toContain("import_data.default.value");
      },
    });

    itBundled("bake-dev/loader-empty-cjs-import", {
      format: "internal_bake_dev",
      files: {
        "/entry.ts": /* js */ `
          import x from "./empty.cjs";
          console.log(x);
        `,
        "/empty.cjs": "",
      },
      onAfterBundle(api) {
        const output = api.readFile("/out.js");
        expect(output).toContain('"empty.cjs"(hmr, module, exports) {');
        expect(output).toContain("module.exports = {}");
      },
    });

    itBundled("bake-dev/loader-empty-mjs-import", {
      format: "internal_bake_dev",
      files: {
        "/entry.ts": /* js */ `
          import x from "./empty.mjs";
          console.log(x);
        `,
        "/empty.mjs": "",
      },
      onAfterBundle(api) {
        const output = api.readFile("/out.js");
        expect(output).toContain('"empty.mjs"(hmr, module, exports) {');
        expect(output).toContain("module.exports = undefined");
      },
    });

    // CSS imports are delivered out-of-band by the dev server, so the JS
    // chunk only contains the importing module. This used to panic while
    // linking the CSS file's lazy-export JS stub.
    itBundled("bake-dev/loader-css-module-import", {
      format: "internal_bake_dev",
      outdir: "/out",
      files: {
        "/entry.ts": /* js */ `
          import styles from "./styles.module.css";
          console.log(styles.foo);
        `,
        "/styles.module.css": `.foo { color: red; }`,
      },
      onAfterBundle(api) {
        const jsFile = readdirSync(api.outdir).find(x => x.endsWith(".js"))!;
        expect(api.readFile(join("/out", jsFile))).toContain('"entry.ts"');
        const cssFile = readdirSync(api.outdir).find(x => x.endsWith(".css"))!;
        expect(api.readFile(join("/out", cssFile))).toContain("color: red");
      },
    });
  });
});
