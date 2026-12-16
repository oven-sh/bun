// Plugin tests concern plugins in development mode.
import { expect } from "bun:test";
import { isASAN, isDebug } from "harness";
import { devTest, emptyHtmlFile, minimalFramework } from "../bake-harness";

// Note: more in depth testing of plugins is done in test/bundler/bundler_plugin.test.ts
devTest("onResolve", {
  framework: minimalFramework,
  pluginFile: `
    import * as path from 'path';
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /trigger/ }, (args) => {
            return { path: path.join(import.meta.dirname, '/file.ts') };
          });
        },
      }
    ];
  `,
  files: {
    "file.ts": `
      export const value = 1;
    `,
    "routes/index.ts": `
      import { value } from 'trigger';

      export default function (req, meta) {
        return new Response('value: ' + value);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("value: 1");
  },
});
devTest("resolve() finds a new file", {
  framework: minimalFramework,
  pluginFile: `
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^~/ }, args => build.resolve('../lib/' + args.path.slice(1), args));
        },
      }
    ];
  `,
  files: {
    "lib/old.ts": `export default 'old';`,
    "routes/index.ts": `
      import value from '~old';
      export default () => new Response(value);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("old");
    await dev.write("lib/new.ts", `export default 'new';`);
    await dev.patch("routes/index.ts", { find: "~old", replace: "~new" });
    await dev.fetch("/").equals("new");
  },
});
devTest("a file that is saved with its importer gets the new pluginData", {
  framework: minimalFramework,
  pluginFile: `
    const path = require('node:path').join(import.meta.dir, 'file.ts');
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^alias-/ }, args => ({ path, pluginData: args.path }));
          build.onLoad({ filter: /file\\.ts$/ }, args => ({ contents: args.pluginData, loader: 'text' }));
        },
      }
    ];
  `,
  files: {
    "file.ts": `0`,
    "routes/index.ts": `
      import value from 'alias-old';
      export default () => new Response(value);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("alias-old");
    {
      await using _ = await dev.batchChanges();
      await dev.patch("routes/index.ts", { find: "alias-old", replace: "alias-new" });
      await dev.write("file.ts", "1");
    }
    await dev.write("file.ts", "2");
    await dev.fetch("/").equals("alias-new");
  },
});
for (const plainData of [undefined, "plain"]) {
  devTest(`the pluginData of an import with a suffix does not replace ${plainData}`, {
    framework: minimalFramework,
    pluginFile: `
      const path = require('node:path').join(import.meta.dir, 'file.ts');
      export default [
        {
          name: 'a',
          setup(build) {
            build.onResolve({ filter: /^alias$/ }, () => ({ path, pluginData: ${JSON.stringify(plainData)} }));
            build.onResolve({ filter: /\\?raw$/ }, () => ({ path, suffix: '?raw', pluginData: 'raw' }));
            build.onLoad({ filter: /file\\.ts$/ }, args => ({ contents: String(args.pluginData), loader: 'text' }));
          },
        }
      ];
    `,
    files: {
      "file.ts": `0`,
      "other.ts": `export {};`,
      "routes/index.ts": `
        import value from 'alias';
        import '../other';
        export default () => new Response(value);
      `,
    },
    async test(dev) {
      await dev.fetch("/").equals(String(plainData));
      await dev.write("other.ts", `import 'alias?raw';`);
      await dev.fetch("/").equals(String(plainData));
      await dev.write("file.ts", "1");
      await dev.fetch("/").equals(String(plainData));
    },
  });
}
devTest('both loads of a "use client" module get its attributes and pluginData', {
  framework: minimalFramework,
  pluginFile: `
    globalThis.loads = [];
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^virtual$/ }, () => ({ path: 'a.js', namespace: 'v', pluginData: 'data' }));
          build.onLoad({ filter: /./, namespace: 'v' }, args => {
            loads.push([args.side, args.with.size, args.pluginData].join());
            return { contents: '"use client"; export const a = 1' };
          });
        },
      }
    ];
  `,
  files: {
    "routes/index.ts": `
      import 'virtual' with { size: '32' };
      export default () => Response.json(loads);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals(["server,32,data", "client,32,data"]);
  },
});
devTest("pluginData does not outlast its bundle", {
  framework: minimalFramework,
  pluginFile: `
    globalThis.returned = [];
    export default [
      {
        name: 'a',
        setup(build) {
          build.onLoad({ filter: /file\\.ts$/ }, async args => {
            const text = (await Bun.file(args.path).text()).trim();
            return { contents: 'export { default } from "virtual-' + text + '"', pluginData: text === '0' ? 'first' : undefined };
          });
          build.onResolve({ filter: /^virtual-/ }, args => {
            const pluginData = { text: args.path + ' ' + args.pluginData };
            returned.push(new WeakRef(pluginData));
            return { path: args.path, namespace: 'v', pluginData };
          });
          build.onLoad({ filter: /./, namespace: 'v' }, args => ({ contents: args.pluginData.text, loader: 'text' }));
        },
      }
    ];
  `,
  files: {
    "file.ts": `0`,
    "routes/index.ts": `
      import value from '../file';
      export default () => (Bun.gc(true), Response.json([value, returned.filter(it => it.deref()).length <= 2]));
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals(["virtual-0 first", true]);
    for (const text of "1234") await dev.write("file.ts", text);
    await dev.fetch("/").equals(["virtual-4 undefined", true]);
  },
});
devTest("resolve(), import attributes and messages", {
  framework: minimalFramework,
  pluginFile: `
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^alias$/ }, async ({ kind, resolveDir }) => ({
            ...(await build.resolve('../file', { kind, resolveDir })),
            pluginData: 'data',
            warnings: [{ text: 'not a failure' }],
          }));
          build.onLoad({ filter: /file\\.ts$/ }, async args => {
            const text = (await Bun.file(args.path).text()).trim();
            if (text === 'bad') return { errors: [{ text: 'first' }, { text: 'second' }] };
            return { contents: 'export default ' + JSON.stringify([text, args.with.flavor, args.pluginData].join()) };
          });
        },
      }
    ];
  `,
  files: {
    "file.ts": `one`,
    "bytes.bin": `ab`,
    "routes/index.ts": `
      import value from 'alias' with { flavor: 'mint' };
      import bytes from '../bytes.bin' with { type: 'bytes' };
      export default () => new Response(value + ',' + bytes[1]);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("one,mint,data,98");
    await dev.write("file.ts", "bad", { errors: null });
    expect((await dev.fetch("/")).status).toBe(500);
    await dev.write("file.ts", "two");
    await dev.fetch("/").equals("two,mint,data,98");
  },
});
devTest("resolve() finds the files that the plugin has just written", {
  framework: minimalFramework,
  pluginFile: `
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^generated-/ }, async ({ path, kind }) => {
            const resolve = () => build.resolve('./out/' + path, { kind, resolveDir: import.meta.dir });
            await resolve();
            require('node:fs').writeFileSync(import.meta.dir + '/out/' + path + '.js', 'export default "' + path + '"');
            return resolve();
          });
        },
      }
    ];
  `,
  files: {
    "out/.keep": ``,
    "routes/index.ts": `
      import a from 'generated-a';
      import b from 'generated-b';
      export default () => Response.json([a, b]);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals(["generated-a", "generated-b"]);
  },
});
devTest("resolve() reads a package.json that the plugin has just rewritten", {
  framework: minimalFramework,
  pluginFile: `
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^generated$/ }, async ({ kind }) => {
            const resolve = () => build.resolve('./out', { kind, resolveDir: import.meta.dir });
            await resolve();
            require('node:fs').writeFileSync(import.meta.dir + '/out/package.json', '{ "main": "new.js" }');
            return resolve();
          });
        },
      }
    ];
  `,
  files: {
    "out/package.json": `{ "main": "old.js" }`,
    "out/new.js": `export default "new";`,
    "routes/index.ts": `
      import value from 'generated';
      export default () => new Response(value);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("new");
  },
});
devTest("resolve() keeps one listing of a directory, however often it misses", {
  framework: minimalFramework,
  pluginFile: `
    export default [
      {
        name: 'a',
        setup(build) {
          build.onLoad({ filter: /probe\\.ts$/ }, async () => {
            const growth = async path => {
              const before = process.memoryUsage.rss();
              for (let i = 0; i < 1000; i++) await build.resolve(path, { kind: 'import-statement', resolveDir: import.meta.dir });
              return process.memoryUsage.rss() - before;
            };
            const small = await growth('./routes/missing');
            return { contents: 'export default ' + ((await growth('./many/missing')) - small) / 2 ** 20 };
          });
        },
      }
    ];
  `,
  files: {
    ...Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`many/${i}.txt`, ""])),
    "probe.ts": ``,
    "routes/index.ts": `
      import megabytes from '../probe';
      export default () => Response.json(megabytes);
    `,
  },
  async test(dev) {
    // A listing for each miss takes about 90 MB.
    expect(await dev.fetch("/").json()).toBeLessThan(isASAN || isDebug ? 60 : 30);
  },
});
devTest("onResolve that declines an html page's script keeps the page loading", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "decline",
        setup(build) {
          build.onResolve({ filter: /script\\.ts$/ }, () => undefined);
        },
      };
    `,
    "index.html": emptyHtmlFile({
      scripts: ["./script.ts"],
      body: "<h1>Hello</h1>",
    }),
    "script.ts": `
      console.log("hello");
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("hello");
  },
});
devTest("onLoad errors without a line reach the overlay", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "errors",
        setup(build) {
          build.onLoad({ filter: /script\\.ts$/ }, async ({ path }) => {
            if ((await Bun.file(path).text()).includes("bad")) return { errors: [{ text: "first" }, { text: "second" }] };
          });
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["./script.ts"] }),
    "script.ts": `console.log("one"); import.meta.hot.accept();`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("one");
    await dev.write("script.ts", "bad", { errors: ["script.ts: error: first", "script.ts: error: second"] });
    await dev.write("script.ts", `console.log("two");`);
    await c.expectMessage("two");
  },
});
devTest("onResolve that declines the built-in react refresh runtime keeps the page building", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "decline-everything",
        setup(build) {
          build.onResolve({ filter: /.*/ }, () => undefined);
        },
      };
    `,
    // react resolves and react-refresh does not, so the dev server serves its embedded runtime.
    "node_modules/react/package.json": `{ "name": "react", "version": "19.0.0", "main": "index.js" }`,
    "node_modules/react/index.js": `export default {};`,
    "node_modules/react/jsx-dev-runtime.js": `
      export const Fragment = Symbol.for("react.fragment");
      export function jsxDEV(type, props) {
        return { type, props };
      }
    `,
    "index.html": emptyHtmlFile({
      scripts: ["./app.tsx"],
    }),
    "app.tsx": `
      function App() {
        return <h1>hello</h1>;
      }
      console.log(App().type);
    `,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("h1");
  },
});
// A module becomes a stylesheet when onLoad says so, which is after its import was resolved.
// The page still gets the styles, whether an onResolve plugin named the module or declined it.
for (const onResolve of ["onResolve declines", "onResolve names the module"] as const) {
  devTest(`onLoad that makes a module a stylesheet (${onResolve})`, {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        export default {
          name: "styles",
          setup(build) {
            ${
              onResolve === "onResolve declines"
                ? `build.onResolve({ filter: /\\.styles$/ }, () => undefined);
                   build.onLoad({ filter: /\\.styles$/ }, () => ({ contents: "body { color: red; }", loader: "css" }));`
                : `build.onResolve({ filter: /^styles:/ }, args => ({ path: args.path.slice(7), namespace: "styles" }));
                   build.onLoad({ filter: /.*/, namespace: "styles" }, () => ({ contents: "body { color: red; }", loader: "css" }));`
            }
          },
        };
      `,
      "index.html": emptyHtmlFile({
        scripts: ["./script.ts"],
      }),
      "page.styles": `not a stylesheet until onLoad`,
      "script.ts": `
        import "${onResolve === "onResolve declines" ? "./page.styles" : "styles:page"}";
        console.log("script ran");
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("script ran");
      await c.style("body").color.expect.toBe("red");
    },
  });
}
// An onLoad plugin can make an HTML file a module. An import of the file that went to the
// onResolve plugins gets that module, whether a callback named the file or declined.
for (const onResolve of ["onResolve declines", "onResolve names the file"] as const) {
  devTest(`onLoad that makes an html file a module (${onResolve})`, {
    htmlFiles: ["index.html"],
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        import * as path from "path";
        export default {
          name: "template",
          setup(build) {
            ${
              onResolve === "onResolve declines"
                ? `build.onResolve({ filter: /template\\.html$/ }, () => undefined);`
                : `build.onResolve({ filter: /^the:template$/ }, () => ({ path: path.join(import.meta.dirname, "template.html") }));`
            }
            build.onLoad({ filter: /template\\.html$/ }, () => ({
              contents: "export default 'template of the plugin';",
              loader: "js",
            }));
          },
        };
      `,
      "index.html": emptyHtmlFile({
        scripts: ["./script.ts"],
      }),
      "template.html": `<p>template</p>`,
      "script.ts": `
        import template from "${onResolve === "onResolve names the file" ? "the:template" : "./template.html"}";
        console.log(template);
      `,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("template of the plugin");
    },
  });
}
// When the file is still HTML after the plugins, its import is the error that it is without
// plugins. An import that no onResolve plugin saw does not wait for onLoad: it is that error.
for (const [name, plugins] of [
  ["onResolve declines", `build.onResolve({ filter: /template\\.html$/ }, () => undefined);`],
  [
    "onResolve declines, onLoad returns nothing",
    `build.onResolve({ filter: /template\\.html$/ }, () => undefined);
     build.onLoad({ filter: /template\\.html$/ }, () => undefined);`,
  ],
  [
    "no onResolve, onLoad returns JavaScript",
    `build.onLoad({ filter: /template\\.html$/ }, () => ({ contents: "export default 1;", loader: "js" }));`,
  ],
] as const) {
  devTest(`html file that the plugins leave an html file (${name})`, {
    htmlFiles: ["index.html"],
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        export default {
          name: "template",
          setup(build) {
            ${plugins}
          },
        };
      `,
      "index.html": emptyHtmlFile({
        scripts: ["./script.ts"],
      }),
      "template.html": `<p>template</p>`,
      "script.ts": `
        import template from "./template.html";
        console.log(template);
      `,
    },
    async test(dev) {
      await using c = await dev.client("/", {
        errors: ["script.ts:1:22: error: Browser builds cannot import HTML files."],
      });
    },
  });
}
devTest("onLoad", {
  framework: minimalFramework,
  pluginFile: `
    import * as path from 'path';
    export default [
      {
        name: 'a',
        setup(build) {
          build.onLoad({ filter: /trigger/ }, (args) => {
            return { contents: 'export const value = 1;', loader: 'ts' };
          });
        },
      }
    ];
  `,
  files: {
    "trigger.ts": `
      throw new Error('should not be loaded');
    `,
    "routes/index.ts": `
      import { value } from '../trigger.ts';

      export default function (req, meta) {
        return new Response('value: ' + value);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("value: 1");
    await dev.fetch("/").equals("value: 1");
    await dev.fetch("/").equals("value: 1");
  },
});
devTest("onResolve + onLoad virtual file", {
  framework: minimalFramework,
  pluginFile: `
    import * as path from 'path';
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^trigger$/ }, (args) => {
            return { path: "hello.ts", namespace: "virtual" };
          });
          build.onLoad({ filter: /.*/, namespace: "virtual" }, (args) => {
            return { contents: 'export default ' + JSON.stringify(args) + ';', loader: 'ts' };
          });
        },
      }
    ];
  `,
  files: {
    // this file must not collide with the virtual file
    "hello.ts": `
      export default "file-on-disk";
    `,
    "routes/index.ts": `
      import disk from '../hello';
      import virtual from 'trigger';

      export default function (req, meta) {
        return Response.json([virtual, disk]);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals([
      {
        path: "hello.ts",
        namespace: "virtual",
        loader: "ts",
        side: "server",
        suffix: "",
      },
      "file-on-disk",
    ]);
  },
});
// devTest("onLoad with watchFile", {
//   framework: minimalFramework,
//   pluginFile: `
//     import * as path from 'path';
//     export default [
//       {
//         name: 'a',
//         setup(build) {
//           let a = 0;
//           build.onLoad({ filter: /trigger/ }, (args) => {
//             a += 1;
//             return { contents: 'export const value = ' + a + ';', loader: 'ts' };
//           });
//         },
//       }
//     ];
//   `,
//   files: {
//     "trigger.ts": `
//       throw new Error('should not be loaded');
//     `,
//     "routes/index.ts": `
//       import { value } from '../trigger.ts';

//       export default function (req, meta) {
//         return new Response('value: ' + value);
//       }
//     `,
//   },
//   async test(dev) {
//     await dev.fetch("/").expect('value: 1');
//     await dev.fetch("/").expect('value: 1');
//     await dev.write("trigger.ts", "throw new Error('should not be loaded 2');");
//     await dev.fetch("/").expect('value: 2');
//     await dev.fetch("/").expect('value: 2');
//   },
// });
