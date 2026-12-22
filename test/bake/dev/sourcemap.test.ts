// Source maps are non-trivial to test because the tests shouldn't rely on any
// hardcodings of the generated line/column numbers. Hardcoding wouldn't even
// work because hmr-runtime is minified in release builds, which would affect
// the generated line/column numbers across different build configurations.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BasicSourceMapConsumer, IndexedSourceMapConsumer, SourceMapConsumer } from "source-map";
import { Dev, devTest, emptyHtmlFile } from "../bake-harness";

devTest("source map emitted for primary chunk", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import other from "./❤️.js";
      console.log("Hello, " + other + "!");
    `,
    "❤️.ts": `
      // hello
      export default "♠️";
    `,
  },
  async test(dev) {
    const html = await dev.fetch("/").text();
    using sourceMap = await extractSourceMapHtml(dev, html);
    expect(sourceMap.sources.slice(1).map(Bun.fileURLToPath)) //
      .toEqual([dev.join("index.html"), dev.join("index.ts"), dev.join("❤️.ts")]);

    const generated = indexOfLineColumn(sourceMap.script, "♠️");
    const original = sourceMap.originalPositionFor(generated);
    expect(original).toEqual({
      source: sourceMap.sources[3],
      name: null,
      line: 2,
      column: "export default ".length,
    });
  },
});
devTest("source map emitted for hmr chunk", {
  files: {
    "index.html": emptyHtmlFile({
      scripts: ["index.ts"],
    }),
    "index.ts": `
      import other from "./App";
      console.log("Hello, " + other + "!");
      import.meta.hot.accept();
    `,
    "App.tsx": `
      console.log("some text here");
      export default "world";
      import.meta.hot.accept();
    `,
  },
  async test(dev) {
    await using c = await dev.client("/", { storeHotChunks: true });
    await dev.write("App.tsx", "// yay\nconsole.log('magic');\nimport.meta.hot.accept();");
    const chunk = await c.getMostRecentHmrChunk();
    using sourceMap = await extractSourceMap(dev, chunk);
    expect(sourceMap.sources.slice(1).map(Bun.fileURLToPath)) //
      .toEqual([dev.join("App.tsx")]);
    const generated = indexOfLineColumn(sourceMap.script, "magic");
    const original = sourceMap.originalPositionFor(generated);
    expect(original).toEqual({
      source: sourceMap.sources[1],
      name: null,
      line: 2,
      column: "console.log(".length,
    });
    await c.expectMessage("some text here", "Hello, world!", "magic");
  },
});

// Only Linux has such names.
test.skipIf(!isLinux)("source map and module names of files whose names are not UTF-8", async () => {
  using dir = tempDir("source-map-name-not-utf8", {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      import text from "./link.js" with { type: "js" };
      export * from "./other.js";
      console.log(text, require("./other.js"), require.resolve("./other.js"), import("./other.js"));
    `,
    "serve.ts": `
      import html from "./index.html";
      using server = Bun.serve({ port: 0, development: true, routes: { "/": html } });
      const get = async path => (await fetch(new URL(path, server.url))).text();
      const script = await get((await get("/")).match(/src="([^"]+.js)"/)[1]);
      const map = JSON.parse(await get(script.match(/sourceMappingURL=(\\S+)/)[1]));
      const sources = map.sources.filter(source => source.includes("/d%e2/")).map(source => source.split("/").at(-1));
      const names = script.match(/\\S*"[^"\\n]*d\\ufffd\\/[^"]*"/g).map(name => name.replace(import.meta.dir, ""));
      console.log(JSON.stringify({ sources: sources.sort(), names: [...new Set(names)].sort() }));
    `,
  });
  const folder = Buffer.concat([Buffer.from(join(String(dir), "d")), Buffer.from([0xe2])]);
  const name = Buffer.concat([folder, Buffer.from("/m.js"), Buffer.from([0xe2])]);
  mkdirSync(folder);
  writeFileSync(name, `export default "text";`);
  symlinkSync(name, join(String(dir), "link.js"));
  const other = Buffer.concat([folder, Buffer.from("/n"), Buffer.from([0xe2]), Buffer.from(".js")]);
  writeFileSync(other, `export const other = 1;`);
  symlinkSync(other, join(String(dir), "other.js"));

  await using proc = Bun.spawn({
    cmd: [bunExe(), "serve.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual({
    sources: ["m.js%e2", "n%e2.js"],
    names: [
      `"d\ufffd/m.js\ufffd"`,
      `"d\ufffd/n\ufffd.js"`,
      `hmr.dynamicImport("d\ufffd/n\ufffd.js"`,
      `hmr.require("d\ufffd/n\ufffd.js"`,
      `hmr.requireResolve("/d\ufffd/n\ufffd.js"`,
    ],
  });
  expect(exitCode).toBe(0);
});

type SourceMap = (BasicSourceMapConsumer | IndexedSourceMapConsumer) & {
  /** Original script generated */
  script: string;
  [Symbol.dispose](): void;
};

async function extractSourceMapHtml(dev: Dev, html: string) {
  const scriptUrls = [...html.matchAll(/src="([^"]+.js)"/g)];
  if (scriptUrls.length !== 1) {
    throw new Error("Expected 1 source file, got " + scriptUrls.length);
  }
  const scriptUrl = scriptUrls[0][1];
  const scriptSource = await dev.fetch(scriptUrl).text();
  return extractSourceMap(dev, scriptSource);
}

async function extractSourceMap(dev: Dev, scriptSource: string) {
  const sourceMapUrl = scriptSource.match(/\n\/\/# sourceMappingURL=([^"]+)/);
  if (!sourceMapUrl) {
    throw new Error("Source map URL not found in " + scriptSource);
  }
  const sourceMap = await dev.fetch(sourceMapUrl[1]).text();
  if (!sourceMap.startsWith("{")) {
    throw new Error("Source map is not valid JSON: " + sourceMap);
  }
  console.log(sourceMap);
  return new Promise<SourceMap>((resolve, reject) => {
    try {
      SourceMapConsumer.with(sourceMap, null, async (consumer: any) => {
        const { promise, resolve: release } = Promise.withResolvers();
        consumer[Symbol.dispose] = () => release();
        consumer.script = scriptSource;
        resolve(consumer as SourceMap);
        await promise;
      });
    } catch (error) {
      reject(error);
    }
  });
}

function indexOfLineColumn(text: string, search: string) {
  const index = text.indexOf(search);
  if (index === -1) {
    throw new Error("Search not found");
  }
  return charOffsetToLineColumn(text, index);
}

function charOffsetToLineColumn(text: string, offset: number) {
  // sourcemap lines are 0-based.
  // > If present, the **zero-based** starting line in the original source. This
  // > field contains a base64 VLQ relative to the previous occurrence of this
  // > field, unless it is the first occurrence of this field, in which case the
  // > whole value is represented. Shall be present if there is a source field.
  let line = 0;
  let i = 0;
  let prevI = 0;
  while (i < offset) {
    const nextIndex = text.indexOf("\n", i);
    if (nextIndex === -1) {
      break;
    }
    prevI = i;
    i = nextIndex + 1;
    line++;
  }
  return { line: line, column: offset - prevI };
}
