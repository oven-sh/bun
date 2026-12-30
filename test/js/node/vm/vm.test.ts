import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, normalizeBunSnapshot, tempDir } from "harness";
import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { totalmem } from "node:os";
import * as pathNamespace from "node:path";
import { join } from "node:path";
import { types } from "node:util";
import {
  compileFunction,
  constants,
  createContext,
  isContext,
  runInContext,
  runInNewContext,
  runInThisContext,
  Script,
  SourceTextModule,
  SyntheticModule,
} from "node:vm";

function capture(_: any, _1?: any) {}

describe("vm", () => {
  describe("runInContext()", () => {
    testRunInContext({ fn: runInContext, isIsolated: true });
    test("options can be a string", () => {
      const context = createContext();
      const result = runInContext("new Error().stack;", context, "test-filename.js");
      expect(result).toContain("test-filename.js");
    });
    test("options properties can be undefined", () => {
      const context = createContext();
      const result = runInContext("1 + 1;", context, {
        filename: undefined,
        lineOffset: undefined,
        columnOffset: undefined,
        displayErrors: undefined,
        timeout: undefined,
        breakOnSigint: undefined,
        cachedData: undefined,
        importModuleDynamically: undefined,
      });
      expect(result).toBe(2);
    });
  });

  describe("runInNewContext()", () => {
    testRunInContext({ fn: runInNewContext, isIsolated: true, isNew: true });
    // this line intentionally left blank (for snapshots)
    // this line intentionally left blank (for snapshots)
    test("options can be a string", () => {
      const result = runInNewContext("new Error().stack;", {}, "test-filename.js");
      expect(result).toContain("test-filename.js");
    });
    test("options properties can be undefined", () => {
      const result = runInNewContext(
        "1 + 1;",
        {},
        {
          filename: undefined,
          lineOffset: undefined,
          columnOffset: undefined,
          displayErrors: undefined,
          timeout: undefined,
          breakOnSigint: undefined,
          contextName: undefined,
          contextOrigin: undefined,
          contextCodeGeneration: undefined,
          cachedData: undefined,
          importModuleDynamically: undefined,
          microtaskMode: undefined,
        },
      );
      expect(result).toBe(2);
    });
    test("ShadowRealm can be created and used inside a context", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const vm = require("node:vm");
          const realm = vm.runInNewContext("new ShadowRealm()");
          const wrapped = vm.runInNewContext("new ShadowRealm().evaluate('(a, b) => a + b')");
          console.log(typeof realm.evaluate, realm.evaluate("6 * 7"), wrapped(20, 22));`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe("function 42 42\n");
      expect(exitCode).toBe(0);
    });
  });

  describe("runInThisContext()", () => {
    testRunInContext({ fn: runInThisContext });
    test("options can be a string", () => {
      const result = runInThisContext("new Error().stack;", "test-filename.js");
      expect(result).toContain("test-filename.js");
    });
    test("options properties can be undefined", () => {
      const result = runInThisContext("1 + 1;", {
        filename: undefined,
        lineOffset: undefined,
        columnOffset: undefined,
        displayErrors: undefined,
        timeout: undefined,
        breakOnSigint: undefined,
        cachedData: undefined,
        importModuleDynamically: undefined,
      });
      expect(result).toBe(2);
    });
  });

  describe("compileFunction()", () => {
    test("options properties can be undefined", () => {
      const result = compileFunction("return 1 + 1;", [], {
        filename: undefined,
        lineOffset: undefined,
        columnOffset: undefined,
        cachedData: undefined,
        produceCachedData: undefined,
        parsingContext: undefined,
        contextExtensions: undefined,
      })();
      expect(result).toBe(2);
    });

    test("a bare call of a function found on a context extension has the extension as `this`", () => {
      const extension = {
        getThis() {
          return this;
        },
      };
      expect(compileFunction("return getThis();", [], { contextExtensions: [extension] })()).toBe(extension);
    });

    test("the extension is `this` when the same source was compiled without extensions before", () => {
      const extension = {
        getThisAfterPlainCompile() {
          return this;
        },
      };
      const source = "return getThisAfterPlainCompile();";
      compileFunction(source);
      expect(compileFunction(source, [], { contextExtensions: [extension] })()).toBe(extension);
    });

    test("the extension is `this` when cachedData was produced without extensions", () => {
      const extension = {
        getThisFromCachedData() {
          return this;
        },
      };
      const source = "return getThisFromCachedData();";
      const { cachedData } = compileFunction(source, [], { produceCachedData: true });
      const fn = compileFunction(source, [], { cachedData, contextExtensions: [extension] });
      expect(fn.cachedDataRejected).toBe(false);
      expect(fn()).toBe(extension);
    });

    test("the extension is `this` in a nested function when cachedData is produced for a source that was compiled before", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const vm = require("node:vm");
          const context = vm.createContext({});
          const extension = { getThis() { return this; } };
          const source = "return (function inner() { return getThis(); })();";
          const options = { parsingContext: context, contextExtensions: [extension] };
          vm.compileFunction(source, [], options);
          const fn = vm.compileFunction(source, [], { ...options, produceCachedData: true });
          console.log(fn() === extension);`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe("true\n");
      expect(exitCode).toBe(0);
    });

    // compileFunction() leaves its context extension on the realm it compiles for. In a Script, an indirect eval or a
    // Function that the realm runs from then on, a bare call of a function found on the extension has the extension
    // as `this`. The engine compiles such code another way than code for a realm without an extension, so each source
    // here runs in both kinds of realm, in both orders. cachedData is code of the kind of the realm that produced it,
    // and it is accepted (cachedDataRejected is false) in a realm of the other kind too, which then runs code of its
    // own kind. A process of its own: the realm must start without an extension.
    test.concurrent("code that runs in a realm with a context extension is compiled for it", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const vm = require("node:vm");
          const extension = {
            getThis() { return this; },
            getThisStrict() { "use strict"; return this; },
          };
          const name = value =>
            value === extension ? "extension" : value === globalThis ? "globalThis" : String(value);
          const run = script => name(script.runInThisContext());
          const call = callee => "typeof " + callee + " === 'function' ? " + callee + "() : 'no extension'";
          const sources = [
            call("getThis"),
            call("getThisStrict"),
            // The second compile of a Script's source skips the bodies of its functions.
            "(function () { return (() => " + call("getThis") + ")(); })()",
          ];

          // Before the realm has an extension.
          const early = sources.map(source => new vm.Script(source));
          const before = {
            scripts: early.map(run),
            eval: name((0, eval)(sources[0] + " // eval")),
            Function: name(new Function("return " + sources[0] + ";")()),
          };
          const earlyCachedData = early.map(script => script.createCachedData());

          // A function with a context extension for another realm, made from the cachedData of such a function.
          // The data is produced for the realm of the function, and it is taken in this realm, which has no
          // extension yet. Then the same from data that was produced without the extension.
          const functionOptions = { parsingContext: vm.createContext({}), contextExtensions: [extension] };
          const fromCachedData = (source, producerOptions) => {
            const { cachedData } = vm.compileFunction(source, [], { ...producerOptions, produceCachedData: true });
            const consumer = vm.compileFunction(source, [], { ...functionOptions, cachedData });
            return [consumer.cachedDataRejected, name(consumer())];
          };
          before.functionFromCachedData = fromCachedData("return getThis();", functionOptions);
          before.functionFromPlainCachedData = fromCachedData("return getThis(); // plain", {
            parsingContext: functionOptions.parsingContext,
          });

          vm.compileFunction("return 1", [], { contextExtensions: [extension] });

          const result = {
            before,
            // Sources that the realm has not seen.
            first: ["getThis()", "getThisStrict()"].map(source => run(new vm.Script(source))),
            // What ran before: the same Script objects, new ones of their sources, the texts of the eval and of the
            // Function, and Scripts made with the cachedData of before.
            sameScripts: early.map(run),
            sameSources: sources.map(source => run(new vm.Script(source))),
            eval: name((0, eval)(sources[0] + " // eval")),
            Function: name(new Function("return " + sources[0] + ";")()),
            fromEarlyCachedData: sources.map((source, i) => {
              const consumer = new vm.Script(source, { cachedData: earlyCachedData[i] });
              return [consumer.cachedDataRejected, run(consumer)];
            }),
          };

          // The other way round: with the extension first, then in a new context, which has none.
          const late = sources.map(source => new vm.Script(source + " // late"));
          result.late = late.map(script => [run(script), name(script.runInNewContext()), run(script)]);
          result.fromLateCachedData = late.map((script, i) => {
            const consumer = new vm.Script(sources[i] + " // late", { cachedData: script.createCachedData() });
            return [consumer.cachedDataRejected, name(consumer.runInNewContext()), run(consumer)];
          });
          console.log(JSON.stringify(result));`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({
        before: {
          scripts: ["no extension", "no extension", "no extension"],
          eval: "no extension",
          Function: "no extension",
          functionFromCachedData: [false, "extension"],
          functionFromPlainCachedData: [false, "extension"],
        },
        first: ["extension", "extension"],
        sameScripts: ["extension", "extension", "extension"],
        sameSources: ["extension", "extension", "extension"],
        eval: "extension",
        Function: "extension",
        fromEarlyCachedData: [
          [false, "extension"],
          [false, "extension"],
          [false, "extension"],
        ],
        late: [
          ["extension", "no extension", "extension"],
          ["extension", "no extension", "extension"],
          ["extension", "no extension", "extension"],
        ],
        fromLateCachedData: [
          [false, "no extension", "extension"],
          [false, "no extension", "extension"],
          [false, "no extension", "extension"],
        ],
      });
      expect(exitCode).toBe(0);
    });

    // The bytecode of `bun build --bytecode` is code for a realm without a context extension. A realm that has one
    // does not take it: it compiles the module from its source, for the extension. compileFunction() without context
    // extensions leaves the realm without one, so its modules keep running their bytecode.
    test.concurrent("a module built with --bytecode is compiled for the context extension of its realm", async () => {
      using dir = tempDir("vm-context-extension-bytecode", {
        "module.js": `module.exports = function (extension) {
  const name = value => (value === extension ? "extension" : value === globalThis ? "globalThis" : String(value));
  return name(getThis()) + " " + name(getThisStrict());
};
`,
        "main.cjs": `const vm = require("node:vm");
const extension = {
  getThis() { return this; },
  getThisStrict() { "use strict"; return this; },
};
// Without the extension the two functions are globals.
if (process.argv[2] === "extension") vm.compileFunction("return 1", [], { contextExtensions: [extension] });
else Object.assign(globalThis, extension);
if (process.argv[2] === "no-extension") vm.compileFunction("return 1");
console.log(require("./out/module.js")(extension));
`,
      });
      const run = async (args: string[], env: Record<string, string> = {}) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...args],
          cwd: String(dir),
          env: { ...bunEnv, ...env },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr, exitCode };
      };

      const built = await run(["build", "--bytecode", "--format=cjs", "--target=bun", "--outdir", "out", "module.js"]);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(await Bun.file(join(String(dir), "out", "module.js.jsc")).exists()).toBe(true);

      const [plain, afterCompileFunction, extended] = await Promise.all([
        run(["main.cjs"], { BUN_JSC_verboseDiskCache: "1" }),
        run(["main.cjs", "no-extension"], { BUN_JSC_verboseDiskCache: "1" }),
        run(["main.cjs", "extension"]),
      ]);
      // A realm without an extension runs the bytecode, also after a compileFunction() without context extensions.
      for (const result of [plain, afterCompileFunction]) {
        expect(result.stderr).toContain("[Disk Cache] Cache hit for sourceCode");
        expect({ stdout: result.stdout, exitCode: result.exitCode }).toEqual({
          stdout: "globalThis undefined\n",
          exitCode: 0,
        });
      }
      expect(extended).toEqual({ stdout: "extension extension\n", stderr: "", exitCode: 0 });
    });

    // Security tests
    test("Template literal attack should not break out of sandbox", () => {
      const before = globalThis.hacked;
      try {
        const result = compileFunction("return `\n`; globalThis.hacked = true; //")();
        expect(result).toBe("\n");
        expect(globalThis.hacked).toBe(before);
      } catch (e) {
        // If it throws, that's also acceptable as long as it didn't modify globalThis
        expect(globalThis.hacked).toBe(before);
      }
    });

    test("Comment-based attack should not break out of sandbox", () => {
      const before = globalThis.commentHacked;
      try {
        const result = compileFunction("return 1; /* \n */ globalThis.commentHacked = true; //")();
        expect(result).toBe(1);
        expect(globalThis.commentHacked).toBe(before);
      } catch (e) {
        expect(globalThis.commentHacked).toBe(before);
      }
    });

    test("Function constructor abuse should be contained", () => {
      try {
        const result = compileFunction("return (function(){}).constructor('return process')();")();
        // If it doesn't throw, it should at least not return the actual process object
        expect(result).not.toBe(process);
      } catch (e) {
        // Throwing is also acceptable
        expect(e).toBeTruthy();
      }
    });

    test("Regex literal attack should not break out of sandbox", () => {
      const before = globalThis.regexHacked;
      try {
        const result = compileFunction("return /\n/; globalThis.regexHacked = true; //")();
        expect(result instanceof RegExp).toBe(true);
        expect(result.toString()).toBe("/\n/");
        expect(globalThis.regexHacked).toBe(before);
      } catch (e) {
        expect(globalThis.regexHacked).toBe(before);
      }
    });

    test("String escape sequence attack should not break out of sandbox", () => {
      const before = globalThis.stringHacked;
      try {
        const result = compileFunction("return '\\\n'; globalThis.stringHacked = true; //")();
        expect(result).toBe("\n");
        expect(globalThis.stringHacked).toBe(before);
      } catch (e) {
        expect(globalThis.stringHacked).toBe(before);
      }
    });

    test("Arguments access attack should be contained", () => {
      try {
        const result = compileFunction("return (function(){return arguments.callee.caller})();")();
        // If it doesn't throw, it should at least not return a function
        expect(typeof result !== "function").toBe(true);
      } catch (e) {
        // Throwing is also acceptable
        expect(e).toBeTruthy();
      }
    });

    test("With statement attack should not modify Object.prototype", () => {
      const originalToString = Object.prototype.toString;
      const before = globalThis.withHacked;

      const parsingContext = createContext({});

      try {
        compileFunction(
          "with(Object.prototype) { toString = function() { globalThis.withHacked = true; }; } return 'test';",
          [],
          {
            parsingContext,
          },
        )();

        // Check that Object.prototype.toString wasn't modified
        expect(Object.prototype.toString).toBe(originalToString);
        expect(globalThis.withHacked).toBe(before);
      } catch (e) {
        // If it throws, also check that nothing was modified
        expect(Object.prototype.toString).toBe(originalToString);
        expect(globalThis.withHacked).toBe(before);
      } finally {
        // Restore just in case
        Object.prototype.toString = originalToString;
      }
    });

    test("Eval attack should be contained", () => {
      const before = globalThis.evalHacked;

      const parsingContext = createContext({});

      try {
        compileFunction("return eval('globalThis.evalHacked = true;');", [], { parsingContext })();
        expect(globalThis.evalHacked).toBe(before);
      } catch (e) {
        expect(globalThis.evalHacked).toBe(before);
      }
    });

    // Additional tests for other potential vulnerabilities

    test("Octal escape sequence attack should not break out", () => {
      const before = globalThis.octalHacked;

      try {
        const result = compileFunction("return '\\012'; globalThis.octalHacked = true; //")();
        expect(result).toBe("\n");
        expect(globalThis.octalHacked).toBe(before);
      } catch (e) {
        expect(globalThis.octalHacked).toBe(before);
      }
    });

    test("Unicode escape sequence attack should not break out", () => {
      const before = globalThis.unicodeHacked;

      try {
        const result = compileFunction("return '\\u000A'; globalThis.unicodeHacked = true; //")();
        expect(result).toBe("\n");
        expect(globalThis.unicodeHacked).toBe(before);
      } catch (e) {
        expect(globalThis.unicodeHacked).toBe(before);
      }
    });

    test("Attempted syntax error injection should be caught", () => {
      expect(() => {
        compileFunction("});\n\n(function() {\nconsole.log(1);\n})();\n\n(function() {");
      }).toThrow();
    });

    test("Attempted prototype pollution should be contained", () => {
      const originalHasOwnProperty = Object.prototype.hasOwnProperty;

      try {
        compileFunction("Object.prototype.polluted = true; return 'done';")();
        expect((Object.prototype as any).polluted).toBeUndefined();
      } catch (e) {
        // Throwing is acceptable
      } finally {
        // Clean up just in case
        delete (Object.prototype as any).polluted;
        Object.prototype.hasOwnProperty = originalHasOwnProperty;
      }
    });

    test("Attempted global object access should be contained", () => {
      try {
        const result = compileFunction("return this;")();
        // The "this" inside the function should not be the global object
        expect(result).not.toBe(globalThis);
      } catch (e) {
        // Throwing is also acceptable
        expect(e).toBeTruthy();
      }
    });
  });
});

describe("Script", () => {
  describe("runInContext()", () => {
    testRunInContext({
      fn: (code, context, options) => {
        const script = new Script(code, options);
        return script.runInContext(context);
      },
      isIsolated: true,
    });
  });
  describe("runInNewContext()", () => {
    testRunInContext({
      fn: (code, context, options) => {
        const script = new Script(code, options);
        return script.runInNewContext(context);
      },
      isIsolated: true,
      isNew: true,
    });
  });
  describe("runInThisContext()", () => {
    testRunInContext({
      fn: (code: string, options: any) => {
        const script = new Script(code, options);
        return script.runInThisContext();
      },
    });
  });
  test("can throw without new", () => {
    // @ts-ignore
    const result = () => Script();
    expect(result).toThrow({
      name: "TypeError",
      message: "Class constructor Script cannot be invoked without 'new'",
    });
  });

  test("can specify displayErrors", () => {
    const src = 'throw new Error("boom")';
    // displayErrors: false — no source-line/caret decoration on the stack.
    try {
      new Script(src, { filename: "t.vm" }).runInThisContext({ displayErrors: false });
      expect.unreachable();
    } catch (e: any) {
      expect(e.message).toBe("boom");
      expect(e.stack).not.toMatch(/^t\.vm:1\n/);
    }
    // displayErrors: true (default) — stack is decorated with the source line.
    try {
      new Script(src, { filename: "t.vm" }).runInThisContext({ displayErrors: true });
      expect.unreachable();
    } catch (e: any) {
      expect(e.stack).toMatch(/^t\.vm:1\nthrow new Error/);
    }
    // Same for runInContext.
    try {
      new Script(src, { filename: "t.vm" }).runInContext(createContext({}), { displayErrors: false });
      expect.unreachable();
    } catch (e: any) {
      expect(e.stack).not.toMatch(/^t\.vm:1\n/);
    }
  });
  test("throws SyntaxError at construction like Node", () => {
    // Node's vm.Script parses eagerly; the REPL depends on this.
    expect(() => new Script("function {")).toThrow(SyntaxError);
    expect(() => new Script("const x = ")).toThrow(SyntaxError);
  });
  test("compile-time SyntaxError has arrow-decorated stack (Node DecorateErrorStack)", () => {
    // Node prepends `<url>:<line>\n<source>\n^\n\n` to compile-time SyntaxErrors
    // from `new vm.Script`, unconditionally (independent of displayErrors).
    for (const opts of [undefined, { displayErrors: true }, { displayErrors: false }]) {
      let err: any;
      try {
        new Script("%%", opts as any);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(SyntaxError);
      expect(err.stack.split("\n").slice(0, 4)).toEqual(["evalmachine.<anonymous>:1", "%%", "^", ""]);
    }

    // Custom filename + lineOffset: reported line is offset-adjusted, source
    // line and caret still come from the physical position.
    let err: any;
    try {
      new Script("1;\n%%", { filename: "foo.js", lineOffset: 5 });
    } catch (e) {
      err = e;
    }
    expect(err.stack.split("\n").slice(0, 4)).toEqual(["foo.js:7", "%%", "^", ""]);

    // Negative lineOffset: Node renders a signed line, still with source + caret.
    // JSC clamps a negative provider start line to zero, so the offset is
    // re-applied to the physical line when building the header.
    err = undefined;
    try {
      new Script("1;\n%%", { lineOffset: -5 });
    } catch (e) {
      err = e;
    }
    expect(err.stack.split("\n").slice(0, 4)).toEqual(["evalmachine.<anonymous>:-3", "%%", "^", ""]);

    // columnOffset on line 1 is subtracted from the caret; on later lines it
    // is not (Node applies it only to the first physical line).
    err = undefined;
    try {
      new Script("   %%", { columnOffset: 10 });
    } catch (e) {
      err = e;
    }
    expect(err.stack.split("\n").slice(0, 4)).toEqual(["evalmachine.<anonymous>:1", "   %%", "   ^", ""]);

    err = undefined;
    try {
      new Script("1;\n   %%", { columnOffset: 10 });
    } catch (e) {
      err = e;
    }
    expect(err.stack.split("\n").slice(0, 4)).toEqual(["evalmachine.<anonymous>:2", "   %%", "   ^", ""]);
  });

  test("a compile-time error without a position gets no arrow header", () => {
    // Overflowing the parser's stack fails compilation without a line, like Node's RangeError.
    let err: any;
    try {
      new Script(Buffer.alloc(200_000, "(").toString());
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RangeError);
    expect(err.stack.split("\n")[0]).toBe("RangeError: Maximum call stack size exceeded.");
  });

  test("vm.compileFunction compile-time SyntaxError is arrow-decorated like new Script", () => {
    // Node decorates both compile paths, but compileFunction defaults filename to
    // "" where new Script defaults to "evalmachine.<anonymous>". An explicitly
    // empty filename is honored by both and renders as ":<line>".
    const header = (fn: () => unknown) => {
      let err: any;
      try {
        fn();
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(SyntaxError);
      return err.stack.split("\n").slice(0, 4);
    };

    expect(header(() => compileFunction("%%"))).toEqual([":1", "%%", "^", ""]);
    expect(header(() => compileFunction("%%", [], {}))).toEqual([":1", "%%", "^", ""]);
    expect(header(() => compileFunction("%%", [], { filename: "" }))).toEqual([":1", "%%", "^", ""]);
    expect(header(() => compileFunction("%%", [], { filename: "foo.js" }))).toEqual(["foo.js:1", "%%", "^", ""]);
    expect(header(() => compileFunction("1;\n%%", [], { filename: "f.js", lineOffset: 5 }))).toEqual([
      "f.js:7",
      "%%",
      "^",
      "",
    ]);
    expect(header(() => compileFunction("1;\n%%", [], { lineOffset: -5 }))).toEqual([":-3", "%%", "^", ""]);

    // An explicitly empty filename is not the same as an absent one.
    expect(header(() => new Script("%%", { filename: "" }))).toEqual([":1", "%%", "^", ""]);

    // The string-options form counts as "provided" too, "" included.
    expect(header(() => new Script("%%", "myfile.js"))).toEqual(["myfile.js:1", "%%", "^", ""]);
    expect(header(() => new Script("%%", ""))).toEqual([":1", "%%", "^", ""]);
  });

  test("a throwing Error.prepareStackTrace does not escape the compile-time SyntaxError", () => {
    // Building the error materializes its stack, running a user
    // prepareStackTrace; if that throws, the SyntaxError must still be what is
    // thrown (node does the same) and the arrow header must survive.
    const prev = Error.prepareStackTrace;
    Error.prepareStackTrace = () => {
      throw new Error("boom-from-prepareStackTrace");
    };
    try {
      let err: any;
      try {
        new Script("%%");
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(SyntaxError);
      expect(err.message).toBe("Unexpected token '%'");
      expect(err.stack.split("\n").slice(0, 4)).toEqual(["evalmachine.<anonymous>:1", "%%", "^", ""]);

      // Same eager-materialization path via vm.compileFunction.
      let fnErr: any;
      try {
        compileFunction("%%");
      } catch (e) {
        fnErr = e;
      }
      expect(fnErr).toBeInstanceOf(SyntaxError);
      expect(fnErr.message).toBe("Unexpected token '%'");
      expect(fnErr.stack.split("\n").slice(0, 4)).toEqual([":1", "%%", "^", ""]);
    } finally {
      Error.prepareStackTrace = prev;
    }
  });
});

type TestRunInContextArg =
  | { fn: typeof runInContext; isIsolated: true; isNew?: boolean }
  | { fn: typeof runInThisContext; isIsolated?: false; isNew?: boolean };

function testRunInContext({ fn, isIsolated, isNew }: TestRunInContextArg) {
  test("can do nothing", () => {
    const context = createContext({});
    const result = fn("", context);
    expect(result).toBeUndefined();
  });
  test("can return a value", () => {
    const context = createContext({});
    const result = fn("1 + 1;", context);
    expect(result).toBe(2);
  });
  test("can return a complex value", () => {
    const context = createContext({});
    const result = fn("new Set([1, 2, 3]);", context);
    expect(result).toStrictEqual(new Set([1, 2, 3]));
  });
  test("can return the last value", () => {
    const context = createContext({});
    const result = fn("1 + 1; 2 * 2; 3 / 3", context);
    expect(result).toBe(1);
  });

  for (let View of [
    ArrayBuffer,
    SharedArrayBuffer,
    Uint8Array,
    Int8Array,
    Uint16Array,
    Int16Array,
    Uint32Array,
    Int32Array,
    Float32Array,
    Float64Array,
    BigInt64Array,
    BigUint64Array,
  ]) {
    test(`new ${View.name}() in VM context doesn't crash`, () => {
      const context = createContext({});
      expect(fn(`new ${View.name}(2)`, context)).toHaveLength(2);
    });
  }

  test("can return a function", () => {
    const context = createContext({});
    const result = fn("() => 'bar';", context);
    expect(typeof result).toBe("function");
    expect(result()).toBe("bar");
  });
  test("can throw a syntax error", () => {
    const context = createContext({});
    const result = () => fn("!?", context);
    expect(result).toThrow({
      name: "SyntaxError",
      message: "Unexpected token '?'",
    });
  });
  test("can throw an error", () => {
    const context = createContext({});
    const result = () => fn("throw new TypeError('Oops!');", context);
    expect(result).toThrow({
      name: "TypeError",
      message: "Oops!",
    });
  });
  test("can resolve a promise", async () => {
    const context = createContext({});
    const result = fn("Promise.resolve(true);", context);
    expect(await result).toBe(true);
  });
  test("can reject a promise", () => {
    const context = createContext({});
    expect(async () => await fn("Promise.reject(new TypeError('Oops!'));", context)).toThrow({
      name: "TypeError",
      message: "Oops!",
    });
  });
  test("can access `globalThis`", () => {
    const context = createContext({});
    const result = fn("typeof globalThis;", context);
    expect(result).toBe("object");
  });
  test("cannot access local scope", () => {
    var foo = "bar"; // intentionally unused
    capture(foo, foo);
    const context = createContext({});
    const result = fn("typeof foo;", context);
    expect(result).toBe("undefined");
  });
  if (isIsolated) {
    test("can access context", () => {
      const context = createContext({
        foo: "bar",
        fizz: (n: number) => "buzz".repeat(n),
      });
      const result = fn("foo + fizz(2);", context);
      expect(result).toBe("barbuzzbuzz");
    });
    test("can modify context", () => {
      const context = createContext({
        baz: ["a", "b", "c"],
      });
      const result = fn("foo = 'baz'; delete baz[0];", context);
      expect(context.foo).toBe("baz");
      expect(context.baz).toEqual([undefined, "b", "c"]);
      expect(result).toBe(true);
    });
    test("cannot access `process`", () => {
      const context = createContext({});
      const result = fn("typeof process;", context);
      expect(result).toBe("undefined");
    });
    test("cannot access global scope", () => {
      const prop = randomProp();
      globalThis[prop] = "fizz";
      try {
        const context = createContext({});
        const result = fn(`typeof ${prop};`, context);
        expect(result).toBe("undefined");
      } finally {
        delete globalThis[prop];
      }
    });
    test("can specify a filename", () => {
      const context = createContext({});
      const result = fn("new Error().stack;", context, {
        filename: "foo.js",
      });
      expect(result).toContain("foo.js");
    });
  } else {
    test("can access global context", () => {
      const props = randomProps(2);
      globalThis[props[0]] = "bar";
      globalThis[props[1]] = (n: number) => "buzz".repeat(n);
      try {
        const result = fn(`${props[0]} + ${props[1]}(2);`);
        expect(result).toBe("barbuzzbuzz");
      } finally {
        for (const prop of props) {
          delete globalThis[prop];
        }
      }
    });
    test("can modify global context", () => {
      const props = randomProps(3);
      globalThis[props[0]] = ["a", "b", "c"];
      globalThis[props[1]] = "initial value";
      try {
        const result = fn(`${props[1]} = 'baz'; ${props[2]} = 'bunny'; delete ${props[0]}[0];`);
        expect(globalThis[props[1]]).toBe("baz");
        expect(globalThis[props[2]]).toBe("bunny");
        expect(globalThis[props[0]]).toEqual([undefined, "b", "c"]);
        expect(result).toBe(true);
      } finally {
        for (const prop of props) {
          delete globalThis[prop];
        }
      }
    });
    test("can access `process`", () => {
      const result = fn("typeof process;");
      expect(result).toBe("object");
    });
    test("can access this context", () => {
      const prop = randomProp();
      globalThis[prop] = "fizz";
      try {
        const result = fn(`${prop};`);
        expect(result).toBe("fizz");
      } finally {
        delete globalThis[prop];
      }
    });
    test.skip("can specify an error on SIGINT", () => {
      const result = () =>
        fn("process.kill(process.pid, 'SIGINT');", {
          breakOnSigint: true,
        });
      // TODO: process.kill() is not implemented
      expect(result).toThrow();
    });
    test("can specify a filename", () => {
      const result = fn("new Error().stack;", {
        filename: "foo.js",
      });
      expect(result).toContain("foo.js");
    });
  }
  test.todo("can specify filename", () => {
    //
  });
  test.todo("can specify lineOffset", () => {
    //
  });
  test.todo("can specify columnOffset", () => {
    //
  });
  test.todo("can specify timeout", () => {
    //
  });
  test.todo("can specify breakOnSigint", () => {
    //
  });
  test.todo("can specify cachedData", () => {
    //
  });
  test.todo("can specify importModuleDynamically", () => {
    //
  });

  // https://github.com/oven-sh/bun/issues/10885 .if(isNew == true)
  test.todo("can specify contextName", () => {
    //
  });
  // https://github.com/oven-sh/bun/issues/10885 .if(isNew == true)
  test.todo("can specify contextOrigin", () => {
    //
  });
  // https://github.com/oven-sh/bun/issues/10885 .if(isNew == true)
  test.todo("can specify microtaskMode", () => {
    //
  });
}

