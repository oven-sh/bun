import { fileURLToPath, Loader } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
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

  // `bun run` hands a json-loader module to JSON.parse. The bundler reads the same text and nothing else.
  describe("json loader reads the text JSON.parse reads", () => {
    // Forms that JavaScript, JSONC or an earlier JSON parser of Bun accepts, and forms JSON has.
    const texts: string[] = [
      // numbers
      `{"a": 0x10}`,
      `[0X1F]`,
      `[0o17]`,
      `[0b101]`,
      `[0123]`,
      `[018]`,
      `[00]`,
      `[-01]`,
      `[1_000]`,
      `[1.0_1]`,
      `[1e1_0]`,
      `[.5]`,
      `[-.5]`,
      `[5.]`,
      `[5.e1]`,
      `[- 1]`,
      `[-\t1]`,
      `[+1]`,
      `[NaN]`,
      `[Infinity]`,
      `[-Infinity]`,
      `[1n]`,
      `[0x]`,
      `[1e]`,
      `[0, -0, 10, -10, 0.5, -0.5, 0e1, 0E+1, 1e5, 1E-5, 12.5e-1, 1e400, 123456789012345678901234567890]`,
      // strings
      `{"a": 'x'}`,
      `{'a': 1}`,
      `["\\x41"]`,
      `["\\v"]`,
      `["\\0"]`,
      `["\\8"]`,
      `["\\'"]`,
      `["\\u{41}"]`,
      `["\\a"]`,
      `["x\\\ny"]`,
      `["x\ty"]`,
      `["x\ny"]`,
      `["x\u2028y\u007f"]`,
      `["\\u00e9\\ud83d\\ude00\\n\\t\\"\\\\\\/\\b\\f\\r", "\\ud800"]`,
      // keywords
      `[\\u0074rue]`,
      `[True]`,
      `[undefined]`,
      `[nul]`,
      `[true, false, null]`,
      // whitespace
      `[\u00a01]`,
      `[1\u00a0]`,
      `[\x0b1]`,
      `[\x0c1]`,
      `[\u20281]`,
      `[\u20291]`,
      `[\u30001]`,
      `[\ufeff1]`,
      `\ufeff\ufeff[1]`,
      `\ufeff[1]`,
      ` \t\r\n[ 1 ,\r\n\t2 ]\r\n `,
      // the document
      ``,
      ` \n`,
      `\ufeff`,
      `{"a":1} {"b":2}`,
      `{"a":1} x`,
      `{"a":1},`,
      `{"a":1}]`,
      `[1]\0`,
      `"x"`,
      `1`,
      `null`,
      // JSONC
      `[1,]`,
      `{"a":1,}`,
      `{a:1}`,
      `// c\n[1]`,
      `[1] /* c */`,
      // objects
      `{"a":1,"a":2}`,
      `{"a":{"b":[false,{}],"":[]},"a b":"c"}`,
    ];

    // A json module drops one leading byte order mark, as a file read at run time does.
    const parse = (text: string) => JSON.parse(text.startsWith("\ufeff") ? text.slice(1) : text);
    const isJson = (text: string) => {
      try {
        parse(text);
        return true;
      } catch {
        return false;
      }
    };
    const accepted = texts.filter(isJson);
    const rejected = texts.filter(text => !isJson(text));
    const fileMap = (list: string[]) => Object.fromEntries(list.map((text, i) => [`/case${i}.json`, text]));
    const errors = (build: Bun.BuildOutput) => build.logs.filter(log => log.level === "error").map(log => log.message);
    // The value a bundle with one CommonJS entry point exports.
    const load = async (build: Bun.BuildOutput, dir: string, name: string) => {
      const file = join(dir, name + ".cjs");
      await Bun.write(file, await build.outputs[0].text());
      return require(file);
    };

    test("the sample has both kinds", () => {
      expect({ accepted: accepted.length, rejected: rejected.length }).toEqual({ accepted: 11, rejected: 62 });
    });

    test.concurrent("a text that JSON.parse takes has the value JSON.parse gives", async () => {
      using dir = tempDir("json-loader-values", {});
      const statements = accepted.map((_, i) => `import case${i} from "/case${i}.json";`);
      const imported = await Bun.build({
        entrypoints: ["/entry.js"],
        files: {
          "/entry.js": `${statements.join("\n")}\nexport default [${accepted.map((_, i) => `case${i}`).join(", ")}];`,
          ...fileMap(accepted),
        },
        format: "cjs",
        target: "bun",
        throw: false,
      });
      expect(errors(imported)).toEqual([]);
      const required = await Bun.build({
        entrypoints: ["/entry.js"],
        files: {
          "/entry.js": `module.exports = [${accepted.map((_, i) => `require("/case${i}.json")`).join(", ")}];`,
          ...fileMap(accepted),
        },
        format: "cjs",
        target: "bun",
        throw: false,
      });
      expect(errors(required)).toEqual([]);

      const fromImport = (await load(imported, String(dir), "imported")).default;
      const fromRequire = await load(required, String(dir), "required");
      // The order of the keys shows in the text only, and the sign of zero in the value only.
      const expected = accepted.map(text => JSON.stringify(parse(text)));
      const values = (exports: unknown[]) => exports.map(value => JSON.stringify(value));
      expect(values(fromImport)).toEqual(expected);
      expect(values(fromRequire)).toEqual(expected);
      expect(fromImport).toStrictEqual(accepted.map(parse));
      expect(fromRequire).toStrictEqual(accepted.map(parse));
    });

    test("Bun.Transpiler takes the same texts under the json loader", () => {
      const transpiler = new Bun.Transpiler();
      const takes = (read: (text: string) => unknown) => (text: string) => {
        try {
          read(text);
          return true;
        } catch {
          return false;
        }
      };
      // Bun.Transpiler throws for a warning too, and a key that comes twice has one.
      const taken = accepted.filter(text => text !== `{"a":1,"a":2}`);
      expect(texts.filter(takes(text => transpiler.transformSync(text, "json")))).toEqual(taken);
      expect(texts.filter(takes(text => transpiler.scan(text, "json")))).toEqual(taken);
    });

    test.concurrent("a text that JSON.parse refuses is a build error", async () => {
      const build = await Bun.build({
        entrypoints: ["/entry.js"],
        files: {
          "/entry.js": rejected.map((_, i) => `import "/case${i}.json";`).join("\n"),
          ...fileMap(rejected),
        },
        target: "bun",
        throw: false,
      });
      expect(build.success).toBe(false);
      const files = new Set(
        build.logs.filter(log => log.level === "error").map(log => (log.position?.file ?? "").replaceAll("\\", "/")),
      );
      const withoutError = rejected.filter((_, i) => ![...files].some(file => file.endsWith(`/case${i}.json`)));
      expect(withoutError).toEqual([]);
    });

    test.concurrent("the error names what is not JSON", async () => {
      const messages: [string, string][] = [
        [`{"a": 0x10}`, "Unexpected 0x10"],
        [`{"a": 0123}`, "Unexpected 0123"],
        [`{"a": 1_000}`, "Unexpected 1_000"],
        [`{"a": .5}`, "Unexpected .5"],
        [`{"a": 1.}`, "Unexpected 1."],
        [`{"a": - 1}`, "Unexpected -"],
        [`{"a": 'x'}`, "JSON strings must use double quotes"],
        [`{'a': 1}`, "JSON strings must use double quotes"],
        [`{"a": \\u0074rue}`, "Unexpected \\u0074rue"],
        [`{"a":1} {"b":2}`, "Unexpected {"],
        [``, "Unexpected end of file"],
        [` \n`, "Unexpected end of file"],
      ];
      for (const [text, message] of messages) {
        const build = await Bun.build({
          entrypoints: ["/entry.js"],
          files: { "/entry.js": `import "/data.json";`, "/data.json": text },
          throw: false,
        });
        expect({ text, errors: errors(build) }).toEqual({ text, errors: [message] });
      }
    });

    test.concurrent("jsonc, package.json and tsconfig.json keep the JavaScript literals", async () => {
      const literals = `{"a": 0x10, "b": 0o17, "c": 0b101, "d": 0123, "e": 1_000, "f": .5, "g": 1., "h": - 1, 'i': 'single', "j": "\\x41\\v", "k": \\u0074rue,\u00a0/* c */}`;
      const value = { a: 16, b: 15, c: 5, d: 83, e: 1000, f: 0.5, g: 1, h: -1, i: "single", j: "A\v", k: true };
      using dir = tempDir("json-loader-lenient", {});
      const build = await Bun.build({
        entrypoints: ["/project/entry.js"],
        files: {
          "/project/entry.js": `
            import jsonc from "./data.jsonc";
            import pkg from "./package.json";
            import tsconfig from "./tsconfig.json";
            import attribute from "./data.txt" with { type: "jsonc" };
            import blank from "./blank.jsonc";
            export default [jsonc, pkg, tsconfig, attribute, blank];
          `,
          "/project/data.jsonc": literals,
          "/project/package.json": literals,
          "/project/tsconfig.json": literals,
          "/project/data.txt": literals,
          "/project/blank.jsonc": " \n",
        },
        format: "cjs",
        target: "bun",
        throw: false,
      });
      expect(errors(build)).toEqual([]);
      expect((await load(build, String(dir), "lenient")).default).toEqual([value, value, value, value, {}]);
    });

    test.concurrent("the loader decides, not the way the module is reached", async () => {
      using dir = tempDir("json-loader-shapes", {
        "bad.json": `{"a": 0x10}`,
        "bad.txt": `{"a": 'x'}`,
        "good.json": `{"a": 16}`,
        "bom.json": `\ufeff{"a": 16}`,
        "two-boms.json": `\ufeff\ufeff{"a": 16}`,
      });
      const onDisk = (file: string, attribute = "") =>
        Bun.build({
          entrypoints: ["/entry.js"],
          files: {
            "/entry.js": `import value from ${JSON.stringify(join(String(dir), file))}${attribute}; export default value;`,
          },
          format: "cjs",
          target: "bun",
          throw: false,
        });
      const inMemory = (text: string) =>
        Bun.build({
          entrypoints: ["/entry.js"],
          files: { "/entry.js": `import value from "/data.json"; export default value;`, "/data.json": text },
          format: "cjs",
          target: "bun",
          throw: false,
        });
      const fromPlugin = (contents: string) =>
        Bun.build({
          entrypoints: ["/entry.js"],
          files: { "/entry.js": `import value from "virtual:data"; export default value;` },
          format: "cjs",
          target: "bun",
          throw: false,
          plugins: [
            {
              name: "virtual json",
              setup(build) {
                build.onResolve({ filter: /^virtual:data$/ }, () => ({ path: "data", namespace: "virtual" }));
                build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents, loader: "json" }));
              },
            },
          ],
        });
      const fromDataUrl = (text: string) =>
        Bun.build({
          entrypoints: ["/entry.js"],
          files: {
            "/entry.js": `import value from ${JSON.stringify("data:application/json," + encodeURIComponent(text))}; export default value;`,
          },
          format: "cjs",
          target: "bun",
          throw: false,
        });
      let outputs = 0;
      const outcome = async (pending: Promise<Bun.BuildOutput>) => {
        const build = await pending;
        return build.success ? (await load(build, String(dir), `out${outputs++}`)).default : errors(build);
      };

      expect({
        disk: await outcome(onDisk("good.json")),
        diskRefused: await outcome(onDisk("bad.json")),
        diskWithMark: await outcome(onDisk("bom.json")),
        diskWithTwoMarks: await outcome(onDisk("two-boms.json")),
        attribute: await outcome(onDisk("bad.txt", ` with { type: "json" }`)),
        memory: await outcome(inMemory(`{"a": 16}`)),
        memoryRefused: await outcome(inMemory(`{"a": 0x10}`)),
        memoryWithMark: await outcome(inMemory(`\ufeff{"a": 16}`)),
        memoryWithTwoMarks: await outcome(inMemory(`\ufeff\ufeff{"a": 16}`)),
        plugin: await outcome(fromPlugin(`{"a": 16}`)),
        pluginRefused: await outcome(fromPlugin(`{"a": 0x10}`)),
        pluginWithMark: await outcome(fromPlugin(`\ufeff{"a": 16}`)),
        pluginWithTwoMarks: await outcome(fromPlugin(`\ufeff\ufeff{"a": 16}`)),
        dataUrl: await outcome(fromDataUrl(`{"a": 16}`)),
        dataUrlRefused: await outcome(fromDataUrl(`{"a": 0x10}`)),
        dataUrlWithMark: await outcome(fromDataUrl(`\ufeff{"a": 16}`)),
      }).toEqual({
        disk: { a: 16 },
        diskRefused: ["Unexpected 0x10"],
        diskWithMark: { a: 16 },
        diskWithTwoMarks: ["Unexpected \ufeff"],
        attribute: ["JSON strings must use double quotes"],
        memory: { a: 16 },
        memoryRefused: ["Unexpected 0x10"],
        memoryWithMark: { a: 16 },
        memoryWithTwoMarks: ["Unexpected \ufeff"],
        plugin: { a: 16 },
        pluginRefused: ["Unexpected 0x10"],
        pluginWithMark: { a: 16 },
        pluginWithTwoMarks: ["Unexpected \ufeff"],
        dataUrl: { a: 16 },
        dataUrlRefused: ["Unexpected 0x10"],
        dataUrlWithMark: { a: 16 },
      });
    });

    test.concurrent("bun run, bun build and bun build --no-bundle agree", async () => {
      using dir = tempDir("json-loader-cli", {
        "good.json": `{"a": [16, 0.5, -1], "b": "x"}`,
        "bad.json": `{"a": 0123, "b": 0x10, "c": 1_000, "d": .5, "e": - 1}`,
        "blank.json": ` \n`,
        "empty.json": ``,
        "two-values.json": `[1] [2]`,
        "no-break-space.json": `[\u00a01]`,
        "tsconfig.json": `{\n  // a comment\n  "compilerOptions": {"strict": true,},\n}`,
        "bunfig.json": `{\n  // a comment\n  'console': { "depth": 0x1, },\n}`,
        "depth.js": `console.log({ a: { b: { c: 1 } } });`,
        "good.js": `import value from "./good.json"; console.log(JSON.stringify(value));`,
        "bad.js": `import value from "./bad.json"; console.log(JSON.stringify(value));`,
        "blank.js": `import value from "./blank.json"; console.log(JSON.stringify(value));`,
      });
      const run = async (...args: string[]) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...args],
          env: bunEnv,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr, exitCode };
      };
      const printRefused = Promise.all(
        ["empty.json", "two-values.json", "no-break-space.json"].map(file => run("build", "--no-bundle", file)),
      );
      const withConfig = run("--config=bunfig.json", "depth.js");
      const [runGood, runBad, runBlank, buildGood, buildBad, buildBlank, printGood, printBad, printBlank, printConfig] =
        await Promise.all([
          run("good.js"),
          run("bad.js"),
          run("blank.js"),
          run("build", "good.js", "--outfile=good.out.js").then(() => run("good.out.js")),
          run("build", "bad.js", "--outfile=bad.out.js"),
          run("build", "blank.js", "--outfile=blank.out.js"),
          run("build", "--no-bundle", "good.json"),
          run("build", "--no-bundle", "bad.json"),
          run("build", "--no-bundle", "blank.json"),
          run("build", "--no-bundle", "tsconfig.json"),
        ]);

      expect(runGood).toEqual({ stdout: `{"a":[16,0.5,-1],"b":"x"}\n`, stderr: "", exitCode: 0 });
      expect(buildGood).toEqual(runGood);
      expect(printGood.stdout).toContain("[16, 0.5, -1]");
      expect(printGood.exitCode).toBe(0);

      expect(runBad.stderr).toContain("JSON Parse error");
      expect(buildBad.stderr).toContain("error: Unexpected 0123");
      expect(printBad.stderr).toContain("error: Unexpected 0123");
      expect(runBlank.stderr).toContain("JSON Parse error");
      expect(buildBlank.stderr).toContain("error: Unexpected end of file");
      expect(printBlank.stderr).toContain("error: Unexpected end of file");
      expect([runBad, buildBad, printBad, runBlank, buildBlank, printBlank].map(result => result.exitCode)).toEqual([
        1, 1, 1, 1, 1, 1,
      ]);

      expect(
        (await printRefused).map(({ stdout, stderr, exitCode }) => ({
          stdout,
          exitCode,
          error: /error: .*/.exec(stderr)?.[0],
        })),
      ).toEqual([
        { stdout: "", exitCode: 1, error: "error: Unexpected end of file" },
        { stdout: "", exitCode: 1, error: "error: Unexpected [" },
        { stdout: "", exitCode: 1, error: "error: Unexpected \u00a01" },
      ]);

      expect(printConfig.stdout).toContain("strict: true");
      expect(printConfig.exitCode).toBe(0);
      // A config file in JSON is JSONC with the JavaScript literals: a depth of 0x1 shows one level less.
      expect(await withConfig).toEqual({
        stdout: "{\n  a: {\n    b: [Object ...],\n  },\n}\n",
        stderr: "",
        exitCode: 0,
      });
    });
  });
});
