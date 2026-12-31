import { fileURLToPath, Loader } from "bun";
import { describe, expect } from "bun:test";
import fs, { readdirSync } from "node:fs";
import { join } from "path";
import { itBundled } from "./expectBundled";

describe("bundler", async () => {
  itBundled("loader/ImportKeyThatCannotBeDeclared", {
    files: {
      "/entry.js": `import { arguments as a, await as b, eval as c } from "./data.json"; console.log(a, b, c);`,
      "/data.json": `{ "arguments": 1, "await": 2, "eval": 3 }`,
    },
    outfile: "/out.mjs",
    run: { stdout: "1 2 3" },
  });
  describe("export * from a data file", () => {
    for (const [extension, contents] of [
      ["json", `{ "a": [1], "b-c": 2, "default": 3, "own": 4 }`],
      ["toml", `a = [1]\nb-c = 2\ndefault = 3\nown = 4`],
      ["yaml", `a: [1]\nb-c: 2\ndefault: 3\nown: 4`],
    ]) {
      itBundled(`loader/ExportStar-${extension}`, {
        files: {
          "/entry.js": /* js */ `
            import * as ns from "./outer.js";
            import { a } from "./outer.js";
            import data from "./data.${extension}";
            console.log(JSON.stringify(Object.entries(ns).sort()), a === data.a);
          `,
          "/outer.js": `export * from "./inner.js";`,
          "/inner.js": `export * from "./data.${extension}"; export const own = 5;`,
          [`/data.${extension}`]: contents,
        },
        run: { stdout: `[["a",[1]],["b-c",2],["own",5]] true` },
      });
    }
    for (const format of ["esm", "cjs"] as const) {
      itBundled(`loader/ExportStarInEntryPoint-${format}`, {
        files: {
          "/entry.js": `export * from "./data.json";`,
          "/data.json": `{ "a": 1, "b-c": 2, "class": 3, "arguments": 4, "await": 5, "eval": 6 }`,
        },
        format,
        runtimeFiles: { "/test.js": `console.log(JSON.stringify(Object.entries(require("./out.js")).sort()));` },
        run: { file: "/test.js", stdout: `[["a",1],["arguments",4],["await",5],["b-c",2],["class",3],["eval",6]]` },
      });
    }
    for (const splitting of [false, true]) {
      itBundled(`loader/ExportStarInLazyModule${splitting ? "-splitting" : ""}`, {
        files: {
          "/entry.js": /* js */ `
            import { a } from "./data.json";
            import("./star.js").then(ns => console.log(JSON.stringify(Object.entries(ns).sort()), ns.a === a));
          `,
          "/star.js": `export * from "./data.json";`,
          "/data.json": `{ "a": [1], "b": 2 }`,
        },
        splitting,
        outdir: "/out",
        run: { file: "/out/entry.js", stdout: `[["a",[1]],["b",2]] true` },
      });
    }
    itBundled("loader/ExportStarFromCSSModule", {
      files: {
        "/entry.js": /* js */ `
          import * as ns from "./star.js";
          import styles from "./styles.module.css";
          console.log(Object.keys(ns).sort().join(), ns.a === styles.a, ns["b-c"] === styles["b-c"]);
        `,
        "/star.js": `export * from "./styles.module.css";`,
        "/styles.module.css": `.a { color: red } .b-c { composes: a; color: blue }`,
      },
      outdir: "/out",
      run: { file: "/out/entry.js", stdout: "a,b-c true true" },
    });
    itBundled("loader/ExportStarInCycle", {
      files: {
        "/entry.js": `import "./first.js"; import { a } from "./second.js"; console.log(a);`,
        "/first.js": `export * from "./second.js"; export * from "./data.json";`,
        "/second.js": `export * from "./first.js";`,
        "/data.json": `{ "a": 1, "unused": "REMOVE" }`,
      },
      dce: true,
      run: { stdout: "1" },
    });
    for (const [name, first, second, stdout] of [
      ["BeforeSameName", "./data.json", "./version.mjs", "2 3"],
      ["AfterSameName", "./version.mjs", "./data.json", "2 3"],
      ["NextToCommonJS", "./data.json", "./other.cjs", "1 3"],
      ["ThroughCommonJS", "./data.cjs", "./version.mjs", "2 undefined"],
      ["ThroughCommonJSNextToCommonJS", "./data.cjs", "./version.cjs", "2 undefined"],
      ["ThroughUnwrappedCommonJS", "react", "./version.mjs", "2 undefined"],
    ]) {
      itBundled(`loader/ExportStar${name}`, {
        files: {
          "/entry.js": /* js */ `
            import { direct, version } from "./star.js";
            import * as ns from "./star.js";
            console.log(direct, version, { ...ns }.key);
          `,
          "/star.js": `export * from "${first}"; export * from "${second}"; export * from "./direct.json";`,
          "/direct.json": `{ "direct": true }`,
          "/data.json": `{ "version": 1, "key": 3 }`,
          "/data.cjs": `module.exports = require("./data.json");`,
          "/node_modules/react/index.js": `globalThis.loaded = true; module.exports = require("../../data.json");`,
          "/version.mjs": `export const version = 2;`,
          "/version.cjs": `module.exports = Object.freeze({ version: 2 });`,
          "/other.cjs": `module.exports = Object.freeze({ other: 4 });`,
        },
        run: { stdout: `true ${stdout}` },
      });
    }
    itBundled("loader/ExportStarThroughCommonJSParsedEarlier", {
      files: {
        "/entry.js": `import "./data.cjs"; import * as ns from "./star.js"; console.log(Object.keys(ns).join());`,
        "/star.js": `export * from "./data.cjs"; export * from "./direct.json";`,
        "/direct.json": `{ "direct": true }`,
        "/data.cjs": `module.exports = require("./data.json");`,
        "/data.json": `{ "key": 3 }`,
      },
      plugins(builder) {
        builder.onLoad({ filter: /star\.js$/ }, async ({ path, defer }) => {
          await defer();
          return { contents: await Bun.file(path).text(), loader: "js" };
        });
      },
      run: { stdout: "direct" },
    });
    itBundled("loader/ExportStarKeyNamedGlobalThis", {
      files: {
        "/entry.js": `import { $ } from "bun"; export * from "./data.json"; console.log(typeof $);`,
        "/data.json": `{ "globalThis": false, "other": 1 }`,
      },
      target: "bun",
      runtimeFiles: { "/test.js": `console.log(require("./out.js").globalThis);` },
      run: { file: "/test.js", stdout: "function\nfalse" },
    });
    itBundled("loader/ExportStarInitializesWrappedFile", {
      files: {
        "/entry.js": `import { a } from "pkg"; console.log(a[0]); globalThis.load = () => import("./lazy.js");`,
        "/lazy.js": `export { a } from "pkg/data.json";`,
        "/node_modules/pkg/package.json": `{ "sideEffects": false }`,
        "/node_modules/pkg/index.js": `export * from "./data.json";`,
        "/node_modules/pkg/data.json": `{ "a": [1] }`,
      },
      run: { stdout: "1" },
    });
    itBundled("loader/ExportStarLeavesOutAmbiguousKey", {
      files: {
        "/entry.js": `import * as ns from "./star.js"; console.log(Object.keys(ns).sort().join());`,
        "/star.js": `export * from "./a.json"; export * from "./b.json"; export * from "./array.json";`,
        "/a.json": `{ "a": 1, "both": 1 }`,
        "/b.json": `{ "b": 2, "both": 2 }`,
        "/array.json": `[1]`,
      },
      run: { stdout: "a,b" },
    });
  });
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
        builder.onLoad({ filter: new RegExp(`\\.${ext}$`) }, async ({ path }) => {
          const result = await Bun.file(path).text();
          return { contents: result.replace("friends", "plugin"), loader };
        });
      },
      onAfterBundle(api) {
        const jsFile = readdirSync(api.outdir).find(x => x.endsWith(".js"))!;
        const module = require(join(api.outdir, jsFile));

        if (loader === "json") {
          expect(module.default).toStrictEqual({ hello: "plugin" });
        } else if (loader === "text") {
          expect(module.default).toStrictEqual('{ "hello": "plugin" }');
        } else {
          api.expectFile(join("out", module.default)).toBe('{ "hello": "plugin" }');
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

  for (const target of ["node", "browser", "bun"] as const) {
    for (const bundling of [true, false]) {
      itBundled(`${target}/external-import-attributes-${bundling ? "bundle" : "no-bundle"}`, {
        target,
        bundling,
        minifyWhitespace: !bundling,
        external: bundling ? ["pkg"] : undefined,
        outfile: "/out.mjs",
        files: {
          "/entry.js": /* js */ `
            import a from "pkg/a.json" with { type: "json" };
            export { default as b } from "pkg/a.json" assert { type: "json" };
            export * as c from "pkg/a.json" with { type: "json" };
            export * from "pkg/a.json" with { type: "json" };
            export { a };
          `,
        },
        runtimeFiles: {
          "/node_modules/pkg/a.json": `1`,
          "/test.mjs": `import { a, b, c } from "./out.mjs"; console.log([a, b, c.default].join());`,
        },
        run: { file: "/test.mjs", runtime: target === "bun" && bundling ? "bun" : "node", stdout: "1,1,1" },
      });
    }
  }

  itBundled("bun/external-re-export-of-json-with-comments", {
    target: "bun",
    external: ["pkg"],
    files: { "/entry.js": `export { default } from "pkg/tsconfig.json" with { type: "json" };` },
    runtimeFiles: {
      "/node_modules/pkg/tsconfig.json": `{ "a": /* comment */ 1 }`,
      "/test.js": `import config from "./out.js"; console.log(config.a);`,
    },
    run: { file: "/test.js", stdout: "1" },
  });

  itBundled("node/external-import-with-a-type-of-bun", {
    target: "node",
    external: ["pkg"],
    outfile: "/out.mjs",
    files: {
      "/entry.js": /* js */ `
        import a from "pkg/a.mjs" with { type: "js" };
        import "pkg/a.mjs" with { type: "text" };
        import "pkg/a.mjs" with { type: "javascript" };
        import "pkg/a.mjs" with { runtime: "shared" };
        export { default } from "pkg/a.mjs" with { type: "file" };
        console.log(a);
      `,
    },
    runtimeFiles: { "/node_modules/pkg/a.mjs": `export default "a"` },
    run: { runtime: "node", stdout: "a" },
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
  describe("import phases", () => {
    const files = {
      "/entry.js": /* js */ `
        import defer * as a from "pkg";
        import source b from "pkg";
        console.log(a.x, b, import.defer("pkg"), import.source("pkg"));
      `,
      "/node_modules/pkg/index.js": `export let x = 1; export default 2;`,
    };
    itBundled("phases/external", {
      files,
      external: ["pkg"],
      minifyWhitespace: true,
      onAfterBundle: api =>
        api
          .expectFile("/out.js")
          .toBe(
            `import defer*as a from"pkg";import source b from"pkg";console.log(a.x,b,import.defer("pkg"),import.source("pkg"));\n`,
          ),
    });
    for (const [format, why] of [
      ["esm", "unless they are external"],
      ["cjs", `with the "cjs" output format`],
      ["iife", `with the "iife" output format`],
    ] as const) {
      itBundled(`phases/unsupported-${format}`, {
        files: { ...files, "/entry.js": files["/entry.js"].replace("import defer", "import") },
        format,
        external: format === "esm" ? [] : ["pkg"],
        bundleErrors: {
          "/entry.js": ["source phase", "deferred", "source phase"].map(phase =>
            format === "esm" && phase === "source phase"
              ? `Cannot import the source of "pkg" because it does not load as a WebAssembly file`
              : `Bundling ${phase} imports is not supported ${why}`,
          ),
        },
      });
    }
    itBundled("phases/deferred-and-disabled-does-not-warn", {
      backend: "cli",
      target: "browser",
      files: { "/entry.js": `import defer * as fs from "node:fs"; console.log(fs.readFile);` },
      run: { stdout: "undefined" },
    });
    itBundled("phases/deferred-is-eager", {
      backend: "cli",
      files: {
        "/entry.js": `import defer * as a from "pkg"; console.log(a.x);`,
        "/node_modules/pkg/index.js": `import defer * as b from "./b.js"; export let x = b.x;`,
        "/node_modules/pkg/b.js": `export let x = 1;`,
      },
      bundleWarnings: {
        "/entry.js": [
          "Bundling deferred imports is not supported unless they are external, so this module is evaluated eagerly",
        ],
      },
      run: { stdout: "1" },
    });
  });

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

    itBundled("bake-dev/loader-css-module-require", {
      format: "internal_bake_dev",
      files: {
        "/entry.ts": `console.log(require("./a.module.css"));`,
        "/a.module.css": `.button { color: red }`,
      },
      outdir: "/out",
      onAfterBundle(api) {
        api.expectFile("/out/entry.js").toContain('button: "button_');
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

  // Command-line tools in node_modules/.bin have no extension.
  for (const [program, hashbang] of [
    ["node", "#!/usr/bin/env node"],
    ["bun", "#!/usr/local/bin/bun run"],
  ]) {
    for (const compile of [false, true]) {
      itBundled(`loader/entry-without-extension-run-by-${program}${compile ? "-compiled" : ""}`, {
        target: "bun",
        compile,
        files: {
          "/tool": `${hashbang}\nimport { name } from "./name";\nconsole.log("run by", name);\n`,
          "/name.js": `export const name = "${program}";`,
        },
        entryPoints: ["/tool"],
        run: { stdout: `run by ${program}` },
      });
    }
  }

  itBundled("loader/entry-without-extension-that-is-no-script-is-copied", {
    target: "bun",
    outdir: "/out",
    files: { "/LICENSE": "#!/bin/sh\nno script of ours\n" },
    entryPoints: ["/LICENSE"],
    outputPaths: ["/out/LICENSE.js"],
    onAfterBundle(api) {
      const copied = readdirSync(api.outdir).find(it => it.startsWith("LICENSE-"))!;
      expect(api.readFile(join("/out", copied))).toContain("no script of ours");
    },
  });
});

describe("source phase imports", () => {
  // (module (func (export "run") (param i32 i32) (result i32) local.get 0 local.get 1 <operator>))
  const wasmOf = (operator: string) =>
    Buffer.from(
      `\0asm\x01\0\0\0\x01\x07\x01\x60\x02\x7f\x7f\x01\x7f\x03\x02\x01\0\x07\x07\x01\x03run\0\0\x0a\x09\x01\x07\0\x20\0\x20\x01${operator}\x0b`,
    );
  const [add, sub, mul] = [wasmOf("\x6a"), wasmOf("\x6b"), wasmOf("\x6c")];
  // (module (global (export "s") (import "wasm:js/string-constants" "hi") externref))
  const strings = Buffer.from(
    "\0asm\x01\0\0\0\x02\x20\x01\x18wasm:js/string-constants\x02hi\x03\x6f\0\x07\x05\x01\x01s\x03\0",
  );
  const everyForm = {
    "/entry.js": /* js */ `
      import source add from "./wasm/add.wasm";
      import source sub from "./wasm/sub.bin" with { type: "wasm" };
      import source strings from "./wasm/strings.wasm";
      import path from "./wasm/add.wasm";
      import { shared } from "./lib.js";
      import load from "./load.cjs";
      const run = module => new WebAssembly.Instance(module).exports.run(3, 4);
      console.log(run(add), run(sub), run(await import.source("./wasm/mul.wasm")), typeof path);
      console.log(add === shared, add === await load(), add === (await import("./lazy.js")).lazy);
      console.log(sub === await import.source("./wasm/sub.bin", { with: { type: "wasm" } }));
      const { default: none } = await import.source("./wasm/mul.wasm");
      console.log(none, new WebAssembly.Instance(strings, {}).exports.s.value);
      await import.source("./wasm/mul.wasm");
      console.log(await import.source("./wasm/invalid.wasm").catch(error => error.name));
    `,
    "/lib.js": `import source shared from "./wasm/add.wasm"; export { shared };`,
    "/lazy.js": `import source lazy from "./wasm/add.wasm"; export { lazy };`,
    "/load.cjs": `module.exports = () => import.source("./wasm/add.wasm");`,
    "/wasm/add.wasm": add,
    "/wasm/sub.bin": sub,
    "/wasm/mul.wasm": mul,
    "/wasm/strings.wasm": strings,
    "/wasm/invalid.wasm": add.subarray(0, 12),
  };
  const stdout = "7 -1 12 string\ntrue true true\ntrue\nundefined hi\nCompileError";
  const oneImport = {
    "/entry.js": `import source add from "./add.wasm"; console.log(new WebAssembly.Instance(add).exports.run(3, 4));`,
    "/add.wasm": add,
  };

  for (const target of ["bun", "node", "browser"] as const) {
    for (const [name, options] of Object.entries({
      plain: {},
      splitting: { splitting: true, sourceMap: "linked" as const },
      minify: { minifySyntax: true, minifyWhitespace: true, minifyIdentifiers: true },
    })) {
      itBundled(`source-phase/${target}+${name}`, {
        ...options,
        target,
        files: everyForm,
        outdir: "/out",
        onAfterBundle(api) {
          fs.rmSync(api.join("wasm"), { recursive: true });
          const outputs = fs.readdirSync(api.outdir);
          const copies = outputs.filter(file => file.endsWith(".wasm")).map(file => file.split("-")[0]);
          expect(copies.sort()).toEqual(["add", "invalid", "mul", "strings", "sub"]);
          const code = outputs.filter(file => file.endsWith(".js")).map(file => api.readFile("/out/" + file));
          expect(/import[ .]source/.test(code.join())).toBe(target !== "browser");
        },
        run: { stdout },
      });
    }
  }
  for (const bytecode of [false, true]) {
    itBundled(`source-phase/compile${bytecode ? "+bytecode" : ""}`, {
      compile: true,
      format: "esm",
      bytecode,
      files: everyForm,
      onAfterBundle: api => fs.rmSync(api.join("wasm"), { recursive: true }),
      run: { stdout },
    });
  }
  for (const [name, options] of Object.entries({
    bun: { target: "bun", outdir: "/out" },
    browser: { target: "browser", outdir: "/out", splitting: true },
    bytecode: { compile: true, format: "esm", bytecode: true },
  } as const)) {
    itBundled(`source-phase/${name}+each query is a module of its own`, {
      ...options,
      files: {
        "/entry.js": /* js */ `
          import source plain from "./add.wasm";
          import source first from "./add.wasm?v=1.0";
          const [again, second] = [await import.source("./add.wasm?v=1.0"), await import.source("./add.wasm?v=2.0")];
          console.log(first === again, first === plain, first === second, String(second));
        `,
        "/add.wasm": add,
      },
      run: { stdout: "true false false [object WebAssembly.Module]" },
    });
  }
  for (const target of ["bun", "browser"] as const) {
    itBundled(`source-phase/${target}+plugin that reads the suffix`, {
      target,
      files: {
        "/entry.js": /* js */ `
          import source a from "./op.wasm?sub";
          import source b from "./op.wasm?mul";
          import source c from "./op.wasm#mul";
          console.log([a, b, c].map(module => new WebAssembly.Instance(module).exports.run(3, 4)).join());
        `,
        "/op.wasm": add,
      },
      outdir: "/out",
      plugins(build) {
        build.onLoad({ filter: /\.wasm$/ }, ({ suffix }) => ({
          contents: suffix === "?sub" ? sub : mul,
          loader: "wasm",
        }));
      },
      run: { stdout: "-1,12,12" },
    });
    itBundled(`source-phase/${target}+file loader`, {
      target,
      files: oneImport,
      outdir: "/out",
      loader: { ".wasm": "file" },
      run: { stdout: "7" },
    });
    itBundled(`source-phase/${target}+plugin`, {
      target,
      files: { "/entry.js": oneImport["/entry.js"] },
      outdir: "/out",
      plugins(build) {
        build.onResolve({ filter: /\.wasm$/ }, () => ({ path: "generated", namespace: "virtual" }));
        build.onLoad({ filter: /./, namespace: "virtual" }, () => ({ contents: mul, loader: "wasm" }));
      },
      run: { stdout: "12" },
    });
    itBundled(`source-phase/${target}+names`, {
      target,
      files: {
        "/entry.js": /* js */ `
          import source a from "./a.wasm";
          import source b from "./a.simd" with { type: "wasm" };
          import source c from "./é日 #%20.wasm";
          console.log([a, b, c].map(module => new WebAssembly.Instance(module).exports.run(3, 4)).join());
        `,
        "/a.wasm": add,
        "/a.simd": sub,
        "/é日 #%20.wasm": mul,
      },
      outdir: "/out",
      assetNaming: "[name].[ext].bin",
      run: { stdout: "7,-1,12" },
    });
    itBundled(`source-phase/${target}+chunks in two directories`, {
      target,
      files: {
        "/pages/a.js": oneImport["/entry.js"].replace("./", "../"),
        "/b.js": `import url from "./add.wasm"; console.log(typeof url);`,
        "/add.wasm": add,
      },
      entryPoints: ["/pages/a.js", "/b.js"],
      outputPaths: ["/out/pages/a.js", "/out/b.js"],
      splitting: true,
      outdir: "/out",
      run: [
        { file: "/out/pages/a.js", stdout: "7" },
        { file: "/out/b.js", stdout: "string" },
      ],
    });
    itBundled(`source-phase/${target}+relative public path`, {
      target,
      files: oneImport,
      outdir: "/out",
      publicPath: "static/",
      metafile: "/meta.json",
      onAfterBundle: api => void expect(JSON.parse(api.readFile("/meta.json")).inputs).toContainKey("add.wasm"),
      run: { stdout: "7" },
    });
    itBundled(`source-phase/${target}+package that is required too`, {
      target,
      files: {
        "/entry.js": oneImport["/entry.js"].replace("./add.wasm", "pkg") + `require("pkg");`,
        "/node_modules/pkg/package.json": `{ "main": "index.js", "module": "add.wasm" }`,
        "/node_modules/pkg/index.js": `module.exports = 1;`,
        "/node_modules/pkg/add.wasm": add,
      },
      outdir: "/out",
      run: { stdout: "7" },
    });
    itBundled(`source-phase/${target}+hashbang`, {
      target,
      files: {
        "/entry.js": `#!/usr/bin/env bun\nimport source add from "./add.wasm"; import { shared } from "./lib.js"; console.log(add === shared);`,
        "/lib.js": `import source shared from "./add.wasm"; export { shared };`,
        "/add.wasm": add,
      },
      outdir: "/out",
      run: { stdout: "true" },
    });
    itBundled(`source-phase/${target}+one source behind two export stars`, {
      target,
      files: {
        "/entry.js": /* js */ `
          import { same } from "./all.js";
          import * as all from "./all.js";
          console.log(new WebAssembly.Instance(same).exports.run(3, 4), Object.keys(all).join());
        `,
        "/all.js": `export * from "./a.js"; export * from "./b.js"; export * from "./c.js";`,
        "/a.js": `import source same from "./add.wasm"; import source other from "./sub.wasm"; export { same, other };`,
        "/b.js": `import source same from "./add.wasm"; import source other from "./mul.wasm"; export { same, other };`,
        "/c.js": `export { same } from "./b.js";`,
        "/add.wasm": add,
        "/sub.wasm": sub,
        "/mul.wasm": mul,
      },
      outdir: "/out",
      run: { stdout: "7 same" },
    });
    itBundled(`source-phase/${target}+unused`, {
      target,
      files: {
        "/entry.js": `import { used } from "./lib.js"; console.log(used);`,
        "/lib.js": `import source add from "./add.wasm"; export const used = 1; export const unused = () => add;`,
        "/add.wasm": add,
      },
      outdir: "/out",
      onAfterBundle: api => api.expectFile("/out/entry.js").not.toContain(".wasm"),
      run: { stdout: "1" },
    });
    itBundled(`source-phase/${target}+no source`, {
      target,
      files: {
        "/entry.js": `import source a from "./dep.js";\nimport source b from "./add.wasm" with { type: "file" };\nconsole.log(a, b);`,
        "/dep.js": `export {};`,
        "/add.wasm": add,
      },
      outdir: "/out",
      bundleErrors: {
        "/entry.js": ["./dep.js", "./add.wasm"].map(
          path => `Cannot import the source of "${path}" because it does not load as a WebAssembly file`,
        ),
      },
    });
  }
  itBundled("source-phase/bun imports the copy on disk whatever the public path is", {
    target: "bun",
    files: { ...oneImport, "/entry.js": oneImport["/entry.js"] + `import url from "./add.wasm"; console.log(url);` },
    outdir: "/out",
    outputPaths: ["/out/js/entry.js"],
    entryNaming: "js/[name].[ext]",
    assetNaming: "assets/[name].[ext]",
    publicPath: "https://example.com/",
    metafile: "/meta.json",
    onAfterBundle(api) {
      expect(JSON.parse(api.readFile("/meta.json")).inputs["entry.js"].imports[0]).toEqual({
        path: "add.wasm",
        kind: "import-statement",
        original: "./add.wasm",
      });
    },
    run: { file: "/out/js/entry.js", stdout: "7\nhttps://example.com/assets/add.wasm" },
  });
  itBundled("source-phase/browser checks the response", {
    files: {
      "/entry.js": /* js */ `
        globalThis.fetch = async url => {
          console.log(String(url));
          return String(url).endsWith("add.wasm")
            ? new Response(new Uint8Array([${[...add]}]), { headers: { "Content-Type": "application/octet-stream" } })
            : new Response("", { status: 404 });
        };
        console.log((await import.source("./add.wasm")) instanceof WebAssembly.Module);
        console.log(await import.source("./mul.wasm").catch(String));
      `,
      "/add.wasm": add,
      "/mul.wasm": mul,
    },
    outdir: "/out",
    assetNaming: "[name].[ext]",
    publicPath: "https://example.com/",
    run: {
      stdout: `https://example.com/add.wasm\ntrue\nhttps://example.com/mul.wasm\nTypeError: Failed to fetch WebAssembly module "": 404`,
    },
  });
  itBundled("source-phase/a page serves the file that the server imports too, and no other", {
    target: "bun",
    files: {
      "/server.js": /* js */ `
        import source add from "./add.wasm";
        import source mul from "./mul.wasm";
        import page from "./index.html";
        console.log([add, mul].map(module => new WebAssembly.Instance(module).exports.run(3, 4)).join());
        console.log(page.files.filter(file => file.loader === "wasm").map(file => file.input).join());
      `,
      "/index.html": `<script type="module" src="./entry.js"></script>`,
      ...oneImport,
      "/mul.wasm": mul,
    },
    outdir: "/out",
    run: { stdout: "7,12\nadd.wasm" },
  });
  for (const [name, code] of Object.entries({
    "module.exports": `import source add from "./add.wasm"; module.exports = { add };`,
    "exports": `import source add from "./add.wasm"; exports.add = add;`,
    "indirect": `import { add } from "./lib.js"; module.exports = { add };`,
  })) {
    itBundled(`source-phase/browser+CommonJS importer+${name}`, {
      files: {
        "/entry.js": `import cjs from "./cjs.js"; console.log(cjs);`,
        "/cjs.js": code,
        "/lib.js": `import source add from "./add.wasm"; export { add };`,
        "/add.wasm": add,
      },
      outdir: "/out",
      bundleErrors: {
        "/cjs.js": ['This file is bundled as CommonJS, so it cannot depend on "import source" in a browser build'],
      },
    });
  }
  itBundled("source-phase/browser+call that nothing awaits", {
    files: {
      "/entry.js": `import.source("./add.wasm").then(module => console.log(String(module)));`,
      "/add.wasm": add,
    },
    outdir: "/out",
    splitting: true,
    define: { URL: "1" },
    metafile: "/meta.json",
    onAfterBundle(api) {
      const { inputs, outputs } = JSON.parse(api.readFile("/meta.json"));
      expect(outputs).toContainKey(inputs["entry.js"].imports[0].path);
      expect(inputs["wasm-source:add.wasm"].imports).toMatchObject([{ path: "add.wasm" }, { path: "bun:wrap" }]);
    },
    run: { stdout: "[object WebAssembly.Module]" },
  });
  for (const [name, options] of Object.entries({
    plain: {},
    minified: { splitting: true, minifySyntax: true, minifyIdentifiers: true, minifyWhitespace: true },
  })) {
    itBundled(`source-phase/browser+not a file of the bundle+${name}`, {
      ...options,
      files: {
        "/entry.js": /* js */ `
          import source add from "./add.wasm";
          import url from "./add.wasm";
          import source sub from "data:application/wasm;base64,${sub.toString("base64")}";
          import source mul from "https://example.com/mul.wasm";
          import { load } from "./load.cjs";
          console.log([add, sub, mul].map(module => new WebAssembly.Instance(module).exports.run(3, 4)).join());
          console.log(add === (await import.source(url)), mul === (await import.source("https://example.com/mul.wasm")));
          console.log(await load("https://example.com/late.wasm").catch(error => error.name));
          console.log(String(await load("https://example.com/late.wasm")));
          await import.source(url, console.log("options"));
          try {
            await import.source("./missing.wasm");
          } catch (error) {
            console.log(error.code);
          }
        `,
        "/load.cjs": `module.exports = { load: url => import.source(url) };`,
        "/add.wasm": add,
      },
      runtimeFiles: {
        "/run.js": /* js */ `
          const { fetch } = globalThis;
          let failures = 1;
          globalThis.fetch = async url => {
            if (!String(url).startsWith("https:")) return fetch(url);
            const status = String(url).endsWith("late.wasm") && failures-- > 0 ? 404 : 200;
            return new Response(Buffer.from("${mul.toString("base64")}", "base64"), { status });
          };
          await import("./out/entry.js");
        `,
      },
      outdir: "/out",
      onAfterBundle: api => api.expectFile("/out/entry.js").not.toMatch(/import[ .]source/),
      run: { file: "/run.js", stdout: "7,-1,12\ntrue true\nTypeError\n[object WebAssembly.Module]\noptions\nENOENT" },
    });
  }
  itBundled("source-phase/browser+options with side effects", {
    files: { "/entry.js": `import.source("./add.wasm", options());`, "/add.wasm": add },
    bundleWarnings: {
      "/entry.js": ["This import.source() is not bundled because its options may have side effects"],
    },
  });
  const required = { "/entry.js": `require("./lib.js");`, "/lib.js": oneImport["/entry.js"], "/add.wasm": add };
  itBundled("source-phase/bun+require", { target: "bun", files: required, outdir: "/out", run: { stdout: "7" } });
  itBundled("source-phase/browser+require", {
    files: required,
    outdir: "/out",
    bundleErrors: {
      "/entry.js": [
        'This require call is not allowed because the transitive dependency "wasm-source:add.wasm" contains a top-level await',
      ],
    },
  });
});