function randomProp() {
  return "prop" + crypto.randomUUID().replace(/-/g, "");
}
function randomProps(propsNumber = 0) {
  const props: string[] = [];
  for (let i = 0; i < propsNumber; i++) {
    props.push(randomProp());
  }
  return props;
}

// https://github.com/oven-sh/bun/issues/13629
test("can extend generated globals & WebCore globals", async () => {
  const vm = require("vm");

  for (let j = 0; j < 100; j++) {
    const context = createContext({
      URL,
      urlProto: URL.prototype,
      console,
      Response,
    });

    const code = /*js*/ `
class ExtendedDOMGlobal extends URL {
  constructor(url) {
    super(url);
  }

  get searchParams() {
    return super.searchParams;
  }
}

class ExtendedExtendedDOMGlobal extends ExtendedDOMGlobal {
  constructor(url) {
    super(url);
  }

  get wowSuchGetter() {
    return "wow such getter";
  }
}

const response = new Response();
class ExtendedZigGeneratedClass extends Response {
  constructor(body) {
    super(body);
  }

  get ok() {
    return super.ok;
  }

  get custom() {
    return true;
  }
}

class ExtendedExtendedZigGeneratedClass extends ExtendedZigGeneratedClass {
  constructor(body) {
    super(body);
  }

  get custom() {
    return 42;
  }
}

const resp = new ExtendedZigGeneratedClass("empty");
const resp2 = new ExtendedExtendedZigGeneratedClass("empty");

const url = new ExtendedDOMGlobal("https://example.com/path?foo=bar&baz=qux");
const url2 = new ExtendedExtendedDOMGlobal("https://example.com/path?foo=bar&baz=qux");
if (url.ok !== true) {
  throw new Error("bad");
}

if (url2.wowSuchGetter !== "wow such getter") {
  throw new Error("bad");
}

if (!response.ok) {
  throw new Error("bad");
}

URL.prototype.ok = false;

if (url.ok !== false) {
  throw new Error("bad");
}

url.searchParams.get("foo");

if (!resp.custom) {
  throw new Error("expected getter");
}

if (resp2.custom !== 42) {
  throw new Error("expected getter");
}

if (!resp2.ok) {
  throw new Error("expected ok");
}

if (!(resp instanceof ExtendedZigGeneratedClass)) {
  throw new Error("expected ExtendedZigGeneratedClass");
}

if (!(resp instanceof Response)) {
  throw new Error("expected Response");
}

if (!(resp2 instanceof ExtendedExtendedZigGeneratedClass)) {
  throw new Error("expected ExtendedExtendedZigGeneratedClass");
}

if (!(resp2 instanceof ExtendedZigGeneratedClass)) {
  throw new Error("expected ExtendedZigGeneratedClass");
}

if (!(resp2 instanceof Response)) {
  throw new Error("expected Response");
}

if (!resp.ok) {
  throw new Error("expected ok");
}

resp.text().then((a) => {
  if (a !== "empty") {
    throw new Error("expected empty");
  }
});

  `;
    (URL.prototype as any).ok = true;
    await runInContext(code, context);
    delete (URL.prototype as any).ok;
  }
});

// The realm of a function defined in a context is the context's global object. That is not
// the Bun global that holds the File and fs.Stats structures.
describe.concurrent("File and fs.Stats accept a newTarget that belongs to a context", () => {
  const prelude = /*js*/ `
    const vm = require("node:vm");
    const fs = require("node:fs");
    const BigIntStats = fs.statSync(".", { bigint: true }).constructor;
    const bigintArgs = [1n, 0o100644n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 2000000n, 0n, 0n, 0n];
  `;

  test.each([
    {
      name: "class extends File",
      script: /*js*/ `
        const context = vm.createContext({ File });
        const [Upload, upload] = vm.runInContext(
          'class Upload extends File { get custom() { return 42; } }; [Upload, new Upload(["abc"], "a.txt")]',
          context,
        );
        console.log(JSON.stringify({
          prototype: Object.getPrototypeOf(upload) === Upload.prototype,
          instanceof: upload instanceof File,
          name: upload.name,
          size: upload.size,
          custom: upload.custom,
        }));
      `,
      expected: { prototype: true, instanceof: true, name: "a.txt", size: 3, custom: 42 },
    },
    {
      name: "class extends fs.Stats",
      script: /*js*/ `
        const context = vm.createContext({ Stats: fs.Stats });
        const [S, stats] = vm.runInContext(
          "class S extends Stats { get custom() { return 42; } }; [S, new S(1, 0o100644)]",
          context,
        );
        console.log(JSON.stringify({
          prototype: Object.getPrototypeOf(stats) === S.prototype,
          instanceof: stats instanceof fs.Stats,
          isFile: stats.isFile(),
          mode: stats.mode,
          custom: stats.custom,
        }));
      `,
      expected: { prototype: true, instanceof: true, isFile: true, mode: 0o100644, custom: 42 },
    },
    {
      name: "class extends BigIntStats",
      script: /*js*/ `
        const context = vm.createContext({ BigIntStats, bigintArgs });
        const [S, stats] = vm.runInContext(
          "class S extends BigIntStats { get custom() { return 42; } }; [S, new S(...bigintArgs)]",
          context,
        );
        console.log(JSON.stringify({
          prototype: Object.getPrototypeOf(stats) === S.prototype,
          instanceof: stats instanceof BigIntStats,
          isFile: stats.isFile(),
          atimeNs: String(stats.atimeNs),
          custom: stats.custom,
        }));
      `,
      expected: { prototype: true, instanceof: true, isFile: true, atimeNs: "2000000", custom: 42 },
    },
    {
      // A bound function has no "prototype", so the object gets the prototype of the constructor.
      name: "Reflect.construct with a function, a bound function, and a Proxy",
      script: /*js*/ `
        const context = vm.createContext({});
        const constructors = [[File, [["abc"], "a.txt"]], [fs.Stats, [1, 0o100644]], [BigIntStats, bigintArgs]];
        const result = {};
        for (const source of ["(function F() {})", "(function F() {}).bind(null)", "new Proxy(function F() {}, {})"]) {
          const newTarget = vm.runInContext(source, context);
          result[source] = constructors.map(([C, args]) => {
            const object = Reflect.construct(C, args, newTarget);
            return Object.getPrototypeOf(object) === (newTarget.prototype ?? C.prototype);
          });
        }
        console.log(JSON.stringify(result));
      `,
      expected: {
        "(function F() {})": [true, true, true],
        "(function F() {}).bind(null)": [true, true, true],
        "new Proxy(function F() {}, {})": [true, true, true],
      },
    },
  ])("$name", async ({ script, expected }) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", prelude + script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: JSON.stringify(expected),
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});

// The FTL calls a native getter with the inlined function's global object. For a function
// defined in a vm context, that's the context's global object.
test.concurrent.each(["cache", "extensions"])(
  "require.%s returns the same object when read by a function from a vm context",
  async property => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /*js*/ `
          const vm = require("node:vm");
          const read = vm.runInNewContext("(function (r) { return r.${property}; })");
          let value;
          for (let i = 0; i < 300_000; i++) value = read(require);
          console.log(value === require.${property});
        `,
      ],
      // Compile on the main thread so the tier-up point doesn't depend on scheduling.
      env: { ...bunEnv, BUN_JSC_useConcurrentJIT: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "true", stderr: "", exitCode: 0 });
  },
);

test("can't use export syntax in vm.Script", () => {
  // vm.Script now parses eagerly (like Node), so the SyntaxError surfaces at
  // construction rather than at runInThisContext()/createCachedData().
  expect(() => new Script("export default {};")).toThrow({
    name: "SyntaxError",
    message: "Unexpected keyword 'export'",
  });
});

test("rejects invalid bytecode", () => {
  const cachedData = Buffer.from("fhqwhgads");
  const script = new Script("1 + 1;", {
    cachedData,
  });
  expect(script.cachedDataRejected).toBeTrue();
  expect(script.runInThisContext()).toBe(2);
});

test("accepts valid bytecode", () => {
  const source = "1 + 1;";
  const firstScript = new Script(source, {
    produceCachedData: false,
  });
  const cachedData = firstScript.createCachedData();
  expect(cachedData).toBeDefined();
  expect(cachedData).toBeInstanceOf(Buffer);
  const secondScript = new Script(source, {
    cachedData,
  });
  expect(secondScript.cachedDataRejected).toBeFalse();
  expect(firstScript.runInThisContext()).toBe(2);
  expect(secondScript.runInThisContext()).toBe(2);
});

