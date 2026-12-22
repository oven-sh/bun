// Plugin tests concern plugins in development mode.
import { expect } from "bun:test";
import { renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { Dev, devTest, emptyHtmlFile, minimalFramework, WAIT_MULTIPLIER } from "../bake-harness";

for (const rejection of ["throw", "reject"]) {
  devTest(`onStart ${rejection} is handled before a sibling starts an async build`, {
    framework: minimalFramework,
    pluginFile: `
      import { join } from 'node:path';
      export default [{
        name: 'handled-on-start',
        setup(build) {
          globalThis.onStartUnhandled = [];
          process.on('unhandledRejection', error => globalThis.onStartUnhandled.push(error.message));
          let starts = 0;
          build.onStart(() => {
            if (++starts !== 2) return;
            const error = new Error('expected preparation rejection');
            ${rejection === "throw" ? "throw error;" : "return Promise.reject(error);"}
          });
          build.onStart(() => {
            if (starts !== 2) return;
            return Bun.build({
              entrypoints: [join(import.meta.dirname, 'nested.ts')],
              write: false,
              plugins: [{ name: 'async-setup', async setup() { await Promise.resolve(); await Promise.resolve(); } }],
            }).then(result => {
              if (!result.success) throw new Error('nested build failed');
            });
          });
        },
      }];
    `,
    files: {
      "nested.ts": "export default 1;",
      "routes/index.ts": "export default () => Response.json(globalThis.onStartUnhandled);",
    },
    async test(dev) {
      await dev.fetch("/").equals([]);
      await dev.write("routes/index.ts", "export default () => Response.json(globalThis.onStartUnhandled); // reject", {
        errors: null,
      });
      await dev.write("routes/index.ts", "export default () => Response.json(globalThis.onStartUnhandled); // retry");
      await dev.fetch("/").equals([]);
    },
  });
}

devTest("onStart file changes invalidate cached imports before the current request", {
  framework: minimalFramework,
  pluginFile: `
    import { join } from 'node:path';
    import { watch } from 'node:fs';
    export default [{
      name: 'generated-on-start',
      setup(build) {
        let builds = 0;
        build.onStart(async () => {
          if (++builds !== 2) return;
          const release = Promise.withResolvers();
          const watcher = watch(join(import.meta.dirname, 'release.txt'), { persistent: false }, release.resolve);
          try {
            watcher.on('error', release.reject);
            await Bun.write(join(import.meta.dirname, 'generated.ts'), 'export default "after";');
            await release.promise;
          } finally {
            watcher.close();
          }
        });
      },
    }];
  `,
  files: {
    "generated.ts": 'export default "before";',
    "release.txt": "wait",
    "routes/warm.ts": 'import value from "../generated"; export default () => new Response(value);',
    "routes/index.ts": 'import value from "../generated"; export default () => new Response(value);',
  },
  async test(dev) {
    await dev.fetch("/warm").equals("before");
    // SeenFiles is emitted after the native watcher queues the generated-file change.
    let onSync: (event: number) => void;
    let queueTimeout: ReturnType<typeof setTimeout>;
    const queued = new Promise<void>((resolve, reject) => {
      onSync = (event: number) => {
        if (event === 1) resolve();
      };
      dev.on("watch_synchronization", onSync);
      queueTimeout = setTimeout(
        () => reject(new Error("Native watcher did not queue generated.ts")),
        2_000 * WAIT_MULTIPLIER,
      );
      dev.devProcess.exited.then(code => reject(new Error(`Server exited before queuing the generated file: ${code}`)));
    });
    const response = dev.fetch("/");
    try {
      await queued;
      writeFileSync(dev.join("release.txt"), "release");
      await response.equals("after");
      await dev.fetch("/warm").equals("after");
    } finally {
      dev.off("watch_synchronization", onSync!);
      clearTimeout(queueTimeout!);
      // Release the plugin even if an assertion fails, so server teardown can drain.
      writeFileSync(dev.join("release.txt"), "release");
    }
  },
});

devTest("onStart failures preserve SSR-only file membership on recovery", {
  framework: {
    ...minimalFramework,
    serverComponents: { ...minimalFramework.serverComponents!, separateSSRGraph: true },
  },
  pluginFile: `
    import { readFileSync } from 'node:fs';
    import { join } from 'node:path';
    export default [{
      name: 'ssr-failure-membership',
      setup(build) {
        build.onStart(() => {
          const fail = join(import.meta.dirname, 'fail.txt');
          if (readFileSync(fail, 'utf8') === 'fail') {
            throw new Error('expected SSR preparation failure');
          }
        });
        build.onLoad({ filter: /only-rsc[.]ts$/ }, () => {
          globalThis.unexpectedRscLoads = (globalThis.unexpectedRscLoads ?? 0) + 1;
        });
      },
    }];
  `,
  files: {
    "fail.txt": "ready",
    "package.json": JSON.stringify({
      imports: { "#only": { "react-server": "./only-rsc.ts", default: "./only-ssr.ts" } },
    }),
    "only-rsc.ts": 'export const which = "rsc";',
    "only-ssr.ts": 'export const which = "ssr";',
    "ssr-only.ts": 'import "#only"; export const value = 1;',
    "Comp.ts": '"use client"; import "./ssr-only"; export const marker = 1;',
    "routes/index.ts": 'import "../Comp"; export default () => Response.json(globalThis.unexpectedRscLoads ?? 0);',
  },
  async test(dev) {
    await dev.fetch("/").equals(0);
    writeFileSync(dev.join("fail.txt"), "fail");
    await dev.write("ssr-only.ts", 'import "#only"; export const value = 2;', { errors: null });
    expect((await dev.fetch("/")).status).toBe(500);
    writeFileSync(dev.join("fail.txt"), "ready");
    await dev.write("ssr-only.ts", 'import "#only"; export const value = 3;');
    await dev.fetch("/").equals(0);
  },
});

devTest("incremental onStart is awaited before loading watched virtual modules", {
  framework: minimalFramework,
  pluginFile: `
    import { join } from 'node:path';
    export default [{
      name: 'watched-virtual',
      setup(build) {
        const dependency = join(import.meta.dirname, 'value.txt');
        let value;
        build.onStart(async () => {
          value = await Bun.file(dependency).text();
          if (value === 'reject') throw new Error('incremental preparation failed');
        });
        build.onResolve({ filter: /^watched-value$/ }, () => ({ path: 'value', namespace: 'watched' }));
        build.onLoad({ filter: /.*/, namespace: 'watched' }, () => ({
          contents: 'export default ' + JSON.stringify(value),
          loader: 'js',
          watchFiles: [dependency],
        }));
      },
    }];
  `,
  files: {
    "value.txt": "first",
    "routes/index.ts": `import value from 'watched-value'; export default () => new Response(value);`,
  },
  async test(dev) {
    await dev.fetch("/").equals("first");
    await dev.write("value.txt", "second");
    await dev.fetch("/").equals("second");
    await dev.write("value.txt", "third");
    await dev.fetch("/").equals("third");
    await dev.write("value.txt", "reject", { errors: null });
    const failure = await dev.fetch("/");
    expect(failure.status).toBe(500);
    await dev.write("value.txt", "recovered");
    await dev.fetch("/").equals("recovered");
  },
});

devTest("watch paths normalize absolute separators and dot segments", {
  framework: minimalFramework,
  pluginFile: `
    import { join } from 'node:path';
    import { readdir } from 'node:fs/promises';
    export default [{
      name: 'normalized-watch-paths',
      setup(build) {
        const root = import.meta.dirname.replaceAll('\\\\', '/');
        const valueFile = join(import.meta.dirname, 'value.txt');
        const data = join(import.meta.dirname, 'data');
        build.onResolve({ filter: /^watched-manifest$/ }, () => ({ path: 'manifest', namespace: 'manifest' }));
        build.onLoad({ filter: /.*/, namespace: 'manifest' }, async () => ({
          contents: 'export default ' + JSON.stringify(await Bun.file(valueFile).text() + ':' + (await readdir(data)).sort().join(',')),
          loader: 'js',
          watchFiles: [root + '/data/.././value.txt'],
          watchDirs: [root + '/data/../data/./'],
        }));
      },
    }];
  `,
  files: {
    "value.txt": "first",
    "data/a.txt": "a",
    "routes/index.ts": `import manifest from 'watched-manifest'; export default () => new Response(manifest);`,
  },
  async test(dev) {
    await dev.fetch("/").equals("first:a.txt");
    await dev.write("value.txt", "second");
    await dev.fetch("/").equals("second:a.txt");
    await dev.write("data/b.txt", "b");
    await dev.fetch("/").equals("second:a.txt,b.txt");
    await dev.delete("data/a.txt");
    await dev.fetch("/").equals("second:b.txt");
  },
});

devTest("watchDirs preserves browser state when only a child file's contents change", {
  files: {
    "bunfig.toml": '[serve.static]\nplugins = ["./plugin.ts"]\n',
    "plugin.ts": `
    import { join } from 'node:path';
    import { readdir } from 'node:fs/promises';
    export default {
      name: 'route-names',
      setup(build) {
        const directory = join(import.meta.dirname, 'data');
        build.onResolve({ filter: /^route-names$/ }, () => ({ path: 'names', namespace: 'route-names' }));
        build.onLoad({ filter: /.*/, namespace: 'route-names' }, async () => ({
          contents: 'export default ' + JSON.stringify((await readdir(directory)).sort().join(',')),
          loader: 'js',
          watchDirs: [directory],
        }));
      },
    };
  `,
    "index.html": emptyHtmlFile({ scripts: ["client.ts"], body: "<h1></h1><button>Count 0</button>" }),
    "data/a.ts": `export default "first";`,
    "client.ts": `
      import names from 'route-names';
      document.querySelector('h1').textContent = names;
      let count = 0;
      document.querySelector('button').onclick = event => {
        event.currentTarget.textContent = 'Count ' + ++count;
      };
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { allowUnlimitedReloads: true });
    await c.expectElemText("h1", "a.ts");
    await c.click("button");
    await c.expectElemText("button", "Count 1");
    await dev.write("unrelated.txt", "first");
    await c.expectElemText("button", "Count 1");
    await dev.write("unrelated.txt", "second");
    await c.expectElemText("button", "Count 1");
    await dev.write("data/a.ts", `export default "second";`);
    await c.expectElemText("button", "Count 1");
    await dev.write("data/b.ts", `export default "new route";`);
    await c.expectElemText("h1", "a.ts,b.ts");
  },
});

devTest("watchDirs follows an empty directory after removal and recreation", {
  framework: minimalFramework,
  pluginFile: `
    import { join } from 'node:path';
    import { readdir } from 'node:fs/promises';
    export default [{
      name: 'empty-directory-manifest',
      setup(build) {
        const directory = join(import.meta.dirname, 'data');
        build.onResolve({ filter: /^empty-manifest$/ }, () => ({ path: 'manifest', namespace: 'empty-manifest' }));
        build.onLoad({ filter: /.*/, namespace: 'empty-manifest' }, async () => {
          let value;
          try {
            value = (await readdir(directory)).sort().join(',') || '(empty)';
          } catch (error) {
            if (error.code !== 'ENOENT') {
              throw error;
            }
            value = '(missing)';
          }
          return { contents: 'export default ' + JSON.stringify(value), loader: 'js', watchDirs: [directory] };
        });
      },
    }];
  `,
  files: {
    "routes/index.ts": `import manifest from 'empty-manifest'; export default () => new Response(manifest);`,
  },
  async test(dev) {
    const expectManifest = async (expected: string) => {
      const deadline = Date.now() + 2_000 * WAIT_MULTIPLIER;
      let actual: string;
      do {
        actual = await dev.fetch("/").text();
        if (actual === expected) {
          break;
        }
        await new Promise(setImmediate);
      } while (Date.now() < deadline);
      expect(actual).toBe(expected);
    };
    dev.mkdir("data");
    await expectManifest("(empty)");
    rmdirSync(dev.join("data"));
    await expectManifest("(missing)");
    dev.mkdir("data");
    await expectManifest("(empty)");
    writeFileSync(dev.join("data/a.txt"), "a");
    await expectManifest("a.txt");
  },
});

devTest("watchDirs shares directory events with imported files and trailing-slash aliases", {
  framework: minimalFramework,
  pluginFile: `
    import { join } from 'node:path';
    import { readdir } from 'node:fs/promises';
    export default [{
      name: 'shared-directory-manifests',
      setup(build) {
        const directory = join(import.meta.dirname, 'data');
        build.onResolve({ filter: /^shared-manifest-(bare|slash)$/ }, args => ({ path: args.path, namespace: 'shared-manifest' }));
        build.onLoad({ filter: /.*/, namespace: 'shared-manifest' }, async args => ({
          contents: 'export default ' + JSON.stringify((await readdir(directory)).sort().join(',')),
          loader: 'js',
          watchDirs: [directory + (args.path.endsWith('-slash') ? '/' : '')],
        }));
      },
    }];
  `,
  files: {
    "data/imported.ts": `export default "first";`,
    "routes/warm.ts": `import value from '../data/imported'; export default () => new Response('warm:' + value);`,
    "routes/index.ts": `
      import bare from 'shared-manifest-bare';
      import slash from 'shared-manifest-slash';
      export default () => new Response(bare + '|' + slash);
    `,
  },
  async test(dev) {
    await dev.fetch("/warm").equals("warm:first");
    await dev.fetch("/").equals("imported.ts|imported.ts");
    await dev.write("data/added.txt", "added");
    await dev.fetch("/").equals("added.txt,imported.ts|added.txt,imported.ts");
    await dev.delete("data/added.txt");
    await dev.fetch("/").equals("imported.ts|imported.ts");
  },
});

devTest("watchDirs discovers nested additions and deletions", {
  framework: minimalFramework,
  pluginFile: `
    import { join } from 'node:path';
    import { readdir } from 'node:fs/promises';
    export default [{
      name: 'directory-manifest',
      setup(build) {
        const root = join(import.meta.dirname, 'data');
        build.onResolve({ filter: /^manifest$/ }, () => ({ path: 'manifest', namespace: 'manifest' }));
        build.onLoad({ filter: /.*/, namespace: 'manifest' }, async () => {
          const directories = [root];
          const files = [];
          for (const directory of directories) {
            for (const entry of await readdir(directory, { withFileTypes: true })) {
              const path = join(directory, entry.name);
              if (entry.isDirectory()) directories.push(path);
              else files.push(path.slice(root.length + 1).replaceAll('\\\\', '/'));
            }
          }
          return { contents: 'export default ' + JSON.stringify(files.sort().join(',')), loader: 'js', watchDirs: directories };
        });
      },
    }];
  `,
  files: {
    "data/a.txt": "a",
    "routes/index.ts": `import manifest from 'manifest'; export default () => new Response(manifest);`,
  },
  async test(dev) {
    await dev.fetch("/").equals("a.txt");
    await dev.write("data/b.txt", "b");
    await dev.fetch("/").equals("a.txt,b.txt");
    {
      await using batch = await dev.batchChanges();
      dev.mkdir("data/nested");
      await dev.write("data/nested/c.txt", "c");
    }
    await dev.fetch("/").equals("a.txt,b.txt,nested/c.txt");
    await dev.delete("data/nested/c.txt");
    await dev.fetch("/").equals("a.txt,b.txt");
  },
});

devTest("watchDirs follows a deleted or renamed directory when its path is recreated", {
  // Windows rejects renaming ancestors of directories with open watch handles.
  skip: ["win32"],
  framework: minimalFramework,
  pluginFile: `
    import { join } from 'node:path';
    import { readdir } from 'node:fs/promises';
    export default [{
      name: 'recover-directory-manifest',
      setup(build) {
        const root = join(import.meta.dirname, 'data');
        build.onResolve({ filter: /^manifest$/ }, () => ({ path: 'manifest', namespace: 'manifest' }));
        build.onLoad({ filter: /.*/, namespace: 'manifest' }, async () => {
          const directories = [root];
          const files = [];
          for (const directory of directories) {
            let entries;
            try {
              entries = await readdir(directory, { withFileTypes: true });
            } catch (error) {
              if (error.code !== 'ENOENT') {
                throw error;
              }
              continue;
            }
            for (const entry of entries) {
              const path = join(directory, entry.name);
              if (entry.isDirectory()) {
                directories.push(path);
              } else {
                files.push(path.slice(root.length + 1).replaceAll('\\\\', '/'));
              }
            }
          }
          return { contents: 'export default ' + JSON.stringify(files.sort().join(',') || '(missing)'), loader: 'js', watchDirs: directories };
        });
      },
    }];
  `,
  files: {
    "data/old/a.txt": "a",
    "routes/index.ts": `import manifest from 'manifest'; export default () => new Response(manifest);`,
  },
  async test(dev) {
    await dev.fetch("/").equals("old/a.txt");
    {
      await using batch = await dev.batchChanges();
      rmSync(dev.join("data"), { recursive: true });
    }
    await dev.fetch("/").equals("(missing)");
    {
      await using batch = await dev.batchChanges();
      dev.mkdir("data/new/nested");
      await dev.write("data/new/nested/b.txt", "b");
    }
    await dev.fetch("/").equals("new/nested/b.txt");
    await dev.write("data/new/nested/c.txt", "c");
    await dev.fetch("/").equals("new/nested/b.txt,new/nested/c.txt");
    {
      await using batch = await dev.batchChanges();
      renameSync(dev.join("data"), dev.join("moved-data"));
    }
    await dev.fetch("/").equals("(missing)");
    {
      await using batch = await dev.batchChanges();
      dev.mkdir("data/replacement");
      await dev.write("data/replacement/d.txt", "d");
    }
    await dev.fetch("/").equals("replacement/d.txt");
    await dev.delete("data/replacement/d.txt");
    await dev.fetch("/").equals("(missing)");
    await dev.write("data/replacement/e.txt", "e");
    await dev.fetch("/").equals("replacement/e.txt");
  },
});

devTest("watchDirs follows a renamed leaf directory when its path is recreated", {
  framework: minimalFramework,
  pluginFile: `
    import { join } from 'node:path';
    import { readdir } from 'node:fs/promises';
    const root = join(import.meta.dirname, 'data');
    export default [{
      name: 'leaf-manifest',
      setup(build) {
        build.onResolve({ filter: /^leaf-manifest$/ }, () => ({ path: 'manifest', namespace: 'leaf-manifest' }));
        build.onLoad({ filter: /.*/, namespace: 'leaf-manifest' }, async () => {
          let files = [];
          try {
            files = await readdir(root);
          } catch (error) {
            if (error.code !== 'ENOENT') {
              throw error;
            }
          }
          return { contents: 'export default ' + JSON.stringify(files.sort().join(',') || '(missing)'), loader: 'js', watchDirs: [root] };
        });
      },
    }];
  `,
  files: {
    "data/a.txt": "a",
    "routes/index.ts": `import manifest from 'leaf-manifest'; export default () => new Response(manifest);`,
  },
  async test(dev) {
    await dev.fetch("/").equals("a.txt");
    {
      await using batch = await dev.batchChanges();
      renameSync(dev.join("data"), dev.join("moved-data"));
    }
    await dev.fetch("/").equals("(missing)");
    {
      await using batch = await dev.batchChanges();
      dev.mkdir("data");
      await dev.write("data/b.txt", "b");
    }
    await dev.fetch("/").equals("b.txt");
    await dev.write("data/c.txt", "c");
    await dev.fetch("/").equals("b.txt,c.txt");
    await dev.delete("data/b.txt");
    await dev.fetch("/").equals("c.txt");
  },
});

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
devTest("a virtual module keeps its pluginData when it is also imported with a suffix", {
  framework: minimalFramework,
  pluginFile: `
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^virtual/ }, ({ path }) => ({ path: 'a', namespace: 'v', suffix: path.slice(7), pluginData: path }));
          build.onLoad({ filter: /./, namespace: 'v' }, args => ({ contents: String(args.pluginData), loader: 'text' }));
        },
      }
    ];
  `,
  files: {
    "other.ts": `export {};`,
    "routes/index.ts": `
      import 'virtual?first';
      import value from 'virtual';
      import '../other';
      export default () => new Response(value);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("virtual");
    await dev.write("other.ts", `import 'virtual?later';`);
    await dev.fetch("/").equals("virtual");
  },
});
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
devTest("the pluginData from onLoad does not outlast its bundle", {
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
            return { path: args.path, namespace: 'v', pluginData: args.path + ' ' + args.pluginData };
          });
          build.onLoad({ filter: /./, namespace: 'v' }, args => {
            const pluginData = {};
            returned.push(new WeakRef(pluginData));
            return { contents: args.pluginData, loader: 'text', pluginData };
          });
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
devTest("a virtual style sheet keeps its pluginData when a file that it imports is saved", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "index.html": emptyHtmlFile({ scripts: ["./app.js"] }),
    "app.js": ``,
    "theme.css": `h1 { color: red }`,
    "plugin.ts": `
      export default {
        name: 'a',
        setup(build) {
          build.onLoad({ filter: /app\\.js$/ }, () => ({ contents: 'import "sfc:app.css"', pluginData: { css: '@import "./theme.css";' } }));
          build.onResolve({ filter: /^sfc:/ }, ({ path, pluginData }) => ({ path: path.slice(4), namespace: 'sfc', pluginData }));
          build.onLoad({ filter: /./, namespace: 'sfc' }, args => ({ contents: args.pluginData.css, loader: 'css', resolveDir: import.meta.dir }));
        },
      };
    `,
  },
  async test(dev) {
    await using client = await dev.client("/");
    await client.style("h1").color.expect.toBe("red");
    await dev.write("theme.css", `h1 { color: green }`);
    await client.style("h1").color.expect.toBe("green");
  },
});
devTest("a saved file gets the pluginData that goes with its attributes", {
  framework: minimalFramework,
  pluginFile: `
    const path = require('node:path').join(import.meta.dir, 'file.ts');
    const loaded = Promise.withResolvers();
    export default [
      {
        name: 'a',
        setup(build) {
          build.onLoad({ filter: /other\\.ts$/ }, () => loaded.promise);
          build.onResolve({ filter: /^alias$/ }, args => ({ path, pluginData: args.with.size ?? 'default' }));
          build.onLoad({ filter: /file\\.ts$/ }, args => (loaded.resolve(), { contents: args.pluginData, loader: 'text' }));
        },
      }
    ];
  `,
  files: {
    "file.ts": `0`,
    "other.ts": `import 'alias' with { size: '32' };`,
    "routes/index.ts": `
      import value from 'alias';
      import '../other';
      export default () => new Response(value);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("default");
    await dev.write("file.ts", "1");
    await dev.fetch("/").equals("default");
  },
});
devTest("resolve() finds a package in a node_modules folder that is new", {
  framework: minimalFramework,
  pluginFile: `
    const fs = require('node:fs');
    export default [
      {
        name: 'a',
        setup(build) {
          build.onResolve({ filter: /^alias$/ }, async ({ kind, resolveDir }) => {
            await build.resolve('dep', { kind, resolveDir });
            fs.mkdirSync(resolveDir + '/node_modules/dep', { recursive: true });
            fs.writeFileSync(resolveDir + '/node_modules/dep/index.js', 'export default "dep"');
            return build.resolve('dep', { kind, resolveDir });
          });
        },
      }
    ];
  `,
  files: {
    "utils/package.json": `{ "name": "utils" }`,
    "utils/index.js": `export { default } from 'alias';`,
    "routes/index.ts": `
      import value from '../utils/index.js';
      export default () => new Response(value);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals("dep");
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
devTest("resolve() notices an entry that changes under the same name", {
  framework: minimalFramework,
  pluginFile: `
    import fs from 'node:fs';
    const out = name => require('node:path').join(import.meta.dir, 'out', name);
    export default [
      {
        name: 'a',
        setup(build) {
          let result;
          const finds = async name => !!(await build.resolve(out(name), { kind: 'import-statement' })).path;
          const probe = async () => {
            fs.mkdirSync(out('dir.js'));
            fs.symlinkSync(out('other/target.js'), out('link.js'), 'file');
            const found = [await finds('link.js')];
            fs.writeFileSync(out('other/target.js'), '');
            found.push(await finds('link.js'), await finds('dir.js'));
            fs.rmdirSync(out('dir.js'));
            fs.writeFileSync(out('dir.js'), '');
            found.push(await finds('dir.js'));
            return { contents: 'export default ' + JSON.stringify(found) };
          };
          build.onLoad({ filter: /probe\\.ts$/ }, () => (result ??= probe()));
        },
      }
    ];
  `,
  files: {
    "out/other/.keep": ``,
    "probe.ts": ``,
    "routes/index.ts": `
      import found from '../probe';
      export default () => Response.json(found);
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals([false, true, false, true]);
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
devTest("onResolve with a namespace is for the imports of the modules in that namespace", {
  framework: minimalFramework,
  pluginFile: `
    import * as path from 'path';
    export default [
      {
        name: 'a',
        setup(build) {
          const disk = path.join(import.meta.dirname, 'disk.ts');
          build.onResolve({ filter: /^virtual:entry$/ }, () => ({ path: 'entry', namespace: 'virtual' }));
          build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => ({
            contents: args.path === 'entry'
              ? 'import told from "virtual:told"; import disk from ' + JSON.stringify(disk) + '; export default [told, disk];'
              : 'export default ' + JSON.stringify(args.path) + ';',
            loader: 'ts',
          }));
          build.onResolve({ filter: /^virtual:told$|disk\\.ts$/, namespace: 'file' }, (args) => {
            throw new Error('the file callback ran for ' + args.path);
          });
          // Declines disk.ts: the resolver finds it.
          build.onResolve({ filter: /^virtual:told$|disk\\.ts$/, namespace: 'virtual' }, (args) => {
            if (args.path === 'virtual:told') return { path: 'told-' + args.namespace, namespace: 'virtual' };
          });
        },
      }
    ];
  `,
  files: {
    "disk.ts": `
      export default "disk";
    `,
    "routes/index.ts": `
      import value from 'virtual:entry';

      export default function (req, meta) {
        return Response.json(value);
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals(["told-virtual", "disk"]);
    await dev.write(
      "routes/index.ts",
      `
        import value from 'virtual:entry';

        export default function (req, meta) {
          return Response.json([...value, "again"]);
        }
      `,
    );
    await dev.fetch("/").equals(["told-virtual", "disk", "again"]);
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

// A module that the incremental graph already holds is bundled again when an
// importer changes (the bundler cannot tell that a plugin-loaded module is
// fresh). When its output is the same, it is left out of the hot update,
// whether the resolver or a plugin resolved it.
// https://github.com/oven-sh/bun/issues/47398
const sharedModuleFiles = {
  "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
  // `someGlobalName` is a global here and a local in the shared module. A
  // module's names must not change with the other modules in the bundle.
  "index.ts": `
    import "./foo.ts";
    import { registerComponent } from "SHARED";
    registerComponent();
    void typeof someGlobalName;
    console.log("index loaded");
    import.meta.hot.accept(() => { console.log("accept index.ts"); });
  `,
  "foo.ts": `
    import { registerComponent } from "SHARED";
    registerComponent();
    console.log("foo loaded 1");
    import.meta.hot.accept(() => { console.log("accept foo.ts"); });
  `,
};
/** Without the second object of the chunk: the unchanged modules, for a page that lacks them. */
const changedModulesOf = (chunk: string) => chunk.split("\n}, {")[0];
function withShared(specifier: string) {
  return Object.fromEntries(Object.entries(sharedModuleFiles).map(([k, v]) => [k, v.replaceAll("SHARED", specifier)]));
}
async function expectOnlyFooInHotUpdate(dev: Dev, sharedKey: string) {
  await using c = await dev.client("/", { storeHotChunks: true });
  await c.expectMessage("shared evaluated", "foo loaded 1", "index loaded");
  await dev.patch("foo.ts", { find: "foo loaded 1", replace: "foo loaded 2" });
  await c.expectMessage("foo loaded 2", "accept foo.ts");
  // The update holds one module, `foo.ts`. The shared module appears only in
  // the dependency list of `foo.ts`, never as a module of its own.
  const chunk = await c.getMostRecentHmrChunk();
  expect(chunk).toContain('"foo.ts": [');
  expect(chunk).not.toContain(`${JSON.stringify(sharedKey)}: [`);
}
devTest("virtual module shared by two importers is not re-sent when one importer changes", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "virtual",
        setup(build) {
          build.onResolve({ filter: /^virtual:/ }, args => {
            return { path: args.path.slice("virtual:".length), namespace: "virtual" };
          });
          build.onLoad({ filter: /.*/, namespace: "virtual" }, () => {
            return {
              contents: "const someGlobalName = 1; console.log('shared evaluated'); export function registerComponent() { return someGlobalName; }",
              loader: "js",
            };
          });
        },
      };
    `,
    ...withShared("virtual:__foo__"),
  },
  async test(dev) {
    await expectOnlyFooInHotUpdate(dev, "virtual:__foo__");
  },
});
devTest("virtual json module shared by two importers is not re-sent when one importer changes", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "virtual-json",
        setup(build) {
          build.onResolve({ filter: /^virtual:/ }, args => {
            return { path: args.path.slice("virtual:".length), namespace: "virtual" };
          });
          build.onLoad({ filter: /.*/, namespace: "virtual" }, () => {
            return { contents: '{ "name": "shared" }', loader: "json" };
          });
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./foo.ts";
      import data from "virtual:__foo__";
      console.log("index " + data.name);
      import.meta.hot.accept(() => { console.log("accept index.ts"); });
    `,
    "foo.ts": `
      import data from "virtual:__foo__";
      console.log("foo 1 " + data.name);
      import.meta.hot.accept(() => { console.log("accept foo.ts"); });
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { storeHotChunks: true });
    await c.expectMessage("foo 1 shared", "index shared");
    await dev.patch("foo.ts", { find: "foo 1", replace: "foo 2" });
    await c.expectMessage("foo 2 shared", "accept foo.ts");
    // A JSON module prints as `"key"(hmr) {`, not as `"key": [`.
    const chunk = await c.getMostRecentHmrChunk();
    expect(chunk).toContain('"foo.ts": [');
    expect(chunk).not.toMatch(/"virtual:__foo__"\(hmr/);
  },
});
devTest("disk module matched by an onResolve filter that returns nothing is not re-sent when one importer changes", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "noop",
        setup(build) {
          build.onResolve({ filter: /bar/ }, () => undefined);
        },
      };
    `,
    "bar.ts": `
      console.log("shared evaluated");
      export function registerComponent() {}
    `,
    ...withShared("./bar.ts"),
  },
  async test(dev) {
    await expectOnlyFooInHotUpdate(dev, "bar.ts");
  },
});

// A package behind an onResolve filter is bundled again with each importer.
// When it ran again, the page had two copies of its runtime.
for (const [kind, packageFiles] of [
  [
    "CommonJS",
    {
      "node_modules/fakeui/package.json": `{"name":"fakeui","version":"1.0.0","main":"index.js"}`,
      "node_modules/fakeui/index.js": `const inner = require("./inner.js"); globalThis.uiRuns = (globalThis.uiRuns ?? 0) + 1; exports.createElement = function createElement() { return inner.tag; };`,
      "node_modules/fakeui/inner.js": `exports.tag = "x";`,
    },
  ],
  [
    "ES module",
    {
      "node_modules/fakeui/package.json": `{"name":"fakeui","version":"1.0.0","type":"module","main":"index.js"}`,
      "node_modules/fakeui/index.js": `import { tag } from "./inner.js"; globalThis.uiRuns = (globalThis.uiRuns ?? 0) + 1; export function createElement() { return tag; }`,
      "node_modules/fakeui/inner.js": `export const tag = "x";`,
    },
  ],
] as const) {
  devTest(`${kind} package matched by an onResolve filter does not run again when one importer changes`, {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        export default {
          name: "bare",
          setup(build) {
            build.onResolve({ filter: /^fakeui$/ }, () => undefined);
          },
        };
      `,
      "index.html": emptyHtmlFile({ scripts: ["main.ts"] }),
      "main.ts": `
        import { createElement } from "fakeui";
        import { a } from "./a.ts";
        (globalThis.uis ??= new Set()).add(createElement);
        globalThis.read = () => a + " copies=" + globalThis.uis.size + " runs=" + globalThis.uiRuns;
        console.log("main");
        import.meta.hot.accept();
      `,
      "a.ts": `
        import { createElement } from "fakeui";
        (globalThis.uis ??= new Set()).add(createElement);
        export const a = "a1";
        import.meta.hot.accept();
      `,
      ...packageFiles,
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      await c.expectMessage("main");
      expect(await c.js<string>`read()`).toBe("a1 copies=1 runs=1");
      await dev.patch("a.ts", { find: "a1", replace: "a2" });
      const chunk = await c.getMostRecentHmrChunk();
      expect([...chunk.matchAll(/^  ("(?:[^"\\]|\\.)*")(?:: \[|\()/gm)].map(m => JSON.parse(m[1]))).toEqual(["a.ts"]);
      expect(await c.js<string>`read()`).toBe("a2 copies=1 runs=1");
    },
  });
}

// bun-plugin-svelte regenerates a path-stable virtual module from the
// importer's onLoad. A change in that module must still reach the client.
devTest("virtual module regenerated by the importer's onLoad is sent when its content changes", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      let generated = "";
      export default {
        name: "regen",
        setup(build) {
          build.onLoad({ filter: /comp\\.txt$/ }, async args => {
            generated = (await Bun.file(args.path).text()).trim();
            return { contents: 'import "virtual:gen"; import.meta.hot.accept();', loader: "js" };
          });
          build.onResolve({ filter: /^virtual:gen$/ }, () => ({ path: "gen", namespace: "virtual" }));
          build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
            contents: "console.log('gen=" + generated + "');",
            loader: "js",
          }));
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./comp.txt";
    `,
    "comp.txt": "one",
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage("gen=one");
    await dev.write("comp.txt", "two");
    await c.expectMessage("gen=two");
  },
});
devTest("virtual css regenerated by the importer's onLoad is applied when its content changes", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      let color = "";
      export default {
        name: "regen-css",
        setup(build) {
          build.onLoad({ filter: /comp\\.txt$/ }, async args => {
            color = (await Bun.file(args.path).text()).trim();
            return { contents: 'import "vcss:comp.css"; import.meta.hot.accept();', loader: "js" };
          });
          build.onResolve({ filter: /^vcss:/ }, args => ({ path: args.path, namespace: "vcss" }));
          build.onLoad({ filter: /\\.css$/, namespace: "vcss" }, () => ({
            contents: "h1 { color: " + color + "; }",
            loader: "css",
          }));
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"], body: "<h1>hello</h1>" }),
    "index.ts": `
      import "./comp.txt";
    `,
    "comp.txt": "red",
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.style("h1").color.expect.toBe("red");
    await dev.write("comp.txt", "blue");
    await c.style("h1").color.expect.toBe("#00f");
  },
});

// A file that starts to import a module the page already holds must not make
// the client run that module again.
devTest("adding an import of a module the page already holds does not re-run it", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "virtual",
        setup(build) {
          build.onResolve({ filter: /^virtual:/ }, args => {
            return { path: args.path.slice("virtual:".length), namespace: "virtual" };
          });
          build.onLoad({ filter: /.*/, namespace: "virtual" }, () => {
            return { contents: 'console.log("shared evaluated"); export const s = "shared";', loader: "js" };
          });
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./foo.ts";
      import { s } from "virtual:__foo__";
      console.log("index " + s);
    `,
    "foo.ts": `
      console.log("foo 1");
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { storeHotChunks: true });
    await c.expectMessage("foo 1", "shared evaluated", "index shared");
    await dev.write(
      "foo.ts",
      `import { s } from "virtual:__foo__"; console.log("foo 2 " + s); import.meta.hot.accept();`,
    );
    await c.expectMessage("foo 2 shared");
    expect(changedModulesOf(await c.getMostRecentHmrChunk())).not.toContain('"virtual:__foo__": [');
  },
});

for (const [kind, specifier] of [
  ["virtual module", "virtual:value"],
  ["aliased file", "@/value.ts"],
]) {
  const importer = `import value from "${specifier}"; export default value;`;
  devTest(`unchanged ${kind} reaches a page that lacks it when a lazy module imports it again`, {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        import { join } from "node:path";
        export default {
          name: "plugin",
          setup(build) {
            build.onResolve({ filter: /^@/ }, args => ({ path: join(import.meta.dir, args.path.slice(2)) }));
            build.onResolve({ filter: /^virtual:/ }, () => ({ path: "value", namespace: "virtual" }));
            build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
              contents: 'export { default } from "@/value.ts";',
              loader: "js",
            }));
          },
        };
      `,
      "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
      "index.ts": `
        globalThis.load = async () => console.log((await import("./lazy.ts")).default);
        console.log("index");
      `,
      "lazy.ts": importer,
      "value.ts": `export default "value";`,
    },
    async test(dev) {
      await dev.fetch("/");
      await dev.write("lazy.ts", `export default "none";`);
      await using c = await dev.client("/");
      await c.expectMessage("index");
      await dev.write("lazy.ts", importer);
      await c.js`await load()`;
      await c.expectMessage("value");
    },
  });
}

// A module copies what it reads from an import when it runs: `export *` is a
// spread. An unchanged module that imports a module of the same update still
// goes in, after that import, so that the copy is new.
for (const [kind, specifier, plugin, reExporter] of [
  [
    "virtual module",
    "virtual:reg",
    `
      build.onResolve({ filter: /^virtual:/ }, args => {
        return { path: args.path.slice("virtual:".length), namespace: "virtual" };
      });
      build.onLoad({ filter: /.*/, namespace: "virtual" }, () => {
        return {
          contents: "export * from " + JSON.stringify(path.join(import.meta.dir, "comp.ts")) + "; export const helper = () => 1;",
          loader: "js",
        };
      });
    `,
    {},
  ],
  [
    "disk module that an onResolve filter matches",
    "./matched.ts",
    `build.onResolve({ filter: /matched\\.ts$/ }, () => undefined);`,
    { "matched.ts": `export * from "./comp.ts"; export const helper = () => 1;` },
  ],
] as const) {
  const comp = (v: number) =>
    `import { helper } from "${specifier}"; export const v = ${v}; export const use = () => helper();`;
  devTest(`saved module read through a ${kind} that re-exports it and that it imports`, {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        import path from "node:path";
        export default {
          name: "re-export",
          setup(build) {
            ${plugin}
          },
        };
      `,
      "index.html": emptyHtmlFile({ scripts: ["main.ts"] }),
      "main.ts": `
        import { v } from "${specifier}";
        globalThis.read = () => v;
        console.log("main");
        import.meta.hot.accept();
      `,
      "comp.ts": comp(1),
      ...reExporter,
    },
    async test(dev) {
      await using c = await dev.client("/");
      await c.expectMessage("main");
      expect(await c.js<number>`read()`).toBe(1);
      await dev.write("comp.ts", comp(2));
      await c.expectMessage("main");
      expect(await c.js<number>`read()`).toBe(2);
    },
  });
}

