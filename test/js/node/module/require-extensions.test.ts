import assert from "assert";
import { describe, expect, mock, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isASAN, tempDir } from "harness";
import path from "path";

test("require.extensions shape makes sense", () => {
  const extensions = require.extensions;
  expect(extensions).toBeDefined();
  expect(typeof extensions).toBe("object");
  expect(extensions[".js"]).toBeFunction();
  expect(extensions[".json"]).toBeFunction();
  expect(extensions[".node"]).toBeFunction();
  // When --experimental-strip-types is passed, TypeScript files can be loaded.
  expect(extensions[".cts"]).toBeFunction();
  expect(extensions[".ts"]).toBeFunction();
  expect(extensions[".mjs"]).toBeFunction();
  expect(extensions[".mts"]).toBeFunction();
  expect(require("module")._extensions === require.extensions).toBe(true);
});
test("custom require extension 1", () => {
  const custom = (require.extensions[".custom"] = mock(function (module, filename) {
    expect(filename).toBe(path.join(import.meta.dir, "extensions-fixture", "c.custom"));
    (module as any)._compile(`module.exports = 'custom';`, filename);
  }));
  const mod = require("./extensions-fixture/c");
  expect(mod).toBe("custom");
  expect(custom.mock.calls.length).toBe(1);
  delete require.extensions[".custom"];
  expect(() => require("./extensions-fixture/c")).toThrow(/Cannot find module/);
  expect(require("./extensions-fixture/c.custom")).toBe("custom"); // already loaded
  delete require.cache[require.resolve("./extensions-fixture/c.custom")];
  expect(custom.mock.calls.length).toBe(1);
  expect(require("./extensions-fixture/c.custom")).toBe("c dot custom"); // use js loader
});
test("custom require extension overwrite default loader", () => {
  const original = require.extensions[".js"];
  try {
    const custom = (require.extensions[".js"] = mock(function (module, filename) {
      expect(filename).toBe(path.join(import.meta.dir, "extensions-fixture", "d.js"));
      (module as any)._compile(`module.exports = 'custom';`, filename);
    }));
    const mod = require("./extensions-fixture/d");
    expect(mod).toBe("custom");
    expect(custom.mock.calls.length).toBe(1);
    require.extensions[".js"] = original;
    expect(require("./extensions-fixture/d")).toBe("custom"); // already loaded
    delete require.cache[require.resolve("./extensions-fixture/d")];
    expect(custom.mock.calls.length).toBe(1);
    expect(require("./extensions-fixture/d")).toBe("d.js"); // use js loader
  } finally {
    require.extensions[".js"] = original;
  }
});
test("custom require extension overwrite default loader with other default loader", () => {
  const original = require.extensions[".js"];
  try {
    require.extensions[".js"] = require.extensions[".ts"]!;
    const mod = require("./extensions-fixture/e.js"); // should not enter JS
    expect(mod).toBe("hello world");
  } finally {
    require.extensions[".js"] = original;
  }
});
test("the loader of .js strips the types of a TypeScript file, assigned or called for it", () => {
  const code = `const value: number = (1 as number)!;\nmodule.exports = { value };\n`;
  using dir = tempDir("extensions-js-for-ts", { "assigned.ts": code, "called.cts": code });
  const { ".js": js, ".ts": ts, ".cts": cts } = require.extensions;
  try {
    require.extensions[".ts"] = js!;
    require.extensions[".cts"] = (module, filename) => js!(module, filename);
    for (const name of ["assigned.ts", "called.cts"]) {
      expect(require(path.join(String(dir), name))).toEqual({ value: 1 });
    }
  } finally {
    require.extensions[".ts"] = ts;
    require.extensions[".cts"] = cts;
  }
});
test("test that assigning properties weirdly wont do anything bad", () => {
  const original = require.extensions[".js"];
  try {
    function f1() {}
    function f2() {}
    require.extensions[".js"] = f1;
    require.extensions[".abc"] = f2;
    require.extensions[".js"] = f2;
    require.extensions[".js"] = undefined!;
    require.extensions[".abc"] = undefined!;
    require.extensions[".abc"] = f1;
    require.extensions[".js"] = f2;
  } finally {
    require.extensions[".js"] = original;
  }
});
test("wrapping an existing extension with no logic", () => {
  const original = require.extensions[".js"];
  try {
    delete require.cache[require.resolve("./extensions-fixture/d")];
    const mocked = (require.extensions[".js"] = mock(function (module, filename) {
      expect(module).toBeDefined();
      expect(filename).toBe(path.join(import.meta.dir, "extensions-fixture", "d.js"));
      original(module, filename);
    }));
    const mod = require("./extensions-fixture/d");
    expect(mod).toBe("d.js");
    expect(mocked).toBeCalled();
  } finally {
    require.extensions[".js"] = original;
  }
});
test("wrapping an existing extension with mutated compile function", () => {
  const original = require.extensions[".js"];
  try {
    delete require.cache[require.resolve("./extensions-fixture/d")];
    const mocked = (require.extensions[".js"] = mock(function (module, filename) {
      expect(module).toBeDefined();
      expect(filename).toBe(path.join(import.meta.dir, "extensions-fixture", "d.js"));
      const originalCompile = module._compile;
      module._compile = function (code, filename) {
        expect(code).toBe('\n  module.exports = \"d.js\";\n');
        expect(filename).toBe(path.join(import.meta.dir, "extensions-fixture", "d.js"));
        originalCompile.call(module, 'module.exports = "new";', filename);
      };
      original(module, filename);
    }));
    const mod = require("./extensions-fixture/d");
    expect(mod).toBe("new");
    expect(mocked).toBeCalled();
  } finally {
    require.extensions[".js"] = original;
  }
});
test("wrapping an existing extension with mutated compile function ts", () => {
  const original = require.extensions[".ts"];
  assert(original);
  try {
    delete require.cache[require.resolve("./extensions-fixture/e.js")];
    const mocked = (require.extensions[".js"] = mock(function (module, filename) {
      expect(module).toBeDefined();
      expect(filename).toBe(path.join(import.meta.dir, "extensions-fixture", "e.js"));
      const originalCompile = module._compile;
      module._compile = function (code, filename) {
        expect(code).toBe(
          '\n  var J;\n  ((J) => J.x = \"hello\")(J ||= {});\n  const hello = \" world\";\n  module.exports = \"hello world\";\n',
        );
        expect(filename).toBe(path.join(import.meta.dir, "extensions-fixture", "e.js"));
        originalCompile.call(module, 'module.exports = "new";', filename);
      };
      original(module, filename);
    }));
    const mod = require("./extensions-fixture/e");
    expect(mod).toBe("new");
    expect(mocked).toBeCalled();
  } finally {
    require.extensions[".js"] = original;
  }
});
test("wrapping an existing extension but it's secretly sync esm", () => {
  const original = require.extensions[".ts"];
  assert(original);
  try {
    delete require.cache[require.resolve("./extensions-fixture/secretly_esm.cjs")];
    let called = false;
    const mocked = (require.extensions[".cjs"] = mock(function (module, filename) {
      expect(module).toBeDefined();
      expect(filename).toBe(path.join(import.meta.dir, "extensions-fixture", "secretly_esm.cjs"));
      module._compile = function (code, filename) {
        called = true;
        throw new Error("should not be called");
      };
      original(module, filename);
    }));
    const mod = require("./extensions-fixture/secretly_esm");
    expect(mod).toEqual({ default: 1 });
    expect(mocked).toBeCalled();
  } finally {
    require.extensions[".cjs"] = original;
  }
});
test.concurrent("default loader throws when module._compile was replaced with a non-function", async () => {
  using dir = tempDir("extensions-bad-compile", {
    "plain.js": `module.exports = "plain";`,
    "run.cjs": `
      const Module = require("module");
      const file = require("path").join(__dirname, "plain.js");
      const original = Module._extensions[".js"];
      const messages = [undefined, null, 42, true, "not a function", {}].map(value => {
        Module._extensions[".js"] = function (module, filename) {
          module._compile = value;
          return original(module, filename);
        };
        try {
          require(file);
          return "did not throw";
        } catch (e) {
          return e.name + ": " + e.message;
        }
      });
      Module._extensions[".js"] = original;
      console.log(JSON.stringify({ messages: [...new Set(messages)], afterwards: require(file) }));
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.cjs"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    messages: ["TypeError: module._compile is not a function"],
    afterwards: "plain",
  });
  expect(exitCode).toBe(0);
});
test("mutating extensions is banned by some files", () => {
  // vercel is not allowed to mutate require.extensions
  const files = ["node_modules/next/dist/build/next-config-ts/index.js", "node_modules/@meteorjs/babel/index.js"];
  using fixture = tempDir(
    "extensions-fixture",
    Object.fromEntries(
      files.map(file => [
        file,
        `
      const assert = require('assert');
      const mock = function (module, filename) {
        throw new Error('should not be called');
      };
      require.extensions['.js'] = mock;
      assert(require.extensions['.js'] !== mock);
      globalThis.pass += 1;
    `,
      ]),
    ),
  );
  globalThis.pass = 0;

  let n = 0;
  for (const file of files) {
    require(path.join(fixture, file));
    n++;
    expect(globalThis.pass).toBe(n);
  }
});

// pirates, @babel/register, ts-node and nyc install handlers of this shape.
describe.concurrent("handler that calls the loader it replaced, for a module that fails to load", () => {
  const files = {
    "wrap-fixture.cjs": `
      const Module = require("module");
      const path = require("path");
      const [file, shape] = process.argv.slice(-2);
      const ext = path.extname(file);
      const original = Module._extensions[ext];
      let calls = 0;
      Module._extensions[ext] = function (module, filename) {
        calls++;
        if (shape !== "wrap") {
          const compile = module._compile;
          module._compile = function (code) {
            module._compile = compile;
            if (shape === "pirates-evict") delete require.cache[filename];
            return module._compile(code, filename);
          };
        }
        return original.call(this, module, filename);
      };
      const id = require.resolve("./" + file);
      try {
        require(id);
        console.log("no error");
      } catch (e) {
        const message = e.message.replaceAll(id, "<id>");
        const inGraph = Bun.ModuleGraph.current !== undefined;
        console.log(JSON.stringify({ name: e.name, message, cached: id in require.cache, calls, inGraph }));
      }
    `,
    "in-graph-fixture.mjs": `
      import path from "node:path";
      await new Bun.ModuleGraph().import(path.join(import.meta.dirname, "wrap-fixture.cjs"));
    `,
    "recover-fixture.cjs": `
      const Module = require("module");
      const original = Module._extensions[".js"];
      let calls = 0;
      Module._extensions[".js"] = function (module, filename) {
        calls++;
        try {
          return original.call(this, module, filename);
        } catch (e) {
          module.exports = { recovered: e.message };
        }
      };
      const id = require.resolve("./throws.js");
      const first = require(id);
      const cached = require.cache[id]?.exports === first;
      const second = require(id);
      console.log(JSON.stringify({ first, cached, sameExports: second === first, calls }));
    `,
    "throws.js": `export default 1;\nthrow new Error("boom");\n`,
    "throws.ts": `export default 1 as number;\nthrow new Error("boom");\n`,
    "throws.mjs": `export default 1;\nthrow new Error("boom");\n`,
    "type-module/package.json": `{ "type": "module" }`,
    "type-module/throws.js": `throw new Error("boom");\n`,
    "unresolvable-import.js": `import "./does-not-exist.js";\nexport default 1;\n`,
    // The transpiler classifies a file with neither CommonJS nor ES module syntax as an ES module.
    "no-module-syntax.js": `nope();\n`,
    "top-level-await.js": `export default 1;\nawait 0;\n`,
    "cjs-throws.js": `module.exports = 1;\nthrow new Error("boom");\n`,
  };

  async function run(fixture: string, ...args: string[]) {
    using dir = tempDir("require-extensions-load-error", files);
    return await bunRun([path.join(String(dir), fixture), ...args]);
  }

  test.each([
    ["throws.js", "wrap", { name: "Error", message: "boom" }],
    ["throws.js", "pirates", { name: "Error", message: "boom" }],
    ["throws.ts", "wrap", { name: "Error", message: "boom" }],
    ["throws.mjs", "wrap", { name: "Error", message: "boom" }],
    ["type-module/throws.js", "wrap", { name: "Error", message: "boom" }],
    [
      "unresolvable-import.js",
      "wrap",
      { name: "ResolveMessage", message: "Cannot find module './does-not-exist.js' imported from <id>" },
    ],
    ["no-module-syntax.js", "wrap", { name: "ReferenceError", message: "nope is not defined" }],
    [
      "top-level-await.js",
      "wrap",
      { name: "TypeError", message: 'require() async module "<id>" is unsupported. use "await import()" instead.' },
    ],
    // The module._compile wrapper deletes the require.cache entry before the CommonJS file runs.
    ["cjs-throws.js", "pirates-evict", { name: "Error", message: "boom" }],
  ])("%s (%s): require() throws and leaves nothing in require.cache", async (file, shape, error) => {
    expect(await run("wrap-fixture.cjs", file, shape)).toEqual({
      stdout: JSON.stringify({ ...error, cached: false, calls: 1, inGraph: false }),
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  // A Bun.ModuleGraph has its own require.cache.
  test("throws.js (wrap) inside a Bun.ModuleGraph: require() throws and leaves nothing in require.cache", async () => {
    expect(await run("in-graph-fixture.mjs", "throws.js", "wrap")).toEqual({
      stdout: JSON.stringify({ name: "Error", message: "boom", cached: false, calls: 1, inGraph: true }),
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  // Node's Module._load removes the cache entry only when the handler throws.
  test("a handler that catches the error keeps the module in require.cache", async () => {
    expect(await run("recover-fixture.cjs")).toEqual({
      stdout: JSON.stringify({ first: { recovered: "boom" }, cached: true, sameExports: true, calls: 1 }),
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});

test.concurrent.each([".js", ".json", ".ts", ".mjs", ".mts", ".cts"])(
  "Module._extensions['%s'] validates the path",
  async extension => {
    using dir = tempDir("extensions-path", {
      "x": `console.log("ran")`,
      "main.cjs": `
        const M = require("module");
        try {
          M._extensions["${extension}"](new M("m"), require("path").join(__dirname, "x") + "\\0${extension}");
        } catch (error) {
          console.log(error.code);
        }
      `,
    });
    expect(await bunRun(path.join(String(dir), "main.cjs"))).toEqual({
      stdout: "ERR_INVALID_ARG_VALUE",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  },
);

test.concurrent("a handler that the same statement installs again and again", async () => {
  using dir = tempDir("extensions-installed-again", {
    "a.js": "",
    "b.js": "",
    "c.js": "",
    "main.cjs": `
      const log = [];
      const original = require.extensions[".js"];
      const handler = name => (module, filename) => {
        log.push(name + " " + require("path").basename(filename));
        original(module, filename);
      };
      const setHandler = loader => {
        require.extensions[".js"] = loader;
      };
      for (const [name, file] of [["first", "./a.js"], ["second", "./b.js"]]) {
        setHandler(handler(name));
        require(file);
        setHandler(original);
      }
      require("./c.js");
      console.log(log.join());
    `,
  });
  expect(await bunRun(path.join(String(dir), "main.cjs"))).toEqual({
    stdout: "first a.js,second b.js",
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

test.concurrent(
  "require() and module.require() call what was stored in module.require before the file runs",
  async () => {
    using dir = tempDir("extensions-stored-require", {
      "value.js": `module.exports = "real";`,
      "reads.js": `
      exports.plain = require("./value.js");
      exports.viaModule = module.require("./value.js");
      exports.later = () => require("./value.js");
      exports.properties = [typeof require.resolve, typeof require.cache, typeof require.extensions, typeof require.main].join();
          `,
      "main.cjs": `
      const Module = require("module");
      const file = require.resolve("./reads.js");
      const original = require.extensions[".js"];
      function load(change) {
        require.extensions[".js"] = (module, filename) => {
          change(module);
          original(module, filename);
        };
        delete require.cache[file];
        try {
          return require("./reads.js");
        } catch (error) {
          return error.name;
        } finally {
          require.extensions[".js"] = original;
        }
      }
      const show = (name, { plain, viaModule, later, properties }) =>
        console.log(name, plain, viaModule, later(), properties);

      show("untouched", load(() => {}));
      show("stub", load(module => (module.require = name => "stub of " + name)));
      show("wrapper", load(module => {
        const replaced = module.require;
        module.require = function (name) {
          return replaced.apply(this, arguments) + " through a wrapper with " + arguments.length + " argument, " + (this === module);
        };
      }));
      show("getter", load(module => Object.defineProperty(module, "require", { get: () => name => "got for " + name })));
      show("read-only", load(module => Object.defineProperty(module, "require", { value: name => "fixed for " + name })));
      show("require of another file", load(module => (module.require = Module.createRequire(__filename))));
      let held;
      const replaced = load(module => {
        held = module;
        module.require = () => "before";
      });
      held.require = () => "after";
      show("replaced", replaced);
      console.log("undefined", load(module => (module.require = undefined)));

      const made = new Module("/made.js", module);
      made.require = name => "stub of " + name;
      made._compile("module.exports = [require('fs'), module.require('path')]", "/made.js");
      console.log("_compile", made.exports.join());
    `,
    });
    const { stdout, ...rest } = await bunRun(path.join(String(dir), "main.cjs"));
    const own = "function,object,object,object";
    const wrapped = "real through a wrapper with 1 argument, true";
    expect(stdout.split("\n")).toEqual([
      `untouched real real real ${own}`,
      `stub stub of ./value.js stub of ./value.js stub of ./value.js ${own}`,
      `wrapper ${wrapped} ${wrapped} ${wrapped} ${own}`,
      `getter got for ./value.js got for ./value.js got for ./value.js ${own}`,
      `read-only fixed for ./value.js fixed for ./value.js fixed for ./value.js ${own}`,
      `require of another file real real real ${own}`,
      `replaced before before after ${own}`,
      "undefined TypeError",
      "_compile stub of fs,stub of path",
    ]);
    expect(rest).toEqual({ stderr: "", exitCode: 0, signalCode: null });
  },
);

// A transpile on the thread pool resolves a macro import, and the resolver then reads the registered extensions. The
// macro is missing so that it tries all of them, and its call ends a long file so that the list has changed by then.
test.skipIf(!isASAN)("Module._extensions can change while an import() is transpiled on another thread", async () => {
  using dir = tempDir("require-extensions-in-flight", {
    "uses-a-macro.ts": [
      `import { macro } from "./no-such-macro" with { type: "macro" };`,
      ...Array.from({ length: 5_000 }, (_, i) => `export function f${i}(x: number) { return x + ${i}; }`),
      `export const value = macro();`,
    ].join("\n"),
    "main.cjs": `
      const Module = require("node:module");
      Module._extensions[".first"] = () => {};
      let settled = false;
      import("./uses-a-macro.ts")
        .then(
          () => console.log("loaded"),
          error => console.log(error.errors[0].message),
        )
        .finally(() => (settled = true));
      // Each change makes the resolver free the list that it had.
      (function change(add) {
        if (settled) return;
        if (add) Module._extensions[".second"] = () => {};
        else delete Module._extensions[".second"];
        setImmediate(change, !add);
      })(true);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.cjs"],
    // Without symbols the report of a bad read is printed at once, so the process aborts before the import() settles.
    // The leak check needs symbols for its suppressions, and this test is not about leaks.
    env: { ...bunEnv, ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS}:symbolize=0:detect_leaks=0` },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: 'Macro "./no-such-macro" not found\n',
    stderr: "",
    exitCode: 0,
  });
});