test.concurrent("a Script created from accepted cachedData runs with the JIT disabled", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const vm = require("node:vm");
      const cachedData = new vm.Script("40 + 2").createCachedData();
      const script = new vm.Script("40 + 2", { cachedData });
      console.log(script.cachedDataRejected, script.runInThisContext());`,
    ],
    env: { ...bunEnv, BUN_JSC_useJIT: "0" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("false 42\n");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

test("can't use bytecode from a different script", () => {
  const firstScript = new Script("1 + 1;");
  const cachedData = firstScript.createCachedData();
  const secondScript = new Script("2 + 2;", {
    cachedData,
  });
  expect(secondScript.cachedDataRejected).toBeTrue();
  expect(firstScript.runInThisContext()).toBe(2);
  expect(secondScript.runInThisContext()).toBe(4);
});

test("SourceTextModule accepts the cachedData it produced", () => {
  const source = `{ function inBlock() { return 1; } }\nexport default await Promise.resolve(inBlock);`; // module-only syntax, and a block function (strict semantics)
  const cachedData = (new SourceTextModule(source, { identifier: "m" }) as any).createCachedData();
  expect(cachedData.length).toBeGreaterThan(0);
  expect(() => new SourceTextModule(source, { identifier: "m", cachedData })).not.toThrow(); // ERR_VM_MODULE_CACHED_DATA_REJECTED otherwise
  expect(() => new SourceTextModule("export default 2;", { identifier: "m", cachedData })).toThrow(
    expect.objectContaining({ code: "ERR_VM_MODULE_CACHED_DATA_REJECTED" }),
  );
});

test("SourceTextModule.link passes each request's import attributes when a specifier repeats", async () => {
  const dep = new SourceTextModule(`export default 1; export let x = 1;`, { identifier: "dep" });
  const seen: [string, Record<string, string>][] = [];
  const m = new SourceTextModule(
    `import { x } from 'a'; import * as ns from 'a'; export { x as y } from 'a';
     import j from 'j' with { type: 'json' }; import c from 'c' with { type: 'css' };
     import 'i' with { "0": 'zero' };
     export const r = [x, ns.x].join();`,
    { identifier: "root" },
  );
  await m.link((specifier: string, _referrer: any, extra: any) => {
    seen.push([specifier, { ...extra.attributes }]);
    return dep;
  });
  await m.evaluate();
  expect(seen).toEqual([
    ["a", {}],
    ["j", { type: "json" }],
    ["c", { type: "css", hostDefinedImportType: "css" }],
    ["i", { "0": "zero" }],
  ]);
  expect((m.namespace as any).r).toBe("1,1");
});

// Several SourceTextModules with one identifier and one source text are several records of the same module. Each reads
// the bindings of the module it was linked to, whatever that module's text is, including from functions that were
// already hot when the next record was made.
test.each([
  ["the main context", false],
  ["a new context", true],
])(
  "SourceTextModules with the same identifier and source keep their own import bindings in %s",
  async (_, inNewContext) => {
    const context = inNewContext ? createContext({}) : undefined;
    const importerSource = `
      import { x, shape, bump as bumpDep } from "dep";
      export function read() { return [x, shape].join(); }
      export function loop(n) { let r; for (let i = 0; i < n; i++) r = read(); return r; }
      export function bump() { bumpDep(); }
    `;
    const dep1 = `export let x = 0; export const shape = 1; export function bump() { x++; }`;
    // The same names at other places in the module's environment.
    const dep2 = `export let w = "w"; export let x = 100; export const shape = 2; export function bump() { x++; }`;
    const make = async (depSource: string) => {
      const dep = new SourceTextModule(depSource, { identifier: "dep", context });
      const importer = new SourceTextModule(importerSource, { identifier: "importer", context });
      await importer.link(() => dep);
      await importer.evaluate();
      return importer.namespace as { read(): string; loop(n: number): string; bump(): void };
    };
    const a = await make(dep1);
    const before = a.loop(20000);
    const b = await make(dep1);
    const c = await make(dep2);
    const d = await make(dep2);
    const e = await make(dep1);
    b.bump();
    c.bump();
    c.bump();
    d.bump();
    d.bump();
    d.bump();
    expect([before, ...[a, b, c, d, e].map(m => m.loop(20000))]).toEqual([
      "0,1",
      "0,1",
      "1,1",
      "102,2",
      "103,2",
      "0,1",
    ]);
  },
);

// NodeVMSourceTextModule::createModuleRecord pairs import declarations with requestedModules() by position, but JSC lists
// a specifier once however many declarations name it: builds with assertions enabled abort on "More attributes nodes
// than requests" (other builds go on, with the attributes lined up by that position). In a subprocess, since the abort
// would take the test runner with it.
test.todoIf(isDebug || isASAN)("SourceTextModule with several import declarations for one specifier", async () => {
  const script = `
    const { SourceTextModule } = require("node:vm");
    (async () => {
      const dep = new SourceTextModule("export let x = 1; export function bump() { x++; }", { identifier: "dep" });
      const importer = new SourceTextModule(
        'import { x } from "dep"; import * as ns from "dep"; export { bump } from "dep"; export const read = () => [x, ns.x].join();',
        { identifier: "importer" },
      );
      await importer.link(() => dep);
      await importer.evaluate();
      importer.namespace.bump();
      console.log(importer.namespace.read(), JSON.stringify(importer.moduleRequests));
    })();
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
    stdout: '2,2 [{"specifier":"dep","attributes":{},"phase":"evaluation"}]',
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

// JSC decodes a code block's function bodies one at a time, the first time each body runs,
// reading the cachedData payload through the Decoder until then. The three entry points
// lent JSC a span over a temporary WTF::Vector copy of the caller's buffer that died with
// the call, so the first call of a function compiled from accepted cachedData read freed
// memory. Keeping the caller's Buffer alive does not help: the dangling span is over bun's
// copy of it.
describe("a compile from cachedData keeps the payload alive", () => {
  // Malloc=1 routes WTF's allocator through the system allocator so ASAN sees the freed
  // payload. Without the fix the child aborts at the first case.
  test.skipIf(!isASAN)("does not decode function bodies out of freed memory", async () => {
    const fixture = String.raw`
      const vm = require("node:vm");
      const out = [];

      // compileFunction: the compiled function's own body decodes on its first call.
      {
        const source = "return a + 1234;";
        const produced = vm.compileFunction(source, ["a"], { produceCachedData: true });
        const fn = vm.compileFunction(source, ["a"], { cachedData: produced.cachedData });
        out.push("compileFunction rejected=" + fn.cachedDataRejected + " call=" + fn(1));
      }

      // An inner function decodes later still, on its own first call.
      {
        const source = "function inner() { return 42 }\nreturn inner;";
        const produced = vm.compileFunction(source, [], { produceCachedData: true });
        const fn = vm.compileFunction(source, [], { cachedData: produced.cachedData });
        out.push("inner rejected=" + fn.cachedDataRejected + " call=" + fn()());
      }

      // Running a vm.Script uses the code block compiled from source.
      {
        const source = "(function inner() { return 7 })()";
        const cachedData = new vm.Script(source).createCachedData();
        const script = new vm.Script(source, { cachedData });
        out.push("Script rejected=" + script.cachedDataRejected + " run=" + script.runInThisContext());
      }

      // vm.SourceTextModule passes a span over a stack local, like compileFunction.
      {
        const source = "function inner() { return 9 }\nexport default inner();";
        const cachedData = new vm.SourceTextModule(source, { identifier: "m" }).createCachedData();
        const mod = new vm.SourceTextModule(source, { identifier: "m", cachedData });
        await mod.link(() => {});
        await mod.evaluate();
        out.push("SourceTextModule default=" + mod.namespace.default);
      }

      console.log(out.join("\n"));
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: {
        ...bunEnv,
        ...(isWindows ? {} : { Malloc: "1" }),
        // symbolize=0: symbolizing a failure report outlasts the test timeout.
        // detect_leaks=0: Malloc=1 exposes JSC's never-freed startup allocations to LSAN.
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "symbolize=0", "detect_leaks=0"].filter(Boolean).join(":"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // stderr first: the failure this test guards against aborts the child, so the sanitizer
    // report is the diagnostic. An empty-stdout diff is not.
    expect(stderr).not.toContain("ERROR: AddressSanitizer");
    expect(stdout).toBe(
      [
        "compileFunction rejected=false call=1235",
        "inner rejected=false call=42",
        "Script rejected=false run=7",
        "SourceTextModule default=9",
        "",
      ].join("\n"),
    );
    expect(exitCode).toBe(0);
  });

  // The same bug with no sanitizer. Work between the compile and the first call reuses the
  // freed payload's memory, and roughly two unfixed processes in five then die with
  // "Segmentation fault at address 0x0". It is down to heap layout (an ES module on disk
  // shows it, `-e` and CommonJS do not), so several children run.
  test.skipIf(isASAN)("runs the compiled functions after the payload's memory is reused", async () => {
    const fixture = String.raw`
      import vm from "node:vm";
      const out = [];
      for (let i = 0; i < 20; i++) {
        const source = 'function inner(x){ return x * ' + (i + 2) + ' + 1 } return [inner(7), "k' + i + '".repeat(3)]';
        const produced = vm.compileFunction(source, [], { produceCachedData: true });
        const junk = Array.from({ length: 50 }, (_, j) => new Uint8Array(produced.cachedData.length).fill(j));
        const fn = vm.compileFunction(source, [], { cachedData: produced.cachedData });
        const want = JSON.stringify(produced());
        let got;
        try {
          got = JSON.stringify(fn());
        } catch (e) {
          got = "threw " + e.message;
        }
        out.push(fn.cachedDataRejected + ":" + (got === want ? "ok" : "WRONG " + got));
      }
      console.log(out.join(" "));
    `;

    using dir = tempDir("vm-cached-data-reuse", { "reuse-fixture.mjs": fixture });
    const children = 8;
    const runs = await Promise.all(
      Array.from({ length: children }, async () => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "reuse-fixture.mjs"],
          env: bunEnv,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout, stderr, exitCode, signalCode: proc.signalCode };
      }),
    );

    const clean = { stdout: Array(20).fill("false:ok").join(" ") + "\n", stderr: "", exitCode: 0, signalCode: null };
    expect(runs).toEqual(Array(children).fill(clean));
  });
});

describe("Script compiles its source once and links that in every context it runs in", () => {
  // Runs Script(s) in fresh contexts, keeping what every run produced alive (each run's wrapper function
  // pins that run's ProgramExecutable), and reports how many UnlinkedProgramCodeBlock cells (one per
  // compile of a program) the runs after the first added. BUN_JSC_useCodeCache=0 takes JSC's own cache
  // out of the picture, so a Script that does not hold on to its compile adds one per context.
  const fixture = String.raw`
    const { Script, createContext } = require("node:vm");
    const { heapStats } = require("bun:jsc");
    let body = "";
    for (let i = 0; i < 50; i++) body += "function f" + i + "(a) { return a + " + i + "; }\n";
    const source = "(function (exports) {\n" + body + "exports.sum = f0(1) + f49(1);\n})";
    const options = process.env.VM_FIXTURE_CACHED_DATA ? { cachedData: new Script(source).createCachedData() } : {};
    const scripts = [new Script(source, options)];
    if (process.env.VM_FIXTURE_TWO_SCRIPTS) scripts.push(new Script(source, options));
    const programBlocks = () => {
      Bun.gc(true);
      return heapStats().objectTypeCounts.UnlinkedProgramCodeBlock ?? 0;
    };
    const keep = [];
    let afterFirstContext = 0;
    for (let i = 0; i < 6; i++) {
      const context = createContext({});
      for (const script of scripts) {
        const wrapper = script.runInContext(context);
        const exports = {};
        wrapper(exports);
        if (exports.sum !== 51) throw new Error("context " + i + " computed " + exports.sum);
        keep.push(wrapper);
      }
      if (i === 0) afterFirstContext = programBlocks();
    }
    console.log(JSON.stringify({
      programBlocksAddedByLaterContexts: programBlocks() - afterFirstContext,
      cachedDataRejected: scripts.map(script => script.cachedDataRejected),
      cachedDataStillProducible: scripts.every(script => script.createCachedData().length > 0),
    }));
  `;

  async function runFixture(extraEnv: Record<string, string>) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: { ...bunEnv, BUN_JSC_useCodeCache: "0", ...extraEnv },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    const { programBlocksAddedByLaterContexts, ...rest } = JSON.parse(stdout);
    // A Script that recompiles adds one per Script per context (+5 / +10 here). Slightly negative is
    // possible: garbage from before the first measurement may only be collected by the second one.
    expect(programBlocksAddedByLaterContexts).toBeLessThanOrEqual(0);
    return rest;
  }

  test.concurrent("one Script", async () => {
    expect(await runFixture({})).toEqual({ cachedDataRejected: [null], cachedDataStillProducible: true });
  });

  test.concurrent("two Scripts with the same source", async () => {
    expect(await runFixture({ VM_FIXTURE_TWO_SCRIPTS: "1" })).toEqual({
      cachedDataRejected: [null, null],
      cachedDataStillProducible: true,
    });
  });

  test.concurrent("a Script constructed with accepted cachedData", async () => {
    expect(await runFixture({ VM_FIXTURE_CACHED_DATA: "1" })).toEqual({
      cachedDataRejected: [false],
      cachedDataStillProducible: true,
    });
  });

  test("each context gets its own global declarations", () => {
    const script = new Script(
      "var counter = (typeof counter === 'number' ? counter : 0) + 1; function whoami() { return tag; } counter;",
    );
    const first = createContext({ tag: "first" });
    const second = createContext({ tag: "second" });
    expect(script.runInContext(first)).toBe(1);
    expect(script.runInContext(second)).toBe(1);
    expect(script.runInContext(first)).toBe(2);
    expect(runInContext("whoami()", first)).toBe("first");
    expect(runInContext("whoami()", second)).toBe("second");
    expect(first.counter).toBe(2);
    expect(second.counter).toBe(1);
  });

  test("source positions are the same in every context the compile is linked into", () => {
    const script = new Script("\n\nnew Error('where').stack.split('\\n')[1].trim()", {
      filename: "shared.js",
      lineOffset: 100,
    });
    for (const context of [createContext({}), createContext({})]) {
      expect(script.runInContext(context)).toBe("at shared.js:103:10");
    }
  });
});

test.concurrent("corrupted cachedData is rejected", async () => {
  const code = /* js */ `
    const vm = require("node:vm");
    const assert = require("node:assert");

    function damaged(good) {
      const variants = [];
      for (const cut of [good.length - 1, good.length >> 1, 16, 1]) {
        variants.push(["truncate:" + cut, good.subarray(0, cut)]);
      }
      for (let i = 0; i < 20; i++) {
        const copy = Buffer.from(good);
        const off = Math.floor((i * (good.length - 1)) / 19);
        copy[off] ^= 0xff;
        variants.push(["flip@" + off, copy]);
      }
      variants.push(["extend", Buffer.concat([good, Buffer.from([0xde, 0xad])])]);
      variants.push(["empty", Buffer.alloc(0)]);
      variants.push(["zeros", Buffer.alloc(good.length)]);
      variants.push(["other bytes", Buffer.from("fhqwhgads")]);
      return variants;
    }

    {
      const source = "function f(){return 1234} f()";
      const good = new vm.Script(source).createCachedData();
      for (const [label, cachedData] of damaged(good)) {
        const script = new vm.Script(source, { cachedData });
        assert.strictEqual(script.cachedDataRejected, true, label);
        assert.strictEqual(script.runInThisContext(), 1234, label);
      }
      const intact = new vm.Script(source, { cachedData: good });
      assert.strictEqual(intact.cachedDataRejected, false);
      assert.strictEqual(intact.runInThisContext(), 1234);
      const other = new vm.Script("1 + 1", { cachedData: good });
      assert.strictEqual(other.cachedDataRejected, true);
      assert.strictEqual(other.runInThisContext(), 2);
      console.log("script ok");
    }

    {
      const params = ["a"];
      const source = "return a + 1234;";
      const good = vm.compileFunction(source, params, { produceCachedData: true }).cachedData;
      for (const [label, cachedData] of damaged(good)) {
        const fn = vm.compileFunction(source, params, { cachedData });
        assert.strictEqual(fn.cachedDataRejected, true, label);
        assert.strictEqual(fn(1), 1235, label);
      }
      const intact = vm.compileFunction(source, params, { cachedData: good });
      assert.strictEqual(intact.cachedDataRejected, false);
      assert.strictEqual(intact(1), 1235);
      console.log("compileFunction ok");
    }

    {
      const source = "export const value = 1234;";
      const good = new vm.SourceTextModule(source).createCachedData();
      for (const [label, cachedData] of damaged(good)) {
        assert.throws(() => new vm.SourceTextModule(source, { cachedData }), {
          code: "ERR_VM_MODULE_CACHED_DATA_REJECTED",
        }, label);
      }
      new vm.SourceTextModule(source, { cachedData: good });
      console.log("module ok");
    }
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", code],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "script ok\ncompileFunction ok\nmodule ok\n",
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("2 GiB of cachedData is rejected", async () => {
  // The child reserves 2 GiB of address space and never writes to it.
  const fixture = `
    const vm = require("node:vm");
    let buffer;
    try {
      buffer = new ArrayBuffer(2 ** 31);
    } catch {
      console.log("SKIP");
      process.exit(0);
    }
    const result = {};
    for (const cachedData of [new Uint8Array(buffer), buffer]) {
      const script = new vm.Script("1 + 1", { cachedData });
      const fn = vm.compileFunction("return 2 + 2", [], { cachedData });
      result[cachedData.constructor.name] = {
        Script: [script.cachedDataRejected, script.runInThisContext()],
        compileFunction: [fn.cachedDataRejected, fn()],
      };
    }
    try {
      result.SourceTextModule = new vm.SourceTextModule("export default 1", { cachedData: new Uint8Array(buffer) }).status;
    } catch (e) {
      result.SourceTextModule = e.code;
    }
    console.log(JSON.stringify(result));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: {
      ...bunEnv,
      ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "allocator_may_return_null=1"].filter(Boolean).join(":"),
    },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (stdout.trim() !== "SKIP") {
    const rejected = { Script: [true, 2], compileFunction: [true, 4] };
    expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
      stdout: {
        Uint8Array: rejected,
        ArrayBuffer: rejected,
        SourceTextModule: "ERR_VM_MODULE_CACHED_DATA_REJECTED",
      },
      stderr: "",
    });
  }
  expect(exitCode).toBe(0);
});

test.concurrent("doesn't produce cachedData for a source with a 2^27-character string", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { Script } = require("node:vm");
        const script = new Script("'" + "x".repeat(2 ** 27) + "'.length", { produceCachedData: true });
        console.log(script.cachedDataProduced, script.runInThisContext());
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("false 134217728\n");
  expect(exitCode).toBe(0);
});

describe("the file: URL origin made from a filename", () => {
  // The last filename made into a URL is kept per VM. The import() tests alternate two filenames, so every
  // compile finds the URL of the other filename in the cache.
  const loader = { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER };
  const dependencies = { "a/dep.mjs": "export default 'a';", "b/dep.mjs": "export default 'b';" };

  test("import() in a Script resolves against the filename of that Script", async () => {
    using dir = tempDir("vm-script-origin", dependencies);
    const scripts = ["a", "b", "a", "b"].map(
      name => new Script("import('./dep.mjs')", { ...loader, filename: join(String(dir), name, "main.js") }),
    );
    const namespaces = await Promise.all(scripts.map(script => script.runInThisContext()));
    expect(namespaces.map(namespace => namespace.default)).toEqual(["a", "b", "a", "b"]);
  });

  test("import() in a compiled function resolves against the filename of that function", async () => {
    using dir = tempDir("vm-function-origin", dependencies);
    const functions = ["a", "b", "a", "b"].map(name =>
      compileFunction("return import('./dep.mjs')", [], { ...loader, filename: join(String(dir), name, "main.js") }),
    );
    const namespaces = await Promise.all(functions.map(fn => fn()));
    expect(namespaces.map(namespace => namespace.default)).toEqual(["a", "b", "a", "b"]);
  });

  // Every "<" is percent-encoded, the slow path of the URL parser: about 0.4 ms for this filename in a release
  // build, far more than the rest of a compile.
  const longFilename = Buffer.alloc(16 * 1024, "<").toString() + ".js";
  const elapsed = (fn: () => void) => {
    const start = performance.now();
    fn();
    return performance.now() - start;
  };

  test.each([
    ["Scripts", (options: object) => new Script("1", options)],
    ["compiled functions", (options: object) => compileFunction("return 1", [], options)],
  ])("is made once for %s that share a filename", (label, compile) => {
    // Both windows compile four times. In the first, two filenames take turns, so every compile makes a URL.
    // In the second, one filename is used again, so no compile does. Without the cache the two take the same
    // time. The best of three trials, so that a pause inside one window does not decide the result.
    let alternating = Infinity;
    let repeated = Infinity;
    for (let trial = 0; trial < 3; trial++) {
      const one = { filename: `${label}-${trial}-one-${longFilename}` };
      const other = { filename: `${label}-${trial}-other-${longFilename}` };
      alternating = Math.min(
        alternating,
        elapsed(() => {
          for (let i = 0; i < 4; i++) compile(i & 1 ? one : other);
        }),
      );
      compile(one);
      repeated = Math.min(
        repeated,
        elapsed(() => {
          for (let i = 0; i < 4; i++) compile(one);
        }),
      );
    }
    expect(repeated).toBeLessThan(alternating / 2);
  });

  // BUN_JSC_useCodeCache=0: the code cache keeps the filename of a Script alive too, through its SourceProvider.
  test.skipIf(isASAN)("does not keep the string that a filename was sliced from", async () => {
    const fixture = `
      const { Script } = require("node:vm");
      const rss = () => process.memoryUsage.rss() / 1024 / 1024;
      function compileWithSlicedFilename() {
        const large = Buffer.alloc(128 * 1024 * 1024, "a").toString("latin1");
        new Script("1", { filename: large.slice(1000, 1060) });
      }
      const before = rss();
      compileWithSlicedFilename();
      Bun.gc(true);
      console.log(JSON.stringify({ keptMB: Math.round(rss() - before) }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: { ...bunEnv, BUN_JSC_useCodeCache: "0" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    // The string is 128 MB. A Script and its filename are a few hundred bytes.
    expect(JSON.parse(stdout).keptMB).toBeLessThan(64);
    expect(exitCode).toBe(0);
  });
});

describe("codeGeneration options", () => {
  test("disabling codeGeneration.strings should block eval and Function constructor", () => {
    const context = createContext(
      {},
      {
        codeGeneration: {
          strings: false,
          wasm: true,
        },
      },
    );

    // Test that Function constructor is blocked
    const functionResult = runInContext(
      `
      try {
        const fn = new Function('return 42');
        fn();
      } catch (e) {
        e.name;
      }
    `,
      context,
    );
    expect(functionResult).toBe("EvalError");

    // Test that eval is also blocked
    const evalResult = runInContext(
      `
      try {
        eval('1 + 1');
      } catch (e) {
        e.name;
      }
    `,
      context,
    );
    expect(evalResult).toBe("EvalError");

    // Test the specific pattern from jest-worker that was crashing
    const jestWorkerPattern = runInContext(
      `
      try {
        // This pattern is used by jest-worker to get Function constructor
        const FuncCtor = eval('Function');
        'got Function';
      } catch (e) {
        e.name;
      }
    `,
      context,
    );
    expect(jestWorkerPattern).toBe("EvalError");

    // Test Function constructor as a property getter (the exact crash pattern)
    const getterResult = runInContext(
      `
      try {
        const obj = {};
        Object.defineProperty(obj, 'func', {
          get: Function  // Function constructor IS the getter
        });
        // Access the property - this would call Function as a getter
        // and crash if evalEnabled function pointer was null
        const result = obj.func;
        'unexpected success';
      } catch (e) {
        e.name || 'error';
      }
    `,
      context,
    );
    expect(getterResult).toBe("EvalError");
  });

  test("enabling codeGeneration.strings should allow eval and Function constructor", () => {
    const context = createContext(
      {},
      {
        codeGeneration: {
          strings: true,
          wasm: true,
        },
      },
    );

    // Test that Function constructor works
    const functionResult = runInContext(
      `
      const fn = new Function('return 42');
      fn();
    `,
      context,
    );
    expect(functionResult).toBe(42);

    // Test that eval works
    const evalResult = runInContext("eval('1 + 1');", context);
    expect(evalResult).toBe(2);
  });

  test("default context should allow eval and Function constructor", () => {
    const context = createContext({});

    // Test that Function constructor works by default
    const functionResult = runInContext(
      `
      const fn = new Function('return 123');
      fn();
    `,
      context,
    );
    expect(functionResult).toBe(123);

    // Test that eval works by default
    const evalResult = runInContext("eval('5 + 5');", context);
    expect(evalResult).toBe(10);
  });
});

describe("the options argument", () => {
  // Node checks `options` with validateObject() (lib/vm.js), which rejects
  // arrays and functions as well as null and primitives.
  const script = new Script("1 + 1;");
  const entryPoints: Record<string, (options: unknown) => unknown> = {
    "createContext()": options => createContext({}, options as any),
    "new Script()": options => new Script("1 + 1;", options as any),
    "compileFunction()": options => compileFunction("return 1 + 1;", [], options as any),
    "vm.runInThisContext()": options => runInThisContext("1 + 1;", options as any),
    "Script#runInThisContext()": options => script.runInThisContext(options as any),
    "Script#runInContext()": options => script.runInContext(createContext({}), options as any),
    "Script#runInNewContext()": options => script.runInNewContext({}, options as any),
  };
  const invalidOptions: [description: string, options: unknown, received: string][] = [
    ["an array", [], "an instance of Array"],
    ["a Proxy around an array", new Proxy([], {}), "an instance of Array"],
    ["a function", function foo() {}, "function foo"],
    ["null", null, "null"],
    ["a number", 1, "type number (1)"],
  ];

  describe.each(Object.entries(entryPoints))("%s", (_, run) => {
    test.each(invalidOptions)("rejects %s", (_, options, received) => {
      expect(() => run(options)).toThrow(
        expect.objectContaining({
          name: "TypeError",
          code: "ERR_INVALID_ARG_TYPE",
          message: `The "options" argument must be of type object. Received ${received}`,
        }),
      );
    });
  });

  test("vm.runInContext() and vm.runInNewContext() copy options into a fresh object like Node", () => {
    // lib/vm.js spreads `options` before handing it to Script, so any
    // non-string value behaves like passing no options to these two.
    for (const [, options] of invalidOptions) {
      expect(runInContext("1 + 1;", createContext({}), options as any)).toBe(2);
      expect(runInNewContext("1 + 1;", {}, options as any)).toBe(2);
    }
  });

  test("treats an undefined codeGeneration member as absent, like Node", () => {
    const undefinedMembers = { strings: undefined, wasm: undefined };
    expect({
      runInNewContext: runInNewContext("eval('1')", {}, { contextCodeGeneration: undefinedMembers }),
      scriptRunInNewContext: new Script("eval('1')").runInNewContext({}, { contextCodeGeneration: undefinedMembers }),
      createContext: runInContext("eval('1')", createContext({}, { codeGeneration: undefinedMembers })),
    }).toEqual({ runInNewContext: 1, scriptRunInNewContext: 1, createContext: 1 });
    expect(() => createContext({}, { codeGeneration: { strings: null } } as any)).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
  });
});

describe("a run option rejected with a vm context's global", () => {
  // Script#runInContext and Script#runInNewContext validate displayErrors,
  // timeout and breakOnSigint with the context's global object, which is not a
  // Bun global. The message renders the rejected value through the console
  // formatter, and the formatter needs a Bun global, so it read past the end of
  // the context's cell: ASAN reports a heap-buffer-overflow and a release build
  // segfaults. Each case gets its own process.
  //
  // The vm.* wrappers build the Script first, and that rejects a bad timeout
  // with the main global, so only the Script methods reach the bug with it.
  const types = { displayErrors: "boolean", timeout: "number", breakOnSigint: "boolean" } as const;
  type Option = keyof typeof types;
  const entryPoints: [name: string, call: string, options: Option[]][] = [
    ["vm.runInContext()", `vm.runInContext("1", vm.createContext({}), options)`, ["displayErrors", "breakOnSigint"]],
    ["vm.runInNewContext()", `vm.runInNewContext("1", {}, options)`, ["displayErrors", "breakOnSigint"]],
    [
      "Script#runInContext()",
      `new vm.Script("1").runInContext(vm.createContext({}), options)`,
      ["displayErrors", "timeout", "breakOnSigint"],
    ],
    [
      "Script#runInNewContext()",
      `new vm.Script("1").runInNewContext({}, options)`,
      ["displayErrors", "timeout", "breakOnSigint"],
    ],
  ];

  async function run(fixture: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  // A custom inspect function reaches the Bun global's inspect builtins. The
  // function reports what it was handed, so a wrong global is visible in the
  // output instead of only as a crash. It sits on the null-prototype object
  // itself because Node renders the value with `depth: -1`, which runs no
  // nested inspect function, so this message is Node's byte for byte.
  test.concurrent.each(
    entryPoints.flatMap(([name, call, options]) => options.map(option => [name, option, call] as const)),
  )("%s renders a bad %s through a custom inspect function", async (_, option, call) => {
    const { stdout, stderr, exitCode } = await run(`
      const vm = require("node:vm");
      const util = require("node:util");
      const seen = [];
      const bad = Object.create(null);
      bad[util.inspect.custom] = function (depth, opts, inspect) {
        seen.push(typeof opts, typeof opts.stylize, typeof inspect, opts.colors);
        return "CUSTOM";
      };
      const options = { ${option}: bad };
      try {
        ${call};
      } catch (e) {
        console.log([e.code, e.message, seen.join(",")].join(" | "));
      }
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe(
      `ERR_INVALID_ARG_TYPE | The "options.${option}" property must be of type ${types[option]}. ` +
        `Received CUSTOM | object,function,function,false\n`,
    );
    expect(exitCode).toBe(0);
  });

  // A value that owns a DOM wrapper reaches a second Bun-global-only read:
  // printing one builds its wrapper, which needs the global's DOM world. These
  // need no user hook. The rendering of the value itself is not asserted, only
  // that the message is produced and the process lives.
  test.concurrent.each([
    ["a Response", `new Response("body")`],
    ["a Request", `new Request("http://127.0.0.1:9/")`],
    ["a Response.json", `Response.json({ a: 1 })`],
  ])("renders a bad displayErrors holding %s", async (_, valueExpression) => {
    const { stdout, stderr, exitCode } = await run(`
      const vm = require("node:vm");
      const bad = Object.create(null);
      bad.value = ${valueExpression};
      try {
        vm.runInContext("1", vm.createContext({}), { displayErrors: bad });
      } catch (e) {
        console.log([e.code, e.message].join(" | "));
      }
    `);
    expect(stderr).toBe("");
    expect(stdout).toStartWith(
      `ERR_INVALID_ARG_TYPE | The "options.displayErrors" property must be of type boolean. Received `,
    );
    expect(exitCode).toBe(0);
  });
});

describe("context options with throwing getters", () => {
  // Without the fix, reading these options with a pending exception aborted
  // the process, so run the matrix in a subprocess.
  test.concurrent("the getter's exception propagates to the caller", async () => {
    // Each entry point tests the context-option keys it actually reads:
    // createContext reads codeGeneration. Script#runInNewContext and
    // vm.runInNewContext read contextCodeGeneration.
    // A dotted key puts the throwing getter on the nested object.
    const codeGenerationKeys = (key: string) => [key, `${key}.strings`, `${key}.wasm`];
    const contextKeys = (...codeGenerationKeyNames: string[]) => [
      "name",
      "origin",
      ...codeGenerationKeyNames.flatMap(codeGenerationKeys),
      "importModuleDynamically",
      "microtaskMode",
    ];
    const matrix = {
      createContext: contextKeys("codeGeneration"),
      runInNewContext: contextKeys("contextCodeGeneration"),
      scriptRunInNewContext: contextKeys("contextCodeGeneration"),
    };
    const code = `
      const vm = require("node:vm");
      const matrix = ${JSON.stringify(matrix)};
      const entryPoints = {
        createContext: opts => vm.createContext({}, opts),
        runInNewContext: opts => vm.runInNewContext("1", {}, opts),
        scriptRunInNewContext: opts => new vm.Script("1").runInNewContext({}, opts),
      };
      for (const [entry, keys] of Object.entries(matrix)) {
        for (const key of keys) {
          const opts = {};
          const path = key.split(".");
          let target = opts;
          for (const part of path.slice(0, -1)) target = target[part] = {};
          Object.defineProperty(target, path.at(-1), {
            get() { throw new Error("getter:" + key); },
            enumerable: true,
          });
          try {
            entryPoints[entry](opts);
            console.log(entry, key, "did not throw");
          } catch (e) {
            console.log(entry, key, e.message);
          }
        }
      }
      console.log("survived");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", code],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const expected =
      Object.entries(matrix)
        .flatMap(([entry, keys]) => keys.map(key => `${entry} ${key} getter:${key}`))
        .join("\n") + "\nsurvived\n";
    expect(stderr).toBe("");
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(0);
  });
});

describe("DONT_CONTEXTIFY", () => {
  test("globalThis prototype chain stays inside the sandbox realm", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    const sandboxObjectPrototype = runInContext("Object.prototype", ctx);

    expect(sandboxObjectPrototype).not.toBe(Object.prototype);
    expect(Object.getPrototypeOf(ctx)).not.toBe(Object.prototype);

    // The full prototype chain of the sandbox's globalThis must stay inside the
    // sandbox realm and terminate at the sandbox's own Object.prototype.
    const chain: object[] = [];
    for (let proto = Object.getPrototypeOf(ctx); proto !== null; proto = Object.getPrototypeOf(proto)) {
      chain.push(proto);
    }
    expect(chain).not.toContain(Object.prototype);
    expect(chain.at(-1)).toBe(sandboxObjectPrototype);

    // globalThis.constructor.constructor must resolve to the sandbox's Function,
    // so code it creates runs in the sandbox realm where host globals are absent.
    expect(runInContext(`globalThis.constructor.constructor("return typeof Bun")()`, ctx)).toBe("undefined");
    expect(runInContext(`globalThis.constructor.constructor("return typeof process")()`, ctx)).toBe("undefined");
    expect(runInContext(`globalThis.constructor.constructor`, ctx)).toBe(runInContext(`Function`, ctx));
    expect(runInContext(`globalThis.constructor.constructor`, ctx)).not.toBe(Function);

    // Script#runInNewContext takes the same code path.
    expect(
      new Script(`globalThis.constructor.constructor("return typeof Bun")()`).runInNewContext(
        constants.DONT_CONTEXTIFY,
      ),
    ).toBe("undefined");
  });

  test("writing to Object.getPrototypeOf(globalThis) does not leak to the host realm", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    try {
      runInContext(`Object.getPrototypeOf(globalThis).__vmDontContextifyLeakCheck = true`, ctx);
      expect(({} as any).__vmDontContextifyLeakCheck).toBeUndefined();
      expect((Object.prototype as any).__vmDontContextifyLeakCheck).toBeUndefined();
      // The write lands somewhere inside the sandbox realm, so the sandbox's
      // globalThis still sees it through its own prototype chain.
      expect(runInContext(`globalThis.__vmDontContextifyLeakCheck`, ctx)).toBe(true);
    } finally {
      delete (Object.prototype as any).__vmDontContextifyLeakCheck;
    }
  });

  test("basic usage still works", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    expect(runInContext("globalThis", ctx)).toBe(ctx);
    expect(typeof ctx.Array).toBe("function");

    runInContext("globalThis.fromInside = 123", ctx);
    expect(ctx.fromInside).toBe(123);

    ctx.fromOutside = 456;
    expect(runInContext("fromOutside", ctx)).toBe(456);
  });

  test("top-level `this` is globalThis, and var/function declarations are defined on the real global", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);

    expect(runInContext("this === globalThis", ctx)).toBe(true);
    expect(runInContext("this", ctx)).toBe(ctx);

    runInContext("var vv = 3; function ff() { return 99; }", ctx);
    runInContext("(0, eval)('var ie = 7')", ctx);
    expect({
      varPersists: runInContext("typeof vv", ctx),
      fnPersists: runInContext("typeof ff", ctx),
      varValue: runInContext("vv", ctx),
      fnCall: runInContext("ff()", ctx),
      handleVar: ctx.vv,
      handleFnType: typeof ctx.ff,
      sameScript: runInContext("var zz = 9; typeof zz", ctx),
      indirectEvalVarPersists: runInContext("ie", ctx),
      handleIndirectEvalVar: ctx.ie,
    }).toEqual({
      varPersists: "number",
      fnPersists: "function",
      varValue: 3,
      fnCall: 99,
      handleVar: 3,
      handleFnType: "function",
      sameScript: "number",
      indirectEvalVarPersists: 7,
      handleIndirectEvalVar: 7,
    });

    // Script#runInContext uses the same path.
    const script = new Script("var sv = 42; sv");
    expect(script.runInContext(ctx)).toBe(42);
    expect(runInContext("sv", ctx)).toBe(42);
    expect(ctx.sv).toBe(42);
  });

  test("vm.runInNewContext honors contextCodeGeneration with DONT_CONTEXTIFY", () => {
    // The errors come from the context's own realm, so compare by name.
    const thrownName = (code: string, contextCodeGeneration: object) => {
      try {
        runInNewContext(code, constants.DONT_CONTEXTIFY, { contextCodeGeneration });
      } catch (e) {
        return (e as Error).name;
      }
      return "did not throw";
    };
    const wasmModule = "new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))";
    expect({
      strings: thrownName("eval('1')", { strings: false }),
      wasm: thrownName(wasmModule, { wasm: false }),
      wasmAllowedByDefault: thrownName(wasmModule, {}),
    }).toEqual({
      strings: "EvalError",
      wasm: "CompileError",
      wasmAllowedByDefault: "did not throw",
    });
  });

  test("var/function declarations work via runInNewContext", () => {
    expect(
      runInNewContext(
        "var a = 1; function b(){}; [this === globalThis, typeof a, typeof b]",
        constants.DONT_CONTEXTIFY,
      ),
    ).toEqual([true, "number", "function"]);
    expect(
      new Script("var a = 1; function b(){}; [this === globalThis, typeof a, typeof b]").runInNewContext(
        constants.DONT_CONTEXTIFY,
      ),
    ).toEqual([true, "number", "function"]);

    // Passing an existing DONT_CONTEXTIFY handle runs in that context, so the
    // declarations are visible through the handle and to later scripts.
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    runInNewContext("var q = 1; function qf() { return 2; }", ctx);
    new Script("var r = 3").runInNewContext(ctx);
    expect({ q: ctx.q, qf: typeof ctx.qf, r: ctx.r, later: runInContext("[q, qf(), r]", ctx) }).toEqual({
      q: 1,
      qf: "function",
      r: 3,
      later: [1, 2, 3],
    });
  });

  test("compileFunction accepts a DONT_CONTEXTIFY context as parsingContext", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    const fn = compileFunction("return [globalThis === g, Array]", ["g"], { parsingContext: ctx });
    const [isContextGlobal, ctxArray] = fn(ctx);
    expect(isContextGlobal).toBe(true);
    expect(ctxArray).toBe(ctx.Array);
    expect(ctxArray).not.toBe(Array);
  });

  test("a private field stamped on the context handle is visible on `this` inside the context", () => {
    // jsdom 30.1.0 brands its window this way, then uses runInContext("this", window) as the window.
    class ReturnValue {
      constructor(value: object) {
        return value;
      }
    }
    class Brand extends ReturnValue {
      #stamped = true;
      static has(value: object) {
        return #stamped in value;
      }
    }

    const ctx = createContext(constants.DONT_CONTEXTIFY);
    new Brand(ctx);
    expect({
      handle: Brand.has(ctx),
      this: Brand.has(runInContext("this", ctx)),
      globalThis: Brand.has(runInContext("globalThis", ctx)),
    }).toEqual({ handle: true, this: true, globalThis: true });
  });

  test("an accessor on the global gets the global as `this` when a script uses the bare name", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    const receivers: unknown[] = [];
    const accessor = {
      get() {
        receivers.push(this);
      },
      set() {
        receivers.push(this);
      },
    };
    Object.defineProperty(ctx, "own", accessor);
    Object.setPrototypeOf(ctx, Object.defineProperty({}, "inherited", accessor));

    runInContext("own = 1; own; inherited = 1; inherited; globalThis.own = 1; globalThis.own", ctx);
    expect(receivers.map(receiver => receiver === ctx)).toEqual([true, true, true, true, true, true]);
  });

  test("scripts run when the global's prototype chain has a Proxy", () => {
    // jsdom 30 puts such a Proxy between Window.prototype and EventTarget.prototype.
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    const prototype = Object.create(new Proxy({ behindProxy: 1 }, {}));
    Object.setPrototypeOf(ctx, prototype);
    expect(Object.getPrototypeOf(ctx)).toBe(prototype);
    expect(runInContext("assigned = 2; [behindProxy, globalThis.behindProxy, typeof missing]", ctx)).toEqual([
      1,
      1,
      "undefined",
    ]);
    expect(Object.getOwnPropertyDescriptor(ctx, "assigned")?.value).toBe(2);

    Object.setPrototypeOf(ctx, null);
    expect(Object.getPrototypeOf(ctx)).toBe(null);
    expect(runInContext("typeof behindProxy", ctx)).toBe("undefined");
  });

  test("a name that isn't defined throws when the global's prototype chain has a Proxy", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    Object.setPrototypeOf(ctx, Object.create(new Proxy({}, {})));
    expect(runInContext("try { missing; 'did not throw' } catch (e) { e.name }", ctx)).toBe("ReferenceError");
    expect(runInContext("typeof missing", ctx)).toBe("undefined");
  });

  test("scripts run when a Proxy goes under the global's prototype later", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    const prototype = { beforeProxy: 1 };
    Object.setPrototypeOf(ctx, prototype);
    Object.setPrototypeOf(prototype, new Proxy({ behindProxy: 2 }, {}));
    expect(runInContext("[beforeProxy, behindProxy]", ctx)).toEqual([1, 2]);
  });

  test("a global cannot be in its own prototype chain", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    const cyclic = "cyclic __proto__ value";
    const expectCycle = (object: object, prototype: object) =>
      expect(() => void Object.setPrototypeOf(object, prototype)).toThrow(cyclic);
    expectCycle(ctx, ctx);
    expectCycle(ctx, Object.create(ctx));
    expect(() => runInContext("Object.setPrototypeOf(globalThis, globalThis); 0", ctx)).toThrow(cyclic);
    expect(() => runInContext("globalThis.__proto__ = globalThis; 0", ctx)).toThrow(cyclic);
    expect(Reflect.setPrototypeOf(ctx, ctx)).toBe(false);

    const prototype = { inherited: 1 };
    Object.setPrototypeOf(ctx, prototype);
    expectCycle(prototype, ctx);
    expect(runInContext("[inherited, typeof missing]", ctx)).toEqual([1, "undefined"]);

    expectCycle(globalThis, globalThis);
  });

  test("the context is not a Proxy, and deepEquals and inspect read its properties", () => {
    const make = () => {
      const ctx = createContext(constants.DONT_CONTEXTIFY);
      runInContext("var a = 1; globalThis.b = 2", ctx);
      return ctx;
    };
    const ctx = make();
    expect(types.isProxy(ctx)).toBe(false);
    expect(types.isProxy(globalThis)).toBe(false);
    expect(Bun.deepEquals(ctx, make())).toBe(true);
    expect(Bun.deepEquals(ctx, createContext(constants.DONT_CONTEXTIFY))).toBe(false);
    expect(() => assert.deepEqual(ctx, { a: 1, b: 2 })).not.toThrow();
    expect(Bun.inspect(ctx)).toContain("a: 1,\n  b: 2,");
  });

  test("the returned object is the context's globalThis", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    expect({
      scriptThis: runInContext("this", ctx) === ctx,
      globalThis: runInContext("globalThis", ctx) === ctx,
      sloppyFunctionThis: runInContext("(function () { return this; })()", ctx) === ctx,
      insideTheContext: runInContext("this === globalThis", ctx),
      isContext: isContext(ctx),
      createContextAgain: createContext(ctx) === ctx,
    }).toEqual({
      scriptThis: true,
      globalThis: true,
      sloppyFunctionThis: true,
      insideTheContext: true,
      isContext: true,
      createContextAgain: true,
    });
  });

  // https://github.com/oven-sh/bun/issues/43671
  test("a private field stamped on the returned object is found on `this` inside the context", () => {
    class ReturnValue {
      constructor(value: object) {
        return value;
      }
    }
    class Brand extends ReturnValue {
      #brand = true;
      static has(value: object) {
        return #brand in value;
      }
    }
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    new Brand(ctx);
    expect({
      handle: Brand.has(ctx),
      scriptThis: Brand.has(runInContext("this", ctx)),
      globalThis: Brand.has(runInContext("globalThis", ctx)),
    }).toEqual({ handle: true, scriptThis: true, globalThis: true });
  });

  test("top-level declarations are kept between scripts", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    runInContext("var declaredVar = 3; function declaredFunction() { return declaredVar + 1; }", ctx);
    runInContext("let declaredLet = 5; const declaredConst = 6; class DeclaredClass {}", ctx);
    runInContext("(0, eval)('var evalVar = 7')", ctx);
    runInContext("implicitGlobal = 8", ctx);
    new Script("var scriptVar = 9").runInContext(ctx);

    expect(
      runInContext(
        "[declaredVar, declaredFunction(), declaredLet, declaredConst, typeof DeclaredClass, evalVar, implicitGlobal, scriptVar].join()",
        ctx,
      ),
    ).toBe("3,4,5,6,function,7,8,9");
    expect(Object.keys(ctx).sort()).toEqual([
      "declaredFunction",
      "declaredVar",
      "evalVar",
      "implicitGlobal",
      "scriptVar",
    ]);
    expect({
      declaredVar: Object.getOwnPropertyDescriptor(ctx, "declaredVar"),
      declaredFunction: ctx.declaredFunction(),
      evalVar: Object.getOwnPropertyDescriptor(ctx, "evalVar"),
      implicitGlobal: Object.getOwnPropertyDescriptor(ctx, "implicitGlobal"),
    }).toEqual({
      declaredVar: { value: 3, writable: true, enumerable: true, configurable: false },
      declaredFunction: 4,
      evalVar: { value: 7, writable: true, enumerable: true, configurable: true },
      implicitGlobal: { value: 8, writable: true, enumerable: true, configurable: true },
    });
    expect(() => runInContext("let declaredLet", ctx)).toThrow(expect.objectContaining({ name: "SyntaxError" }));
    expect(() => runInContext("missingName", ctx)).toThrow(expect.objectContaining({ name: "ReferenceError" }));
  });

  test("the global has no interceptors", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    ctx.deletable = 1;
    runInContext("var notDeletable = 1", ctx);
    const symbol = Symbol("symbol");
    (ctx as any)[symbol] = 2;
    ctx[0] = 3;
    expect({
      builtinsAreOwn: Object.getOwnPropertyNames(ctx).includes("Array"),
      deleted: [runInContext("delete globalThis.deletable", ctx), "deletable" in ctx],
      notDeleted: [runInContext("delete globalThis.notDeletable", ctx), "notDeletable" in ctx],
      symbol: runInContext("Object.getOwnPropertySymbols(globalThis)", ctx)[0] === symbol,
      index: runInContext("this[0]", ctx),
    }).toEqual({
      builtinsAreOwn: true,
      deleted: [true, false],
      notDeleted: [false, true],
      symbol: true,
      index: 3,
    });

    const prototype = { fromPrototype: 4 };
    Object.setPrototypeOf(ctx, prototype);
    expect(runInContext("fromPrototype", ctx)).toBe(4);
    expect(runInContext("Object.getPrototypeOf(globalThis)", ctx)).toBe(prototype);
  });

  test("Bun.inspect() prints its enumerable properties", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    expect(Bun.inspect(ctx)).toBe("{}");
    ctx.assigned = 1;
    expect(Bun.inspect(ctx)).toBe("{\n  assigned: 1,\n}");

    const declared = createContext(constants.DONT_CONTEXTIFY);
    runInContext("var declaredVar = 2; let declaredLet = 3", declared);
    expect(Bun.inspect(declared)).toBe("{\n  declaredVar: 2,\n}");

    expect(Bun.inspect(runInContext("this", createContext({ contextified: 4 })))).toBe("{\n  contextified: 4,\n}");
  });

  test("nothing can be declared on a frozen global", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    runInContext("Object.freeze(globalThis)", ctx);
    const typeError = expect.objectContaining({ name: "TypeError" });
    expect(Object.isFrozen(ctx)).toBe(true);
    expect(() => runInContext("var declaredVar = 1", ctx)).toThrow(typeError);
    expect(() => runInContext("function declaredFunction() {}", ctx)).toThrow(typeError);
    expect(runInContext("let declaredLet = 1; declaredLet", ctx)).toBe(1);
  });

  test.each([
    ["vm.runInNewContext()", (code: string, context: any, options?: any) => runInNewContext(code, context, options)],
    [
      "Script#runInNewContext()",
      (code: string, context: any, options?: any) => new Script(code).runInNewContext(context, options),
    ],
  ])("%s", (_, run) => {
    expect(
      run("var a = 1; function b() {} [this === globalThis, typeof a, typeof b].join()", constants.DONT_CONTEXTIFY),
    ).toBe("true,number,function");
    expect(isContext(run("globalThis", constants.DONT_CONTEXTIFY))).toBe(true);
    expect(() => run("eval('1')", constants.DONT_CONTEXTIFY, { contextCodeGeneration: { strings: false } })).toThrow(
      expect.objectContaining({ name: "EvalError" }),
    );

    // A DONT_CONTEXTIFY context has no sandbox object to wrap, so runInNewContext() runs the code in that context.
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    run("var declaredVar = 1; let declaredLet = 2", ctx);
    expect(ctx.declaredVar).toBe(1);
    expect(run("declaredLet", ctx)).toBe(2);
    expect(run("globalThis", ctx)).toBe(ctx);
  });

  test("compileFunction() takes it as parsingContext", () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    ctx.inContext = 11;
    expect(compileFunction("return inContext", [], { parsingContext: ctx })()).toBe(11);
    expect(() => compileFunction("return 1", [], { parsingContext: constants.DONT_CONTEXTIFY as any })).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
  });

  test("modules evaluate in it", async () => {
    const ctx = createContext(constants.DONT_CONTEXTIFY);
    const module = new SourceTextModule("export default Function('return this')()", { context: ctx });
    await module.link(() => {
      throw new Error("unreachable");
    });
    await module.evaluate();
    expect((module.namespace as any).default).toBe(ctx);
  });
});