// The first bundle of a route goes to the open tabs of other routes too. A
// module that the new route shares with them is bundled again and has the
// same output: it does not run again in those tabs.
const sharedWithNewRoute = `console.log("shared evaluated"); export const s = "shared";`;
for (const [kind, specifier, key] of [
  ["virtual module", "virtual:shared", "virtual:shared"],
  ["disk module that an onResolve filter matches", "./matched.ts", "matched.ts"],
  ["barrel file", "barrel-lib", "node_modules/barrel-lib/index.js"],
] as const) {
  devTest(`${kind} shared with a route that loads for the first time does not run again in the open tab`, {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        export default {
          name: "shared",
          setup(build) {
            build.onResolve({ filter: /^virtual:/ }, args => {
              return { path: args.path.slice("virtual:".length), namespace: "virtual" };
            });
            build.onLoad({ filter: /.*/, namespace: "virtual" }, () => {
              return { contents: ${JSON.stringify(sharedWithNewRoute)}, loader: "js" };
            });
            build.onResolve({ filter: /matched\\.ts$/ }, () => undefined);
          },
        };
      `,
      "matched.ts": sharedWithNewRoute,
      "node_modules/barrel-lib/package.json": JSON.stringify({
        name: "barrel-lib",
        version: "1.0.0",
        main: "./index.js",
        sideEffects: false,
      }),
      "node_modules/barrel-lib/index.js": `
        export { s } from './alpha.js';
        export { Beta } from './beta.js';
      `,
      "node_modules/barrel-lib/alpha.js": sharedWithNewRoute,
      "node_modules/barrel-lib/beta.js": `export const Beta = "BETA";`,
      "a.html": emptyHtmlFile({ scripts: ["a.ts"] }),
      "b.html": emptyHtmlFile({ scripts: ["b.ts"] }),
      "a.ts": `import { s } from "${specifier}"; console.log("a 1 " + s); import.meta.hot.accept(() => console.log("accept a.ts"));`,
      "b.ts": `import { s } from "${specifier}"; console.log("b 1 " + s);`,
    },
    async test(dev) {
      await using a = await dev.client("/a", { storeHotChunks: true });
      await a.expectMessage("shared evaluated", "a 1 shared");
      await using b = await dev.client("/b");
      await b.expectMessage("shared evaluated", "b 1 shared");
      // The tab of /a acks the update after it ran.
      const firstBundle = changedModulesOf(await a.getMostRecentHmrChunk());
      await a.drainAcks();
      expect(firstBundle).toContain('"b.ts": [');
      expect(firstBundle).not.toContain(`${JSON.stringify(key)}: [`);
      await a.expectMessage();
    },
  });
}

// A module that the hot update left out changes no route: another route that
// imports it keeps its page script.
devTest("route that shares a virtual module keeps its page script when another importer changes", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "shared",
        setup(build) {
          build.onResolve({ filter: /^virtual:/ }, args => {
            return { path: args.path.slice("virtual:".length), namespace: "virtual" };
          });
          build.onLoad({ filter: /.*/, namespace: "virtual" }, () => {
            return { contents: ${JSON.stringify(sharedWithNewRoute)}, loader: "js" };
          });
        },
      };
    `,
    "a.html": emptyHtmlFile({ scripts: ["a.ts"] }),
    "b.html": emptyHtmlFile({ scripts: ["b.ts"] }),
    "a.ts": `import { s } from "virtual:shared"; console.log("a 1 " + s); import.meta.hot.accept();`,
    "b.ts": `import { s } from "virtual:shared"; console.log("b 1 " + s);`,
  },
  async test(dev) {
    const pageScript = async (route: string) => /src="([^"]+\.js)"/.exec(await dev.fetch(route).text())![1];
    await using a = await dev.client("/a");
    await a.expectMessage("shared evaluated", "a 1 shared");
    await using b = await dev.client("/b");
    await b.expectMessage("shared evaluated", "b 1 shared");
    const before = await pageScript("/b");
    await dev.patch("a.ts", { find: "a 1", replace: "a 2" });
    await a.expectMessage("a 2 shared");
    // The tab of /b acks the update without running anything.
    await b.drainAcks();
    await b.expectMessage();
    expect(await pageScript("/b")).toBe(before);
  },
});

