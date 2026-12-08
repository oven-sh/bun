import { bytecodeOrderNames } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { basename, join } from "node:path";
import { itBundled } from "./expectBundled";

describe("bundler", () => {
  itBundled("footer/CommentFooter", {
    footer: "// developed with love in SF",
    backend: "cli",
    files: {
      "/a.js": `console.log("Hello, world!")`,
    },
    onAfterBundle(api) {
      api.expectFile("out.js").toEndWith('// developed with love in SF"\n');
    },
  });
  itBundled("footer/MultilineFooter", {
    footer: `/**
 * This is copyright of [...] ${new Date().getFullYear()}
 * do not redistribute without consent of [...]
*/`,
    backend: "cli",
    files: {
      "index.js": `console.log("Hello, world!")`,
    },
    onAfterBundle(api) {
      api.expectFile("out.js").toEndWith(`/**
 * This is copyright of [...] ${new Date().getFullYear()}
 * do not redistribute without consent of [...]
*/\"\n`);
    },
  });

  // --target=bun --format=cjs wraps each JavaScript entry point and chunk that runs in Bun in
  // `(function(exports, require, module, __filename, __dirname) { ... })` and Bun's loader calls
  // the value that the file evaluates to. The footer goes inside the wrapper, like the banner:
  // code behind the closing `})` runs before the module and replaces that value.
  itBundled("footer/CommentFooterWithCJSAndTargetBun", {
    footer: "// developed with love in SF",
    format: "cjs",
    target: "bun",
    backend: "api",
    outdir: "/out",
    minifyWhitespace: true,
    files: {
      "/a.js": `module.exports = 1;`,
    },
    onAfterBundle(api) {
      expect(api.readFile("/out/a.js")).toMatchInlineSnapshot(`
        "// @bun @bun-cjs
        (function(exports, require, module, __filename, __dirname) {module.exports=1;

        // developed with love in SF
        })
        "
      `);
    },
  });

  itBundled("footer/CodeFooterWithCJSAndTargetBun", {
    banner: `console.log("banner ran");`,
    footer: `console.log("footer ran");`,
    format: "cjs",
    target: "bun",
    backend: "api",
    outdir: "/out",
    files: {
      "/entry.ts": `console.log("main ran");\nexport const x = 1;`,
    },
    onAfterBundle(api) {
      const content = api.readFile("/out/entry.js");
      expect(content).toStartWith(
        `// @bun @bun-cjs\n(function(exports, require, module, __filename, __dirname) {console.log("banner ran");\n`,
      );
      expect(content).toEndWith(`\nconsole.log("footer ran");\n})\n`);
    },
    run: {
      file: "/out/entry.js",
      stdout: "banner ran\nmain ran\nfooter ran",
    },
  });

  itBundled("footer/CodeFooterWithBytecodeAndCJSTargetBun", {
    footer: `console.log("footer ran");`,
    format: "cjs",
    target: "bun",
    bytecode: true,
    backend: "api",
    outdir: "/out",
    minifyWhitespace: true,
    files: {
      "/a.js": `module.exports = 1;\nconsole.log("main ran");`,
    },
    onAfterBundle(api) {
      expect(api.readFile("/out/a.js")).toMatchInlineSnapshot(`
        "// @bun @bytecode @bun-cjs
        (function(exports, require, module, __filename, __dirname) {module.exports=1;console.log("main ran");

        console.log("footer ran");
        })
        "
      `);
    },
    run: {
      file: "/out/a.js",
      stdout: "main ran\nfooter ran",
      env: { BUN_JSC_verboseDiskCache: "1" },
      validate({ stderr }) {
        expect(stderr.match(/\[Disk Cache\] Cache hit for sourceCode/g)).toHaveLength(1);
      },
    },
  });

  // The footer is module code: it runs after the module body and sees `module`.
  itBundled("footer/ModuleScopeFooterWithCJSAndTargetBun", {
    footer: `var leaked = 1; module.exports = module.exports.default;`,
    format: "cjs",
    target: "bun",
    backend: "api",
    outdir: "/out",
    files: {
      "/entry.ts": `export default function hello() { return "hello"; }`,
    },
    runtimeFiles: {
      "/load.cjs": `const hello = require("./out/entry.js"); console.log(hello(), typeof leaked);`,
    },
    run: {
      file: "/load.cjs",
      stdout: "hello undefined",
    },
  });

  // Behind `})` a footer that starts with `(` would call the wrapper.
  itBundled("footer/ParenthesizedFooterWithCJSAndTargetBun", {
    footer: `(function () { console.log("footer ran"); })();`,
    format: "cjs",
    target: "bun",
    backend: "api",
    outdir: "/out",
    files: {
      "/entry.ts": `console.log("main ran");\nexport const x = 1;`,
    },
    run: {
      file: "/out/entry.js",
      stdout: "main ran\nfooter ran",
    },
  });

  itBundled("footer/BannerAndFooterWrapTheModuleWithCJSAndTargetBun", {
    banner: `(function () {`,
    footer: `})();`,
    format: "cjs",
    target: "bun",
    backend: "api",
    outdir: "/out",
    files: {
      "/entry.ts": `console.log("main ran");\nexport const x = 1;`,
    },
    run: {
      file: "/out/entry.js",
      stdout: "main ran",
    },
  });

  itBundled("footer/CodeFooterWithBunHashbangAndCJSTargetNode", {
    footer: `console.log("footer ran");`,
    format: "cjs",
    target: "node",
    backend: "api",
    outdir: "/out",
    files: {
      "/entry.js": `#!/usr/bin/env bun\nconsole.log("main ran");`,
    },
    run: {
      file: "/out/entry.js",
      stdout: "main ran\nfooter ran",
    },
  });

  itBundled("footer/CodeFooterWithCJSAndMultipleEntryPoints", {
    footer: `console.log("footer ran");`,
    format: "cjs",
    target: "bun",
    backend: "api",
    outdir: "/out",
    files: {
      "/a.ts": `console.log("a ran");`,
      "/b.ts": `console.log("b ran");`,
    },
    entryPoints: ["/a.ts", "/b.ts"],
    run: [
      { file: "/out/a.js", stdout: "a ran\nfooter ran" },
      { file: "/out/b.js", stdout: "b ran\nfooter ran" },
    ],
  });

  itBundled("footer/CodeFooterWithCompileAndCJS", {
    footer: `console.log("footer ran");`,
    compile: true,
    format: "cjs",
    backend: "api",
    files: {
      "/entry.ts": `console.log("main ran");`,
    },
    run: {
      stdout: "main ran\nfooter ran",
    },
  });

  // --bytecode with no --format and no --target selects the wrapped CommonJS output.
  test.concurrent("footer/CodeFooterWithBytecodeCLI", async () => {
    using dir = tempDir("footer-bytecode-cli", {
      "entry.ts": `console.log("main ran");`,
    });
    {
      await using build = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--bytecode",
          "--footer",
          `console.log("footer ran");`,
          "./entry.ts",
          "--outdir",
          "out",
        ],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
      expect(exitCode, stderr).toBe(0);
    }
    const output = join(String(dir), "out", "entry.js");
    expect(await Bun.file(output).text()).toStartWith("// @bun @bytecode @bun-cjs\n");
    await using run = Bun.spawn({
      cmd: [bunExe(), output],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "main ran\nfooter ran\n", stderr: "" });
    expect(exitCode).toBe(0);
  });

  // The browser chunks of an HTML import have no wrapper: the footer stays at their top level.
  test.concurrent("footer/CodeFooterWithCJSTargetBunAndHTMLImport", async () => {
    using dir = tempDir("footer-html-import", {
      "server.ts": `import page from "./index.html";\nconsole.log("server ran", typeof page);`,
      "index.html": `<!doctype html><html><head><script type="module" src="./client.ts"></script></head><body></body></html>`,
      "client.ts": `console.log("client ran");`,
    });
    const footer = `console.log("footer ran");`;
    const build = await Bun.build({
      entrypoints: [join(String(dir), "server.ts")],
      outdir: join(String(dir), "out"),
      target: "bun",
      format: "cjs",
      footer,
    });
    expect(build.success).toBe(true);
    const scripts = await Promise.all(
      build.outputs
        .filter(output => output.path.endsWith(".js"))
        .map(async output => {
          const text = await output.text();
          return {
            runsIn: basename(output.path) === "server.js" ? "bun" : "browser",
            wrapped: text.includes("@bun-cjs"),
            end: text.slice(text.lastIndexOf(footer)),
          };
        }),
    );
    expect(scripts.sort((a, b) => a.runsIn.localeCompare(b.runsIn))).toEqual([
      { runsIn: "browser", wrapped: false, end: `${footer}\n` },
      { runsIn: "bun", wrapped: true, end: `${footer}\n})\n` },
    ]);
  });

  // An order file (--bytecode-order) names the functions of a file that is one function, the
  // wrapper, by their place in it. A `/*!` comment is a statement to the reader of that file.
  test.concurrent("footer/LegalCommentFooterKeepsBytecodeOrderNames", async () => {
    using dir = tempDir("footer-bytecode-order-names", {
      "entry.js": `
        var count = 0, step = 2;
        function add(a) { count += a * step; return count; }
        function sub(a) { count -= a; return count; }
        module.exports = { add, sub, peek: () => count };
      `,
    });
    const functionsOf = async (footer?: string) => {
      const build = await Bun.build({
        entrypoints: [join(String(dir), "entry.js")],
        target: "bun",
        format: "cjs",
        footer,
      });
      expect(build.success).toBe(true);
      const names = bytecodeOrderNames(await build.outputs[0].text(), "script", "");
      expect(names).not.toBeNull();
      return names!
        .trimEnd()
        .split("\n")
        .filter(line => !line.startsWith("M "))
        .map(line => line.split(" ").slice(1).join(" "))
        .sort();
    };
    const [plain, licensed] = await Promise.all([functionsOf(), functionsOf("/*! license */")]);
    expect(plain.length).toBeGreaterThanOrEqual(4);
    expect(licensed).toEqual(plain);
  });
});