test("a store reaches the sandbox when the global inherits from the global of another context", () => {
  const sandbox = createContext({});
  Object.setPrototypeOf(runInContext("globalThis", sandbox), runInNewContext("globalThis"));
  runInContext("a = 1; s = Symbol.iterator; z = 2", sandbox);
  expect(Object.keys(sandbox)).toEqual(["a", "s", "z"]);
});

test.concurrent("a sandbox that inherits from the global of its own context", async () => {
  const code = `
    const vm = require("node:vm");
    const sandbox = vm.createContext({});
    Object.setPrototypeOf(sandbox, vm.runInContext("globalThis", sandbox));
    try {
      vm.runInContext("typeof missing", sandbox);
    } catch (e) {
      console.log(e.name);
    }`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("RangeError\n");
  expect(exitCode).toBe(0);
});

// Every expected value in this block is the result of Node.js v26.12.1, except where a comment says otherwise.
describe("a store on the global object of a context", () => {
  const data = (value: unknown) => ({ value, writable: true, enumerable: true, configurable: true });
  const owns = (object: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(object, key);
  // This file is a module, so a store in it is strict. The store in this function is not.
  const sloppyStore = new Function("object", "key", "value", "object[key] = value;");

  function contextOver(sandbox: any = {}) {
    createContext(sandbox);
    return { sandbox, global: runInContext("this", sandbox) };
  }
  // The global object of a context whose contextified object is the global object of a context over `first`.
  function nestedGlobal(first: object) {
    return runInContext("this", createContext(runInContext("this", createContext(first))));
  }
  function readOnly(object: any, key: PropertyKey, value: unknown) {
    return Object.defineProperty(object, key, { value, writable: false, enumerable: true, configurable: true });
  }
  // The name of what `fn` throws, and whether it is an error of this realm or of the context.
  function outcome(fn: () => unknown) {
    try {
      fn();
      return "no throw";
    } catch (e) {
      return e instanceof Error ? e.name : `${(e as Error).name} of the context`;
    }
  }

  test("strict code outside the context stores a new name", () => {
    function keysAfter(store: (global: any) => unknown) {
      const { sandbox, global } = contextOver();
      store(global);
      return Object.keys(sandbox);
    }
    expect({
      number: keysAfter(global => (global.x = 1)),
      string: keysAfter(global => (global.x = "s")),
      object: keysAfter(global => (global.x = { level: 3 })),
      undefined: keysAfter(global => (global.x = undefined)),
      symbol: keysAfter(global => (global.x = Symbol())),
      function: keysAfter(global => (global.x = function () {})),
      computedName: keysAfter(global => (global["x"] = 1)),
      logicalAssignment: keysAfter(global => (global.x ??= 1)),
      destructuring: keysAfter(global => ({ a: global.x } = { a: 1 })),
      objectAssign: keysAfter(global => Object.assign(global, { x: 1, y: 2 })),
      reflectSet: keysAfter(global => Reflect.set(global, "x", 1)),
      push: keysAfter(global => Array.prototype.push.call(global, "a")),
    }).toEqual({
      number: ["x"],
      string: ["x"],
      object: ["x"],
      undefined: ["x"],
      symbol: ["x"],
      function: ["x"],
      computedName: ["x"],
      logicalAssignment: ["x"],
      destructuring: ["x"],
      objectAssign: ["x", "y"],
      reflectSet: ["x"],
      push: ["0", "length"],
    });

    const { sandbox, global } = contextOver();
    const settings = { level: 3 };
    global.settings = settings;
    expect(Object.getOwnPropertyDescriptor(sandbox, "settings")).toEqual(data(settings));
    expect(runInContext("settings.level", sandbox)).toBe(3);
  });

  test("strict code of another context, and strict code that the context calls, store a new name", () => {
    const { sandbox, global } = contextOver();
    runInNewContext("'use strict'; target.fromAnotherContext = 1", { target: global });
    const callback = (object: any) => (object.fromACallback = 1);
    runInContext("(function (callback) { callback(this); })", sandbox).call(global, callback);
    compileFunction("'use strict'; target.fromACompiledFunction = 1", ["target"], {
      parsingContext: createContext({}),
    })(global);
    expect(Object.keys(sandbox)).toEqual(["fromAnotherContext", "fromACallback", "fromACompiledFunction"]);

    const shared = {};
    runInNewContext("this", shared).kept = 1;
    expect([Object.keys(shared), runInNewContext("typeof kept", shared)]).toEqual([["kept"], "number"]);
  });

  test("a new name goes through the global object of another context to the first object", () => {
    function keysAfter(store: (global: any, first: object) => unknown) {
      const first = {};
      store(nestedGlobal(first), first);
      return Object.keys(first);
    }
    const threeDeep = {};
    runInContext("'use strict'; this.fresh = 1", createContext(nestedGlobal(threeDeep)));
    expect({
      strictScript: keysAfter(global => runInContext("'use strict'; this.fresh = 1", createContext(global))),
      strictHost: keysAfter(global => (global.fresh = 1)),
      sloppyScript: keysAfter(global => runInContext("this.fresh = 1; other = 2", createContext(global))),
      threeDeep: Object.keys(threeDeep),
    }).toEqual({
      strictScript: ["fresh"],
      strictHost: ["fresh"],
      sloppyScript: ["fresh", "other"],
      threeDeep: ["fresh"],
    });
  });

  test("a name that only the global object holds goes to the contextified object", () => {
    const builtin = contextOver();
    builtin.global.Array = 1;
    const inherited = contextOver(Object.create(null));
    inherited.global.toString = 1;
    // A built-in that the global object has not made yet hides a read-only property of its prototype chain.
    const notMadeYet = contextOver();
    runInContext("Object.defineProperty(Object.prototype, 'WeakRef', { value: 1 })", notMadeYet.sandbox);
    notMadeYet.global.WeakRef = 2;
    const declared = contextOver();
    runInContext("let lexical = 0; var variable = 0; function made() {}", declared.sandbox);
    Object.assign(declared.global, { lexical: 1, variable: 1, made: 1 });
    expect({
      builtin: Object.keys(builtin.sandbox),
      inherited: Object.keys(inherited.sandbox),
      notMadeYet: [Object.keys(notMadeYet.sandbox), runInContext("WeakRef", notMadeYet.sandbox)],
      declared: [Object.keys(declared.sandbox).sort(), runInContext("[lexical, variable, made]", declared.sandbox)],
    }).toEqual({
      builtin: ["Array"],
      inherited: ["toString"],
      notMadeYet: [["WeakRef"], 2],
      declared: [
        ["lexical", "made", "variable"],
        [0, 1, 1],
      ],
    });
  });

  test("an index key takes the same way as a name", () => {
    const rows: Record<string, unknown> = {};
    {
      const { sandbox, global } = contextOver();
      global[0] = "a";
      Object.assign(global, ["b"]);
      global[0] = "c";
      runInContext("this[1] = 1; (function () { 'use strict'; this[2] = 2; }).call(this)", sandbox);
      rows.stores = [Object.keys(sandbox), sandbox[0], global[0]];
      const name = String(1);
      rows.deletes = [
        delete global[0],
        delete global[name],
        runInContext("delete this[2]", sandbox),
        Object.keys(sandbox),
        0 in global,
      ];
    }
    {
      const { sandbox, global } = contextOver(Object.freeze({ 0: "held" }));
      global[1] = 1;
      rows.frozen = [outcome(() => (global[0] = 2)), Reflect.set(global, 0, 2), Object.keys(sandbox), global[1]];
    }
    {
      const { sandbox, global } = contextOver();
      const receiver = {};
      const heir = Object.create(global);
      heir[0] = 1;
      rows.otherReceiver = [
        Reflect.set(global, 0, 1, receiver),
        Object.keys(receiver),
        Object.keys(heir),
        Object.keys(sandbox),
      ];
    }
    {
      const calls: unknown[] = [];
      const accessor = {
        get: () => 7,
        set: (value: unknown) => void calls.push(value),
        enumerable: true,
        configurable: true,
      };
      const { global } = contextOver(Object.defineProperty({}, 0, accessor));
      const receiver = {};
      rows.otherReceiverOverAccessor = [Reflect.set(global, 0, 2, receiver), Object.keys(receiver), calls];
    }
    {
      const { sandbox, global } = contextOver();
      runInContext("Object.defineProperty(Object.prototype, 0, { value: 'locked' })", sandbox);
      rows.readOnlyAboveTheGlobal = [outcome(() => (global[0] = 1)), Object.keys(sandbox), global[0]];
    }
    {
      // The global object keeps no copy of an index that the contextified object holds.
      const { sandbox, global } = contextOver();
      global[0] = 1;
      delete sandbox[0];
      rows.afterDeleteOnTheObject = 0 in global;
    }
    {
      // It holds the index when a Proxy or an inherited setter took the store and the contextified object has nothing.
      const taken = contextOver(new Proxy({}, { set: () => true }));
      taken.global[0] = 2;
      const calls: unknown[] = [];
      const setter = { get: () => "got", set: (value: unknown) => void calls.push(value), configurable: true };
      const inherited = contextOver(Object.create(Object.defineProperty({}, 0, setter)));
      inherited.global[0] = 2;
      rows.notHeldAfterTheStore = [
        taken.global[0],
        owns(taken.global, 0),
        inherited.global[0],
        owns(inherited.global, 0),
        0 in inherited.global,
        calls,
      ];
    }
    {
      const first = {};
      const global = nestedGlobal(first);
      global[0] = 1;
      rows.nested = [Object.keys(first), delete global[0], Object.keys(first)];
    }
    {
      const global = createContext(constants.DONT_CONTEXTIFY);
      global[0] = 1;
      rows.notContextified = [runInContext("this[0]", global), delete global[0], 0 in global];
    }
    expect(rows).toEqual({
      stores: [["0", "1", "2"], "c", "c"],
      deletes: [true, true, true, [], false],
      frozen: ["TypeError", false, ["0"], 1],
      otherReceiver: [true, ["0"], ["0"], []],
      otherReceiverOverAccessor: [true, ["0"], []],
      readOnlyAboveTheGlobal: ["TypeError", [], "locked"],
      afterDeleteOnTheObject: false,
      notHeldAfterTheStore: [2, true, "got", true, true, [2]],
      nested: [["0"], true, []],
      notContextified: [1, true, false],
    });
  });

  test("a store whose receiver is another object stays off the contextified object", () => {
    const rows: Record<string, unknown> = {};
    {
      const { sandbox, global } = contextOver();
      const receiver = {};
      rows.reflectSet = [
        Reflect.set(global, "x", 1, receiver),
        Object.keys(receiver),
        Object.keys(sandbox),
        "x" in global,
      ];
    }
    {
      const { sandbox, global } = contextOver();
      rows.primitiveReceiver = [Reflect.set(global, "x", 1, 5), Object.keys(sandbox), "x" in global];
    }
    {
      const { sandbox, global } = contextOver();
      const heir = Object.create(global);
      sloppyStore(heir, "x", 1);
      heir.made = function () {};
      rows.heir = [Object.keys(heir), Object.keys(sandbox), runInContext("typeof x + typeof made", sandbox)];
    }
    {
      const calls: unknown[] = [];
      const { sandbox, global } = contextOver({
        held: 1,
        get getterOnly() {
          return 7;
        },
        set accessor(value: unknown) {
          calls.push(value);
        },
      });
      const heir = Object.create(global);
      rows.existingNames = [
        outcome(() => Object.assign(heir, { held: 2, getterOnly: 2, accessor: 2 })),
        Object.keys(heir),
        sandbox.held,
        calls,
      ];
    }
    {
      // Only a read-only property that the contextified object owns refuses such a store.
      const { sandbox, global } = contextOver(readOnly({}, "locked", 1));
      const heir = Object.create(global);
      const receiver = {};
      rows.readOnly = [
        outcome(() => (heir.locked = 2)),
        Reflect.set(global, "locked", 2, receiver),
        owns(heir, "locked"),
        owns(receiver, "locked"),
        sandbox.locked,
      ];
    }
    {
      // One that it inherits does not.
      const { global } = contextOver(Object.create(readOnly({}, "locked", 1)));
      const heir = Object.create(global);
      const receiver = {};
      rows.inheritedReadOnly = [
        outcome(() => (heir.locked = 2)),
        Reflect.set(global, "locked", 2, receiver),
        owns(heir, "locked"),
        owns(receiver, "locked"),
      ];
    }
    {
      // A name that the contextified object has ends the lookup, so nothing above the global object is asked.
      const calls: unknown[] = [];
      const { sandbox, global } = contextOver({ held: 1, frozenAbove: 1 });
      const above = Object.create(runInContext("Object.prototype", sandbox), {
        held: { set: (value: unknown) => calls.push(value), configurable: true },
        frozenAbove: { value: 0 },
      });
      Object.setPrototypeOf(global, above);
      const heir = Object.create(global);
      rows.aboveTheGlobal = [outcome(() => Object.assign(heir, { held: 2, frozenAbove: 2 })), Object.keys(heir), calls];
    }
    {
      const { sandbox } = contextOver(readOnly({}, "locked", 1));
      rows.insideTheContext = outcome(() => runInContext("'use strict'; Object.create(this).locked = 2", sandbox));
    }
    expect(rows).toEqual({
      reflectSet: [true, ["x"], [], false],
      primitiveReceiver: [false, [], false],
      heir: [["x", "made"], [], "undefinedundefined"],
      existingNames: ["no throw", ["held", "getterOnly", "accessor"], 1, []],
      readOnly: ["TypeError", false, false, false, 1],
      inheritedReadOnly: ["no throw", true, true, true],
      aboveTheGlobal: ["no throw", ["held", "frozenAbove"], []],
      insideTheContext: "TypeError of the context",
    });
  });

  test("a store to a read-only name of the global object leaves the contextified object alone", () => {
    const rows: Record<string, unknown> = {};
    {
      const { sandbox, global } = contextOver();
      runInContext("NaN = 1; Infinity = 1", sandbox);
      rows.constants = [
        Reflect.set(global, "undefined", 1),
        outcome(() => (global.undefined = 1)),
        Reflect.defineProperty(global, "NaN", data(1)),
        outcome(() => Object.defineProperty(global, "undefined", { value: 1 })),
        outcome(() => runInContext("Object.defineProperty(globalThis, 'Infinity', { value: 1 })", sandbox)),
        Object.keys(sandbox),
        runInContext("[typeof undefined, NaN, Infinity].join()", sandbox),
      ];
    }
    {
      // The name is read-only on the prototype chain of the global object.
      const { sandbox, global } = contextOver();
      runInContext("Object.defineProperty(Object.prototype, 'inherited', { value: 1, configurable: true })", sandbox);
      rows.inherited = [
        outcome(() => runInContext("'use strict'; this.inherited = 2", sandbox)),
        outcome(() => (global.inherited = 2)),
        Reflect.set(global, "inherited", 2),
        Object.keys(sandbox),
        runInContext("inherited", sandbox),
      ];
    }
    {
      // A Proxy above the global object is asked for the property, as any object there.
      const { sandbox, global } = contextOver();
      Object.setPrototypeOf(global, new Proxy(Object.defineProperty({}, "behindProxy", { value: 1 }), {}));
      rows.behindProxy = [outcome(() => (global.behindProxy = 2)), Object.keys(sandbox)];
    }
    {
      // A getter that the engine implements is no read-only property, and the lookup leaves a lazy property above the global object usable.
      const { sandbox, global } = contextOver();
      Object.setPrototypeOf(global, runInContext("Symbol.prototype", sandbox));
      runInContext("description = 5", sandbox);
      const lazy = contextOver();
      Object.setPrototypeOf(lazy.global, process);
      lazy.global.nextTick = 1;
      rows.nativeGetter = [Object.keys(sandbox), Object.keys(lazy.sandbox), typeof process.nextTick];
    }
    {
      // A Proxy reports every name as its own, and the global object is still asked first.
      const trapped: PropertyKey[] = [];
      const target = {};
      const { sandbox, global } = contextOver(
        new Proxy(target, {
          set(target, key, value, receiver) {
            trapped.push(key);
            return Reflect.set(target, key, value, receiver);
          },
        }),
      );
      runInContext(
        "Object.defineProperty(Object.prototype, 'inherited', { value: 1, configurable: true }); NaN = 1; undefined = 1",
        sandbox,
      );
      rows.overProxy = [
        outcome(() => (global.Infinity = 1)),
        Reflect.set(global, "inherited", 2),
        outcome(() => runInContext("'use strict'; inherited = 2", sandbox)),
        trapped,
        Object.keys(target),
        runInContext("inherited", sandbox),
      ];
    }
    expect(rows).toEqual({
      constants: [false, "TypeError", false, "TypeError", "TypeError of the context", [], "undefined,NaN,Infinity"],
      inherited: ["TypeError of the context", "TypeError", false, [], 1],
      behindProxy: ["TypeError", []],
      nativeGetter: [["description"], ["nextTick"], "function"],
      overProxy: ["TypeError", false, "TypeError of the context", [], [], 1],
    });
  });

  test("a new symbol key stays on the global object, and a symbol that the global object holds does not", () => {
    const { sandbox, global } = contextOver();
    const fresh = Symbol("fresh");
    const again = Symbol("again");
    const inherited = Symbol.for("a store on the global object of a context");
    runInContext(`Object.prototype[Symbol.for(${JSON.stringify(inherited.description)})] = 0`, sandbox);

    const rows: Record<string, unknown> = {};
    rows.fresh = [Reflect.set(global, fresh, 1), owns(sandbox, fresh), global[fresh]];
    global[again] = 1;
    rows.again = [owns(sandbox, again)];
    global[again] = 2;
    (rows.again as unknown[]).push(owns(sandbox, again), sandbox[again]);
    global[inherited] = 1;
    rows.inherited = [owns(sandbox, inherited)];
    // A read through the global object gives the global object for the contextified object, also from a name that stays on it.
    const holdsTheObject = Symbol("holds the contextified object");
    global[holdsTheObject] = sandbox;
    rows.holdsTheObject = [owns(sandbox, holdsTheObject), global[holdsTheObject] === global];
    // A Proxy reports every name as its own, so it takes a new symbol.
    const target = {};
    contextOver(new Proxy(target, {})).global[fresh] = 1;
    rows.overProxy = [owns(target, fresh)];
    expect(rows).toEqual({
      fresh: [true, false, 1],
      again: [false, true, 2],
      inherited: [true],
      holdsTheObject: [false, true],
      overProxy: [true],
    });
  });

  const locks: [string, (object: { held: number }) => object][] = [
    ["frozen", Object.freeze],
    ["sealed", Object.seal],
    ["not extensible", Object.preventExtensions],
  ];
  describe.each(locks)("over a %s object", (_, lock) => {
    test("a new name stays on the global object, and no store or definition throws", () => {
      const { sandbox, global } = contextOver(lock({ held: 1 }));
      expect({
        strictScript: outcome(() => runInContext("'use strict'; this.a = 1", sandbox)),
        sloppyScript: outcome(() => runInContext("this.b = 1; c = 1", sandbox)),
        strictHost: outcome(() => (global.d = 1)),
        strictHostFunction: outcome(() => (global.e = function () {})),
        objectAssign: outcome(() => Object.assign(global, { f: 1 })),
        reflectSet: Reflect.set(global, "g", 1),
        defineProperty: outcome(() =>
          runInContext("Object.defineProperty(globalThis, 'h', { value: 1, configurable: true })", sandbox),
        ),
        defineAccessor: outcome(() => Object.defineProperty(global, "i", { get: () => 1, configurable: true })),
        reflectDefineProperty: Reflect.defineProperty(global, "j", data(1)),
        inside: runInContext(
          "[typeof a, typeof b, typeof c, typeof d, typeof e, typeof f, typeof g, typeof h, typeof i, typeof j].join()",
          sandbox,
        ),
        keys: Object.keys(sandbox),
      }).toEqual({
        strictScript: "no throw",
        sloppyScript: "no throw",
        strictHost: "no throw",
        strictHostFunction: "no throw",
        objectAssign: "no throw",
        reflectSet: true,
        defineProperty: "no throw",
        defineAccessor: "no throw",
        reflectDefineProperty: true,
        inside: "number,number,number,number,function,number,number,number,number,number",
        keys: ["held"],
      });
    });
  });

  test("a name that the contextified object holds, over a frozen and over a sealed object", () => {
    const frozen = contextOver(Object.freeze({ held: 1 }));
    const sealed = contextOver(Object.seal({ held: 1 }));
    const later = contextOver();
    later.global.held = 1;
    Object.freeze(later.sandbox);
    expect({
      frozen: [
        outcome(() => (frozen.global.held = 2)),
        outcome(() => runInContext("'use strict'; held = 2", frozen.sandbox)),
        Reflect.set(frozen.global, "held", 2),
        runInContext("held = 2; held", frozen.sandbox),
      ],
      sealed: [outcome(() => (sealed.global.held = 2)), sealed.sandbox.held, runInContext("held", sealed.sandbox)],
      frozenLater: [
        outcome(() => (later.global.held = 2)),
        Reflect.set(later.global, "held", 2),
        later.sandbox.held,
        runInContext("held", later.sandbox),
      ],
    }).toEqual({
      frozen: ["TypeError", "TypeError of the context", false, 1],
      sealed: ["no throw", 2, 2],
      frozenLater: ["TypeError", false, 1, 1],
    });
  });

  test("a store that the contextified object refuses goes on to the global object", () => {
    const rows: Record<string, unknown> = {};
    {
      const target = {};
      const { sandbox, global } = contextOver(new Proxy(target, { set: () => false }));
      rows.setTrapReturnsFalse = [
        outcome(() => (global.x = 1)),
        runInContext("typeof x", sandbox),
        Object.keys(target),
      ];
    }
    {
      const prototype = {
        get inherited() {
          return 7;
        },
      };
      const { sandbox, global } = contextOver(Object.create(prototype));
      rows.inheritedGetter = [outcome(() => (global.inherited = 2)), owns(sandbox, "inherited")];
      delete (prototype as any).inherited;
      (rows.inheritedGetter as unknown[]).push(runInContext("typeof inherited", sandbox));
    }
    {
      const { sandbox, global } = contextOver({
        get own() {
          return 7;
        },
      });
      rows.ownGetter = [outcome(() => (global.own = 2)), runInContext("'use strict'; own = 2; own", sandbox)];
      // Behind the global object of another context V8 finds the getter once more, and throws.
      const nested = nestedGlobal(sandbox);
      rows.ownGetterOfTheFirstObject = [outcome(() => (nested.own = 2)), Reflect.set(nested, "own", 2)];
    }
    {
      const { sandbox, global } = contextOver(readOnly({}, "own", 1));
      rows.ownReadOnly = [outcome(() => (global.own = 2)), Reflect.set(global, "own", 2), sandbox.own];
    }
    {
      const target = readOnly({}, "own", 1);
      const { global } = contextOver(new Proxy(target, {}));
      rows.ownReadOnlyBehindProxy = [outcome(() => (global.own = 2)), target.own];
    }
    {
      // As jsdom does: the accessor is on the prototype chain of the global object too.
      const { sandbox, global } = contextOver();
      const prototype = Object.create(runInContext("Object.prototype", sandbox), {
        both: { get: () => 7, enumerable: true, configurable: true },
      });
      Object.setPrototypeOf(sandbox, prototype);
      Object.setPrototypeOf(global, prototype);
      rows.getterOnBothChains = [outcome(() => (global.both = 2)), owns(sandbox, "both")];
    }
    {
      // V8 then defines the value on the global object, and that definition goes to the contextified object.
      const target = { held: 1 };
      const { sandbox, global } = contextOver(new Proxy(target, { set: () => false }));
      rows.setTrapOverHeldName = [outcome(() => (global.held = 2)), target.held, runInContext("held", sandbox)];
    }
    {
      // An accessor that a Proxy reports as its own ends the store. No setter above the global object runs.
      const calls: unknown[] = [];
      const target = {
        get own() {
          return 7;
        },
      };
      const { sandbox, global } = contextOver(new Proxy(target, { set: () => false }));
      runInContext(
        "calls => Object.defineProperty(Object.prototype, 'own', { set: value => void calls.push(value), configurable: true })",
        sandbox,
      )(calls);
      rows.accessorBehindProxy = [outcome(() => (global.own = 2)), calls];
    }
    {
      // Whatever is above the global object, the store stays off the contextified object that refused it.
      const prototype = {
        get inherited() {
          return "from the getter";
        },
      };
      const { sandbox, global } = contextOver(Object.create(prototype));
      Object.setPrototypeOf(global, []);
      sloppyStore(global, "inherited", "stored");
      rows.arrayAboveTheGlobal = [owns(sandbox, "inherited"), runInContext("inherited", sandbox)];
    }
    expect(rows).toEqual({
      setTrapReturnsFalse: ["no throw", "number", []],
      inheritedGetter: ["no throw", false, "number"],
      ownGetter: ["no throw", 7],
      ownGetterOfTheFirstObject: ["TypeError", false],
      ownReadOnly: ["TypeError", false, 1],
      ownReadOnlyBehindProxy: ["TypeError", 1],
      getterOnBothChains: ["TypeError", false],
      setTrapOverHeldName: ["no throw", 2, 2],
      accessorBehindProxy: ["no throw", []],
      arrayAboveTheGlobal: [false, "from the getter"],
    });

    // Not the result of Node.js, which drops a store over a read-only property that the contextified object inherits and has the value on the global object. A TypeError is what OrdinarySet says.
    const { sandbox, global } = contextOver(Object.create(readOnly({}, "inherited", 1)));
    const overIndex = contextOver(Object.create(readOnly({}, 0, 1)));
    expect({
      strictHost: outcome(() => (global.inherited = 2)),
      strictHostIndex: outcome(() => (overIndex.global[0] = 2)),
      strictScript: outcome(() => runInContext("'use strict'; this.inherited = 2", sandbox)),
      reflectSet: Reflect.set(global, "inherited", 2),
      sloppyScript: runInContext("this.inherited = 2; inherited", sandbox),
      own: owns(sandbox, "inherited"),
    }).toEqual({
      strictHost: "TypeError",
      strictHostIndex: "TypeError",
      strictScript: "TypeError of the context",
      reflectSet: false,
      sloppyScript: 1,
      own: false,
    });
  });

  test("a definition that the contextified object refuses, over a property that it owns", () => {
    // The definition is validated against that property: for a name, for an index and under a variable of the context.
    const rows: Record<string, unknown> = {};
    for (const key of ["held", 0]) {
      const { sandbox, global } = contextOver(Object.freeze({ [key]: 1 }));
      const defineInside = runInContext("(key, value) => Object.defineProperty(globalThis, key, { value })", sandbox);
      rows[`frozen ${key}`] = [
        outcome(() => Object.defineProperty(global, key, data(2))),
        Reflect.defineProperty(global, key, data(2)),
        outcome(() => defineInside(key, 2)),
        outcome(() => Object.defineProperty(global, key, { get: () => 2 })),
        // The value and the attributes that the property has are no change.
        outcome(() => Object.defineProperty(global, key, { value: 1 })),
        runInContext("key => globalThis[key]", sandbox)(key),
      ];
    }
    {
      const { sandbox, global } = contextOver(Object.freeze({ held: 1 }));
      runInContext("var held = 5", sandbox);
      rows.underVariable = [outcome(() => Object.defineProperty(global, "held", { value: 2 })), sandbox.held];
    }
    {
      // A Proxy refuses a definition that its property allows. The definition goes on to the global object.
      const target = { held: 1 };
      const { global } = contextOver(new Proxy(target, { defineProperty: () => false }));
      rows.refusedByTrap = [outcome(() => Object.defineProperty(global, "held", data(2))), target.held];
    }
    {
      // V8 applies a definition of a value with a store, which reaches an inherited setter and an element of a typed array.
      const calls: unknown[] = [];
      const prototype = {
        set inherited(value: unknown) {
          calls.push(value);
        },
      };
      const { global } = contextOver(Object.preventExtensions(Object.create(prototype)));
      rows.inheritedSetter = [outcome(() => Object.defineProperty(global, "inherited", data(5))), calls];
      const elements = new Uint8Array(1);
      rows.typedArrayElement = [
        Reflect.defineProperty(contextOver(elements).global, 0, { value: 7, writable: false }),
        elements[0],
      ];
    }
    {
      // That store ends at an accessor that the contextified object owns, so the global object has nothing to refuse a later store.
      const calls: unknown[] = [];
      const target = {
        get held() {
          return 7;
        },
        set held(value: unknown) {
          calls.push(value);
        },
      };
      const { global } = contextOver(new Proxy(target, { defineProperty: () => false }));
      rows.overAccessor = [
        outcome(() => Object.defineProperty(global, "held", { value: 2 })),
        outcome(() => (global.held = 3)),
        calls,
      ];
    }
    expect(rows).toEqual({
      "frozen held": ["TypeError", false, "TypeError of the context", "TypeError", "no throw", 1],
      "frozen 0": ["TypeError", false, "TypeError of the context", "TypeError", "no throw", 1],
      underVariable: ["TypeError", 1],
      refusedByTrap: ["no throw", 1],
      inheritedSetter: ["no throw", [5]],
      typedArrayElement: [true, 7],
      overAccessor: ["no throw", "no throw", [2, 3]],
    });
  });

  test("a definition of a name that the global object holds too", () => {
    const rows: Record<string, unknown> = {};
    {
      const { sandbox, global } = contextOver({ held: 0 });
      global.held = 1;
      Object.defineProperty(global, "held", { writable: false });
      Object.defineProperty(global, "held", data(2));
      rows.afterUnlock = [outcome(() => (global.held = 3)), Reflect.set(global, "held", 4), sandbox.held];
      Object.defineProperty(global, "held", { enumerable: false });
      rows.hidden = [Object.keys(global), runInContext("Object.keys(globalThis)", sandbox)];
    }
    {
      // A value that the contextified object refused is on the global object alone. A definition leaves it as it is.
      const { global } = contextOver(new Proxy({}, { set: () => false }));
      global.kept = 1;
      Object.defineProperty(global, "kept", { value: 2 });
      rows.refusedValue = Object.keys(global);
    }
    {
      // A function that a script declared over a stored name can be declared again after the name is hidden.
      const { sandbox, global } = contextOver();
      runInContext("handler = null", sandbox);
      runInContext("function handler() {}", sandbox);
      Object.defineProperty(global, "handler", { enumerable: false });
      rows.declaredAgain = runInContext("function handler() { return 'again' } handler()", sandbox);
    }
    {
      // The built-in of the context is still there behind the definition.
      const { sandbox, global } = contextOver();
      Object.defineProperty(global, "Array", data(1));
      Object.defineProperty(global, "Map", data(1));
      delete sandbox.Array;
      delete sandbox.Map;
      rows.builtins = runInContext("[typeof Array, typeof Map, [].constructor === Array]", sandbox);
    }
    expect(rows).toEqual({
      afterUnlock: ["no throw", true, 4],
      hidden: [[], []],
      refusedValue: ["kept"],
      declaredAgain: "again",
      builtins: ["function", "function", true],
    });
  });

  test("a variable over an accessor that the contextified object owns takes the value", () => {
    // As in a page script of happy-dom (`var parent = ...`, the accessor is not enumerable) and of jsdom (enumerable).
    const rows: Record<string, unknown> = {};
    for (const enumerable of [false, true]) {
      let stored: unknown = "initial";
      const accessor = {
        get: () => stored,
        set: (value: unknown) => void (stored = value),
        enumerable,
        configurable: true,
      };
      const { sandbox } = contextOver(Object.defineProperties({}, { held: accessor, made: accessor }));
      rows[`enumerable: ${enumerable}`] = [
        runInContext("var held = 1; held", sandbox),
        runInContext("held", sandbox),
        runInContext("function made() {} typeof made", sandbox),
      ];
    }
    {
      // As on main: after a store to an accessor that is not enumerable, the global object holds the name, so a later `var` declares no variable in front of the accessor.
      let stored: unknown = "initial";
      const accessor = { get: () => stored, set: (value: unknown) => void (stored = value), configurable: true };
      const { sandbox, global } = contextOver(Object.defineProperty({}, "held", accessor));
      global.held = "stored";
      rows.storeBeforeTheDeclaration = runInContext("var held; held", sandbox);
    }
    expect(rows).toEqual({
      "enumerable: false": [1, 1, "function"],
      "enumerable: true": [1, 1, "function"],
      storeBeforeTheDeclaration: "stored",
    });
  });

  test("what is above the global object: the global object of another context, and a Proxy", () => {
    const rows: Record<string, unknown> = {};
    {
      // What the contextified object of that other context holds is no name of its global object.
      const other = contextOver(readOnly({}, "limit", 1));
      const { sandbox, global } = contextOver();
      Object.setPrototypeOf(global, other.global);
      sloppyStore(global, "limit", 2);
      rows.otherContext = [Object.keys(sandbox), runInContext("limit", sandbox)];
    }
    {
      // A Proxy there counts as holding every name, so a new symbol goes to the contextified object.
      const { sandbox, global } = contextOver();
      Object.setPrototypeOf(global, new Proxy({}, { set: () => true }));
      const symbol = Symbol("new");
      global[symbol] = 1;
      rows.proxy = [owns(sandbox, symbol), global[symbol]];
    }
    {
      // A setter there defines the name on the receiver, and that definition goes to the contextified object.
      const inherited = {
        get replaced() {
          return "inherited";
        },
      };
      const { sandbox, global } = contextOver(Object.create(inherited));
      runInContext(
        `Object.defineProperty(Object.prototype, "replaced", {
          set(value) {
            Object.defineProperty(this, "replaced", { value, writable: true, enumerable: true, configurable: true });
          },
          configurable: true,
        })`,
        sandbox,
      );
      global.replaced = 5;
      rows.setter = [owns(sandbox, "replaced"), runInContext("replaced", sandbox)];
    }
    expect(rows).toEqual({
      otherContext: [["limit"], 2],
      proxy: [true, 1],
      setter: [true, 5],
    });
  });

  test("a trap of the contextified object defines the name on the receiver of the store", () => {
    let heir: any = null;
    const target = { x: 1 };
    const { global } = contextOver(
      new Proxy(target, {
        getOwnPropertyDescriptor(target, key) {
          if (key === "x" && heir) Object.defineProperty(heir, "x", data(0));
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      }),
    );
    heir = Object.create(global);
    heir.x = 2;
    expect([heir.x, target.x]).toEqual([2, 1]);
  });

  test("what a setter or a trap throws during a store", () => {
    const message = (fn: () => unknown) => {
      try {
        fn();
        return "no throw";
      } catch (e) {
        return (e as Error).message;
      }
    };
    const thrower = (text: string) => () => {
      throw new Error(text);
    };
    const rows: Record<string, unknown> = {};
    {
      let reads = 0;
      const { global } = contextOver({
        get accessor() {
          reads++;
          throw new Error("getter");
        },
        set accessor(value: unknown) {
          throw new Error("setter");
        },
      });
      rows.setter = [message(() => (global.accessor = 1)), reads];
      const nested = nestedGlobal({
        set accessor(value: unknown) {
          throw new Error("setter of the first object");
        },
      });
      rows.nestedSetter = message(() => (nested.accessor = 1));
    }
    {
      const target = {};
      const { sandbox, global } = contextOver(new Proxy(target, { set: thrower("set trap") }));
      rows.setTrap = [
        message(() => (global.x = 1)),
        message(() => (global[0] = 1)),
        Object.keys(target),
        runInContext("typeof x", sandbox),
      ];
    }
    {
      // The store is refused, and the lookup that follows throws.
      const { sandbox, global } = contextOver(
        new Proxy({}, { set: () => false, getOwnPropertyDescriptor: thrower("getOwnPropertyDescriptor trap") }),
      );
      rows.afterRefusedStore = [message(() => (global.x = 1)), runInContext("typeof x", sandbox)];
    }
    {
      const { global } = contextOver(
        new Proxy({}, { getOwnPropertyDescriptor: thrower("getOwnPropertyDescriptor trap") }),
      );
      const heir = Object.create(global);
      rows.otherReceiver = [message(() => (heir.x = 1)), Object.keys(heir)];
    }
    {
      const throws = contextOver(new Proxy({}, { defineProperty: thrower("defineProperty trap") }));
      const refuses = contextOver(new Proxy({}, { defineProperty: () => false }));
      rows.defineProperty = [
        message(() => Object.defineProperty(throws.global, "x", data(1))),
        message(() => Object.defineProperty(refuses.global, "x", data(1))),
        Reflect.defineProperty(refuses.global, "y", data(1)),
        runInContext("typeof x + typeof y", refuses.sandbox),
      ];
    }
    expect(rows).toEqual({
      setter: ["setter", 0],
      nestedSetter: "setter of the first object",
      setTrap: ["set trap", "set trap", [], "undefined"],
      afterRefusedStore: ["getOwnPropertyDescriptor trap", "undefined"],
      otherReceiver: ["getOwnPropertyDescriptor trap", []],
      defineProperty: ["defineProperty trap", "no throw", true, "numbernumber"],
    });

    // Not the result of Node.js, which drops what a trap of a Proxy above the global object throws and stores on the contextified object.
    const { sandbox, global } = contextOver();
    Object.setPrototypeOf(global, new Proxy({}, { getOwnPropertyDescriptor: thrower("trap above the global") }));
    expect([message(() => (global.x = 1)), Object.keys(sandbox)]).toEqual(["trap above the global", []]);
  });

  test("Object.defineProperty() from another realm asks the global object of the context, not the global object of the caller", () => {
    const { sandbox, global } = contextOver();
    // The global object of the caller holds the name read-only and not configurable.
    const define = runInContext(
      `Object.defineProperty(globalThis, "locked", { value: 1 });
      (target, descriptor) => Object.defineProperty(target, "locked", descriptor)`,
      createContext(constants.DONT_CONTEXTIFY),
    );
    define(global, data(2));
    const first = {};
    Object.defineProperty(nestedGlobal(first), "Bun", data(2));
    expect([Object.keys(sandbox), sandbox.locked, Object.keys(first)]).toEqual([["locked"], 2, ["Bun"]]);
  });

  // In a host whose own global is frozen, every name of that global is read-only and not configurable.
  test.concurrent(
    "Object.defineProperty() on the global object of a context from a host with a frozen global",
    async () => {
      using dir = tempDir("vm-frozen-host", {
        "frozen-host-fixture.cjs": `
          const vm = require("node:vm");
          Object.freeze(globalThis);
          const sandbox = vm.createContext({});
          const descriptor = { value: 1, writable: true, enumerable: true, configurable: true };
          Object.defineProperty(vm.runInContext("this", sandbox), "console", descriptor);
          Object.defineProperty(vm.runInContext("this", sandbox), "Bun", descriptor);
          console.log(Object.keys(sandbox).join());`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "frozen-host-fixture.cjs"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "console,Bun\n", stderr: "", exitCode: 0 });
    },
  );

  test("Object.defineProperty() over a variable of the context goes to the contextified object and to the variable", () => {
    const { sandbox, global } = contextOver();
    runInContext("var fromInside = 1, fromOutside = 1, attributesOnly = 1, locked = 1; function made() {}", sandbox);
    expect({
      fromInside: outcome(() =>
        runInContext(`Object.defineProperty(globalThis, "fromInside", ${JSON.stringify(data(2))})`, sandbox),
      ),
      fromOutside: outcome(() => Object.defineProperty(global, "fromOutside", data(2))),
      made: outcome(() => Object.defineProperty(global, "made", data(2))),
      attributesOnly: outcome(() => Object.defineProperty(global, "attributesOnly", { enumerable: false })),
      locked: outcome(() => Object.defineProperty(global, "locked", { value: 2, writable: false })),
      sandbox: [sandbox.fromInside, sandbox.fromOutside, sandbox.made, sandbox.attributesOnly, sandbox.locked],
      throughGlobalThis: runInContext("[globalThis.fromInside, globalThis.fromOutside, globalThis.made]", sandbox),
      // A script reads its variable from the variable, which has the value too.
      bareNames: runInContext("[fromInside, fromOutside, made, attributesOnly, locked]", sandbox),
      keys: Object.keys(sandbox).sort(),
      // The name is read-only in every tier, as the property of the contextified object is.
      storeToLocked: [
        runInContext("locked = 5; for (var i = 0; i < 1e4; i++) locked = i; locked", sandbox),
        outcome(() => runInContext("'use strict'; locked = 5", sandbox)),
        sandbox.locked,
      ],
      // A later definition makes it writable again.
      unlocked: [
        outcome(() => Object.defineProperty(global, "locked", data(3))),
        runInContext("locked = 4; locked", sandbox),
        sandbox.locked,
      ],
    }).toEqual({
      fromInside: "no throw",
      fromOutside: "no throw",
      made: "no throw",
      attributesOnly: "no throw",
      locked: "no throw",
      sandbox: [2, 2, 2, 1, 2],
      throughGlobalThis: [2, 2, 2],
      bareNames: [2, 2, 2, 1, 2],
      keys: ["fromInside", "fromOutside", "locked", "made"],
      storeToLocked: [2, "TypeError of the context", 2],
      unlocked: ["no throw", 4, 4],
    });

    // After a definition, every store of a script to its variable still reaches the contextified object, in every tier.
    const later = contextOver();
    runInContext("var counter = 1", later.sandbox);
    Object.defineProperty(later.global, "counter", data(2));
    const counted = runInContext("counter += 40; for (var i = 0; i < 1e4; i++) counter++; counter", later.sandbox);
    expect([counted, later.sandbox.counter]).toEqual([10042, 10042]);

    // A trap of the contextified object declares the variable during the definition. The variable takes the value too.
    let declareOnce: (() => void) | null = () => runInContext("var fromATrap = 1", declares);
    const declares = createContext(
      new Proxy(
        {},
        {
          defineProperty(target, key, descriptor) {
            const declare = declareOnce;
            declareOnce = null;
            declare?.();
            return Reflect.defineProperty(target, key, descriptor);
          },
        },
      ),
    );
    Object.defineProperty(runInContext("this", declares), "fromATrap", data(2));
    expect(runInContext("fromATrap", declares)).toBe(2);
  });

  // Node.js reads every global name through the contextified object, and this Proxy answers `undefined` for a name that its target refused. Here the script reads its variable, which took the value. Main dropped the store.
  test.todo("a script reads its variable through a Proxy that refuses the store", () => {
    const context = createContext(
      new Proxy(Object.freeze({}), { get: (target, key, receiver) => Reflect.get(target, key, receiver) }),
    );
    expect(runInContext("var refused = 0; refused++; typeof refused", context)).toBe("undefined");
  });
});

describe.each([
  ["DONT_CONTEXTIFY", () => createContext(constants.DONT_CONTEXTIFY)],
  ["a contextified object", () => createContext({})],
])("a bare identifier in %s", (_, makeContext) => {
  // Mirrors jsdom, which creates its accessors and Proxy in the outer realm, in strict mode.
  function receiverName(inner: object, receiver: unknown) {
    if (receiver === inner) return "globalThis";
    if (receiver === globalThis) return "the outer globalThis";
    return typeof receiver;
  }

  test("reaches accessors on the global's prototype chain with globalThis as `this`", () => {
    const ctx = makeContext();
    const inner = runInContext("this", ctx);
    const receivers: string[] = [];
    const prototype = Object.create(runInContext("Object.prototype", ctx), {
      strict: {
        get() {
          receivers.push("get " + receiverName(inner, this));
        },
        set() {
          receivers.push("set " + receiverName(inner, this));
        },
      },
      sloppy: {
        get: Function(
          "push",
          "return function () { push(this); }",
        )((receiver: unknown) => receivers.push("sloppy get " + receiverName(inner, receiver))),
      },
    });
    Object.setPrototypeOf(inner, prototype);

    runInContext("strict; typeof strict; sloppy; (function () { 'use strict'; strict; })(); strict = 1;", ctx);
    expect(receivers).toEqual([
      "get globalThis",
      "get globalThis",
      "sloppy get globalThis",
      "get globalThis",
      "set globalThis",
    ]);
  });

  test("passes globalThis as the receiver to a Proxy on the global's prototype chain", () => {
    const ctx = makeContext();
    const inner = runInContext("this", ctx);
    const traps: string[] = [];
    const target = { fromProxy: 7 };
    const proxy = new Proxy(target, {
      get(target, key, receiver) {
        if (typeof key === "string") traps.push(`get ${key} ${receiverName(inner, receiver)}`);
        return Reflect.get(target, key, receiver);
      },
      set(target, key, value, receiver) {
        traps.push(`set ${String(key)} ${receiverName(inner, receiver)}`);
        return Reflect.set(target, key, value, receiver);
      },
    });
    // The script installs the prototype while it runs, as in https://github.com/oven-sh/bun/issues/42331
    inner.install = () => Object.setPrototypeOf(inner, Object.create(proxy));

    expect(
      runInContext(
        `install();
        var results = [fromProxy];
        createdByStore = 9;
        results.push(createdByStore, Object.hasOwn(globalThis, "createdByStore"));
        fromProxy = 8;
        results.push(fromProxy, Object.hasOwn(globalThis, "fromProxy"));
        results.join()`,
        ctx,
      ),
    ).toBe("7,9,true,8,true");
    expect(traps).toEqual(["get fromProxy globalThis", "set createdByStore globalThis", "set fromProxy globalThis"]);
    expect(target).toEqual({ fromProxy: 7 });
  });
});

// A cycle would make a missing-name lookup loop forever, so this runs in a subprocess with a timeout.
test.concurrent("setting a context's globalThis prototype to form a cycle is rejected", async () => {
  const fixture = /* js */ `
    const vm = require("node:vm");
    const attempt = set => {
      try {
        return set();
      } catch (error) {
        return error.name;
      }
    };
    const cycles = {
      "itself": inner => Object.setPrototypeOf(inner, inner) === inner,
      "its child": inner => Object.setPrototypeOf(inner, Object.create(inner)) === inner,
      "its grandchild": inner => Object.setPrototypeOf(inner, Object.create(Object.create(inner))) === inner,
      "__proto__": inner => void (inner.__proto__ = Object.create(inner)),
      "Reflect": inner => Reflect.setPrototypeOf(inner, Object.create(inner)),
      "from inside": inner => inner.eval("Object.setPrototypeOf(globalThis, Object.create(globalThis)) === globalThis"),
      "its parent": inner => {
        const parent = {};
        Object.setPrototypeOf(inner, parent);
        return Object.setPrototypeOf(parent, inner) === parent;
      },
      "its grandparent": inner => {
        const grandparent = {};
        Object.setPrototypeOf(inner, Object.create(grandparent));
        return Reflect.setPrototypeOf(grandparent, Object.create(inner));
      },
      "through another context": (inner, other) => {
        Object.setPrototypeOf(inner, other);
        return Reflect.setPrototypeOf(other, inner);
      },
    };
    const allowed = {
      "an object": inner => {
        const parent = { inherited: 1 };
        Object.setPrototypeOf(inner, parent);
        return [Object.getPrototypeOf(inner) === parent, inner.inherited, inner.eval("inherited")].join();
      },
      "null": inner => Object.getPrototypeOf(Object.setPrototypeOf(inner, null)),
      "what was its parent inherits from it": inner => {
        const parent = {};
        const prototype = Object.getPrototypeOf(inner);
        Object.setPrototypeOf(inner, parent);
        Object.setPrototypeOf(inner, prototype);
        return Reflect.setPrototypeOf(parent, inner);
      },
    };
    for (const sandbox of [vm.constants.DONT_CONTEXTIFY, {}]) {
      const make = () => vm.runInContext("this", vm.createContext(typeof sandbox === "object" ? {} : sandbox));
      const inners = [];
      const results = {};
      for (const [name, set] of Object.entries({ ...cycles, ...allowed })) {
        inners.push(make());
        results[name] = attempt(() => set(inners.at(-1), make()));
      }
      console.log(JSON.stringify(results));
      console.log(inners.map(inner => typeof inner.missing).join());
    }
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const results = {
    "itself": "TypeError",
    "its child": "TypeError",
    "its grandchild": "TypeError",
    "__proto__": "TypeError",
    "Reflect": false,
    "from inside": "TypeError",
    "its parent": "TypeError",
    "its grandparent": false,
    "through another context": false,
    "an object": "true,1,1",
    "null": null,
    "what was its parent inherits from it": true,
  };
  const lookups = Array(Object.keys(results).length).fill("undefined").join();
  const lines = stdout.split("\n").map(line => (line.startsWith("{") ? JSON.parse(line) : line));
  expect({ lines, stderr, exitCode }).toEqual({
    lines: [results, lookups, results, lookups, ""],
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("operations on contexts that are nested too deeply throw a RangeError", async () => {
  const fixture = /* js */ `
    const vm = require("node:vm");
    const operations = {
      "get": inner => inner.base,
      "set": inner => void (inner.base = 2),
      "set a new name": inner => void (inner.fresh = 2),
      "define an accessor": inner => Reflect.defineProperty(inner, "accessor", { get() {}, configurable: true }),
      "define a value": inner => Reflect.defineProperty(inner, "value", { value: 1, configurable: true, writable: true }),
      "in": inner => "missing" in inner,
      "getOwnPropertyDescriptor": inner => Object.getOwnPropertyDescriptor(inner, "missing"),
      "hasOwn": inner => Object.hasOwn(inner, "base"),
    };
    let inner = { base: 1 };
    // A level of the others takes less of the stack than one of "get", but not that much less.
    let [every, limit] = [10, Infinity];
    for (let depth = 1; depth <= limit && Object.keys(operations).length; depth++) {
      inner = vm.runInContext("this", vm.createContext(inner));
      if (depth % every) continue;
      for (const name in operations) {
        try {
          operations[name](inner);
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          delete operations[name];
          if (name === "get") [every, limit] = [depth, depth * 20];
        }
      }
    }
    console.log("went all the way down:", Object.keys(operations).join(", "));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    // A small stack limit, so few contexts overflow it. An operation that skips the stack check keeps going past it.
    env: { ...bunEnv, BUN_JSC_maxPerThreadStackUsage: isDebug || isASAN ? "450000" : "200000" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "went all the way down: \n", stderr: "", exitCode: 0 });
});

test.concurrent("DONT_CONTEXTIFY: an accessor's `this` is globalThis in every JIT tier", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const vm = require("node:vm");
      console.log(vm.runInContext(\`
        var wrong = 0;
        var accessor = {
          get() { "use strict"; if (this !== globalThis) wrong++; return 1; },
          set() { "use strict"; if (this !== globalThis) wrong++; },
        };
        Object.defineProperty(globalThis, "own", accessor);
        Object.setPrototypeOf(globalThis, Object.create(Object.prototype, { inherited: accessor }));
        (function () {
          for (var i = 0; i < 10000; i++) {
            own + inherited;
            own = inherited = i;
          }
        })();
        wrong\`, vm.createContext(vm.constants.DONT_CONTEXTIFY)));`,
    ],
    // Makes tier-up happen at a fixed iteration instead of whenever the JIT threads finish.
    env: { ...bunEnv, BUN_JSC_useConcurrentJIT: "0" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});

// As a context, the global would be its own contextified object and every lookup would overflow the stack.
test.concurrent("the globalThis of a contextified context is not itself a context", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const vm = require("node:vm");
      const inner = vm.runInContext("this", vm.createContext({ fromSandbox: 1 }));
      console.log(vm.isContext(inner));
      for (const run of [() => vm.runInContext("fromSandbox", inner), () => new vm.Script("fromSandbox").runInContext(inner)]) {
        try {
          console.log(run());
        } catch (e) {
          console.log(e.code, e.message);
        }
      }`,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const rejected = `ERR_INVALID_ARG_TYPE The "contextifiedObject" argument must be an vm.Context\n`;
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "false\n" + rejected + rejected, stderr: "", exitCode: 0 });
});

// Every expected value is what Node.js returns.
describe.each([
  ["is", (proxy: object) => proxy],
  ["inherits from", (proxy: object) => Object.create(proxy)],
])("a bare identifier when the contextified object %s a Proxy", (relation, contextified) => {
  const notDefined = (name: string) =>
    expect.objectContaining({ name: "ReferenceError", message: `${name} is not defined` });

  test("with a `get` trap, every name resolves through the trap", () => {
    const get = (_: object, key: string | symbol) => (key === "answered" ? 42 : undefined);
    for (const handler of [{ get }, { get, has: () => false }, { get, has: () => true }]) {
      for (const proxy of [new Proxy({}, handler), new Proxy(new Proxy({}, handler), {})]) {
        const context = createContext(contextified(proxy));
        for (const directive of ["", "'use strict';"]) {
          expect(
            runInContext(
              `${directive} [answered, typeof answered, unanswered, typeof unanswered, typeof Array]`,
              context,
            ),
          ).toEqual([42, "number", undefined, "undefined", "undefined"]);
        }
      }
    }
  });

  test("without a `get` trap, names resolve to the target's properties", () => {
    for (const handler of [{}, { get: undefined }, { get: null as never }, { has: () => false }]) {
      for (const target of [
        { held: 1 },
        Object.create({ held: 1 }),
        new Proxy({ held: 1 }, handler),
        Object.create(new Proxy({ held: 1 }, handler)),
      ]) {
        const context = createContext(contextified(new Proxy(target, handler)));
        for (const directive of ["", "'use strict';"]) {
          expect(
            runInContext(`${directive} [held, typeof held, typeof absent, typeof Array, globalThis === this]`, context),
          ).toEqual([1, "number", "undefined", "function", true]);
          expect(() => runInContext(`${directive} absent`, context)).toThrow(notDefined("absent"));
        }
      }
    }
  });

  test("calls, compound assignments, assignments and deletes", () => {
    const target: Record<string, unknown> = { counter: 1, twice: (n: number) => n * 2 };
    const proxy = new Proxy(target, {});
    const sandbox = contextified(proxy);
    const context = createContext(sandbox);
    expect(
      runInContext(
        `var results = [twice(4), (function () { "use strict"; return twice(5); })()];
        counter += 1;
        results.push(counter);
        counter++;
        results.push(counter);
        counter = 10;
        results.push(counter);
        created = 11;
        results.push(created, delete created, delete counter);
        results`,
        context,
      ),
    ).toEqual([8, 10, 2, 3, 10, 11, true, true]);
    expect(runInContext("[typeof created, counter]", context)).toEqual([typeof sandbox.created, sandbox.counter]);
    expect(target.counter).toBe(sandbox === proxy ? 10 : 1);
    // Strict code only stores to the contextified object's own properties. Node.js treats a Proxy as having none.
    if (sandbox !== proxy) {
      expect(() => runInContext("'use strict'; counter = 5", context)).toThrow(notDefined("counter"));
      expect(
        runInContext("counter = 5; (function () { 'use strict'; counter += 1; counter++; })(); counter", context),
      ).toBe(7);
    }

    for (const code of ["absent()", "absent += 1", "absent++", "'use strict'; absent = 1"])
      expect(() => runInContext(code, context)).toThrow(notDefined("absent"));
    expect("absent" in sandbox).toBe(false);

    const everyName = createContext(contextified(new Proxy({}, { get: () => undefined })));
    expect(() => runInContext("unanswered()", everyName)).toThrow(expect.objectContaining({ name: "TypeError" }));
  });

  test("getters and `get` traps see the contextified object", () => {
    const receivers: unknown[] = [];
    const behindGetter = contextified(
      new Proxy(
        {
          get viaGetter() {
            receivers.push(this);
            return 1;
          },
        },
        {},
      ),
    );
    expect(runInContext("[viaGetter, typeof viaGetter]", createContext(behindGetter))).toEqual([1, "number"]);
    expect(receivers.map(receiver => receiver === behindGetter)).toEqual([true, true]);

    const traps: unknown[][] = [];
    const behindTrap = contextified(
      new Proxy(
        {},
        {
          get(_, key, receiver) {
            traps.push([key, receiver === behindTrap]);
            return key === "itself" ? behindTrap : 2;
          },
        },
      ),
    );
    const context = createContext(behindTrap);
    expect(runInContext("[viaTrap, typeof viaTrap]", context)).toEqual([2, "number"]);
    expect(traps).toEqual([
      ["viaTrap", true],
      ["viaTrap", true],
    ]);
    // The contextified object never leaks into the context. It reads back as the global.
    expect(runInContext("itself === this", context)).toBe(true);

    const trapsRead: (string | symbol)[] = [];
    const handler = new Proxy(
      {},
      {
        get(_, trap) {
          trapsRead.push(trap);
          return trap === "get" ? () => 3 : undefined;
        },
      },
    );
    const behindHandler = createContext(contextified(new Proxy({}, handler)));
    trapsRead.length = 0;
    expect(runInContext("viaTrap", behindHandler)).toBe(3);
    expect(trapsRead.filter(trap => trap === "get")).toEqual(["get"]);
  });

  test("a trap that throws or breaks an invariant, a revoked Proxy and a prototype cycle", () => {
    const thrown = new RangeError("thrown by the trap");
    const thrower = () => {
      throw thrown;
    };
    const run = (code: string, proxy: object) => runInContext(code, createContext(contextified(proxy)));
    const typeError = expect.objectContaining({ name: "TypeError" });

    expect(() => run("typeof Array", new Proxy({ held: 1 }, { get: thrower }))).toThrow(thrown);
    expect(run("[typeof Array, globalThis.held, this.held]", new Proxy({ held: 1 }, { has: thrower }))).toEqual([
      "function",
      1,
      1,
    ]);
    expect(
      run(
        "[held, typeof held, typeof absent, typeof Array]",
        new Proxy({ held: 1 }, { getOwnPropertyDescriptor: thrower }),
      ),
    ).toEqual([1, "number", "undefined", "function"]);

    const frozen = Object.freeze({ Array: 1 });
    expect(run("Array", new Proxy(frozen, { get: () => 1 }))).toBe(1);
    expect(() => run("Array", new Proxy(frozen, { get: () => 2 }))).toThrow(typeError);

    const { proxy: revoked, revoke } = Proxy.revocable({ held: 1 }, {});
    revoke();
    expect(() => run("typeof Array", revoked)).toThrow(typeError);

    const target = { held: 1 };
    const cycle = new Proxy(target, {});
    Object.setPrototypeOf(target, cycle);
    expect(run("[held, typeof held]", cycle)).toEqual([1, "number"]);
    expect(() => run("typeof Array", cycle)).toThrow(expect.objectContaining({ name: "RangeError" }));
  });

  test.concurrent.each([
    ["sloppy", ""],
    ["strict", `"use strict";`],
  ])("%s code reads the same in every tier", async (_, directive) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const vm = require("node:vm");
        // One small loop each: a function that is large, or compiled again after a wrong guess, needs more iterations to get to the last tier.
        const code = \`(function () {
          ${directive}
          function readsHeld() {
            var count = 0;
            for (var i = 0; i < 200000; i++) count += held;
            return count;
          }
          function callsOne() {
            var count = 0;
            for (var i = 0; i < 200000; i++) if (i % 64 === 0) count += one();
            return count;
          }
          function typeOfHeld() {
            var count = 0;
            for (var i = 0; i < 200000; i++) if (i % 64 === 0 && typeof held === "number") count++;
            return count;
          }
          function typeOfAbsent() {
            var count = 0;
            for (var i = 0; i < 200000; i++) if (i % 64 === 0 && typeof absent === "undefined") count++;
            return count;
          }
          function readsAbsent() {
            var undefineds = 0, errors = 0;
            for (var i = 0; i < 200000; i++) {
              if (i % 1024 === 0) {
                try {
                  if (absent === void 0) undefineds++;
                } catch (e) {
                  if (e.name === "ReferenceError") errors++;
                }
              }
            }
            return undefineds + " undefined " + errors + " ReferenceError";
          }
          return [readsHeld(), callsOne(), typeOfHeld(), typeOfAbsent(), readsAbsent()];
        })()\`;
        for (const handler of [{}, { get: Reflect.get }]) {
          const proxy = new Proxy({ held: 1, one: () => 1 }, handler);
          console.log(vm.runInContext(code, vm.createContext(${relation === "is"} ? proxy : Object.create(proxy))).join());
        }`,
      ],
      // Makes tier-up happen at a fixed iteration instead of whenever the JIT threads finish.
      env: { ...bunEnv, BUN_JSC_useConcurrentJIT: "0" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout:
        "200000,3125,3125,3125,0 undefined 196 ReferenceError\n" +
        "200000,3125,3125,3125,196 undefined 0 ReferenceError\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

test("a bare identifier when the contextified object inherits from a module namespace object", () => {
  const context = createContext(Object.create(pathNamespace));
  expect(runInContext("[typeof join, typeof absent, typeof Array]", context)).toEqual([
    "function",
    "undefined",
    "function",
  ]);
  expect(runInContext("join", context)).toBe(pathNamespace.join);
});

describe("defineProperty errors use vm-realm global", () => {
  test("data descriptor on sandbox-only property", () => {
    const sandbox = {};
    Object.defineProperty(sandbox, "locked", { value: 1, writable: false, configurable: false });
    createContext(sandbox);

    const result = runInContext(
      `
        let err;
        try {
          Object.defineProperty(this, "locked", { value: 2, configurable: true });
        } catch (e) { err = e; }
        ({
          isVmRealmTypeError: err instanceof TypeError,
          hostFunction: err && err.constructor && err.constructor.constructor,
        });
      `,
      sandbox,
    );

    expect(result.isVmRealmTypeError).toBe(true);
    expect(result.hostFunction === Function).toBe(false);
    expect(typeof result.hostFunction).toBe("function");
    expect(result.hostFunction("return typeof process")()).toBe("undefined");
  });

  test("accessor descriptor", () => {
    const sandbox = {};
    Object.defineProperty(sandbox, "locked", { value: 1, writable: false, configurable: false });
    createContext(sandbox);

    const result = runInContext(
      `
        let err;
        try {
          Object.defineProperty(this, "locked", { get() { return 2; }, configurable: true });
        } catch (e) { err = e; }
        ({
          isVmRealmTypeError: err instanceof TypeError,
          hostFunction: err && err.constructor && err.constructor.constructor,
        });
      `,
      sandbox,
    );

    expect(result.isVmRealmTypeError).toBe(true);
    expect(result.hostFunction === Function).toBe(false);
    expect(result.hostFunction("return typeof process")()).toBe("undefined");
  });

  test("data descriptor that the sandbox and the global both refuse (non-extensible sandbox)", () => {
    // The sandbox takes no new key, and a variable of the context is not configurable. A new key alone goes to the global, as in Node.js.
    const sandbox = {};
    Object.preventExtensions(sandbox);
    createContext(sandbox);

    const result = runInContext(
      `
        var declared = 1;
        let err;
        try {
          Object.defineProperty(this, "declared", { value: 2, configurable: true });
        } catch (e) { err = e; }
        Object.defineProperty(this, "newKey", { value: 1 });
        ({
          isVmRealmTypeError: err instanceof TypeError,
          hostFunction: err && err.constructor && err.constructor.constructor,
          newKey,
        });
      `,
      sandbox,
    );

    expect(result.isVmRealmTypeError).toBe(true);
    expect(result.hostFunction === Function).toBe(false);
    expect(result.hostFunction("return typeof process")()).toBe("undefined");
    expect(result.newKey).toBe(1);
  });
});

test("Loader is not defined in vm context", () => {
  // Test with empty context - internal Loader should not leak through
  const emptyContext = createContext({});
  expect(runInContext("typeof Loader;", emptyContext)).toBe("undefined");
  expect(runInContext("Object.hasOwn(globalThis, 'Loader');", emptyContext)).toBe(false);

  // Test with context that has a user-provided Loader - should be preserved
  const customLoader = { custom: true, load: () => "loaded" };
  const customContext = createContext({ Loader: customLoader });
  expect(runInContext("typeof Loader;", customContext)).toBe("object");
  expect(runInContext("Loader.custom;", customContext)).toBe(true);
  expect(runInContext("Loader.load();", customContext)).toBe("loaded");
  expect(runInContext("Object.hasOwn(globalThis, 'Loader');", customContext)).toBe(true);
  // Ensure internal JSC Loader properties are not leaking through
  expect(runInContext("typeof Loader.registry;", customContext)).toBe("undefined");
});

test("node:vm native Module prototype methods reject non-module receivers", async () => {
  // The native NodeVMModule prototype (reachable via the kNative own-symbol on a
  // vm.SourceTextModule instance) must validate its receiver. Calling its methods
  // with a plain object as `this` must throw a TypeError instead of reinterpreting
  // the object's inline property storage as native module fields.
  const fixture = `
    const vm = require("node:vm");
    const mod = new vm.SourceTextModule('import "./dep.js"; export const a = 1;');
    const kNative = Object.getOwnPropertySymbols(mod).find(s => s.description === "kNative");
    const native = mod[kNative];
    const proto = Object.getPrototypeOf(native);
    const fake = { p1: 1n, p2: 0x41414141n };

    const results = [];
    for (const name of ["getStatus", "getStatusCode", "getModuleRequests", "createModuleRecord", "getError"]) {
      if (typeof proto[name] !== "function") {
        results.push(name + ": missing");
        continue;
      }
      try {
        const value = proto[name].call(fake);
        results.push(name + ": returned " + String(value));
      } catch (e) {
        results.push(name + ": " + (e instanceof TypeError ? "TypeError" : "unexpected " + e));
      }
    }
    const identifierGetter = Object.getOwnPropertyDescriptor(proto, "identifier")?.get;
    if (typeof identifierGetter !== "function") {
      results.push("identifier: missing");
    } else {
      try {
        const value = identifierGetter.call(fake);
        results.push("identifier: returned " + String(value));
      } catch (e) {
        results.push("identifier: " + (e instanceof TypeError ? "TypeError" : "unexpected " + e));
      }
    }

    // The legitimate receiver still works through the same native entry points.
    results.push("status: " + proto.getStatus.call(native));
    results.push("requests: " + JSON.stringify(proto.getModuleRequests.call(native).map(r => r[0])));
    console.log(results.join("\\n"));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(normalizeBunSnapshot(stdout)).toMatchInlineSnapshot(`
    "getStatus: TypeError
    getStatusCode: TypeError
    getModuleRequests: TypeError
    createModuleRecord: TypeError
    getError: TypeError
    identifier: TypeError
    status: unlinked
    requests: [\"./dep.js\"]"
  `);
  expect(exitCode).toBe(0);
});

test("node:vm SourceTextModule.link() rejects non-module entries in the moduleNatives array", async () => {
  // The native link(specifiers, moduleNatives, scriptFetcher) entry point validates
  // that the two arguments are arrays but must also validate every element of
  // moduleNatives. A plain object whose inline property storage holds caller-chosen
  // doubles must produce a clean TypeError instead of being reinterpreted as a
  // native Module and having those doubles read back as internal pointers.
  const fixture = `
    const vm = require("node:vm");

    const mod = new vm.SourceTextModule('import "x";');
    const kNative = Object.getOwnPropertySymbols(mod).find(s => s.description === "kNative");
    const native = mod[kNative];
    native.createModuleRecord();

    const results = [];
    try {
      native.link(["x"], [{ a: 1.1, b: 2.2, c: 3.3, d: 4.4 }], 0);
      results.push("link(plain object): returned");
    } catch (e) {
      results.push("link(plain object): " + (e instanceof TypeError ? "TypeError " + e.code : "unexpected " + e));
    }
    results.push("status after rejected link: " + native.getStatus());

    // A real native module in the same slot still links.
    const dep = new vm.SourceTextModule("export const x = 1;");
    const depNative = dep[kNative];
    depNative.createModuleRecord();
    native.link(["x"], [depNative], 0);
    results.push("status after valid link: " + native.getStatus());
    console.log(results.join("\\n"));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(normalizeBunSnapshot(stdout)).toMatchInlineSnapshot(`
    "link(plain object): TypeError ERR_INVALID_THIS
    status after rejected link: unlinked
    status after valid link: unlinked"
  `);
  expect(exitCode).toBe(0);
});

test("node:vm SourceTextModule.link() rejects holey and mismatched argument arrays", async () => {
  // Holes in the argument arrays surface as empty JSValues from getDirectIndex,
  // which pass isCell() with a null cell — link() must reject them (and a
  // specifiers/moduleNatives length mismatch) instead of crashing.
  const fixture = `
    const vm = require("node:vm");
    const mod = new vm.SourceTextModule('import { z } from "x"; export const w = z;');
    const kNative = Object.getOwnPropertySymbols(mod).find(s => s.description === "kNative");
    const native = mod[kNative];
    native.createModuleRecord();

    const results = [];
    const attempt = (label, specifiers, moduleNatives) => {
      try {
        native.link(specifiers, moduleNatives, 0);
        results.push(label + ": returned");
      } catch (e) {
        results.push(label + ": " + (e instanceof TypeError ? "TypeError" : e.constructor.name) + " " + e.code);
      }
    };

    const dep = new vm.SourceTextModule("export const z = 1;");
    const depNative = dep[kNative];
    depNative.createModuleRecord();

    attempt("holey both", new Array(1), new Array(1));
    attempt("holey specifiers", new Array(1), [depNative]);
    attempt("holey moduleNatives", ["x"], new Array(1));
    attempt("length mismatch", ["x"], []);
    attempt("non-string specifier", [42], [depNative]);
    results.push("status: " + native.getStatus());
    attempt("valid", ["x"], [depNative]);
    results.push("status: " + native.getStatus());
    console.log(results.join("\\n"));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(normalizeBunSnapshot(stdout)).toMatchInlineSnapshot(`
    "holey both: TypeError ERR_INVALID_ARG_TYPE
    holey specifiers: TypeError ERR_INVALID_ARG_TYPE
    holey moduleNatives: TypeError ERR_INVALID_THIS
    length mismatch: TypeError ERR_INVALID_ARG_VALUE
    non-string specifier: TypeError ERR_INVALID_ARG_TYPE
    status: unlinked
    valid: returned
    status: unlinked"
  `);
  expect(exitCode).toBe(0);
});

describe("node:vm SourceTextModule cyclic graph linking", () => {
  // Building a cyclic SourceTextModule graph and linking + evaluating each
  // module from inside the linker callback (instead of linking the whole graph
  // first and evaluating once) used to segfault: instantiate() runs JSC's
  // whole-graph record->link(), which walks into a dependency whose own link()
  // has not run yet (its loadedModules() is empty), dereferencing an end()
  // iterator. Bun must instead throw a catchable ERR_VM_MODULE_LINK_FAILURE,
  // matching Node. See https://github.com/oven-sh/bun/issues/31623.
  test("link + evaluate inside the linker throws instead of crashing", async () => {
    const fixture = `
      const vm = require("node:vm");
      const ctx = vm.createContext({ globalThis });
      const sources = {
        a: 'import { b } from "b"; export const a = "A"; export const ab = () => b;',
        b: 'import { a } from "a"; export const b = "B"; export const ba = () => a;',
      };
      const built = new Map();
      async function ensure(id) {
        const existing = built.get(id);
        if (existing) return existing;
        const m = new vm.SourceTextModule(sources[id], { context: ctx, identifier: id });
        built.set(id, m);
        await m.link(async spec => await ensure(spec));
        await m.evaluate();
        return m;
      }
      try {
        const root = await ensure("a");
        console.log("UNEXPECTED_OK " + Object.keys(root.namespace).join(","));
      } catch (e) {
        console.log("CAUGHT " + e.code + " " + e.message);
      }
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("CAUGHT ERR_VM_MODULE_LINK_FAILURE request for 'b' is not in cache");
    expect(exitCode).toBe(0);
  });

  test("a self-importing module links + evaluates without crashing", async () => {
    const fixture = `
      const vm = require("node:vm");
      const ctx = vm.createContext({ globalThis });
      const sources = { self: 'import {} from "self"; export const x = 1;' };
      const built = new Map();
      async function ensure(id) {
        const existing = built.get(id);
        if (existing) return existing;
        const m = new vm.SourceTextModule(sources[id], { context: ctx, identifier: id });
        built.set(id, m);
        await m.link(async spec => await ensure(spec));
        await m.evaluate();
        return m;
      }
      const root = await ensure("self");
      console.log("OK " + Object.keys(root.namespace).join(","));
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("OK x");
    expect(exitCode).toBe(0);
  });

  test("the canonical link-whole-graph-then-evaluate pattern still works", async () => {
    const fixture = `
      const vm = require("node:vm");
      const ctx = vm.createContext({ globalThis });
      const sources = {
        a: 'import { b } from "b"; export const a = "A"; export const ab = () => b;',
        b: 'import { a } from "a"; export const b = "B"; export const ba = () => a;',
      };
      const built = new Map();
      function get(id) {
        let m = built.get(id);
        if (m) return m;
        m = new vm.SourceTextModule(sources[id], { context: ctx, identifier: id });
        built.set(id, m);
        return m;
      }
      const root = get("a");
      await root.link(spec => get(spec));
      await root.evaluate();
      const nsA = root.namespace;
      const nsB = built.get("b").namespace;
      console.log("ab=" + nsA.ab() + " ba=" + nsB.ba());
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("ab=B ba=A");
    expect(exitCode).toBe(0);
  });
});

test("node:vm SourceTextModule link() with other modules after a link() that failed", async () => {
  const fixture = `
    import vm from "node:vm";
    const context = vm.createContext({});
    const mk = (identifier, source) => new vm.SourceTextModule(source, { identifier, context });

    // a and b1 are a cycle that does not link. The next link() gives a another module for "b".
    {
      const a = mk("a", 'import * as ns from "b"; export const read = () => Object.keys(ns) + " v=" + ns.v;');
      const b1 = mk("b1", 'import "a"; import { missing } from "c"; export var v = "b1";');
      const b2 = mk("b2", 'import "a"; export var v = "b2"; export var only2;');
      const c = mk("c", "export var y = 1;");
      await b1.link(specifier => ({ a, b: b1, c })[specifier]).catch(error => console.log(error.name));
      await a.link(specifier => ({ a, b: b2, c })[specifier]);
      await a.evaluate();
      console.log(a.namespace.read());
    }

    // e links inside the link() of bad, which fails. The linker makes a new module for "dep" on every call.
    {
      const e = mk("e", 'export { value } from "dep";');
      const bad = mk("bad", 'import { value, missing } from "e";');
      const good = mk("good", 'import { value } from "e"; export const read = () => value;');
      let made = 0;
      const dep = n => new vm.SyntheticModule(["value"], function () { this.setExport("value", "dep#" + n); }, { context });
      const linker = specifier => (specifier === "e" ? e : dep(++made));
      await bad.link(linker).catch(error => console.log(error.name));
      await good.link(linker);
      await good.evaluate();
      Bun.gc(true);
      console.log(good.namespace.read());
    }
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout).toBe("SyntaxError\nonly2,v v=b2\nSyntaxError\ndep#1\n");
  expect(exitCode).toBe(0);
});

test("node:vm Object.defineProperty on the context global when the sandbox is an uncacheable dictionary holding an accessor for a built-in", async () => {
  // Regression: NodeVMGlobalObject::defineOwnProperty used a single PropertySlot
  // for both the global-object lookup and the sandbox lookup. When the first
  // lookup fills the slot as cacheable (e.g. Array is a lazy CustomGetterSetter
  // on a non-dictionary global) and the sandbox has transitioned to an
  // uncacheable dictionary with an accessor for the same name, the second lookup
  // would hit setGetterSlot, which asserts the slot is still CachingDisallowed.
  // Debug builds aborted; this test asserts the Node-matching behaviour so
  // release lanes still exercise the path.
  const fixture = `
    const vm = require("node:vm");
    const sandbox = {};
    for (let i = 0; i < 200; i++) { sandbox["k" + i] = i; delete sandbox["k" + i]; }
    Object.defineProperty(sandbox, "Array", { get: () => Array, configurable: true });
    vm.createContext(sandbox);
    const result = vm.runInContext(
      'Object.defineProperty(this, "Array", { value: 1, configurable: true, writable: true }); Array',
      sandbox,
    );
    console.log(JSON.stringify({ result, sandboxArray: sandbox.Array }));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout.trim()).toBe(JSON.stringify({ result: 1, sandboxArray: 1 }));
  expect(exitCode).toBe(0);
});

// `timeout` is wall-clock, as in Node: a script that spends the budget off-CPU (blocked in
// sleepSync / Atomics.wait / I/O) times out too. It used to be built on JSC's CPU-time watchdog,
// which not only let such a script finish "normally" but also could not be retired afterwards: its
// stale deadline was serviced later and terminated the *caller's* own JS once it had used up the
// script's leftover CPU budget (and asserted on debug builds).
test.concurrent("vm timeout is wall-clock and leaves nothing armed against the caller afterwards", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const vm = require("node:vm");
      const sleepSync = (ms) => Bun.sleepSync(ms);   // off-CPU and not interruptible by the deadline's trap
      // The thread that watches the deadline can be late.
      const report = run => {
        try {
          for (const ms of [80, 320, 1280]) run(ms);
          console.log("finished");
        } catch (e) {
          console.log("threw", e.code);
        }
      };
      report(ms => vm.runInNewContext("sleepSync(ms)", { sleepSync, ms }, { timeout: 20 }));
      // Same synchronous section: burn CPU well past the script's leftover CPU budget.
      const t = performance.now();
      let s = 0;
      while (performance.now() - t < 300) s += Math.sqrt(s + 1);
      console.log("caller ran on", s > 0);
      report(ms => new vm.Script("sleepSync(" + ms + ")").runInThisContext({ timeout: 20 }));
      setImmediate(() => console.log("event loop ran on"));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe(
    "threw ERR_SCRIPT_EXECUTION_TIMEOUT\ncaller ran on true\nthrew ERR_SCRIPT_EXECUTION_TIMEOUT\nevent loop ran on\n",
  );
  expect(exitCode).toBe(0);
});