// A plugin that answers `onResolve` with a file path: the bundler bundles that
// file again with each importer too.
devTest("file that an onResolve plugin resolves to is not re-sent when one of two importers changes", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      import * as path from "node:path";
      export default {
        name: "alias",
        setup(build) {
          build.onResolve({ filter: /^@alias\\// }, args => {
            return { path: path.join(import.meta.dir, args.path.slice("@alias/".length) + ".ts") };
          });
        },
      };
    `,
    "bar.ts": `
      console.log("shared evaluated");
      export function registerComponent() {}
    `,
    ...withShared("@alias/bar"),
  },
  async test(dev) {
    await expectOnlyFooInHotUpdate(dev, "bar.ts");
  },
});

// The output of a module must not depend on the other modules of the bundle,
// or the comparison never matches. This module has imports of every kind,
// nested names that other modules declare at the top level, and TypeScript
// syntax that makes the printer declare names of its own.
const richImporter = (name: string, n: number) => `
  import { v, Foo, f } from "virtual:rich.ts";
  const helper = 1, w = 2, plain = 3, E = 4, NS = 5, Runtime = 6, outer = 7, inner = 8, r = 9, x = 10, import_enums = 11, import_plain = 12, hmr2 = 13;
  void typeof someGlobalName; void typeof foo; void typeof bar; void typeof clash1;
  console.log("${name} ${n} " + v + " " + [helper, w, plain, E, NS, Runtime, outer, inner, r, x, import_enums, import_plain, hmr2].length + typeof Foo + typeof f);
  import.meta.hot.accept(() => {});
`;
devTest("virtual module with imports, nested names and TypeScript syntax stays out of the hot update", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      export default {
        name: "virtual",
        setup(build) {
          build.onResolve({ filter: /^virtual:/ }, args => ({ path: args.path.slice("virtual:".length), namespace: "virtual" }));
          build.onLoad({ filter: /.*/, namespace: "virtual" }, async args => ({
            contents: await Bun.file(process.cwd() + "/virt-" + args.path).text(),
            loader: "ts",
            resolveDir: process.cwd(),
          }));
        },
      };
    `,
    "enums.ts": `export enum E { A = 1, B = 2 } export const K = 42;`,
    "cjs.cjs": `module.exports = { x: "cjs" };`,
    "data.json": `{ "n": 1 }`,
    "plain.ts": `export const plain = 1; export function helper() { return 2; }`,
    "virt-leaf.ts": `export const w = "W"; export function helper() { return w; }`,
    "virt-rich.ts": `
      import { E, K } from "./enums.ts";
      import cjs from "./cjs.cjs";
      import data from "./data.json";
      import { w, helper } from "virtual:leaf.ts";
      import * as ns from "./plain.ts";
      import { plain, helper as helper2 } from "./plain.ts";
      enum Runtime { P, Q }
      namespace NS { export const z = 1; export function helper() { return z; } }
      export class Foo { #priv = 1; static s = 2; get p() { return this.#priv; } }
      function outer(hmr: any, module: any, exports: any) {
        let import_enums = 1; let foo = 2; let bar = 3;
        { let foo = 4; let someGlobalName = 9; return foo + import_enums + bar + someGlobalName; }
      }
      function inner() { const helper = 1; const w = 2; const plain = 3; const E = 4; return helper + w + plain + E; }
      export async function f() { return [await import("./plain.ts"), await import("virtual:leaf.ts")]; }
      const r = require("./cjs.cjs");
      let x = (data as any)?.n ?? 0; x ||= 1;
      console.log("rich evaluated");
      export const v = [E.A, K, Runtime.P, NS.z, cjs.x, data.n, w, helper(), helper2(), plain, ns.plain, r.x, x, new Foo().p, outer(0, 0, 0), inner()].join(",");
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts", "foo.ts", "bar.ts"] }),
    "index.ts": richImporter("index", 1),
    "foo.ts": richImporter("foo", 1),
    "bar.ts": `import("virtual:rich.ts"); const q = require("virtual:rich.ts"); console.log("bar 1 " + q.v); import.meta.hot.accept(() => {});`,
  },
  async test(dev) {
    await using c = await dev.client("/", { storeHotChunks: true });
    const v = "1,42,0,1,cjs,1,W,W,2,1,1,cjs,1,1,17,10";
    await c.expectMessage(
      "rich evaluated",
      `index 1 ${v} 13functionfunction`,
      `foo 1 ${v} 13functionfunction`,
      `bar 1 ${v}`,
    );
    const expectOnly = async (file: string) => {
      const chunk = await c.getMostRecentHmrChunk();
      expect([...chunk.matchAll(/^  ("(?:[^"\\]|\\.)*")(?:: \[|\()/gm)].map(m => JSON.parse(m[1]))).toEqual([file]);
    };
    // Each save bundles the two virtual modules again with another set of modules.
    await dev.patch("foo.ts", { find: "foo 1", replace: "foo 2" });
    await c.expectMessage(`foo 2 ${v} 13functionfunction`);
    await expectOnly("foo.ts");
    await dev.patch("index.ts", { find: "index 1", replace: "index 2" });
    await c.expectMessage(`index 2 ${v} 13functionfunction`);
    await expectOnly("index.ts");
    await dev.patch("bar.ts", { find: "bar 1", replace: "bar 2" });
    await c.expectMessage(`bar 2 ${v}`);
    await expectOnly("bar.ts");
  },
});

// Trailing whitespace changes neither the code nor the mappings, only the
// source text in the source map. The module is still sent.
devTest("virtual module whose source changes only in whitespace is still sent", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      let loads = 0;
      export default {
        name: "regen-ws",
        setup(build) {
          build.onResolve({ filter: /^virtual:gen$/ }, () => ({ path: "gen", namespace: "virtual" }));
          build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
            contents: "export const s = 'shared';" + " ".repeat(loads++),
            loader: "js",
          }));
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import { s } from "virtual:gen";
      console.log("index 1 " + s);
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { storeHotChunks: true });
    await c.expectMessage("index 1 shared");
    await dev.patch("index.ts", { find: "index 1", replace: "index 2" });
    await c.expectMessage("index 2 shared");
    expect(await c.getMostRecentHmrChunk()).toContain('"virtual:gen": [');
  },
});

const hmrChunkKeys = (chunk: string) =>
  [...chunk.matchAll(/^  ("(?:[^"\\]|\\.)*")(?:: \[|\()/gm)].map(m => JSON.parse(m[1]) as string);

// The chunks of a bundle arrive importer first. An unchanged barrel arrives
// before the changed module it re-exports, and still goes into the update,
// at the place where it arrived.
devTest("unchanged barrel received before the changed module it re-exports is still sent", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      let generated = "";
      export default {
        name: "barrel-regen",
        setup(build) {
          build.onLoad({ filter: /comp\\.txt$/ }, async args => {
            generated = (await Bun.file(args.path).text()).trim();
            return {
              contents: 'import { v } from "virtual:barrel"; globalThis.read = () => v; console.log("comp"); import.meta.hot.accept();',
              loader: "js",
            };
          });
          build.onResolve({ filter: /^virtual:/ }, args => ({ path: args.path.slice("virtual:".length), namespace: "virtual" }));
          build.onLoad({ filter: /.*/, namespace: "virtual" }, args => ({
            contents: args.path === "barrel" ? 'export * from "virtual:gen";' : "export const v = " + JSON.stringify(generated) + ";",
            loader: "js",
          }));
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import "./comp.txt";
    `,
    "comp.txt": "one",
  },
  async test(dev) {
    await using c = await dev.client("/", { storeHotChunks: true });
    await c.expectMessage("comp");
    expect(await c.js<string>`read()`).toBe("one");
    await dev.write("comp.txt", "two");
    await c.expectMessage("comp");
    expect(hmrChunkKeys(await c.getMostRecentHmrChunk())).toEqual(["comp.txt", "virtual:barrel", "virtual:gen"]);
  },
});

