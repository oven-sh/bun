import { describe, expect } from "bun:test";
import { type BundlerTestBundleAPI, itBundled } from "../expectBundled";

// Tests ported from:
// https://github.com/evanw/esbuild/blob/main/internal/bundler_tests/bundler_loader_test.go

// For debug, all files are written to $TEMP/bun-bundle-tests/loader

/** Expects exactly these files in `/out`, each containing its text. A content hash reads `HASH`. */
function outputs(expected: Record<string, string>) {
  const unhash = (text: string) => text.replace(/-[a-z0-9]{8}(?=\.)/g, "-HASH");
  return {
    outdir: "/out",
    outputPaths: [],
    onAfterBundle(api: BundlerTestBundleAPI) {
      const files = [...new Bun.Glob("**").scanSync({ cwd: api.outdir, dot: true })];
      expect(
        Object.fromEntries(
          files.map(file => [unhash(file.replaceAll("\\", "/")), unhash(api.readFile("/out/" + file))]),
        ),
      ).toEqual(
        Object.fromEntries(Object.entries(expected).map(([file, text]) => [file, expect.stringContaining(text)])),
      );
    },
  };
}

// A smaller file is inlined into CSS.
const largeFile = Buffer.alloc(128 * 1024, "x").toString();

describe("bundler", () => {
  itBundled("loader/JSONCommonJSAndES6", {
    files: {
      "/entry.js": /* js */ `
        const x_json = require('./x.json')
        import y_json from './y.json'
        import {small, if as fi} from './z.json'
        console.log(JSON.stringify(x_json), JSON.stringify(y_json), small, fi)
      `,
      "/x.json": `{"x": true}`,
      "/y.json": `{"y1": true, "y2": false}`,
      "/z.json": /* json */ `
        {
          "big": "this is a big long line of text that should be REMOVED",
          "small": "some small text",
          "if": "test keyword imports"
        }
      `,
    },
    dce: true,
    run: {
      stdout: '{"x":true} {"y1":true,"y2":false} some small text test keyword imports',
    },
  });

  itBundled("loader/JSONSharedWithMultipleEntriesESBuildIssue413", {
    files: {
      "/a.js": /* js */ `
        import data from './data.json'
        import {test} from './data.json';
        import * as NSData from './data.json';

        console.log('a:', JSON.stringify(data), data.test, test === data.test, NSData.test === data.test, NSData.default === data, NSData.default.test === data.test, JSON.stringify(NSData))
      `,
      "/b.js": /* js */ `
        import data from './data.json'
        import {test} from './data.json';
        import * as NSData from './data.json';
        console.log('b:', JSON.stringify(data), data.test, test === data.test, NSData.test === data.test, NSData.default === data, NSData.default.test === data.test, JSON.stringify(NSData))
      `,
      "/data.json": `{"test": 123}`,
    },
    entryPoints: ["/a.js", "/b.js"],
    format: "esm",
    run: [
      {
        file: "/out/a.js",
        stdout: 'a: {"test":123} 123 true true true true {"default":{"test":123},"test":123}',
      },
      {
        file: "/out/b.js",
        stdout: 'b: {"test":123} 123 true true true true {"default":{"test":123},"test":123}',
      },
    ],
  });
  itBundled("loader/File", {
    files: {
      "/entry.js": `
        import path from 'path';
        const file = require('./test.svg');
        console.log(file);
        const contents = await Bun.file(path.join(import.meta.dir, file)).text();
        if(contents !== '<svg></svg>') throw new Error('Contents did not match');
      `,
      "/test.svg": `<svg></svg>`,
    },
    outdir: "/out",
    loader: {
      ".svg": "file",
    },
    target: "bun",
    run: {
      stdout: /\.\/test-.*\.svg/,
    },
  });
  itBundled("loader/FileMultipleNoCollision", {
    files: {
      "/entry.js": /* js */ `
        import path from 'path';
        const file1 = require('./a/test.svg');
        console.log(file1);
        const contents = await Bun.file(path.join(import.meta.dir, file1)).text();
        if(contents !== '<svg></svg>') throw new Error('Contents did not match');
        const file2 = require('./b/test.svg');
        console.log(file2);
        const contents2 = await Bun.file(path.join(import.meta.dir, file2)).text();
        if(contents2 !== '<svg></svg>') throw new Error('Contents did not match');
      `,
      "/a/test.svg": `<svg></svg>`,
      "/b/test.svg": `<svg></svg>`,
    },
    loader: {
      ".svg": "file",
    },
    target: "bun",
    outdir: "/out",
    run: {
      stdout: /\.\/test-.*\.svg\n\.\/test-.*\.svg/,
    },
  });
  itBundled("loader/FileMultipleNoCollisionAssetNames", {
    files: {
      "/entry.js": /* js */ `
        import path from 'path';
        const file1 = require('./a/test.svg');
        console.log(file1);
        const contents = await Bun.file(path.join(import.meta.dir, file1)).text();
        if(contents !== '<svg></svg>') throw new Error('Contents did not match');
        const file2 = require('./b/test.svg');
        console.log(file2);
        const contents2 = await Bun.file(path.join(import.meta.dir, file2)).text();
        if(contents2 !== '<svg></svg>') throw new Error('Contents did not match');
      `,
      "/a/test.svg": `<svg></svg>`,
      "/b/test.svg": `<svg></svg>`,
    },
    outdir: "/out",
    assetNaming: "assets/[name]-[hash].[ext]",
    loader: {
      ".svg": "file",
    },
    target: "bun",
    run: {
      stdout: /\.\/assets\/test-.*\.svg\n\.\/assets\/test-.*\.svg/,
    },
  });
  itBundled("loader/JSXSyntaxInJSWithJSXLoader", {
    files: {
      "/entry.cjs": `console.log(<div/>)`,
    },
    loader: {
      ".cjs": "jsx",
    },
    bundling: false,
  });
  itBundled("loader/JSXPreserveCapitalLetter", {
    files: {
      "/entry.jsx": /* jsx */ `
        import { mustStartWithUpperCaseLetter as Test } from './foo'
        console.log(<Test/>)
      `,
      "/foo.js": `export class mustStartWithUpperCaseLetter {}`,
    },
    jsx: { runtime: "preserve" },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("<MustStartWithUpperCaseLetter />");
    },
  });
  itBundled("loader/JSXPreserveCapitalLetterMinify", {
    files: {
      "/entry.jsx": /* jsx */ `
        import { mustStartWithUpperCaseLetter as XYYYY } from './foo'
        // This should be named "Y" due to frequency analysis
        console.log(<XYYYY YYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYY />)
      `,
      "/foo.js": `export class mustStartWithUpperCaseLetter {}`,
    },
    minifyIdentifiers: true,
    jsx: { runtime: "preserve" },
    onAfterBundle(api) {
      api.expectFile("/out.js").toMatch(/class ([A-Z_$]) .*<\1 Y+ \/>/s);
    },
  });
  itBundled("loader/JSXPreserveCapitalLetterMinifyNested", {
    files: {
      "/entry.jsx": /* jsx */ `
        x = () => {
          class RENAME_ME {} // This should be named "Y" due to frequency analysis
          capture(RENAME_ME)
          return <RENAME_ME YYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYY />
        }
      `,
    },
    minifyIdentifiers: true,
    jsx: { runtime: "preserve" },
    onAfterBundle(api) {
      api.expectFile("/out.js").toMatch(/class ([A-Z_$]) .*<\1 Y+ \/>/s);
    },
  });
  itBundled("loader/RequireCustomExtensionString", {
    files: {
      "/entry.js": `console.log(require('./test.custom'))`,
      "/test.custom": `#include <stdio.h>`,
    },
    loader: {
      ".custom": "text",
    },
    run: {
      stdout: "#include <stdio.h>",
    },
  });
  itBundled("loader/RequireCustomExtensionBase64", {
    files: {
      "/entry.js": `console.log(require('./test.custom'))`,
      "/test.custom": `a\x00b\x80c\xFFd`,
    },
    loader: {
      ".custom": "base64",
    },
    run: {
      stdout: "YQBiwoBjw79k",
    },
  });
  itBundled("loader/RequireCustomExtensionDataURL", {
    files: {
      "/entry.js": `console.log(require('./test.custom'))`,
      "/test.custom": `a\x00b\x80c\xFFd`,
    },
    loader: {
      ".custom": "dataurl",
    },
    run: {
      stdout: "data:application/octet-stream,a\x00b\x80c\xFFd",
    },
  });
  itBundled("loader/RequireCustomExtensionPreferLongest", {
    files: {
      "/entry.js": `console.log(require('./test.txt'), require('./test.base64.txt'))`,
      "/test.txt": `test.txt`,
      "/test.base64.txt": `test.base64.txt`,
    },
    loader: {
      ".txt": "text",
      ".base64.txt": "base64",
    },
    run: {
      stdout: "test.txt dGVzdC5iYXNlNjQudHh0",
    },
  });
  itBundled("loader/AutoDetectMimeTypeFromExtension", {
    files: {
      "/entry.js": `console.log(require('./test.svg'))`,
      "/test.svg": `a\x00b\x80c\xFFd`,
    },
    loader: {
      ".svg": "dataurl",
    },
    run: {
      stdout: "data:image/svg+xml,a\x00b\x80c\xFFd",
    },
  });
  itBundled("loader/JSONInvalidIdentifierES6", {
    files: {
      "/entry.js": /* js */ `
        import * as ns from './test.json'
        import * as ns2 from './test2.json'
        console.log(ns['invalid-identifier'], JSON.stringify(ns2))
      `,
      "/test.json": `{"invalid-identifier": true}`,
      "/test2.json": `{"invalid-identifier": true}`,
    },
    run: {
      stdout: 'true {"default":{"invalid-identifier":true},"invalid-identifier":true}',
    },
  });
  itBundled("loader/JSONArbitraryExportNames", {
    files: {
      "/entry.js": /* js */ `
        import json, { "a-b" as a, "a b" as b, "" as c, "0" as d, "😀" as e } from './test.json'
        console.log(a === json["a-b"], b, c, d, e, (await import("./lazy.json"))["a-b"])
      `,
      "/test.json": `{"a-b": {}, "a b": 2, "": 3, "0": 4, "😀": 5}`,
      "/lazy.json": Buffer.from(`{"a-b": 1, "\\ud800": 2}`),
    },
    splitting: true,
    outdir: "/out",
    run: { stdout: "true 2 3 4 5 1" },
  });
  itBundled("loader/JSONStringKeysAreWrittenOnce", {
    files: {
      "/entry.js": /* js */ `
        const modules = [await import("./lazy.json"), ...Object.values(import.meta.glob("./eager*", { eager: true }))];
        console.log(JSON.stringify(modules.map(it => it.default)))
      `,
      "/lazy.json": `{"lazy.title": 1}`,
      "/eager.json": `{"eager.title": 2}`,
    },
    splitting: true,
    outdir: "/out",
    chunkNaming: "[name].[ext]",
    onAfterBundle(api) {
      const code = api.readFile("/out/lazy.js") + api.readFile("/out/entry.js");
      expect(code.match(/\w+.title/g)).toEqual(["lazy.title", "eager.title"]);
    },
    run: { stdout: `[{"lazy.title":1},{"eager.title":2}]` },
  });
  for (const [name, entry] of Object.entries({
    Default: `import * as ns from "./en.json"; console.log(ns.default[key]); globalThis.load = () => import("./en.json")`,
    TypeJSON: `import * as ns from "./en.json" with { type: "json" }; console.log((ns.default ?? ns)[key])`,
  })) {
    itBundled(`loader/JSONNamespaceWritesStringKeysOnce${name}`, {
      files: {
        "/entry.js": `const key = "PAGE.TITLE".toLowerCase(); ${entry}`,
        "/en.json": `{"page.title": "Home"}`,
      },
      splitting: true,
      outdir: "/out",
      onAfterBundle(api) {
        const code = [...new Bun.Glob("*.js").scanSync(api.outdir)].map(it => api.readFile(`/out/${it}`)).join("");
        expect(code.match(/page.title/g)).toEqual(["page.title"]);
      },
      run: { stdout: "Home" },
    });
  }
  for (const target of ["browser", "node", "bun"] as const) {
    itBundled(`loader/BytesDynamicImport-${target}`, {
      files: {
        "/entry.js": /* js */ `
          import a from "./a.bin" with { type: "bytes" };
          const ns = await import("./a.bin", { with: { type: "bytes" } });
          const { default: b } = await import("./b.bin", { with: { type: "bytes" } });
          console.log(Object.keys(ns).join(), ns.default === a, a.join(), b.join());
        `,
        "/a.bin": "ab",
        "/b.bin": "c",
      },
      target,
      run: { stdout: "default true 97,98 99" },
    });
  }
  itBundled("loader/JSONMissingES6", {
    files: {
      "/entry.js": `import {missing} from './test.json'`,
      "/test.json": `{"present": true}`,
    },
    bundleErrors: {
      "/entry.js": [`No matching export in "test.json" for import "missing"`],
    },
  });
  itBundled("loader/TextCommonJSAndES6", {
    files: {
      "/entry.js": /* js */ `
        const x_txt = require('./x.txt')
        import y_txt from './y.txt'
        console.log(x_txt, y_txt)
      `,
      "/x.txt": `x`,
      "/y.txt": `y`,
    },
    run: {
      stdout: "x y",
    },
  });
  itBundled("loader/Base64CommonJSAndES6", {
    files: {
      "/entry.js": /* js */ `
        const x_b64 = require('./x.b64')
        import y_b64 from './y.b64'
        console.log(x_b64, y_b64)
      `,
      "/x.b64": `x`,
      "/y.b64": `y`,
    },
    loader: {
      ".b64": "base64",
    },
    run: {
      stdout: "eA== eQ==",
    },
  });
  itBundled("loader/DataURLCommonJSAndES6", {
    files: {
      "/entry.js": /* js */ `
        const x_url = require('./x.txt')
        import y_url from './y.txt'
        console.log(x_url, y_url)
      `,
      "/x.txt": `x`,
      "/y.txt": `y`,
    },
    loader: {
      ".txt": "dataurl",
    },
    run: {
      stdout: "data:text/plain;charset=utf-8,x data:text/plain;charset=utf-8,y",
    },
  });
  itBundled("loader/FileCommonJSAndES6", {
    files: {
      "/entry.js": /* js */ `
        const x_url = require('./x.txt')
        import y_url from './y.txt'
        console.log(x_url, y_url)
      `,
      "/x.txt": `x`,
      "/y.txt": `y`,
    },
  });
  itBundled("loader/FileRelativePathJS", {
    files: {
      "/src/entries/entry.js": /* js */ `
        import x from '../images/image.png'
        console.log(x)
      `,
      "/src/images/image.png": `x`,
    },
    root: "/src",
    outdir: "/out",
    outputPaths: ["/out/entries/entry.js"],
    loader: {
      ".png": "file",
    },
    run: {
      stdout: /^..\/image-.*\.png$/,
    },
  });
  itBundled("loader/DataURLBase64URLSafeAlphabet", {
    files: {
      "/entry.js": /* js */ `
        import a from "data:text/javascript;base64,ZXhwb3J0IGRlZmF1bHQgIj4_Pn5-Pz4wIjs=";
        console.log(a);
      `,
    },
    run: { stdout: ">?>~~?>0" },
  });
  itBundled("loader/FileRelativePathCSS", {
    files: {
      "/src/entries/entry.css": /* css */ `
        div {
          background: url(../images/image.png);
        }
      `,
      "/src/images/image.png": largeFile,
    },
    root: "/src",
    ...outputs({ "entries/entry.css": `url("../image-HASH.png")`, "image-HASH.png": `x` }),
  });
  itBundled("loader/FileRelativePathAssetNamesJS", {
    files: {
      "/src/entries/entry.js": /* js */ `
        import x from '../images/image.png'
        console.log(x)
      `,
      "/src/images/image.png": `x`,
    },
    root: "/src",
    assetNaming: "[dir]/[name]-[hash].[ext]",
    outdir: "/out",
    outputPaths: ["/out/entries/entry.js"],
    loader: {
      ".png": "file",
    },
    run: {
      stdout: /^..\/images\/image-.*\.png$/,
    },
  });
  itBundled("loader/FileExtPathAssetNamesJS", {
    files: {
      "/src/entries/entry.js": /* js */ `
        import x from '../images/image.png'
        import y from '../uploads/file.txt'
        console.log(x, y)
      `,
      "/src/images/image.png": `x`,
      "/src/uploads/file.txt": `y`,
    },
    root: "/src",
    assetNaming: "[ext]/[name]-[hash].[ext]",
    loader: { ".txt": "file" },
    ...outputs({ "entries/entry.js": `"../txt/file-HASH.txt"`, "png/image-HASH.png": `x`, "txt/file-HASH.txt": `y` }),
  });
  itBundled("loader/FileRelativePathAssetNamesCSS", {
    files: {
      "/src/entries/entry.css": /* css */ `
        div {
          background: url(../images/image.png);
        }
      `,
      "/src/images/image.png": largeFile,
    },
    root: "/src",
    assetNaming: "[dir]/[name]-[hash].[ext]",
    ...outputs({ "entries/entry.css": `url("../images/image-HASH.png")`, "images/image-HASH.png": `x` }),
  });
  itBundled("loader/FilePublicPathJS", {
    files: {
      "/src/entries/entry.js": /* js */ `
        import x from '../images/image.png'
        console.log(x)
      `,
      "/src/images/image.png": `x`,
    },
    root: "/src",
    publicPath: "https://example.com/",
    ...outputs({ "entries/entry.js": `"https://example.com/image-HASH.png"`, "image-HASH.png": `x` }),
  });
  itBundled("loader/FilePublicPathCSS", {
    files: {
      "/src/entries/entry.css": /* css */ `
        div {
          background: url(../images/image.png);
        }
      `,
      "/src/images/image.png": largeFile,
    },
    root: "/src",
    publicPath: "https://example.com/",
    ...outputs({ "entries/entry.css": `url("https://example.com/image-HASH.png")`, "image-HASH.png": `x` }),
  });
  itBundled("loader/FilePublicPathAssetNamesJS", {
    files: {
      "/src/entries/entry.js": /* js */ `
        import x from '../images/image.png'
        console.log(x)
      `,
      "/src/images/image.png": `x`,
    },
    root: "/src",
    publicPath: "https://example.com/",
    assetNaming: "[dir]/[name]-[hash].[ext]",
    ...outputs({ "entries/entry.js": `"https://example.com/images/image-HASH.png"`, "images/image-HASH.png": `x` }),
  });
  itBundled("loader/FilePublicPathAssetNamesCSS", {
    files: {
      "/src/entries/entry.css": /* css */ `
        div {
          background: url(../images/image.png);
        }
      `,
      "/src/images/image.png": largeFile,
    },
    root: "/src",
    publicPath: "https://example.com/",
    assetNaming: "[dir]/[name]-[hash].[ext]",
    ...outputs({
      "entries/entry.css": `url("https://example.com/images/image-HASH.png")`,
      "images/image-HASH.png": `x`,
    }),
  });
  itBundled("loader/FileOneSourceTwoDifferentOutputPathsJS", {
    files: {
      "/src/entries/entry.js": `import '../shared/common.js'`,
      "/src/entries/other/entry.js": `import '../../shared/common.js'`,
      "/src/shared/common.js": /* js */ `
        import x from './common.png'
        console.log(x)
      `,
      "/src/shared/common.png": `x`,
    },
    entryPoints: ["/src/entries/entry.js", "/src/entries/other/entry.js"],
    root: "/src",
    ...outputs({
      "entries/entry.js": `"../common-HASH.png"`,
      "entries/other/entry.js": `"../../common-HASH.png"`,
      "common-HASH.png": `x`,
    }),
  });
  itBundled("loader/FileOneSourceTwoDifferentOutputPathsCSS", {
    files: {
      "/src/entries/entry.css": `@import "../shared/common.css";`,
      "/src/entries/other/entry.css": `@import "../../shared/common.css";`,
      "/src/shared/common.css": /* css */ `
        div {
          background: url(common.png);
        }
      `,
      "/src/shared/common.png": largeFile,
    },
    entryPoints: ["/src/entries/entry.css", "/src/entries/other/entry.css"],
    root: "/src",
    ...outputs({
      "entries/entry.css": `"../common-HASH.png"`,
      "entries/other/entry.css": `"../../common-HASH.png"`,
      "common-HASH.png": `x`,
    }),
  });
  itBundled("loader/JSONNoBundle", {
    files: {
      "/test.json": `{"test": 123, "invalid-identifier": true}`,
    },
    bundling: false,
    runtimeFiles: { "/run.js": `import json, { test } from "./out.js"; console.log(JSON.stringify([json, test]))` },
    run: { file: "/run.js", stdout: `[{"test":123,"invalid-identifier":true},123]` },
  });
  itBundled("loader/JSONNoBundleES6", {
    files: {
      "/test.json": `{"test": 123, "invalid-identifier": true}`,
    },
    format: "esm",
    unsupportedJSFeatures: ["arbitrary-module-namespace-names"],
    mode: "convertformat",
  });
  itBundled("loader/JSONNoBundleES6ArbitraryModuleNamespaceNames", {
    files: {
      "/test.json": `{"test": 123, "invalid-identifier": true}`,
    },
    format: "esm",
    bundling: false,
    runtimeFiles: {
      "/run.js": `import json, { test, "invalid-identifier" as other } from "./out.js"; console.log(JSON.stringify([json, test, other]))`,
    },
    run: { file: "/run.js", stdout: `[{"test":123,"invalid-identifier":true},123,true]` },
  });
  itBundled("loader/JSONNoBundleCommonJS", {
    files: {
      "/test.json": `{"test": 123, "invalid-identifier": true}`,
    },
    format: "cjs",
    mode: "convertformat",
  });
  itBundled("loader/JSONNoBundleIIFE", {
    files: {
      "/test.json": `{"test": 123, "invalid-identifier": true}`,
    },
    format: "iife",
    mode: "convertformat",
  });
  itBundled("loader/FileWithQueryParameter", {
    files: {
      "/entry.js": /* js */ `
        // Each of these should have a separate identity (i.e. end up in the output file twice)
        import foo from './file.txt?foo'
        import bar from './file.txt?bar'
        console.log(foo, bar)
      `,
      "/file.txt": `This is some text`,
    },
    loader: { ".txt": "file" },
    outdir: "/out",
    run: { stdout: /^\.\/file-\w+\.txt\?foo \.\/file-\w+\.txt\?bar$/ },
  });
  itBundled("loader/SuffixInURLsOnly", {
    files: {
      "/entry.js": /* js */ `
        import path from './a.txt?foo'
        import hash from './b.svg#foo'
        import query from './b.svg?foo'
        import copied from './c.mjs?foo'
        console.log(path.endsWith('.txt'), hash, query, copied)
      `,
      "/a.txt": `a`,
      "/b.svg": `b`,
      "/c.mjs": `export default new URL(import.meta.url).search`,
    },
    target: "node",
    loader: { ".txt": "file", ".svg": "dataurl", ".mjs": "copy" },
    outdir: "/out",
    run: { stdout: "true data:image/svg+xml,b#foo data:image/svg+xml,b ?foo" },
  });
  itBundled("loader/FromExtensionWithQueryParameter", {
    files: {
      "/entry.js": /* js */ `
        import foo from './file.abc?query.xyz'
        console.log(foo)
      `,
      "/file.abc": `This should not be base64 encoded`,
    },
    loader: { ".abc": "text", ".xyz": "base64" },
    run: { stdout: "This should not be base64 encoded" },
  });
  itBundled("loader/DataURLTextCSS", {
    files: {
      "/entry.css": /* css */ `
        @import "data:text/css,body{color:%72%65%64}";
        @import "data:text/css;base64,Ym9keXtiYWNrZ3JvdW5kOmJsdWV9";
        @import "data:text/css;charset=UTF-8,body{color:%72%65%64}";
        @import "data:text/css;charset=UTF-8;base64,Ym9keXtiYWNrZ3JvdW5kOmJsdWV9";
      `,
    },
    minifyWhitespace: true,
    ...outputs({ "entry.css": `body{color:red}body{background:#00f}` }),
  });
  itBundled("loader/DataURLTextCSSCannotImport", {
    todo: true, // Bun resolves the path from the working directory, as `bun run` does.
    files: {
      "/entry.css": `@import "data:text/css,@import './other.css';";`,
      "/other.css": `div { should-not-be-imported: true }`,
    },
  });
  itBundled("loader/DataURLTextJavaScript", {
    files: {
      "/entry.js": /* js */ `
        import "data:text/javascript,console.log('%31%32%33')";
        import "data:text/javascript;base64,Y29uc29sZS5sb2coMjM0KQ==";
        import "data:text/javascript;charset=UTF-8,console.log(%31%32%33)";
        import "data:text/javascript;charset=UTF-8;base64,Y29uc29sZS5sb2coMjM0KQ==";
      `,
    },
    run: { stdout: "123\n234\n123\n234" },
  });
  itBundled("loader/DataURLTextJavaScriptCannotImport", {
    todo: true, // Bun resolves the path from the working directory, as `bun run` does.
    files: {
      "/entry.js": `import "data:text/javascript,import './other.js'"`,
      "/other.js": `shouldNotBeImported = true`,
    },
  });
  itBundled("loader/DataURLTextJavaScriptPlusCharacter", {
    files: {
      "/entry.js": `import "data:text/javascript,console.log(1+2)";`,
    },
    run: { stdout: "3" },
  });
  itBundled("loader/DataURLApplicationJSON", {
    files: {
      "/entry.js": /* js */ `
        import a from 'data:application/json,"%31%32%33"';
        import b from 'data:application/json;base64,eyJ3b3JrcyI6dHJ1ZX0=';
        import c from 'data:application/json;charset=UTF-8,%31%32%33';
        import d from 'data:application/json;charset=UTF-8;base64,eyJ3b3JrcyI6dHJ1ZX0=';
        console.log(JSON.stringify([a, b, c, d]))
      `,
    },
    run: { stdout: `["123",{"works":true},123,{"works":true}]` },
  });
  itBundled("loader/DataURLWithTypeTextOrBytes", {
    files: {
      "/entry.js": /* js */ `
        import a from 'data:text/javascript,fail()' with { type: 'text' };
        import b from 'data:application/json,1' with { type: 'bytes' };
        console.log(a, b[0])
      `,
    },
    run: { stdout: "fail() 49" },
  });
  itBundled("loader/DataURLUnknownMIME", {
    files: {
      "/entry.js": /* js */ `
        import a from 'data:some/thing;what,someData%31%32%33';
        import b from 'data:other/thing;stuff;base64,c29tZURhdGEyMzQ=';
        console.log(a, b)
      `,
    },
    ...outputs({
      "entry.js": `import a from "data:some/thing;what,someData%31%32%33";\nimport b from "data:other/thing;stuff;base64,c29tZURhdGEyMzQ=";`,
    }),
  });
  const mimeTypes = Object.entries({
    css: "text/css;charset=utf-8",
    eot: "application/vnd.ms-fontobject",
    gif: "image/gif",
    htm: "text/html;charset=utf-8",
    html: "text/html;charset=utf-8",
    jpeg: "image/jpeg",
    jpg: "image/jpeg",
    js: "text/javascript;charset=utf-8",
    json: "application/json;charset=utf-8",
    md: "text/markdown;charset=utf-8",
    mjs: "text/javascript;charset=utf-8",
    mp3: "audio/mpeg",
    otf: "font/otf",
    pdf: "application/pdf",
    png: "image/png",
    svg: "image/svg+xml",
    ttf: "font/ttf",
    wasm: "application/wasm",
    webp: "image/webp",
    woff: "font/woff",
    woff2: "font/woff2",
    xml: "application/xml",
    unknown: "text/plain;charset=utf-8",
  });
  itBundled("loader/DataURLExtensionBasedMIME", {
    files: {
      "/entry.ts": mimeTypes.map(([ext]) => `console.log(require("./example.${ext}"))`).join("\n"),
      ...Object.fromEntries(mimeTypes.map(([ext]) => [`/example.${ext}`, ext])),
    },
    loader: Object.fromEntries(mimeTypes.map(([ext]) => [`.${ext}`, "dataurl" as const])),
    run: { stdout: mimeTypes.map(([ext, type]) => `data:${type},${ext}`).join("\n") },
  });
  itBundled("loader/DataURLHashSuffixIssue4370", {
    files: {
      "/entry.css": `a { clip-path: url(./a.svg#x) } b { background: url(./b.png) } c { background: url(./c.bin) }`,
      "/a.svg": `<svg id='x'/>`,
      "/b.png": `b`,
      "/c.bin": `c`,
    },
    loader: { ".svg": "dataurl", ".png": "base64", ".bin": "binary" },
    minifyWhitespace: true,
    ...outputs({
      "entry.css": `a{clip-path:url("data:image/svg+xml,<svg id='x'/>#x")}b{background:url(data:image/png;base64,Yg==)}c{background:url(data:application/octet-stream;base64,Yw==)}`,
    }),
  });
  for (const target of ["browser", "node", "bun"] as const) {
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => 255 - i));
    itBundled(`loader/BinaryCommonJSAndES6+${target}`, {
      files: {
        "/entry.js": /* js */ `
          import a from "./a.bin";
          import b from "./b.bin";
          import unused from "./unused.bin";
          var Uint8Array = x => x.constructor.name + ":" + x;
          console.log([a, b, require("./c.bin"), require("./d.bin")].map(Uint8Array).join(" "));
        `,
        "/a.bin": bytes,
        "/b.bin": "ab",
        "/c.bin": "abc",
        "/d.bin": "",
        "/unused.bin": "unused",
      },
      target,
      loader: { ".bin": "binary" },
      banner: target === "node" ? "delete Uint8Array.fromBase64;" : undefined,
      onAfterBundle: api => api.expectFile("/out.js").not.toContain(btoa("unused")),
      run: { stdout: `Uint8Array:${[...bytes]} Uint8Array:97,98 Uint8Array:97,98,99 Uint8Array:` },
    });
  }
  itBundled("loader/DataURLBase64VsPercentEncoding", {
    files: {
      "/entry.js": /* js */ `
        import a from './shouldUsePercent_1.txt'
        import b from './shouldUsePercent_2.txt'
        import c from './shouldUseBase64_1.txt'
        import d from './shouldUseBase64_2.txt'
        console.log(
          a,
          b,
          c,
          d,
        )
      `,
      "/shouldUsePercent_1.txt": Buffer.alloc(3, "\n"),
      "/shouldUsePercent_2.txt": Buffer.alloc(4, "\n"),
      "/shouldUseBase64_1.txt": Buffer.alloc(5, "\n"),
      "/shouldUseBase64_2.txt": Buffer.alloc(6, "\n"),
    },
    loader: { ".txt": "dataurl" },
    run: {
      stdout: [",%0A%0A%0A", ",%0A%0A%0A%0A", ";base64,CgoKCgo=", ";base64,CgoKCgoK"]
        .map(data => "data:text/plain;charset=utf-8" + data)
        .join(" "),
    },
  });
  itBundled("loader/DataURLBase64InvalidUTF8", {
    files: {
      "/entry.js": /* js */ `
        import a from './binary.txt'
        console.log(a)
      `,
      "/binary.txt": Buffer.from([0xff]),
    },
    loader: { ".txt": "dataurl" },
    run: { stdout: "data:text/plain;charset=utf-8;base64,/w==" },
  });
  itBundled("loader/DataURLEscapePercents", {
    files: {
      "/entry.js": /* js */ `
        import a from './percents.txt'
        console.log(a)
      `,
      "/percents.txt": /* txt */ `
        %, %3, %33, %333
  %, %e, %ee, %eee
  %, %E, %EE, %EEE
      `,
    },
    loader: { ".txt": "dataurl" },
    run: { stdout: "data:text/plain;charset=utf-8,%, %3, %2533, %25333%0A%, %e, %25ee, %25eee%0A%, %E, %25EE, %25EEE" },
  });
  itBundled("loader/CopyWithBundleFromJS", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import x from "../assets/some.file"
        console.log(x)
      `,
      "/Users/user/project/assets/some.file": `stuff`,
    },
    root: "/Users/user/project",
    loader: { ".file": "copy" },
    ...outputs({ "src/entry.js": `import x from "../some-HASH.file";`, "some-HASH.file": `stuff` }),
  });
  for (const splitting of [false, true]) {
    itBundled(`loader/CopyKeepsEveryKindOfImport${splitting ? "+splitting" : ""}`, {
      files: {
        "/entry.js": /* js */ `
          import a from "./a.json" with { type: "json" };
          import { b } from "./reexport.js";
          console.log([a, b, (await import("./c.mjs")).c, require("./d.cjs")].join());
        `,
        "/reexport.js": `export { b } from "./b.mjs"`,
        "/a.json": `1`,
        "/b.mjs": `export let b = 2`,
        "/c.mjs": `export let c = 3`,
        "/d.cjs": `module.exports = 4`,
      },
      target: "node",
      splitting,
      entryNaming: "[name].mjs",
      loader: { ".json": "copy", ".mjs": "copy", ".cjs": "copy" },
      ...outputs({
        "entry.mjs": `"./a-HASH.json" with { type: "json" }`,
        "a-HASH.json": "1",
        "b-HASH.mjs": "2",
        "c-HASH.mjs": "3",
        "d-HASH.cjs": "4",
      }),
      run: { file: "/out/entry.mjs", runtime: "node", stdout: "1,2,3,4" },
    });
  }
  itBundled("loader/CopyWithAtImport", {
    files: { "/entry.css": `@import "./a.copy" print; b { color: red }`, "/a.copy": `a{}` },
    loader: { ".copy": "copy" },
    ...outputs({ "entry.css": `@import "./a-HASH.copy" print;`, "a-HASH.copy": `a{}` }),
  });
  itBundled("loader/NamesOfLoadersAreNotExtensions", {
    files: {
      "/entry.js": `console.log(require("./a.copy"), require("./a.empty"), require("./a.binary"))`,
      "/a.copy": "1",
      "/a.empty": "2",
      "/a.binary": "3",
    },
    outdir: "/out",
    run: { stdout: /^\S+\.copy \S+\.empty \S+\.binary$/ },
  });
  itBundled("loader/CopyWithBundleFromCSS", {
    files: {
      "/Users/user/project/src/entry.css": /* css */ `
        body {
          background: url(../assets/some.file);
        }
      `,
      "/Users/user/project/assets/some.file": `stuff`,
    },
    root: "/Users/user/project",
    loader: { ".file": "copy" },
    ...outputs({ "src/entry.css": `url("../some-HASH.file")`, "some-HASH.file": `stuff` }),
  });
  itBundled("loader/CopyWithBundleEntryPoint", {
    files: {
      "/Users/user/project/src/entry.js": /* js */ `
        import x from "../assets/some.file"
        console.log(x)
      `,
      "/Users/user/project/src/entry.css": /* css */ `
        body {
          background: url(../assets/some.file);
        }
      `,
      "/Users/user/project/assets/some.file": `stuff`,
    },
    entryPoints: [
      "/Users/user/project/src/entry.js",
      "/Users/user/project/src/entry.css",
      "/Users/user/project/assets/some.file",
    ],
    root: "/Users/user/project",
    loader: { ".file": "copy" },
    ...outputs({
      "src/entry.js": `import x from "../assets/some.file";`,
      "src/entry.css": `url("../assets/some.file")`,
      "assets/some.file": `stuff`,
    }),
  });
  itBundled("loader/CopyWithTransform", {
    files: {
      "/Users/user/project/assets/some.file": `stuff`,
    },
    root: "/Users/user/project",
    bundling: false,
    loader: { ".file": "copy" },
    ...outputs({ "assets/some.file": `stuff` }),
  });
  itBundled("loader/CopyWithFormat", {
    files: {
      "/Users/user/project/src/entry.js": `console.log('entry')`,
      "/Users/user/project/assets/some.file": `stuff`,
    },
    entryPoints: ["/Users/user/project/src/entry.js", "/Users/user/project/assets/some.file"],
    format: "iife",
    root: "/Users/user/project",
    loader: { ".file": "copy" },
    ...outputs({ "src/entry.js": `console.log("entry")`, "assets/some.file": `stuff` }),
  });
  itBundled("loader/JSXAutomaticNoNameCollision", {
    files: {
      "/entry.jsx": /* jsx */ `
        import { Link } from "@remix-run/react"
        console.log(<Link {...{}} key="z" />)
      `,
    },
    format: "cjs",
    external: ["*"],
    bundleWarnings: {
      "/entry.jsx": [`"key" prop after a {...spread} is deprecated in JSX. Falling back to classic runtime.`],
    },
    runtimeFiles: {
      "/node_modules/@remix-run/react/index.js": `exports.Link = "Link"`,
      "/node_modules/react/index.js": `exports.createElement = (tag, props) => tag + " " + props.key`,
    },
    run: { stdout: "Link z" },
  });
  itBundled("loader/AssertTypeJSONWrongLoader", {
    files: {
      "/entry.js": `import foo from './foo.json' assert { type: 'json' }; console.log(JSON.stringify(foo))`,
      "/foo.json": `[1]`,
    },
    // esbuild reports an error. Bun takes `assert` for `with`, which overrides the loader.
    loader: { ".json": "js" },
    run: { stdout: "[1]" },
  });
  itBundled("loader/WithBadTypeOrAttribute", {
    backend: "cli",
    files: {
      "/entry.js": /* js */ `
        import './foo.json' with { type: '' }
        import './foo.json' with { type: 'garbage' }
        import './foo.json' with { '': 'json' }
        import('./foo.json', { with: { garbage: 'json' } })
        import 'external' with { garbage: 'json' }
        import 'pkg'
      `,
      "/node_modules/pkg/index.js": `import '../../foo.json' with { type: 'garbage' }`,
      "/foo.json": `{}`,
    },
    external: ["external"],
    bundleWarnings: {
      "/entry.js": [
        `Importing with a type attribute of "" is not supported`,
        `Importing with a type attribute of "garbage" is not supported`,
        `Importing with the "" attribute is not supported`,
        `Importing with the "garbage" attribute is not supported`,
      ],
    },
  });
  itBundled("loader/EmptyLoaderJS", {
    files: {
      "/entry.js": /* js */ `
        import './a.empty'
        import * as ns from './b.empty'
        import def from './c.empty'
        import { named } from './d.empty'
        console.log(typeof ns, def, named)
      `,
      "/a.empty": `throw 'FAIL'`,
      "/b.empty": `throw 'FAIL'`,
      "/c.empty": `throw 'FAIL'`,
      "/d.empty": `throw 'FAIL'`,
    },
    sourceMap: "external",
    backend: "cli",
    loader: { ".empty": "empty" },
    outdir: "/out",
    bundleWarnings: {
      "/entry.js": [`Import "named" will always be undefined because the file "d.empty" has no exports`],
    },
    onAfterBundle: api => api.expectFile("/out/entry.js.map").not.toContain("FAIL"),
    run: { stdout: "object {} undefined" },
  });
  itBundled("loader/EmptyLoaderCSS", {
    files: {
      "/entry.css": /* css */ `
        @import 'a.empty';
        a { background: url(b.empty) }
      `,
      "/a.empty": `body { color: fail }`,
      "/b.empty": `fail`,
    },
    sourceMap: "external",
    loader: { ".empty": "empty" },
    minifyWhitespace: true,
    outdir: "/out",
    onAfterBundle: api => api.expectFile("/out/entry.css").toStartWith("a{background:url(data:,)}"),
  });
  itBundled("loader/ExtensionlessLoaderJS", {
    files: {
      "/entry.js": `import './what'`,
      "/what": `foo()`,
    },
    backend: "cli",
    loader: { "": "js" },
    ...outputs({ "entry.js": `foo();` }),
  });
  itBundled("loader/ExtensionlessRequire", {
    files: {
      "/entry.js": /* js */ `
        import license from "./LICENSE"
        console.log(require("yargs/yargs")(5), license.startsWith("./LICENSE-"))
      `,
      "/LICENSE": `All rights reserved`,
      "/node_modules/yargs/package.json": `{ "type": "module", "exports": { "./yargs": [{ "require": "./yargs" }] } }`,
      "/node_modules/yargs/yargs": `var b = 0; module.exports = a => a<b>(1)`,
    },
    outdir: "/out",
    assetNaming: "[name]-[hash]",
    run: { stdout: "false true" },
  });
  itBundled("loader/ExtensionlessRequireOfAsset", {
    files: {
      "/entry.js": `console.log(require("./CNAME"), require("tool-linux-x64/bin/tool"))`,
      "/CNAME": `example.com`,
      "/node_modules/tool-linux-x64/bin/tool": Buffer.from("\x7fELF\x02\x01\x01\x00"),
    },
    outdir: "/out",
    assetNaming: "[name]",
    run: { stdout: "./CNAME ./tool" },
  });
  itBundled("loader/ExtensionlessRequireOfText", {
    files: {
      "/entry.js": /* js */ `
        console.log(require("pkg/LICENSE"), require("pkg/VERSION"), require("pkg/README"), require("pkg/sh"), require("pkg/cli"))
        console.log(require("pkg/cjs").a, require("pkg/esm").a, require("pkg/redirect").a)
      `,
      "/node_modules/pkg/LICENSE": `All rights reserved`,
      "/node_modules/pkg/VERSION": `1.0`,
      "/node_modules/pkg/README": `module.exports = require("pkg")\nis how to use it`,
      "/node_modules/pkg/sh": `#!/bin/sh\nexport A=1`,
      "/node_modules/pkg/cli": `#!/usr/bin/env node\nrequire("missing")`,
      "/node_modules/pkg/cjs": `exports.a = 1`,
      "/node_modules/pkg/esm": `export const a = 2`,
      "/node_modules/pkg/redirect": `module.exports = require("./cjs")`,
    },
    outdir: "/out",
    assetNaming: "[name]",
    run: { stdout: "./LICENSE ./VERSION ./README ./sh ./cli\n1 2 1" },
  });
  itBundled("loader/ExtensionlessLoaderCSS", {
    files: {
      "/entry.css": `@import './what';`,
      "/what": `.foo { color: red }`,
    },
    backend: "cli",
    loader: { "": "css" },
    ...outputs({ "entry.css": `color: red` }),
  });
  itBundled("loader/CopyEntryPointAdvanced", {
    files: {
      "/project/entry.js": /* js */ `
        import xyz from './xyz.copy'
        console.log(xyz)
      `,
      "/project/TEST FAILED.copy": `some stuff`,
      "/project/xyz.copy": `more stuff`,
    },
    loader: { ".copy": "copy" },
    entryPointsAdvanced: [
      { input: "/project/entry.js", output: "js/input/path" },
      { input: "/project/TEST FAILED.copy", output: "copy/input/path" },
    ],
  });
  itBundled("loader/CopyUseIndex", {
    files: {
      "/Users/user/project/src/index.copy": `some stuff`,
    },
    loader: { ".copy": "copy" },
    ...outputs({ "index.copy": `some stuff` }),
  });
  itBundled("loader/CopyExplicitOutputFile", {
    files: {
      "/project/TEST FAILED.copy": `some stuff`,
    },
    outfile: "/out/this.worked",
    backend: "cli",
    loader: { ".copy": "copy" },
    onAfterBundle: api => api.expectFile("/out/this.worked").toBe("some stuff"),
  });
  itBundled("loader/CopyStartsWithDotAbsPath", {
    files: {
      "/project/src/.htaccess": `some stuff`,
      "/project/src/entry.js": `some.stuff()`,
      "/project/src/.ts": `foo as number`,
    },
    entryPoints: ["/project/src/.htaccess", "/project/src/entry.js", "/project/src/.ts"],
    loader: { ".htaccess": "copy" },
    ...outputs({ ".htaccess": `some stuff`, "entry.js": `some.stuff();`, ".js": `foo;` }),
  });
  itBundled("loader/CopyStartsWithDotRelPath", {
    files: {
      "/.htaccess": `some stuff`,
      "/entry.js": `some.stuff()`,
      "/.ts": `foo as number`,
    },
    entryPoints: [],
    backend: "cli",
    entryPointsRaw: ["./.htaccess", "./entry.js", "./.ts"],
    loader: { ".htaccess": "copy" },
    ...outputs({ ".htaccess": `some stuff`, "entry.js": `some.stuff();`, ".js": `foo;` }),
  });
});