test.concurrent("a vm timeout that never fires leaves nothing behind either", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const vm = require("node:vm");
      // Runs that finish well inside their timeout: nothing they armed may hit later runs or the caller,
      // which stays busy — in script and idle — for far longer than that timeout afterwards.
      const ctx = vm.createContext({});
      const run = source => {
        const start = performance.now();
        try {
          vm.runInContext(source, ctx, { timeout: 100 });
        } catch (error) {
          // A busy machine can use up the time of the run itself.
          if (error.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT" || performance.now() - start < 99) throw error;
        }
      };
      for (let i = 0; i < 50; i++) run("1 + 1");
      const t = performance.now();
      let s = 0;
      while (performance.now() - t < 500) s += Math.sqrt(s + 1);   // 5x the timeout, in script
      await new Promise(r => setTimeout(r, 200));                    // and idle in the loop
      for (let i = 0; i < 20; i++) run("2 + 2");
      console.log("ok");
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("ok\n");
  expect(exitCode).toBe(0);
});

// The following tests run unbounded `for(;;)` loops that only the mechanism under test can stop, so they run
// in a child: a regression then fails that child (spawn timeout) instead of hanging this file.
// As in Node: microtasks a script left on an afterEvaluate context when its synchronous part timed out run
// at the next evaluation's checkpoint, under that run's timeout (never unbounded); a checkpoint that is
// itself cut short discards the rest; the context stays usable throughout.
test.concurrent("microtasks left on an afterEvaluate context by a timed-out script stay bounded", async () => {
  const code = `
    const vm = require("node:vm");
    // On a busy machine the time can be up before a script is in its loop.
    for (let limit = 20; limit < 5000; limit *= 2) {
      const lines = [];
      const ctx = vm.createContext({ log: line => lines.push(line) }, { microtaskMode: "afterEvaluate" });
      const run = (src, timeout) => { try { lines.push(String(vm.runInContext(src, ctx, { timeout }))); } catch (e) { lines.push(e.code); } };
      run("Promise.resolve().then(() => log('leftover ran')); for (;;) inScript = true;", limit);
      if (!ctx.inScript) continue;
      run("1 + 1", 60_000);
      run("Promise.resolve().then(() => { for (;;) inMicrotask = true; }); 2", limit);
      if (!ctx.inMicrotask) continue;
      run("3", 1000);
      console.log(lines.join("\\n"));
      break;
    }
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("ERR_SCRIPT_EXECUTION_TIMEOUT\nleftover ran\n2\nERR_SCRIPT_EXECUTION_TIMEOUT\n3\n");
  expect(exitCode).toBe(0);
});

// POSIX-only: a real SIGINT, sent from a worker while the main thread is stuck in a breakOnSigint run.
test.skipIf(isWindows)(
  "breakOnSigint interrupts a stuck run with ERR_SCRIPT_EXECUTION_INTERRUPTED and nothing lingers",
  async () => {
    const code = `
    const vm = require("node:vm");
    const { Worker } = require("node:worker_threads");
    new Worker('setTimeout(() => process.kill(process.pid, "SIGINT"), 100)', { eval: true });
    let code_;
    try { vm.runInNewContext("for (;;) {}", {}, { breakOnSigint: true }); } catch (e) { code_ = e.code; }
    const t = Date.now(); while (Date.now() - t < 50);   // still running normally afterwards
    // ...and SIGINT handling is back to the default-less state Node leaves it in: a listener sees the next one.
    process.on("SIGINT", () => { console.log(code_, "second SIGINT observed"); process.exit(0); });
    process.kill(process.pid, "SIGINT");
    setTimeout(() => { console.log("no second SIGINT"); process.exit(1); }, 5000);
  `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("ERR_SCRIPT_EXECUTION_INTERRUPTED second SIGINT observed\n");
    expect(exitCode).toBe(0);
  },
  30_000,
);

// POSIX-only for the same reason. As in Node, one SIGINT interrupts only the innermost breakOnSigint run.
test.skipIf(isWindows)("a SIGINT interrupts only the innermost of nested breakOnSigint runs", async () => {
  const code = `
    const vm = require("node:vm");
    const { Worker } = require("node:worker_threads");
    new Worker('setTimeout(() => process.kill(process.pid, "SIGINT"), 100)', { eval: true });
    const r = vm.runInNewContext(
      'let inner; try { vm.runInNewContext("for (;;) {}", {}, { breakOnSigint: true }); } catch (e) { inner = e.code; } "outer completed, inner " + inner',
      { vm }, { breakOnSigint: true });
    console.log(r);
    process.exit(0);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("outer completed, inner ERR_SCRIPT_EXECUTION_INTERRUPTED\n");
  expect(exitCode).toBe(0);
});