// The update keeps the order in which the chunks arrive. An unchanged module
// that stays in it runs before a changed module that arrives later and copies
// from it. The unchanged module reads the saved file directly, or through a
// plain module that accepts the update and runs again.
for (const [name, reExported, extra, first, second] of [
  ["the saved file", "saved.ts", {}, "1 1", "2 2"],
  [
    "a plain module that accepts the update",
    "accepting.ts",
    {
      "accepting.ts": `import { v as saved } from "./saved.ts"; export const v = saved * 10; import.meta.hot.accept();`,
    },
    "10 1",
    "20 2",
  ],
] as const) {
  const saved = (v: number) => `import "virtual:barrel"; export const v = ${v};`;
  devTest(`changed module runs after the unchanged module that it copies from, which re-exports ${name}`, {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        import path from "node:path";
        let generation = 0;
        export default {
          name: "regen-after",
          setup(build) {
            build.onResolve({ filter: /^virtual:/ }, args => ({ path: args.path.slice("virtual:".length), namespace: "virtual" }));
            build.onLoad({ filter: /.*/, namespace: "virtual" }, args => ({
              contents:
                args.path === "barrel"
                  ? 'import "virtual:gen"; export * from ' + JSON.stringify(path.join(import.meta.dir, ${JSON.stringify(reExported)})) + ";"
                  : 'export * from "virtual:barrel"; export const generation = ' + ++generation + ";",
              loader: "js",
            }));
          },
        };
      `,
      "index.html": emptyHtmlFile({ scripts: ["main.ts"] }),
      "main.ts": `
        import { v, generation } from "virtual:gen";
        globalThis.read = () => v + " " + generation;
        console.log("main");
        import.meta.hot.accept();
      `,
      "saved.ts": saved(1),
      ...extra,
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      await c.expectMessage("main");
      expect(await c.js<string>`read()`).toBe(first);
      await dev.write("saved.ts", saved(2));
      await c.expectMessage("main");
      expect(hmrChunkKeys(await c.getMostRecentHmrChunk())).toEqual(["saved.ts", "virtual:barrel", "virtual:gen"]);
      expect(await c.js<string>`read()`).toBe(second);
    },
  });
}

// Two unchanged modules stay in the update. The one that copies from the
// other arrives after it and runs after it.
{
  const saved = (v: number) => `import "virtual:inner"; export const v = ${v};`;
  devTest("unchanged module runs after the unchanged module that it copies from", {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        import path from "node:path";
        export default {
          name: "two-unchanged",
          setup(build) {
            build.onResolve({ filter: /^virtual:/ }, args => ({ path: args.path.slice("virtual:".length), namespace: "virtual" }));
            build.onLoad({ filter: /.*/, namespace: "virtual" }, args => ({
              contents:
                args.path === "inner"
                  ? 'import "virtual:outer"; export * from ' + JSON.stringify(path.join(import.meta.dir, "accepting.ts")) + ";"
                  : 'export * from "virtual:inner"; import ' + JSON.stringify(path.join(import.meta.dir, "saved.ts")) + ";",
              loader: "js",
            }));
          },
        };
      `,
      "index.html": emptyHtmlFile({ scripts: ["main.ts"] }),
      "main.ts": `
        import { doubled } from "virtual:outer";
        globalThis.read = () => doubled;
        console.log("main");
        import.meta.hot.accept();
      `,
      "accepting.ts": `import { v } from "./saved.ts"; export const doubled = v * 2; import.meta.hot.accept();`,
      "saved.ts": saved(1),
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      await c.expectMessage("main");
      expect(await c.js<number>`read()`).toBe(2);
      await dev.write("saved.ts", saved(2));
      await c.expectMessage("main");
      expect(hmrChunkKeys(await c.getMostRecentHmrChunk())).toEqual(["saved.ts", "virtual:inner", "virtual:outer"]);
      expect(await c.js<number>`read()`).toBe(4);
    },
  });
}

