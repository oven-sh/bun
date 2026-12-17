import { describe, expect, test } from "bun:test";
import { SourceMap, type SourceMapping } from "node:module";
import { itBundled } from "./expectBundled";

describe("single-line comments", () => {
  itBundled("unix newlines", {
    files: {
      "/entry.js": `// This is a comment\nconsole.log("hello");\n// Another comment\n`,
    },
    onAfterBundle(api) {
      const output = api.readFile("/out.js");
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("windows newlines", {
    files: {
      "/entry.js": `// This is a comment\r\nconsole.log("hello");\r\n// Another comment\r\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("no trailing newline", {
    files: {
      "/entry.js": `// This is a comment\nconsole.log("hello");\n// No newline at end`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("non-ascii characters", {
    files: {
      "/entry.js": `// 你好，世界\n// Привет, мир\n// こんにちは世界\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("emoji", {
    files: {
      "/entry.js": `// 🚀 🔥 💯\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("invalid surrogate pair at beginning", {
    files: {
      "/entry.js": `// \uDC00 invalid surrogate\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("invalid surrogate pair at end", {
    files: {
      "/entry.js": `// invalid surrogate \uD800\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("invalid surrogate pair in middle", {
    files: {
      "/entry.js": `// invalid \uD800\uDC00\uD800 surrogate\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("multiple comments on same line", {
    files: {
      "/entry.js": `const x = 5; // first comment // second comment\nconsole.log(x);\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("console.log(x)");
    },
  });

  itBundled("comment with ASI", {
    files: {
      "/entry.js": `const x = 5// first comment // second comment\nconsole.log(x)`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("console.log(x)");
    },
  });

  itBundled("comment at end of file without newline", {
    files: {
      "/entry.js": `console.log("hello"); //`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("empty comments", {
    files: {
      "/entry.js": `//\n//\nconsole.log("hello");\n//`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("comments with special characters", {
    files: {
      "/entry.js": `// Comment with \\ backslash\n// Comment with \" quote\n// Comment with \t tab\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("comments with control characters", {
    files: {
      "/entry.js": `// Comment with \u0000 NULL\n// Comment with \u0001 SOH\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("comments with minification", {
    files: {
      "/entry.js": `// This should be removed\nconsole.log("hello");\n// This too`,
    },
    minifyWhitespace: true,
    minifySyntax: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").toEqualIgnoringWhitespace('console.log("hello");');
    },
  });

  for (const minify of [true, false]) {
    itBundled(
      `some code and an empty comment without newline preceding ${minify ? "with minification" : "without minification"}`,
      {
        files: {
          "/entry.js": `console.log("hello");//`,
        },
        minifyWhitespace: minify,
        minifySyntax: minify,
        run: {
          stdout: "hello",
        },
      },
    );
    itBundled(`some code and then only an empty comment ${minify ? "with minification" : "without minification"}`, {
      files: {
        "/entry.js": `console.log("hello");\n//`,
      },
      minifyWhitespace: minify,
      minifySyntax: minify,
      run: {
        stdout: "hello",
      },
    });
    itBundled(`only an empty comment ${minify ? "with minification" : "without minification"}`, {
      files: {
        "/entry.js": `//`,
      },
      minifyWhitespace: minify,
      minifySyntax: minify,
      run: {
        stdout: "",
      },
    });
    itBundled("only a comment", {
      files: {
        "/entry.js": `// This is a comment`,
      },
      minifyWhitespace: true,
      minifySyntax: true,
      run: {
        stdout: "",
      },
    });
  }

  itBundled("trailing //# sourceMappingURL=", {
    files: {
      "/entry.js": `// This is a comment\nconsole.log("hello");\n//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZXhhbXBsZS5qcyIsInNvdXJjZSI6Ii8vZXhhbXBsZS5qcyJ9`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("trailing //# sourceMappingURL= with == at end", {
    files: {
      "/entry.js": `// This is a comment\nconsole.log("hello");\n//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZXhhbXBsZS5qcyIsInNvdXJjZSI6Ii8vZXhhbXBsZS5qcyJ9==`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("trailing //# sourceMappingURL= with = at end", {
    files: {
      "/entry.js": `// This is a comment\nconsole.log("hello");\n//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZXhhbXBsZS5qcyIsInNvdXJjZSI6Ii8vZXhhbXBsZS5qcyJ9=`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("leading //# sourceMappingURL= with = at end", {
    files: {
      "/entry.js": `//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZXhhbXBsZS5qcyIsInNvdXJjZSI6Ii8vZXhhbXBsZS5qcyJ9=\n// This is a comment\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("leading trailing newline //# sourceMappingURL= with = at end", {
    files: {
      "/entry.js": `//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZXhhbXBsZS5qcyIsInNvdXJjZSI6Ii8vZXhhbXBsZS5qcyJ9=\n// This is a comment\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("leading newline and sourcemap, trailing newline //# sourceMappingURL= with = at end", {
    files: {
      "/entry.js": `\n//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZXhhbXBsZS5qcyIsInNvdXJjZSI6Ii8vZXhhbXBsZS5qcyJ9=\n// This is a comment\nconsole.log("hello");\n`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment basic", {
    files: {
      "/entry.js": `//#__PURE__\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment with spaces", {
    files: {
      "/entry.js": `// #__PURE__ \nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("hello");
    },
  });

  // A marker that is not the first word of a `//` comment is prose, not an
  // annotation. An unused pure call is removed even without minification, so a
  // false match deletes code.
  itBundled("__PURE__ comment in single-line comment with text before", {
    files: {
      "/entry.js": `// some text #__PURE__\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment with tab before", {
    files: {
      "/entry.js": `//\t@__PURE__\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("hello");
    },
  });

  itBundled("quoted /*#__PURE__*/ inside a single-line comment", {
    files: {
      "/entry.js": `function repro() {\n  // \`/*#__PURE__*/\`\n  console.log("hello");\n}\nrepro();`,
    },
    run: {
      stdout: "hello",
    },
  });

  itBundled("quoted /*#__PURE__*/ after text inside a single-line comment", {
    files: {
      "/entry.js": `// Wrap class inside init: \`/*#__PURE__*/ (() => { let C = class C {}; return C; })()\`\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("many markers after leading whitespace in a single-line comment", {
    files: {
      "/entry.js": `//${Buffer.alloc(4096, " ").toString()}${Buffer.alloc(4096, "@").toString()}__PURE__\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment with text after", {
    files: {
      "/entry.js": `// #__PURE__ some text\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment with unicode characters", {
    files: {
      "/entry.js": `// 你好 #__PURE__ 世界\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment with unicode characters after", {
    files: {
      "/entry.js": `// #__PURE__ 世界\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment with emoji", {
    files: {
      "/entry.js": `// 🚀 #__PURE__ 🔥\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment with invalid surrogate pair", {
    files: {
      "/entry.js": `// \uD800 #__PURE__ \uDC00\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("multiple __PURE__ comments in single-line comments", {
    files: {
      "/entry.js": `//#__PURE__\nconsole.log("hello");\n//#__PURE__\nconsole.log("world");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("hello");
      api.expectFile("/out.js").not.toContain("world");
    },
  });

  itBundled("__PURE__ comment in single-line comment with minification", {
    files: {
      "/entry.js": `//#__PURE__\nconsole.log("hello");`,
    },
    minifyWhitespace: true,
    minifySyntax: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment with windows newlines", {
    files: {
      "/entry.js": `//#__PURE__\r\nconsole.log("hello");`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment at end of file", {
    files: {
      "/entry.js": `console.log("hello");\n//#__PURE__`,
    },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("hello");
    },
  });

  itBundled("__PURE__ comment in single-line comment in middle of a statement", {
    files: {
      "/entry.js": `console.log(//#__PURE__\n123);`,
    },
    run: {
      stdout: "123",
    },
  });
});

describe("legal comments", () => {
  const icon = (name: string) => `/** @license icons */\nexport const ${name} = "${name}";`;
  const files = {
    "/entry.js": /* js */ `
      /*! marked */
      // @preserve line
      /* @licensed to nobody, @preserved */
      import { a, b } from "icons";
      console.log(a, /* @license in an expression */ b);
    `,
    "/node_modules/icons/package.json": `{ "sideEffects": false }`,
    "/node_modules/icons/index.js": `export * from "./a"; export * from "./b"; export * from "./unused";`,
    "/node_modules/icons/a.js": icon("a"),
    "/node_modules/icons/b.js": icon("b"),
    "/node_modules/icons/unused.js": icon("unused"),
  };

  for (const [format, legalComments, expected] of [
    ["esm", undefined, "var a=f();export{a};\n"],
    ["iife", "eof", "(()=>{var a=f();})();\n// @license\n"],
    ["esm", "eof", "var a=f();export{a};\n// @license\n"],
  ] as const) {
    itBundled(`the end of ${format} output (${legalComments})`, {
      files: { "/entry.js": "// @license\nexport var a = f()" },
      format,
      legalComments,
      minifyWhitespace: true,
      onAfterBundle: api => api.expectFile("/out.js").toBe(expected),
    });
  }

  for (const backend of ["api", "cli"] as const) {
    itBundled(`by default only marked comments are kept (${backend})`, {
      files,
      backend,
      minifyWhitespace: true,
      onAfterBundle: api => api.expectFile("/out.js").toBe(`var a="a";var b="b";/*! marked */console.log(a,b);\n`),
    });

    itBundled(`at the end of the file (${backend})`, {
      files,
      backend,
      legalComments: "eof",
      minifyWhitespace: true,
      footer: "// footer",
      run: { stdout: "a b" },
      onAfterBundle(api) {
        expect(api.readFile("/out.js").split("\n")).toEqual([
          `var a="a";var b="b";console.log(a,b);`,
          "/*! marked */",
          "// @preserve line",
          "/* @license in an expression */",
          "/*! Bundled license information:",
          "",
          "icons/a.js:",
          "icons/b.js:",
          "  (** @license icons *)",
          "*/",
          "",
          expect.stringContaining("// footer"),
          "",
        ]);
      },
    });

    itBundled(`linked with a source map (${backend})`, {
      files,
      backend,
      legalComments: "linked",
      sourceMap: "linked",
      onAfterBundle(api) {
        api
          .expectFile("/out.js")
          .toMatch(
            /;\n\/\*! For license information please see out.js.LEGAL.txt \*\/\n\n\/\/# debugId=\w+\n\/\/# sourceMappingURL=out.js.map\n$/,
          );
        api.expectFile("/out.js.LEGAL.txt").toStartWith("/*! marked */\n// @preserve line\n");
      },
    });
  }

  itBundled("a file with no code of its own keeps its comment", {
    files: {
      "/entry.js": `/** @license entry */ import "./license.js"; export * from "./a.js";`,
      "/license.js": `/*! only a comment */`,
      "/a.js": `export const a = 1;`,
    },
    legalComments: "eof",
    onAfterBundle(api) {
      api.expectFile("/out.js").toEndWith("};\n/*! only a comment */\n/** @license entry */\n");
    },
  });

  itBundled("the comment of a package cannot end the list", {
    files: {
      "/entry.js": `import "pkg";`,
      "/node_modules/pkg/index.js": `// @license */ throw 1; /*\n/*/ throw 2; // @license */\nconsole.log("ok");`,
    },
    target: "bun",
    format: "cjs",
    legalComments: "eof",
    run: { stdout: "ok" },
    onAfterBundle(api) {
      api.expectFile("/out.js").toContain("(* @license * / throw 1; /* *)");
    },
  });

  for (const [legalComments, expected] of [
    [undefined, `/*! 1 */a{--x:var(--y, )}@media print{b{top:0}}\n`],
    ["eof", `a{--x:var(--y, )}@media print{b{top:0}}\n/*! 1 */\n/* @license 2 */\n/*! 3 */\n/*! 4 */\n/*! 5 */\n`],
    ["inline", `/*! 1 *//* @license 2 */a{--x:var(--y, )}/*! 3 */@media print{/*! 4 */b{top:0}}/*! 5 */\n`],
    ["none", `a{--x:var(--y, )}@media print{b{top:0}}\n`],
  ] as const) {
    itBundled(`in CSS with ${legalComments}`, {
      files: {
        "/entry.css": `/*! 1 */ /* @license 2 */ a { --x: var(--y,/*!*/ /*!*/) } /*! 3 */@media print { /* no */ /*! 4 */ b { top: 0 } } /*! 5 */`,
      },
      outfile: "/out.css",
      legalComments,
      minifyWhitespace: true,
      onAfterBundle(api) {
        api.expectFile("/out.css").toBe(expected);
      },
    });
  }

  itBundled("a source map does not change the text of a comment", {
    files: { "/entry.js": "f(function () {\n  /*!\n    a\n  */\n});" },
    minifyWhitespace: true,
    sourceMap: "linked",
    onAfterBundle: api => api.expectFile("/out.js").toContain("/*!\n    a\n  */"),
  });

  test("the runtime does not keep more of them", () => {
    function f() {
      /* @license */
    }
    expect(f.toString()).not.toContain("license");
  });
});

describe("magic comments", () => {
  // The input, and the output if it is different.
  const cases = [
    [`import(/* webpackChunkName: "a" */ /* anything */ "ext");`],
    [`import(/* @vite-ignore */ x + 1, options);`],
    [`import(/* @vite-ignore */ (x as string));`, `import(/* @vite-ignore */ x);`],
    [`import("ext" /* webpackPrefetch: true */);`, `import(/* webpackPrefetch: true */ "ext");`],
    [`import(\n  // webpackIgnore: true\n  x\n);`, `import(// webpackIgnore: true\nx);`],
    [`import(/* @__PURE__ */ f(/* no */ x));`, `import(/* @__PURE__ */ f(x));`],
    [`x = y ? (z): any => import(/* once */ z) : 0;`, `x = y ? (z) => import(/* once */ z) : 0;`],
    [`new Worker(/* webpackChunkName: "w" */ new URL(/* turbopackIgnore: true */ x), /* @vite-ignore */ y);`],
    [`require(/* webpackIgnore: true */ /* no */ "ext");`, `require(/* webpackIgnore: true */ "ext");`],
    [`require(/* webpackIgnore: true */ x);`],
    [`f(/* webpack is a bundler */ x);`, `f(x);`],
  ];
  const options = {
    files: { "/entry.ts": cases.map(([input]) => input).join("\n") },
    external: ["ext"],
    format: "cjs" as const,
  };

  itBundled("are not repeated in generated code", {
    files: {
      "/entry.js": `f(/* webpackOuter: a */ class { @dec a = g(/* webpackInner: a */ 1); @dec b });`,
    },
    onAfterBundle(api) {
      expect(api.readFile("/out.js").match(/webpack\w+/g)).toEqual(["webpackOuter", "webpackInner"]);
    },
  });

  itBundled("stay on a require() that is an argument", {
    files: { "/entry.js": `f(require(/* webpackIgnore: true */ "x"));` },
    bundling: false,
    onAfterBundle: api => api.expectFile("/out.js").toContain(`f(require(/* webpackIgnore: true */ "x"))`),
  });

  itBundled("stay on each use of an inlined path", {
    files: { "/entry.js": `const path = /* webpackIgnore: true */ "x"; f(path); new Worker(path);` },
    minifySyntax: true,
    onAfterBundle: api => api.expectFile("/out.js").toContain(`new Worker(/* webpackIgnore: true */ "x")`),
  });

  itBundled("are not prose that starts like an option", {
    files: { "/entry.js": `// webpackConfig is merged here\nclass A { @dec a = 1 }` },
    onAfterBundle: api => api.expectFile("/out.js").not.toContain("webpackConfig"),
  });

  itBundled("are kept", {
    ...options,
    onAfterBundle(api) {
      api.expectFile("/out.js").toEndWith(cases.map(it => `${it.at(-1)}\n`).join(""));
    },
  });

  itBundled("are removed with the whitespace", {
    ...options,
    minifyWhitespace: true,
    onAfterBundle(api) {
      api.expectFile("/out.js").not.toMatch(/\/[*/]/);
    },
  });
});

describe("multi-line comments", () => {
  itBundled("comment with \\r\\n has sourcemap", {
    files: {
      "/entry.js": "/*!\r\n * Legal comment line 1\r\n * Legal comment line 2\r\n */\r\nexport const x = 1;",
    },
    sourceMap: "external",
    onAfterBundle(api) {
      const output = api.readFile("/out.js");
      const sourcemapContent = api.readFile("/out.js.map");
      const sourcemap = JSON.parse(sourcemapContent);
      const sm = new SourceMap(sourcemap);

      // Find the multi-line legal comment in the output
      const outputLines = output.split("\n");
      let commentLineIndex = -1;
      for (let i = 0; i < outputLines.length; i++) {
        if (outputLines[i].includes("Legal comment")) {
          commentLineIndex = i;
          break;
        }
      }

      expect(commentLineIndex).toBeGreaterThanOrEqual(0);

      // The multi-line legal comment should have a sourcemap entry
      const entry = sm.findEntry(commentLineIndex, 0) as SourceMapping;

      // Verify we found a mapping for the comment
      expect(entry).toBeTruthy();
      expect(Object.keys(entry).length).toBeGreaterThan(0);

      // The mapping should point back to the original source
      expect(entry!.originalSource!).toContain("entry.js");
      expect(typeof entry.originalLine).toBe("number");
      expect(entry.originalLine).toBeGreaterThanOrEqual(0);
    },
  });

  // The lexer skips >=512-byte block comment bodies with SIMD; these verify
  // large comments end-to-end (legal comment preservation, ASI, output code).
  itBundled("large legal comment is preserved and does not corrupt the code after it", {
    files: {
      "/entry.js":
        "/*!\r\n" +
        " * Legal header line with some padding text to make the comment large enough.\r\n".repeat(20) +
        " * Licensed under the ünïcödé license 🦊\r\n" +
        " */\r\n" +
        'console.log("hello");',
    },
    run: {
      stdout: "hello",
    },
    onAfterBundle(api) {
      const output = api.readFile("/out.js");
      expect(output).toContain("Legal header line with some padding text");
      expect(output).toContain("Licensed under the ünïcödé license 🦊");
    },
  });

  itBundled("newline inside a large block comment triggers ASI", {
    files: {
      "/entry.js": `function f() { return /*${Buffer.alloc(600, "x").toString()}\n${Buffer.alloc(600, "y").toString()}*/ "value" }\nconsole.log(String(f()));`,
    },
    run: {
      stdout: "undefined",
    },
  });

  itBundled("no ASI when a large block comment contains no newline", {
    files: {
      "/entry.js": `function f() { return /*${Buffer.alloc(1200, "x").toString()}*/ "value" }\nconsole.log(String(f()));`,
    },
    run: {
      stdout: "value",
    },
  });
});