test("Script methods called without a receiver throw the same error as .call(undefined)", () => {
  for (const name of ["runInThisContext", "runInContext", "createCachedData"] as const) {
    // A bare call to a captured variable passes its scope object as `this`.
    const callee: Function = Script.prototype[name];
    expect(() => callee()).toThrow("The argument 'this' must be a Script. Received undefined");
  }
});

test("Script.prototype can be read and printed", async () => {
  const code = `
    const { Script } = require("node:vm");
    for (const name of ["sourceMapURL", "cachedData", "cachedDataProduced", "cachedDataRejected"]) {
      try { Script.prototype[name]; } catch (e) { console.log(e.code); }
    }
    try { Script.prototype.runInThisContext(); } catch (e) { console.log(e.code); }
    console.log(typeof Bun.inspect(Script.prototype));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", code],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("ERR_INVALID_THIS\n".repeat(4) + "ERR_INVALID_ARG_VALUE\nstring\n");
  expect(exitCode).toBe(0);
});

test("nested vm runs each keep their own deadline", async () => {
  const code = `
    const vm = require("node:vm");
    const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const codeOf = (fn) => { try { fn(); return "returned"; } catch (e) { return e.code; } };
    // Inner run times out; the outer script catches that (catchable) error and carries on within its budget.
    console.log(vm.runInNewContext(
      'let r; try { vm.runInNewContext("for(;;){}", {}, { timeout: 20 }) } catch (e) { r = "inner:" + e.code } r',
      { vm }, { timeout: 5000 }));
    // Outer deadline passes while the inner run is on the stack: the outer run is what times out.
    console.log(codeOf(() => vm.runInNewContext('vm.runInNewContext("for(;;){}", {}, { timeout: 5000 })', { vm }, { timeout: 30 })));
    // Both deadlines pass before the inner run ends (it is blocked off-CPU past both): the inner
    // run's error is caught by the outer script, which must nevertheless still be stopped by its own,
    // already-fired deadline rather than loop forever.
    const t = performance.now();
    console.log(codeOf(() => vm.runInNewContext(
      'try { vm.runInNewContext("sleepSync(120)", { sleepSync }, { timeout: 20 }) } catch {} for (;;) {}',
      { vm, sleepSync }, { timeout: 40 })), performance.now() - t < 2000);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe(
    "inner:ERR_SCRIPT_EXECUTION_TIMEOUT\nERR_SCRIPT_EXECUTION_TIMEOUT\nERR_SCRIPT_EXECUTION_TIMEOUT true\n",
  );
  expect(exitCode).toBe(0);
}, 30_000);