// An unchanged module can read the saved file through a plain module that
// accepts the update and runs again. It stays in the update, also on the
// saves that follow. An unchanged module that imports nothing of the update
// leaves it.
{
  const saved = (v: number) =>
    `import { helper } from "virtual:reexport"; import "virtual:leaf"; export const v = ${v}; export const use = () => helper;`;
  devTest("virtual module that reads the saved file through a plain accepting module is still sent", {
    files: {
      "bunfig.toml": `
        [serve.static]
        plugins = ["./plugin.ts"]
      `,
      "plugin.ts": `
        import path from "node:path";
        export default {
          name: "through-accepting",
          setup(build) {
            build.onResolve({ filter: /^virtual:/ }, args => ({ path: args.path.slice("virtual:".length), namespace: "virtual" }));
            build.onLoad({ filter: /.*/, namespace: "virtual" }, args => ({
              contents:
                args.path === "leaf"
                  ? 'console.log("leaf evaluated");'
                  : "export * from " + JSON.stringify(path.join(import.meta.dir, "accepting.ts")) + "; export const helper = 1;",
              loader: "js",
            }));
          },
        };
      `,
      "index.html": emptyHtmlFile({ scripts: ["main.ts"] }),
      "main.ts": `
        import { doubled } from "virtual:reexport";
        globalThis.read = () => doubled;
        console.log("main");
        import.meta.hot.accept();
      `,
      "accepting.ts": `
        import { v } from "./saved.ts";
        export const doubled = v * 2;
        import.meta.hot.accept();
      `,
      "saved.ts": saved(1),
    },
    async test(dev) {
      await using c = await dev.client("/", { storeHotChunks: true });
      await c.expectMessage("leaf evaluated", "main");
      expect(await c.js<number>`read()`).toBe(2);
      for (const v of [2, 3, 4]) {
        await dev.write("saved.ts", saved(v));
        await c.expectMessage("main");
        expect(hmrChunkKeys(await c.getMostRecentHmrChunk())).toEqual(["saved.ts", "virtual:reexport"]);
        expect(await c.js<number>`read()`).toBe(v * 2);
      }
    },
  });
}