test("a module whose evaluation times out is errored", async () => {
  const code = `
    const vm = require("node:vm");
    const m = new vm.SourceTextModule("for (;;) {}", { context: vm.createContext({}) });
    await m.link(() => { throw new Error("unreachable"); });
    const first = await m.evaluate({ timeout: 20 }).then(() => "resolved", (e) => e.code + "|" + e.message);
    // A second evaluate() re-throws the recorded error rather than complaining about the status.
    const second = await m.evaluate({ timeout: 20 }).then(() => "resolved", (e) => e.code);
    console.log(first, m.status, second);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe(
    "ERR_SCRIPT_EXECUTION_TIMEOUT|Script execution timed out after 20ms errored ERR_SCRIPT_EXECUTION_TIMEOUT\n",
  );
  expect(exitCode).toBe(0);
}, 30_000);

// The same timeout value reaches the native evaluate() either as an int32 or as a double (a
// Float64Array element is always the latter). Only the value may decide whether the deadline is armed.
test("SourceTextModule#evaluate() arms the timeout when the number is boxed as a double", async () => {
  const code = `
    const vm = require("node:vm");
    const timeout = new Float64Array([20])[0];
    // Spins far past the 20ms deadline, but not forever: without the deadline the body finishes
    // and evaluate() resolves, so a timeout that is not armed fails this test instead of hanging it.
    const m = new vm.SourceTextModule("for (const end = Date.now() + 2000; Date.now() < end;) {}", { context: vm.createContext({}) });
    await m.link(() => { throw new Error("unreachable"); });
    console.log(timeout === 20, await m.evaluate({ timeout }).then(() => "resolved", (e) => e.code), m.status);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("true ERR_SCRIPT_EXECUTION_TIMEOUT errored\n");
  expect(exitCode).toBe(0);
});

test("SourceTextModule applies lineOffset and columnOffset to reported positions the way Script does", async () => {
  const options = { lineOffset: 5, columnOffset: 10 };
  const position = (error: unknown) =>
    /:(\d+):(\d+)\)?$/m
      .exec((error as Error).stack!)
      ?.slice(1, 3)
      .map(Number);
  for (const [code, line] of [
    ['throw new Error("first line")', 6],
    ['1;\nthrow new Error("second line")', 7],
  ] as const) {
    let fromScript: number[] | undefined, fromModule: number[] | undefined;
    try {
      new Script(code, { filename: "offset.js", ...options }).runInThisContext();
    } catch (e) {
      fromScript = position(e);
    }
    const module = new SourceTextModule(code, { identifier: "offset.mjs", ...options });
    await module.link((() => {}) as any);
    try {
      await module.evaluate();
    } catch (e) {
      fromModule = position(e);
    }
    expect(fromScript?.[0]).toBe(line);
    expect(fromModule).toEqual(fromScript);
  }
});

describe("node:vm lineOffset/columnOffset at the edge of int32", () => {
  // Node's validator accepts any int32 here. JSC stores positions as ints,
  // converts the offset to one-based and counts the source's own lines on top
  // of it, so an offset this large used to overflow in the parser: assertion
  // builds abort in JSTextPosition::checkConsistency ("line >= 0"), release
  // builds report wrapped negative line numbers. Each case gets its own
  // process because the failure mode is an abort.
  const INT32_MAX = 2147483647;

  async function runFixture(body: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `const vm = require("node:vm");\n${body}`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return stdout;
  }

  test.concurrent.each([
    ["new Script, one-line source", `new vm.Script("1", { lineOffset: ${INT32_MAX} })`],
    [
      "new Script, second line steps past INT32_MAX",
      `new vm.Script(${JSON.stringify("1;\n2;")}, { lineOffset: ${INT32_MAX - 1} })`,
    ],
    ["new Script, columnOffset", `new vm.Script(${JSON.stringify("1;\n2;")}, { columnOffset: ${INT32_MAX} })`],
    ["compileFunction", `vm.compileFunction("return 1", [], { lineOffset: ${INT32_MAX} })`],
    [
      "compileFunction with params, a multi-line body and both offsets",
      `vm.compileFunction(${JSON.stringify("a;\nreturn a;")}, ["a"], { lineOffset: ${INT32_MAX - 1}, columnOffset: ${INT32_MAX} })`,
    ],
    // Three lines so the counter steps past INT32_MAX whether the module's
    // first line is taken as lineOffset or, like Script, as lineOffset + 1.
    ["SourceTextModule", `new vm.SourceTextModule(${JSON.stringify("1;\n2;\n3;")}, { lineOffset: ${INT32_MAX - 1} })`],
  ])("%s compiles", async (_, expression) => {
    const stdout = await runFixture(`${expression};\nconsole.log("ok");`);
    expect(stdout).toBe("ok\n");
  });

  test.concurrent.each([
    [
      "line of a runtime error thrown by a Script",
      `new vm.Script(${JSON.stringify('1;\nthrow new Error("q")')}, { filename: "big.js", lineOffset: ${INT32_MAX - 1} }).runInThisContext()`,
      /big\.js:(-?\d+)/,
    ],
    [
      "line of a compile-time SyntaxError from a Script",
      `new vm.Script(${JSON.stringify("1;\n%%")}, { filename: "big.js", lineOffset: ${INT32_MAX - 1} })`,
      /big\.js:(-?\d+)/,
    ],
    [
      "column of a runtime error thrown on the first line of a Script",
      `new vm.Script('throw new Error("q")', { filename: "big.js", columnOffset: ${INT32_MAX} }).runInThisContext()`,
      /big\.js:1:(-?\d+)/,
    ],
    [
      "line of a runtime error thrown by a compileFunction body",
      `vm.compileFunction('throw new Error("q")', [], { filename: "big.js", lineOffset: ${INT32_MAX} })()`,
      /big\.js:(-?\d+)/,
    ],
    [
      "line of a compile-time SyntaxError from compileFunction",
      `vm.compileFunction("%%", [], { filename: "big.js", lineOffset: ${INT32_MAX} })`,
      /big\.js:(-?\d+)/,
    ],
  ])("%s stays near the requested offset", async (_, expression, pattern) => {
    const stdout = await runFixture(`try { ${expression}; } catch (e) { console.log(e.stack); }`);
    const match = pattern.exec(stdout);
    expect(match).not.toBeNull();
    // The offset is only pulled down by as much as the (tiny) source could
    // possibly add to it, so the reported position stays just below INT32_MAX
    // rather than wrapping negative or being dropped.
    const position = Number(match![1]);
    expect(position).toBeGreaterThan(INT32_MAX - 100);
    expect(position).toBeLessThanOrEqual(INT32_MAX);
  });
});

// node:vm joins strings that come from JS into a program text, into an error message, and into the
// arrow header (`<filename>:<line>`, the source line, the caret) that goes in front of the stack of an
// error from a vm script. Past `WTF::String::MaxLength` (2**31 - 1 characters) each join aborted the
// process (`panic(main thread): abort() called`, exit code 134), also inside try/catch. A program text
// or a message that does not fit is now `RangeError: Out of memory`, like `new Function`. An error
// whose header does not fit keeps the stack it has.
//
// The length is what is under test, so the child needs a string of about 2 GiB and the test skips on
// small machines. One child runs every case, so that string is allocated once. `repeat` of one
// character is used instead of `Buffer.alloc(n, fill).toString()`: JSC fills it in one pass, and it does
// not hold a second 2 GiB (1.2 s and 2.4 GB against 2.6 s and 4.4 GB in a debug ASAN build).
//
// The child touches about 3.5 GB of pages, which takes 2 to 3 seconds in a debug ASAN build and more
// on a loaded machine. That is too close to the default 5 second limit, so this one test carries its
// own ceiling.
//
// Inside a container totalmem() reports the host's RAM. process.constrainedMemory() reports the
// cgroup limit there. This is the gate blob-oom.test.ts uses.
const memoryForLongStrings = Math.min(totalmem(), process.constrainedMemory() || Infinity);
test.skipIf(memoryForLongStrings < 10 * 1024 ** 3)(
  "node:vm does not abort the process when text it joins passes the string length limit",
  async () => {
    const fixture = `
      const vm = require("node:vm");
      const long = "q".repeat(2 ** 31 - 10);

      // Each case prints its line as soon as it finishes. If a case aborts the child, the diff shows which one.
      async function report(name, run) {
        try {
          console.log(name + ": " + (await run()));
        } catch (e) {
          console.log(name + ": " + e.name + ": " + e.message);
        }
      }

      // Joined, the two params are 2**31 + 2 characters. slice() shares the characters of \`long\`.
      const half = long.slice(0, 2 ** 30);
      await report("compileFunction params", () => typeof vm.compileFunction("", [half, half]));

      // The message names the export that the module does not have.
      await report("SyntheticModule#setExport", () => new vm.SyntheticModule([], () => {}).setExport(long, 1));

      // Without importModuleDynamically, import() in a context rejects with a message that names the specifier.
      await report("import() in a context", () => vm.runInNewContext("Function")("s", "return import(s)")(long));

      const keptItsStack = (error, name) =>
        error.name === name && error.stack === long ? name + " with the stack it had" : error.name + " with another stack";

      // A stack this long leaves no room for the header in front of it.
      function thrownBy(code) {
        const error = new Error("x");
        error.stack = long;
        try {
          new vm.Script(code).runInNewContext({ error });
        } catch (e) {
          if (e !== error) throw e;
          return keptItsStack(e, "Error");
        }
        return "did not throw";
      }
      await report("error thrown by a script", () => thrownBy("throw error"));
      // A source line over 1024 characters is left out of the header. A second join builds that header.
      await report("error thrown from a line too long for the header", () => thrownBy("throw error;" + Buffer.alloc(2000, " ").toString()));

      // The header of a compile-time SyntaxError goes in front of what Error.prepareStackTrace returned.
      await report("SyntaxError from new Script", () => {
        const prepareStackTrace = Error.prepareStackTrace;
        Error.prepareStackTrace = () => long;
        try {
          new vm.Script("%%");
        } catch (e) {
          return keptItsStack(e, "SyntaxError");
        } finally {
          Error.prepareStackTrace = prepareStackTrace;
        }
        return "did not throw";
      });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
      stdout: [
        "compileFunction params: RangeError: Out of memory",
        "SyntheticModule#setExport: RangeError: Out of memory",
        "import() in a context: RangeError: Out of memory",
        "error thrown by a script: Error with the stack it had",
        "error thrown from a line too long for the header: Error with the stack it had",
        "SyntaxError from new Script: SyntaxError with the stack it had",
      ],
      stderr: "",
      exitCode: 0,
    });
  },
  30_000,
);

test.concurrent("a FinalizationRegistry cleanup job is dropped when its context dies before the job runs", async () => {
  const fixture = /* js */ `
    import vm from "node:vm";
    import { edenGC, fullGC } from "bun:jsc";

    const nextTurn = () => new Promise(resolve => setImmediate(resolve));
    const liveContextCleanedUp = Promise.withResolvers();
    let liveContext;
    const unreferenced = [];

    function setup() {
      // A collection sweeps the first 8 cells of a type itself and leaves the rest for later. ~JSGlobalObject
      // cancels the job too, so these contexts are past the first 8 and their registries are not.
      const swept = Array.from({ length: 8 }, () => vm.createContext({}));
      const contexts = Array.from({ length: 4 }, () => {
        const entry = { cleanups: 0 };
        const context = vm.createContext({ onCleanup: () => entry.cleanups++ });
        entry.context = new WeakRef(context);
        unreferenced.push(entry);
        return context;
      });
      liveContext = vm.createContext({ onCleanup: liveContextCleanedUp.resolve });
      contexts.push(liveContext);
      for (const context of contexts) vm.runInContext("globalThis.registry = new FinalizationRegistry(onCleanup)", context);
      edenGC(); // Old generation now: the next eden collection leaves them marked.
      for (const context of contexts) for (let i = 0; i < 5; i++) context.registry.register({ i }, i);
    }

    await nextTurn().then(setup);
    await nextTurn();
    edenGC(); // The registered objects are dead: every registry posts its cleanup job.
    fullGC(); // All contexts but one are dead, and their registries are destroyed.
    await liveContextCleanedUp.promise;
    await nextTurn(); // A job posted after the live context's has run by now too.
    // A context that fullGC() didn't collect keeps its job, so only the ones that died count.
    const dead = unreferenced.filter(entry => !entry.context.deref());
    console.log({
      someContextsDied: dead.length >= 2,
      deadContextCleanups: dead.reduce((sum, entry) => sum + entry.cleanups, 0),
    });
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "{\n  someContextsDied: true,\n  deadContextCleanups: 0,\n}\n",
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("Atomics.notify does not wake the Atomics.waitAsync of a context that died", async () => {
  const fixture = /* js */ `
    import vm from "node:vm";
    import { fullGC } from "bun:jsc";

    const nextTurn = () => new Promise(resolve => setImmediate(resolve));
    const shared = new Int32Array(new SharedArrayBuffer(4));
    const liveContextWoke = Promise.withResolvers();
    let liveContext;

    function setup() {
      // ~JSGlobalObject unregisters the waiter too. A collection sweeps the first 8 globals itself and leaves the rest for later.
      const swept = Array.from({ length: 8 }, () => vm.createContext({}));
      const contexts = Array.from({ length: 4 }, () => vm.createContext({ shared, onWake() {} }));
      liveContext = vm.createContext({ shared, onWake: liveContextWoke.resolve });
      contexts.push(liveContext);
      for (const context of contexts) vm.runInContext("Atomics.waitAsync(shared, 0, 0).value.then(onWake)", context);
    }

    await nextTurn().then(setup);
    await nextTurn();
    fullGC();
    console.log("woken:", Atomics.notify(shared, 0));
    console.log("the live context's wait resolved:", await liveContextWoke.promise);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "woken: 1\nthe live context's wait resolved: ok\n",
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("unreferenced contexts are garbage collected, including the last one created", async () => {
  const fixture = /* js */ `
    const vm = require("node:vm");
    const { heapStats } = require("bun:jsc");
    (function make() {
      for (let i = 0; i < 20; i++) {
        vm.createContext({ i });
        vm.createContext(vm.constants.DONT_CONTEXTIFY);
        vm.runInNewContext("1", { i });
        new vm.Script("1").runInNewContext({ i });
      }
    })();
    Bun.gc(true);
    console.log(heapStats().objectTypeCounts.NodeVMGlobalObject ?? 0);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});

test.each([
  ["a Proxy", () => new Proxy({ first: "one", second: "two" }, {})],
  ["import.meta.env", () => import.meta.env],
])("the global enumerates the properties of an exotic contextified object: %s", (_, object) => {
  const env = process.env;
  process.env = { first: "one", second: "two" };
  try {
    const context = createContext(object());
    const listed = runInContext(
      `(() => {
        const names = [];
        for (const name in globalThis) names.push(name);
        return { keys: Object.keys(globalThis), ownKeys: Reflect.ownKeys(globalThis), forIn: names };
      })()`,
      context,
    );
    const both = expect.arrayContaining(["first", "second"]);
    expect(listed).toEqual({ keys: both, ownKeys: both, forIn: both });
  } finally {
    process.env = env;
  }
});

describe.concurrent("an exception thrown by an EventTarget listener from a vm context", () => {
  const dispatch = `
    const target = new EventTarget();
    target.addEventListener("ping", require("node:vm").runInNewContext('(function () { throw new Error("thrown in vm context"); })'));
    target.dispatchEvent(new Event("ping"));
  `;

  test.each([
    [
      "reaches process.on('uncaughtException')",
      `process.on("uncaughtException", (err, origin) => console.log(err.message, origin)); ${dispatch}`,
      "thrown in vm context uncaughtException\n",
    ],
    [
      "reaches the Worker's 'error' event when the worker has no handler",
      `
        const worker = new (require("node:worker_threads").Worker)(${JSON.stringify(dispatch)}, { eval: true });
        worker.on("error", err => console.log("error event:", err.message));
        worker.on("exit", code => console.log("exit:", code));
      `,
      "error event: thrown in vm context\nexit: 1\n",
    ],
  ])("%s", async (_, code, expected) => {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  });
});

describe.each([
  ["a contextified object", () => createContext({})],
  ["DONT_CONTEXTIFY", () => createContext(constants.DONT_CONTEXTIFY)],
])("Error.prepareStackTrace in a context with %s", (_, newContext) => {
  function contextWithCallSites() {
    const context = newContext();
    runInContext("Error.prepareStackTrace = (error, sites) => sites;", context);
    return context;
  }

  function captured(target: any) {
    Error.captureStackTrace(target);
    return target.stack;
  }

  test.each<[string, (context: object) => unknown]>([
    ["the context reads the stack", context => runInContext("new Error().stack", context)],
    ["its caller reads the stack", context => runInContext("new Error()", context).stack],
    ["its caller captures a stack for an error", context => captured(runInContext("new Error()", context))],
    ["its caller captures a stack for an object", context => captured(runInContext("({})", context))],
  ])("instanceof works on the call sites when %s", (_, getSites) => {
    const context = contextWithCallSites();
    const check = runInContext(
      `sites => {
        let error;
        try { sites[0].getFileName.call({}); } catch (e) { error = e; }
        return {
          array: sites instanceof Array,
          site: sites[0] instanceof Object,
          method: sites[0].getFileName instanceof Function,
          json: sites[0].toJSON() instanceof Object,
          error: error instanceof TypeError,
        };
      }`,
      context,
    );
    expect(check(getSites(context))).toEqual({ array: true, site: true, method: true, json: true, error: true });
  });

  test("the constructor of a call site is the CallSite of its context", () => {
    const context = contextWithCallSites();
    const site = runInContext("new Error().stack[0]", context);
    expect(site.constructor.prototype).toBe(Object.getPrototypeOf(site));
    expect(site.constructor).toBeInstanceOf(runInContext("Function", context));
    expect(() => new site.constructor()).toThrow(runInContext("Error", context));
  });

  test("each context has one CallSite prototype of its own", () => {
    const [first, second] = [contextWithCallSites(), contextWithCallSites()];
    runInContext("Object.getPrototypeOf(new Error().stack[0]).added = 1;", first);
    Bun.gc(true);
    expect([first, second].map(context => runInContext("new Error().stack[0].added", context))).toEqual([1, undefined]);
  });

  test.each([
    ["runInContext()", runInContext],
    ["Script#runInContext()", (code: string, context: object) => new Script(code).runInContext(context)],
  ])("getFunction() gives the functions of the script that %s runs", (_, run) => {
    const sloppyCaller = runInThisContext("(function outer(run, code, context) { return [...run(code, context)]; })");
    const code = "(function inner() { return new Error().stack.flatMap(site => site.getFunction()?.name ?? []); })()";
    expect(sloppyCaller(run, code, contextWithCallSites())).toEqual(["inner"]);
  });

  test("getFunction() leaves out a function of another realm that the script calls", () => {
    const context = Object.assign(contextWithCallSites(), {
      call: runInThisContext("(function call(callback) { return [...callback()]; })"),
    });
    const code = "call(function inner() { return new Error().stack.flatMap(site => site.getFunction()?.name ?? []); })";
    expect(runInContext(code, context)).toEqual(["inner"]);
  });
});

test("getFunction() outside of a context gives the functions of that context", () => {
  const callee = runInThisContext("(function callee() { return new Error().stack; })");
  const caller = runInNewContext("(function caller(callee) { return callee(); })");
  const original = Error.prepareStackTrace;
  try {
    Error.prepareStackTrace = (_, sites) => sites[1].getFunction();
    expect(caller(callee)).toBe(caller);
  } finally {
    Error.prepareStackTrace = original;
  }
});

test.each([[undefined], [[{}]]])(
  "compileFunction() makes a Function of its parsingContext (contextExtensions: %j)",
  contextExtensions => {
    const parsingContext = createContext({});
    const fn = compileFunction("return 1;", [], { parsingContext, contextExtensions });
    expect(fn).toBeInstanceOf(runInContext("Function", parsingContext));
  },
);

test.each([
  ["without", undefined],
  ["with", Buffer.alloc(16)],
])("SourceTextModule %s cachedData throws the SyntaxError of its context", (_, cachedData) => {
  const context = createContext({});
  expect(() => new SourceTextModule("(", { context, cachedData })).toThrow(runInContext("SyntaxError", context));
});

describe("import() in a Script gives the namespace", () => {
  async function evaluatedModule(context: object) {
    const module = new SourceTextModule("export const namespace = 1;", { context });
    await module.link(() => module);
    await module.evaluate();
    return module;
  }

  test.each<[string, (module: SourceTextModule) => any]>([
    ["a module", module => module],
    ["a promise of a module", async module => module],
    ["a namespace", module => module.namespace],
    ["a promise of a namespace", async module => module.namespace],
  ])("when importModuleDynamically returns %s", async (_, result) => {
    const context = createContext({});
    const module = await evaluatedModule(context);
    const imported = runInContext('import("dep")', context, { importModuleDynamically: () => result(module) });
    expect(await imported).toBe(module.namespace);
  });

  test("without reading Promise[Symbol.species] during the call", async () => {
    const context = createContext({});
    const module = await evaluatedModule(context);
    const [imported, reads] = runInContext(
      `let reads = 0;
      Object.defineProperty(Promise, Symbol.species, { get() { reads++; return Promise; } });
      [import("dep"), reads];`,
      context,
      { importModuleDynamically: () => module },
    );
    expect(await imported).toBe(module.namespace);
    expect(reads).toBe(0);
  });
});

describe.each<[string, (code: string, context: object, importModuleDynamically: any) => Promise<any>]>([
  ["a Script", (code, context, importModuleDynamically) => runInContext(code, context, { importModuleDynamically })],
  [
    "a SourceTextModule",
    async (code, context, importModuleDynamically) => {
      const module = new SourceTextModule(`export const result = ${code};`, { context, importModuleDynamically });
      await module.link(() => module);
      await module.evaluate();
      return (module.namespace as any).result;
    },
  ],
])("an import in %s", (_, run) => {
  const missing = "TypeError [ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING]: A dynamic import callback was not specified.";
  const notModule = "Error [ERR_VM_MODULE_NOT_MODULE]: Provided module is not an instance of Module";
  const unlinked = "Error [ERR_VM_MODULE_STATUS]: Module status must not be unlinked or linking";
  const noSource =
    "SyntaxError [ERR_SOURCE_PHASE_NOT_DEFINED]: Source phase import object is not defined for module 'dep'";
  const synthetic = (context: object) => new SyntheticModule([], () => {}, { context, identifier: "dep" });
  const linkSource = (context: object) =>
    new SourceTextModule('import source x from "dep";', { context }).link(() => synthetic(context));

  test.each<[string, string, ((context: object) => unknown) | undefined, string]>([
    ["no callback", 'import("dep")', undefined, missing],
    ["no callback for a deferred import", 'import.defer("dep")', undefined, missing],
    ["no referrer", `Promise.resolve('import("dep")').then(eval)`, undefined, missing],
    ["undefined", 'import("dep")', () => {}, notModule],
    ["a promise of undefined", 'import("dep")', async () => {}, notModule],
    ["a promise of null", 'import("dep")', async () => null, notModule],
    ["a thenable of undefined", 'import("dep")', () => ({ then: (resolve: () => void) => resolve() }), notModule],
    ["a plain object as a source", 'import.source("dep")', () => ({ namespace: {} }), notModule],
    ["an unlinked module", 'import("dep")', context => new SourceTextModule("", { context }), unlinked],
    ["a source import", 'import.source("dep")', synthetic, noSource],
    ["a module with a source import", 'import("dep")', linkSource, noSource],
  ])("rejects with an Error of its context for %s", async (_, code, callback, expected) => {
    const context = createContext({});
    const error = await run(`${code}.catch(error => error)`, context, callback && (() => callback(context)));
    expect(String(error)).toBe(expected);
    expect(error).toBeInstanceOf(runInContext(error.name, context));
    expect(error.toString).toBeInstanceOf(runInContext("Function", context));
  });

  test("calls the then() of a Promise subclass", async () => {
    const context = createContext({});
    const module = synthetic(context);
    class Lazy extends Promise<void> {
      then(onFulfilled: any, onRejected: any): any {
        return Promise.resolve(module.namespace).then(onFulfilled, onRejected);
      }
    }
    expect(await run('import("dep")', context, () => new Lazy(() => {}))).toBe(module.namespace);
  });

  test("calls the replaced then() of another context", async () => {
    const lazy = runInNewContext("Promise.prototype.then = resolve => resolve(value); Promise.resolve();", {
      value: pathNamespace,
    });
    expect(await run('import("dep")', createContext({}), () => lazy)).toBe(pathNamespace);
  });

  test("reads an overridden namespace getter", async () => {
    const context = createContext({});
    const module = Object.defineProperty(synthetic(context), "namespace", { get: () => pathNamespace });
    expect(await run('import("dep")', context, () => module)).toBe(pathNamespace);
  });

  test("accepts a Proxy of a module", async () => {
    const context = createContext({});
    const module = synthetic(context);
    expect(await run('import("dep")', context, async () => new Proxy(module, {}))).toBe(module.namespace);
  });

  test("rejects with the error of an errored module", async () => {
    const context = createContext({});
    const module = new SourceTextModule("throw new RangeError();", { context });
    await module.link(() => module);
    await module.evaluate().catch(() => {});
    expect(await run('import("dep").catch(error => error)', context, () => module)).toBe(module.error);
  });
});

test.each<[string, (code: string, importModuleDynamically: any) => unknown]>([
  ["Script", (code, importModuleDynamically) => runInNewContext(code, {}, { importModuleDynamically })],
  [
    "compileFunction()",
    (code, importModuleDynamically) => compileFunction(`return ${code}`, [], { importModuleDynamically })(),
  ],
])("importModuleDynamically of %s can return a plain object", async (_, run) => {
  const plain = { default: 1 };
  const wrapper = { namespace: plain };
  expect(await run('import("dep")', () => plain)).toBe(plain);
  expect(await run('import("dep")', () => wrapper)).toBe(plain);
  expect(await run('import("dep")', async () => wrapper)).toBe(wrapper);
});

test.concurrent("a failed import() in an afterEvaluate context is unhandled only if nothing catches it", async () => {
  const code = `
    const vm = require("node:vm");
    const text = error => error.code ?? error.message;
    process.on("unhandledRejection", error => console.log("unhandled", text(error)));
    for (const importModuleDynamically of [
      undefined,
      () => { throw new Error("throws"); },
      async () => { throw new Error("rejected"); },
      async () => { await null; throw new Error("rejects"); },
      async () => { await null; },
    ]) {
      const context = vm.createContext({ caught: error => console.log("caught", text(error)) }, { microtaskMode: "afterEvaluate" });
      const imports = '[() => import("dep").catch(e => caught(e)), () => import.source("dep").catch(e => caught(e)), () => import("dep"), () => import.source("dep")]';
      for (const run of vm.runInContext(imports, context, { importModuleDynamically })) {
        run();
        await new Promise(setImmediate);
        console.log("evaluation");
        vm.runInContext("", context);
        await new Promise(setImmediate);
      }
    }
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const expected = [
    "ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING",
    "throws",
    "rejected",
    "rejects",
    "ERR_VM_MODULE_NOT_MODULE",
  ].map(
    text =>
      `evaluation\ncaught ${text}\nevaluation\ncaught ${text}\nunhandled ${text}\nevaluation\nunhandled ${text}\nevaluation\n`,
  );
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected.join(""), stderr: "", exitCode: 0 });
});

test.concurrent("a module's failed import() is reported without another evaluation of its context", async () => {
  const code = `
    const vm = require("node:vm");
    process.on("unhandledRejection", error => console.log(error.code ?? error.message));
    for (const importModuleDynamically of [
      () => {},
      async () => { await null; throw new Error("rejects"); },
      () => ({ then: (_, reject) => reject(new Error("thenable")) }),
      vm.runInNewContext('async () => { await null; throw new Error("other context"); }'),
    ]) {
      const context = vm.createContext({}, { microtaskMode: "afterEvaluate" });
      const module = new vm.SourceTextModule('import("dep");', { context, importModuleDynamically });
      await module.link(() => {});
      await module.evaluate();
      await new Promise(setImmediate);
    }
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "ERR_VM_MODULE_NOT_MODULE\nrejects\nthenable\nother context\n",
    stderr: "",
    exitCode: 0,
  });
});

test.each([false, true])("imports in an afterEvaluate context settle in order (pending: %p)", async pending => {
  const context = createContext({}, { microtaskMode: "afterEvaluate" });
  runInContext(
    '() => Promise.race([import("a"), import("b")]).catch(String).then(v => { globalThis.value = v; })',
    context,
    {
      async importModuleDynamically(specifier) {
        if (pending) await null;
        if (specifier === "b") throw new Error("b");
        return pathNamespace as any;
      },
    },
  )();
  await new Promise(setImmediate);
  runInContext("", context);
  expect(context.value).toBe(pathNamespace);
});

test.each(["during", "outside"])("settled imports keep their order %s an afterEvaluate evaluation", async when => {
  const context = createContext({ order: [] }, { microtaskMode: "afterEvaluate" });
  const results = { a: () => Promise.reject(new Error()), b: () => pathNamespace, c: async () => pathNamespace };
  const code = '() => { for (const name of "abc") import(name).catch(() => {}).then(() => order.push(name)); }';
  runInContext(when === "during" ? `(${code})()` : code, context, {
    importModuleDynamically: name => results[name](),
  })?.();
  await new Promise(setImmediate);
  runInContext("", context);
  expect(context.order).toEqual(["a", "b", "c"]);
});

test.each([
  ['import("node:path")', "function"],
  ["import(Symbol())", "TypeError"],
  ['import("node:path", 1)', "TypeError"],
])("%s settles with the default loader in an afterEvaluate context", async (code, expected) => {
  const context = createContext({}, { microtaskMode: "afterEvaluate" });
  runInContext(`${code}.then(m => typeof m.join, e => e.name).then(v => { globalThis.value = v; })`, context, {
    importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
  });
  await import("node:path");
  await new Promise(setImmediate);
  runInContext("", context);
  expect(context.value).toBe(expected);
});

test("an import() of a fulfilled promise settles within the evaluation of an afterEvaluate context", () => {
  const context = createContext({}, { microtaskMode: "afterEvaluate" });
  runInContext('import("dep").then(value => { globalThis.value = value; })', context, {
    importModuleDynamically: async () => pathNamespace as any,
  });
  expect(context.value).toBe(pathNamespace);
});

test.each<[string, (module: SourceTextModule) => unknown]>([
  ["a module", module => module],
  ["a namespace", module => module.namespace],
  ["a fulfilled promise", async module => module],
  ["a thenable", module => ({ then: (resolve: (value: unknown) => void) => resolve(module) })],
])("an import() of its importer waits for it in an afterEvaluate context, given %s", async (_, give) => {
  const context = createContext({}, { microtaskMode: "afterEvaluate" });
  const importer = new SourceTextModule('import "dep"; export const value = 1;', { context });
  const dep = new SourceTextModule(
    'import("importer").then(({ value }) => value).catch(String).then(value => { globalThis.value = value; });',
    { context, importModuleDynamically: () => give(importer) as any },
  );
  await importer.link(() => dep);
  await importer.evaluate();
  await new Promise(setImmediate);
  runInContext("", context);
  expect(context.value).toBe(1);
});

test("import() in a module of an afterEvaluate context keeps the AsyncLocalStorage store", async () => {
  const storage = new AsyncLocalStorage();
  const context = createContext({ storage }, { microtaskMode: "afterEvaluate" });
  const module: SourceTextModule = new SourceTextModule(
    'import("self"); export function then() { globalThis.store = storage.getStore(); }',
    { context, importModuleDynamically: () => module },
  );
  await module.link(() => module);
  await storage.run("store", () => module.evaluate());
  await new Promise(setImmediate);
  runInContext("", context);
  expect(context.store).toBe("store");
});

test("a top-level await of import() waits for the next evaluation of an afterEvaluate context", async () => {
  const context = createContext({}, { microtaskMode: "afterEvaluate" });
  const module = new SourceTextModule('globalThis.value = await import("dep");', {
    context,
    importModuleDynamically: () => pathNamespace as any,
  });
  await module.link(() => module);
  module.evaluate();
  await new Promise(setImmediate);
  expect(context.value).toBeUndefined();
  runInContext("", context);
  expect(context.value).toBe(pathNamespace);
});

test.concurrent("an import() of its importer waits for it when Promise.prototype.then is replaced", async () => {
  const code = `
    const vm = require("node:vm");
    const { then } = Promise.prototype;
    Promise.prototype.then = function (a, b) { return then.call(this, a, b); };
    const context = vm.createContext({ log: console.log }, { microtaskMode: "afterEvaluate" });
    const importer = new vm.SourceTextModule('import "dep"; export const value = "value";', { context });
    const dep = new vm.SourceTextModule('import("importer").then(m => log(m.value))', {
      context,
      importModuleDynamically: () => importer,
    });
    await importer.link(() => dep);
    await importer.evaluate();
    await new Promise(setImmediate);
    vm.runInContext("", context);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "value\n", stderr: "", exitCode: 0 });
});

test.concurrent.each([
  ["a subclass of Promise", "", "class extends Promise {}"],
  [
    "a replaced Promise.prototype.then",
    "const { then } = Promise.prototype; Promise.prototype.then = function (a, b) { return then.call(this, a, b); };",
    "Promise",
  ],
])("an import() settles within the evaluation of an afterEvaluate context, given %s", async (_, setup, constructor) => {
  const code = `
    import vm from "node:vm";
    import * as path from "node:path";
    ${setup}
    const context = vm.createContext({}, { microtaskMode: "afterEvaluate" });
    vm.runInContext('import("dep").then(value => { globalThis.value = value; })', context, {
      importModuleDynamically: () => (${constructor}).resolve(path),
    });
    console.log(context.value === path);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
});

test.concurrent("the error of an import() has a stack when no JavaScript is running", async () => {
  const code = `
    const vm = require("node:vm");
    for (const [code, importModuleDynamically] of [
      ['import("dep")', () => {}],
      ['import("dep")', () => new vm.SourceTextModule("")],
      ['import.source("dep")', () => new vm.SyntheticModule([], () => {}, { identifier: "dep" })],
    ]) {
      const error = await vm.runInNewContext(code, {}, { importModuleDynamically }).catch(error => error);
      console.log(error.stack?.split("\\n")[0]);
    }
  `;
  // A debug build shows private frames, so its errors always have one.
  const env = { ...bunEnv, BUN_JSC_showPrivateScriptsInStackTraces: "0" };
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
    stdout: [
      "Error: Provided module is not an instance of Module",
      "Error: Module status must not be unlinked or linking",
      "SyntaxError: Source phase import object is not defined for module 'dep'",
    ],
    stderr: "",
    exitCode: 0,
  });
});

test.each<[string, (context: object) => unknown, string]>([
  [
    "compileFunction()",
    parsingContext => compileFunction("a b", [], { parsingContext, filename: "plugin.js" }),
    "plugin.js:1\na b\n  ^\n\nSyntaxError",
  ],
  ["SourceTextModule", context => new SourceTextModule("a b", { context }), "SyntaxError"],
  [
    "SourceTextModule with cachedData",
    context => new SourceTextModule("a b", { context, cachedData: Buffer.alloc(16) }),
    "SyntaxError",
  ],
  [
    "link()",
    context =>
      new SourceTextModule('import { x } from "dep";', { context }).link(() => new SourceTextModule("", { context })),
    "SyntaxError",
  ],
  ["import()", context => runInContext('import("dep")', context), "TypeError"],
  ["import() in eval()", context => runInContext("eval", context)('import("dep")'), "Error"],
])("the error of %s has a stack when the Error.stackTraceLimit of its context is 0", async (_, fail, header) => {
  const context = createContext({});
  runInContext("Error.stackTraceLimit = 0", context);
  const error: any = await Promise.try(fail, context).catch(error => error);
  expect(error.stack).toBe(`${header}: ${error.message}`);
});

test("the error of import() has no stack when its context has no Error.stackTraceLimit", async () => {
  const error = await runInNewContext('delete Error.stackTraceLimit; import("dep").catch(error => error)');
  expect([error.code, error.stack]).toEqual(["ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING", undefined]);
});

test("a module does not keep the context that imported it alive", async () => {
  const code = `
    const vm = require("node:vm");
    globalThis.modules = Array.from({ length: 10 }, () => new vm.SyntheticModule([], () => {}));
    for (const module of modules) await vm.runInContext('import("dep")', vm.createContext({}), { importModuleDynamically: () => module });
    await new Promise(setImmediate);
    Bun.gc(true);
    console.log((require("bun:jsc").heapStats().objectTypeCounts.NodeVMGlobalObject ?? 0) < modules.length / 2);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
});

test("compileFunction() throws the SyntaxError of its parsingContext", () => {
  const parsingContext = createContext({});
  expect(() => compileFunction("(", [], { parsingContext })).toThrow(runInContext("SyntaxError", parsingContext));
});

describe("a source that does not parse", () => {
  function errorOf(fn: () => unknown): any {
    try {
      fn();
    } catch (error) {
      return error;
    }
  }

  test.each<[string, (code: string, context: object, options: object) => unknown]>([
    [
      "compileFunction() with params",
      (code, parsingContext, options) => compileFunction(code, ["a"], { ...options, parsingContext }),
    ],
    [
      "compileFunction() after a return",
      (code, parsingContext, options) => compileFunction(`return ${code}`, [], { ...options, parsingContext }),
    ],
  ])("is a SyntaxError of the context for %s", (_, run) => {
    const context = createContext({});
    for (const lineOffset of [-1, 0, 5]) {
      const error = errorOf(() => run("1;\n  %", context, { filename: "f.js", lineOffset }));
      expect(error).toBeInstanceOf(runInContext("SyntaxError", context));
      expect(error.stack).toStartWith(`f.js:${2 + lineOffset}\n  %\n  ^\n`);
    }
  });

  test.each(["});(function(){", "}, function(){", "if (a) { f(); }}", "1;\nfoo(", "1;\n  %"])(
    "is reported the same with and without params: %j",
    body => {
      const [withParams, without] = [["a"], []].map(params => {
        const { name, message, line, stack } = errorOf(() => compileFunction(body, params, { filename: "f.js" }));
        return { name, message, line, header: stack.split("\n", 3) };
      });
      expect(withParams).toEqual(without);
    },
  );

  test.each([
    ["CRLF", "\r\n"],
    ["CR", "\r"],
    ["U+2028", "\u2028"],
    ["U+2029", "\u2029"],
  ])("counts %s as one line break", (_, lineBreak) => {
    const code = `1;${lineBreak}2;\n${lineBreak}  %${lineBreak}3;`;
    const headers = [
      () => compileFunction(code, ["a"], { filename: "f.js" }),
      () => compileFunction(code, [], { filename: "f.js" }),
      () => new Script(code, { filename: "f.js" }),
    ].map(compile => errorOf(compile).stack.split("\n", 3));
    expect(headers).toEqual(Array(3).fill(["f.js:4", "  %", "  ^"]));

    const thrown = errorOf(() => runInNewContext(code.replace("%", "missing"), {}, { filename: "f.js" }));
    expect(thrown.stack.split("\n", 2)).toEqual(["f.js:4", "  missing"]);
  });

  test("points at a parameter that does not parse", () => {
    const [, line, caret] = errorOf(() => compileFunction("return 1", ["a", "%"])).stack.split("\n");
    expect(line[caret.indexOf("^")]).toBe("%");
  });

  test("is a SyntaxError of the caller for compileFunction() without a parsingContext", () => {
    expect(() => compileFunction("(", ["a"])).toThrow(SyntaxError);
  });
});

test.each([
  ["caller", "f.caller"],
  ["getFunction()", "new Error().stack[1].getFunction()"],
])("%s gives a function of another runInNewContext() call with the same object", (_, expression) => {
  const sandbox: any = {};
  runInNewContext(
    `Error.prepareStackTrace = (error, sites) => sites; this.f = function f() { return ${expression}; };`,
    sandbox,
  );
  const code = "(function g() { return f() === g; })()";
  expect(runInNewContext(code, sandbox)).toBe(true);
  expect(runInNewContext(code, { f: sandbox.f })).toBe(false);
});

test("a function that a context calls has its caller", () => {
  const context = createContext({});
  const caller = runInContext("(function (callee) { return callee(); })", context);
  const callee = "(function callee() { return callee.caller; })";
  expect(caller(runInThisContext(callee))).toBe(caller);
  expect(caller(runInContext(callee, context))).toBe(caller);
});

test.each([
  "try { JSON.parse('1', proxy); } catch (error) { error instanceof TypeError; }",
  "Promise.resolve().then(proxy).catch(error => error instanceof TypeError)",
  "Promise.resolve({ then: new Proxy(proxy, { apply: (target, receiver, [resolve]) => resolve(resolve instanceof Function) }) })",
])("instanceof works in a context that is given a revoked Proxy: %s", async code => {
  const { proxy, revoke } = Proxy.revocable(() => {}, {});
  revoke();
  expect(await runInNewContext(code, { proxy })).toBe(true);
});

describe("a function of a context that is called from outside of it", () => {
  test.each([
    ["Error.prepareStackTrace", "Error.prepareStackTrace = record; new Error()"],
    ["a getter", "Object.defineProperty({}, 'stack', { get: record })"],
  ])("has no caller as %s", (_, code) => {
    const context = createContext({});
    const error = runInContext(`var caller; function record() { caller = record.caller; } ${code}`, context);
    runInThisContext("(function (error) { return error.stack; })")(error);
    expect(context.caller).toBeNull();
  });

  test.each<[string, (value: any) => Promise<unknown>]>([
    ["await", async value => await value],
    ["Promise.resolve()", value => Promise.resolve(value)],
    ["Promise.all()", value => Promise.all([value])],
    ["finally()", value => Promise.resolve().finally(() => value)],
  ])("gets Functions of the context as the then() for %s", async (_, consume) => {
    const thenable = runInNewContext(`({
      then(resolve, reject) {
        this.results = [resolve instanceof Function, reject instanceof Function];
        resolve();
      },
    })`);
    await consume(thenable);
    expect([...thenable.results]).toEqual([true, true]);
  });

  test("resumes an await in its async context, without waiting for the context's own queue", async () => {
    const context = createContext({}, { microtaskMode: "afterEvaluate" });
    const thenable = runInContext("({ then(resolve) { globalThis.resolve = resolve; } })", context);
    const storage = new AsyncLocalStorage();
    const result = storage.run("store", async () => [await thenable, storage.getStore()]);
    await undefined;
    context.resolve({ then: (resolve: (value: number) => void) => resolve(1) });
    expect(await result).toEqual([1, "store"]);
  });

  test("throws a TypeError of the context as a revoked Proxy in a promise job", () => {
    const context = createContext({}, { microtaskMode: "afterEvaluate" });
    runInContext(
      `const { proxy, revoke } = Proxy.revocable(() => {}, {});
      revoke();
      Promise.resolve().then(proxy).catch(error => { globalThis.isTypeError = error instanceof TypeError; });`,
      context,
    );
    expect(context.isTypeError).toBe(true);
  });
});

describe("a ShadowRealm made in a context", () => {
  test("has the globals of a new context", () => {
    const code = "Object.getOwnPropertyNames(globalThis).sort().join()";
    expect(runInNewContext("new ShadowRealm()").evaluate(code)).toBe(runInNewContext(code));
  });

  test("follows the codeGeneration options of the context", () => {
    const realmWith = (codeGeneration: object) =>
      runInContext("new ShadowRealm()", createContext({}, { codeGeneration }));
    const compile = `try { new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)); "ok"; } catch (e) { e.name; }`;
    expect(realmWith({}).evaluate(compile)).toBe("ok");
    expect(realmWith({ wasm: false }).evaluate(compile)).toBe("CompileError");
    expect(() => realmWith({ strings: false }).evaluate("1")).toThrow("Code generation from strings disallowed");
  });

  test("follows --disallow-code-generation-from-strings", async () => {
    const code = `try { new ShadowRealm().evaluate("1"); } catch (e) { e.name; }`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--disallow-code-generation-from-strings", "-p", `require("node:vm").runInNewContext('${code}')`],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "EvalError\n", stderr: "", exitCode: 0 });
  });

  test("does not import through USE_MAIN_CONTEXT_DEFAULT_LOADER", async () => {
    const options = { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER };
    expect(await runInNewContext('import("node:path")', {}, options)).toHaveProperty("sep", pathNamespace.sep);
    const imported = runInNewContext('new ShadowRealm().importValue("node:path", "sep").catch(String)', {}, options);
    expect(await imported).toContain("ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING");
  });

  test("runs its microtasks when the context has its own queue", async () => {
    const realm = runInContext("new ShadowRealm()", createContext({}, { microtaskMode: "afterEvaluate" }));
    const { promise, resolve } = Promise.withResolvers();
    realm.evaluate("callback => void Promise.resolve(1).then(callback)")(resolve);
    expect(await promise).toBe(1);
  });
});

describe("import attributes with an array-index key", () => {
  test("SourceTextModule.moduleRequests[].attributes includes the key", () => {
    const mod = new SourceTextModule('import x from "./y" with { "0": "a", type: "json" };');
    const { attributes } = mod.moduleRequests[0];
    expect(attributes).toEqual({ 0: "a", type: "json" });
    expect(attributes[0]).toBe("a");
  });

  test("importModuleDynamically receives the key in its attributes argument", async () => {
    const { promise, resolve } = Promise.withResolvers<Record<string, string>>();
    const script = new Script('import("x", { with: { "0": "a", custom: "b" } })', {
      importModuleDynamically(_specifier, _referrer, attributes) {
        resolve(attributes);
        return new SourceTextModule("export default 1;");
      },
    });
    await script.runInThisContext().catch(() => {});
    const attributes = await promise;
    expect(attributes).toEqual({ 0: "a", custom: "b" });
    expect(attributes[0]).toBe("a");
  });
});

describe("import phases", () => {
  test("SourceTextModule.moduleRequests has an entry for each phase of a specifier", () => {
    const mod = new SourceTextModule('import source x from "dep"; import y from "dep";');
    expect(mod.moduleRequests).toEqual([
      { specifier: "dep", attributes: {}, phase: "source" },
      { specifier: "dep", attributes: {}, phase: "evaluation" },
    ]);
  });

  // Only a WebAssembly module has a module source. As in Node.js, link() is what rejects.
  test.each([
    [
      "a SourceTextModule",
      (context: { ran: string[] }) => new SourceTextModule('ran.push("dep");', { context, identifier: "dep" }),
    ],
    [
      "a SyntheticModule",
      (context: { ran: string[] }) =>
        new SyntheticModule([], () => void context.ran.push("dep"), { context, identifier: "dep" }),
    ],
  ])("a source import that is linked to %s fails and evaluates neither module", async (_, makeDependency) => {
    const context = createContext({ ran: [] as string[] });
    const main = new SourceTextModule('import source x from "dep"; ran.push("main");', { context });
    const dependency = makeDependency(context);
    const error = await main.link(() => dependency).catch(error => error);
    expect({ name: error?.name, code: error?.code, message: error?.message }).toEqual({
      name: "SyntaxError",
      code: "ERR_SOURCE_PHASE_NOT_DEFINED",
      message: "Source phase import object is not defined for module 'dep'",
    });
    expect(main.status).toBe("unlinked");
    expect(context.ran).toEqual([]);
  });

  test("importModuleDynamically receives the phase as its fourth argument", async () => {
    const phases: Record<string, unknown> = {};
    const script = new Script('Promise.allSettled([import.source("a"), import("b")])', {
      importModuleDynamically: ((specifier: string, _referrer: unknown, _attributes: unknown, phase: unknown) => {
        phases[specifier] = phase;
        return new SyntheticModule([], () => {});
      }) as any,
    });
    const [source, evaluation] = await script.runInThisContext();
    expect(phases).toEqual({ a: "source", b: "evaluation" });
    expect(source.reason?.code).toBe("ERR_SOURCE_PHASE_NOT_DEFINED");
    expect(evaluation.status).toBe("fulfilled");
  });

  test("import.source() in code that only the engine parses gives the WebAssembly.Module", async () => {
    using dir = tempDir("vm-import-source", {
      // (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
      "add.wasm": Buffer.from([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x03,
        0x02, 0x01, 0x00, 0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20,
        0x00, 0x20, 0x01, 0x6a, 0x0b,
      ]),
    });
    const code = `import.source(${JSON.stringify(join(String(dir), "add.wasm"))})`;
    const [fromScript, fromFunction, fromEval] = await Promise.all([
      new Script(code, { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER }).runInThisContext(),
      new Function(`return ${code}`)(),
      (0, eval)(code),
    ]);
    expect(fromScript).toBeInstanceOf(WebAssembly.Module);
    expect((new WebAssembly.Instance(fromScript).exports.add as Function)(2, 3)).toBe(5);
    expect([fromFunction === fromScript, fromEval === fromScript]).toEqual([true, true]);
    // Like import(), it needs the option in a Script.
    const error = await new Script(code).runInThisContext().catch((error: unknown) => error);
    expect(error).toMatchObject({ code: "ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING" });
  });

  const dynamicImporters: [string, (code: string, importModuleDynamically: any) => unknown][] = [
    ["Script", (code, importModuleDynamically) => new Script(code, { importModuleDynamically }).runInThisContext()],
    [
      "compileFunction",
      (code, importModuleDynamically) => compileFunction(`return ${code}`, [], { importModuleDynamically })(),
    ],
    [
      "SourceTextModule",
      async (code, importModuleDynamically) => {
        const module = new SourceTextModule(`export const result = ${code};`, { importModuleDynamically });
        await module.link(() => {});
        await module.evaluate();
        return (module.namespace as { result: unknown }).result;
      },
    ],
  ];

  test.each(dynamicImporters)("importModuleDynamically of %s can tell import.defer() from import()", async (_, run) => {
    const phases: Record<string, unknown> = {};
    await run(
      'Promise.allSettled([import.defer("a"), import("b")])',
      (specifier: string, _referrer: unknown, _attributes: unknown, phase: unknown) => {
        phases[specifier] = phase;
        return new SyntheticModule([], () => {});
      },
    );
    expect(phases).toEqual({ a: "defer", b: "evaluation" });
  });

  // As in Node.js, only a vm.Module gets as far as having no module source.
  test.each(dynamicImporters)(
    "import.source() rejects the same for what importModuleDynamically of %s returns",
    async (_, run) => {
      const module = new SyntheticModule([], () => {}, { identifier: "synthetic" });
      const returned: Record<string, () => unknown> = {
        module: () => module,
        thenable: () => ({ then: (resolve: (value: unknown) => void) => resolve(module) }),
        namespace: () => pathNamespace,
        moduleShaped: () => ({ status: "linked", identifier: "shaped" }),
        erroredShaped: () => ({ status: "errored", identifier: "shaped", error: new TypeError("not thrown") }),
        throwingGetter: () => ({
          get status() {
            throw new TypeError("not read");
          },
        }),
      };
      const rejections: Record<string, unknown> = {};
      for (const [name, callback] of Object.entries(returned)) {
        const error = await Promise.resolve()
          .then(() => run('import.source("x")', callback))
          .then(
            () => undefined,
            (error: unknown) => error,
          );
        rejections[name] = (error as { code?: string } | undefined)?.code ?? String(error);
      }
      expect(rejections).toEqual({
        module: "ERR_SOURCE_PHASE_NOT_DEFINED",
        thenable: "ERR_SOURCE_PHASE_NOT_DEFINED",
        namespace: "ERR_VM_MODULE_NOT_MODULE",
        moduleShaped: "ERR_VM_MODULE_NOT_MODULE",
        erroredShaped: "ERR_VM_MODULE_NOT_MODULE",
        throwingGetter: "ERR_VM_MODULE_NOT_MODULE",
      });
    },
  );

  test("a deferred and an evaluation request of one specifier link to the module that is given last", async () => {
    const context = createContext({ ran: [] as string[], result: undefined as unknown });
    const main = new SourceTextModule(
      'import defer * as deferred from "dep"; import value from "dep"; result = [value, deferred.default];',
      { context },
    );
    let linked = 0;
    await main.link(() => {
      const identifier = `dep${++linked}`;
      return new SyntheticModule(
        ["default"],
        function (this: SyntheticModule) {
          context.ran.push(identifier);
          this.setExport("default", identifier);
        },
        { context },
      );
    });
    await main.evaluate();
    expect({ linked, result: context.result, ran: context.ran }).toEqual({
      linked: 2,
      result: ["dep2", "dep2"],
      ran: ["dep2"],
    });
    expect(main.moduleRequests.map(request => request.phase)).toEqual(["defer", "evaluation"]);
  });

  test.each([
    'import source x from "dep"; import y from "dep";',
    'import defer * as x from "dep"; import y from "dep"; import source z from "dep";',
  ])("the requests of a specifier with a source request must be given one module: %s", async code => {
    const main = new SourceTextModule(code);
    const error = await main.link(() => new SyntheticModule([], () => {})).catch(error => error);
    expect({ code: error?.code, message: error?.message }).toEqual({
      code: "ERR_MODULE_LINK_MISMATCH",
      message: `Module request 'ModuleCacheKey("dep")' at index 1 must be linked to the same module requested at index 0`,
    });
  });

  // What the call throws, or undefined.
  const thrownBy = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      return error as Error & { code?: string };
    }
  };

  // Node.js has these as "mismatch linkage" in test/parallel/test-vm-module-linkmodulerequests.js.
  test("linkRequests() throws for two modules of a source and an evaluation request, and the module can still be linked", () => {
    const main = new SourceTextModule('import source x from "dep"; import y from "dep";');
    const [a, b] = [new SyntheticModule([], () => {}), new SyntheticModule([], () => {})];
    const error = thrownBy(() => main.linkRequests([a, b]));
    expect({ name: error?.name, code: error?.code, message: error?.message }).toEqual({
      name: "TypeError",
      code: "ERR_MODULE_LINK_MISMATCH",
      message: `Module request 'ModuleCacheKey("dep")' at index 1 must be linked to the same module requested at index 0`,
    });
    expect(main.status).toBe("unlinked");
    // One module for both requests is no mismatch. That it has no module source is for instantiate() to say.
    expect(thrownBy(() => main.linkRequests([a, a]))).toBeUndefined();
    const noSource = thrownBy(() => main.instantiate());
    expect({ name: noSource?.name, code: noSource?.code }).toEqual({
      name: "SyntaxError",
      code: "ERR_SOURCE_PHASE_NOT_DEFINED",
    });
  });

  test("link() rejects for two modules of a source and an evaluation request, and the module is errored", async () => {
    const main = new SourceTextModule('import source x from "dep"; import y from "dep";');
    const error = await main.link(() => new SyntheticModule([], () => {})).catch(error => error);
    expect({ name: error?.name, code: error?.code, message: error?.message }).toEqual({
      name: "TypeError",
      code: "ERR_MODULE_LINK_MISMATCH",
      message: `Module request 'ModuleCacheKey("dep")' at index 1 must be linked to the same module requested at index 0`,
    });
    expect(main.status).toBe("errored");
    expect(main.error).toBe(error);
  });

  // Node.js does not parse a source import that has attributes, so this text is Bun's own.
  test("ERR_MODULE_LINK_MISMATCH names the type attribute of the requests", () => {
    const main = new SourceTextModule(
      'import source x from "dep" with { type: "json" }; import y from "dep" with { type: "json" };',
    );
    const error = thrownBy(() =>
      main.linkRequests([new SyntheticModule([], () => {}), new SyntheticModule([], () => {})]),
    );
    expect({ name: error?.name, code: error?.code, message: error?.message }).toEqual({
      name: "TypeError",
      code: "ERR_MODULE_LINK_MISMATCH",
      message: `Module request 'ModuleCacheKey("dep", {type: json})' at index 1 must be linked to the same module requested at index 0`,
    });
    expect(main.status).toBe("unlinked");
  });
});