devTest("missing import of a file with a resolveDir is found once it exists", {
  files: {
    "bunfig.toml": `
      [serve.static]
      plugins = ["./plugin.ts"]
    `,
    "plugin.ts": `
      import path from "node:path";
      export default {
        name: "resolve-dir",
        setup(build) {
          build.onLoad({ filter: /page\\.ts$/ }, () => ({
            contents: 'import { value } from "./missing"; console.log(value);',
            loader: "ts",
            resolveDir: path.join(import.meta.dir, "lib"),
          }));
        },
      };
    `,
    "index.html": emptyHtmlFile({ scripts: ["page.ts"] }),
    "page.ts": "",
    "lib/other.ts": "",
  },
  async test(dev) {
    await using c = await dev.client("/", {
      errors: ['page.ts:1:23: error: Could not resolve: "./missing"'],
    });
    await c.expectReload(async () => {
      await dev.write("lib/missing.ts", `export const value = "found";`);
    });
    await c.expectMessage("found");
  },
});

devTest("an open tab is offered an unchanged client component that a new route reaches", {
  framework: {
    ...minimalFramework,
    serverComponents: { ...minimalFramework.serverComponents!, separateSSRGraph: true },
  },
  pluginFile: `
    import { join } from "node:path";
    export default [{
      name: "alias",
      setup(build) {
        build.onResolve({ filter: /^@/ }, args => ({ path: join(import.meta.dirname, args.path.slice(2)) }));
      },
    }];
  `,
  files: {
    "Counter.ts": `"use client"; export const Counter = "the counter";`,
    "routes/a.ts": `export default () => new Response("a");`,
    "routes/b.ts": `import { Counter } from "@/Counter.ts"; export default () => new Response("b " + Counter.uid);`,
    "routes/c.ts": `import { Counter } from "@/Counter.ts"; export default () => new Response("c " + Counter.uid);`,
  },
  async test(dev) {
    await dev.fetch("/c").equals("c Counter");
    await dev.fetch("/a").equals("a");
    const socket = new WebSocket(`ws://localhost:${dev.port}/_bun/hmr`);
    const message = (type: string) =>
      new Promise<string>((resolve, reject) => {
        socket.onmessage = ({ data }) => String(data).startsWith(type) && resolve(String(data));
        socket.onclose = () => reject(new Error("The HMR socket closed"));
      });
    try {
      socket.onopen = () => {
        socket.send("sh");
        socket.send("n/a");
      };
      await message("n");
      const [update] = await Promise.all([message("u"), dev.fetch("/b").equals("b Counter")]);
      expect(update).toContain("the counter");
    } finally {
      socket.close();
    }
  },
});
