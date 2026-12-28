import { nativeFrameForTesting } from "bun:internal-for-testing";
import { noInline } from "bun:jsc";
import { afterEach, expect, mock, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { totalmem } from "node:os";
import {
  compileFunction,
  constants,
  createContext,
  runInContext,
  runInNewContext,
  runInThisContext,
  Script,
} from "node:vm";
import storesThatEndInADefinition from "../../bun/jsc/stores-that-end-in-a-definition-fixture.js";

const storesFixture = join(import.meta.dir, "..", "..", "bun", "jsc", "stores-that-end-in-a-definition-fixture.js");
const origPrepareStackTrace = Error.prepareStackTrace;
afterEach(() => {
  Error.prepareStackTrace = origPrepareStackTrace;
});

test("Regular .stack", () => {
  var err;
  class Foo {
    constructor() {
      err = new Error("wat");
    }
  }

  new Foo();
  expect(err.stack).toMatch(/at new Foo/);
});

test("throw inside Error.prepareStackTrace doesnt crash", () => {
  Error.prepareStackTrace = function (err, stack) {
    Error.prepareStackTrace = null;
    throw new Error("wat");
  };

  expect(() => new Error().stack).toThrow("wat");
});

test("capture stack trace", () => {
  function f1() {
    f2();
  }

  function f2() {
    f3();
  }

  function f3() {
    logErrorStackTrace();
  }

  function logErrorStackTrace() {
    let error = {};
    Error.captureStackTrace(error);
    expect(error.stack !== undefined).toBe(true);
  }

  f1();
});

test("capture stack trace with message", () => {
  function f1() {
    f2();
  }

  function f2() {
    f3();
  }

  function f3() {
    logErrorStackTrace();
  }

  function logErrorStackTrace() {
    let e1 = { message: "bad error!" };
    Error.captureStackTrace(e1);
    expect(e1.message === "bad error!").toBe(true);

    let e2 = new Error("bad error!");
    Error.captureStackTrace(e2);
    expect(e2.message === "bad error!").toBe(true);
  }

  f1();
});

test("capture stack trace with constructor", () => {
  class S {
    constructor() {
      captureStackTrace();
    }
  }

  function captureStackTrace() {
    let e1 = {};
    Error.captureStackTrace(e1);
    expect(e1.stack.split("\n")[2].includes("new S")).toBe(true);
  }

  let s = new S();
});

test("capture stack trace limit", () => {
  function f1() {
    f2();
  }

  function f2() {
    f3();
  }

  function f3() {
    f4();
  }

  function f4() {
    f5();
  }

  function f5() {
    f6();
  }

  function f6() {
    f7();
  }

  function f7() {
    f8();
  }

  function f8() {
    f9();
  }

  function f9() {
    f10();
  }

  function f10() {
    captureStackTrace();
  }

  var originalLimit = Error.stackTraceLimit;
  function captureStackTrace() {
    let e1 = {};
    Error.captureStackTrace(e1);

    expect(e1.stack.split("\n").length).toBe(11);

    let e2 = new Error();
    Error.captureStackTrace(e2);

    expect(e2.stack.split("\n").length).toBe(11);

    let e3 = {};
    Error.stackTraceLimit = 4;
    Error.captureStackTrace(e3);
    expect(e3.stack.split("\n").length).toBe(5);

    let e4 = new Error();
    Error.captureStackTrace(e4);
    expect(e4.stack.split("\n").length).toBe(5);

    let e5 = { stackTraceLimit: 2 };
    Error.captureStackTrace(e5);
    expect(e5.stack.split("\n").length).toBe(5);

    let e6 = {};
    Error.stackTraceLimit = Infinity;
    Error.captureStackTrace(e6);
    expect(e6.stack.split("\n").length).toBe(13);
  }
  try {
    f1();
  } finally {
    Error.stackTraceLimit = originalLimit;
  }
});

test("prepare stack trace", () => {
  function f1() {
    f2();
  }

  function f2() {
    let e = {};
    let prevPrepareStackTrace = Error.prepareStackTrace;
    Error.prepareStackTrace = (e, stack) => {
      return "custom stack trace";
    };
    Error.captureStackTrace(e);
    expect(e.stack).toBe("custom stack trace");
    Error.prepareStackTrace = prevPrepareStackTrace;
    f3();
  }

  function f3() {
    let e = { message: "bad error!" };
    let prevPrepareStackTrace = Error.prepareStackTrace;
    Error.prepareStackTrace = (e, s) => {
      expect(e.message === "bad error!").toBe(true);
      expect(s.length).toBe(4);
    };
    Error.stackTraceLimit = 10;
    Error.captureStackTrace(e);
    expect(e.stack === undefined).toBe(true);
    Error.prepareStackTrace = prevPrepareStackTrace;
  }

  f1();
});

test("capture stack trace second argument", () => {
  function f0() {
    let s = new S();
  }

  class S {
    constructor() {
      f1();
    }
  }

  function f1() {
    f2();
  }

  function f2() {
    f3();
  }

  function f3() {
    f4();
  }

  function f4() {
    f5();
  }

  function f5() {
    f6();
  }

  function f6() {
    let e = { message: "bad error!" };
    Error.captureStackTrace(e);
    expect(e.stack.split("\n")[1].includes("at f6")).toBe(true);
    expect(e.stack.split("\n")[2].includes("at f5")).toBe(true);

    let e2 = {};
    Error.captureStackTrace(e2, f3);
    expect(e2.stack.split("\n")[1].includes("at f2")).toBe(true);
    expect(e2.stack.split("\n")[2].includes("at f1")).toBe(true);

    let e3 = {};
    Error.captureStackTrace(e3, f9);
    expect(e3.stack.split("\n").length).toBe(1);

    let e4 = { message: "exclude constructor!" };
    Error.captureStackTrace(e4, S.constructor);
    expect(e4.stack.split("\n").length).toBe(1);

    let e5 = { message: "actually exclude constructor!" };
    Error.captureStackTrace(e5, S);
    expect(e5.stack.split("\n")[1].includes("at f0")).toBe(true);
  }

  function f9() {
    // nothing
  }

  f0();
});

test("capture stack trace edge cases", () => {
  let e1 = {};
  Error.captureStackTrace(e1, null);
  expect(e1.stack !== undefined).toBe(true);

  let e2 = {};
  Error.captureStackTrace(e2, undefined);
  expect(e2.stack !== undefined).toBe(true);

  let e3 = {};
  Error.captureStackTrace(e3, 1);
  expect(e3.stack !== undefined).toBe(true);

  let e4 = {};
  Error.captureStackTrace(e4, "foo");
  expect(e4.stack !== undefined).toBe(true);

  let e5 = {};
  Error.captureStackTrace(e5, {});
  expect(e5.stack !== undefined).toBe(true);

  expect(Error.captureStackTrace({})).toBe(undefined);
  expect(Error.captureStackTrace({}, () => {})).toBe(undefined);
  expect(Error.captureStackTrace({}, undefined)).toBe(undefined);
  expect(Error.captureStackTrace({}, null)).toBe(undefined);
  expect(Error.captureStackTrace({}, 1)).toBe(undefined);
  expect(Error.captureStackTrace({}, "foo")).toBe(undefined);
  expect(Error.captureStackTrace({}, {})).toBe(undefined);
  expect(Error.captureStackTrace({}, [])).toBe(undefined);
  expect(Error.captureStackTrace({}, true)).toBe(undefined);
});

test("Error.captureStackTrace installs .stack as non-enumerable", () => {
  // V8 installs .stack with enumerable: false regardless of target type.
  const expectNonEnumerableStack = target => {
    const d = Object.getOwnPropertyDescriptor(target, "stack");
    expect({ enumerable: d.enumerable, configurable: d.configurable }).toEqual({
      enumerable: false,
      configurable: true,
    });
    // V8 installs an accessor (no `writable`), Bun installs a data property; both
    // must allow assignment. Only `writable: false` would be a regression.
    expect(d.writable).not.toBe(false);
    expect(Object.prototype.propertyIsEnumerable.call(target, "stack")).toBe(false);
  };

  // plain object target
  const o = { a: 1 };
  Error.captureStackTrace(o);
  expect(Object.keys(o)).toEqual(["a"]);
  expect(JSON.stringify(o)).toBe('{"a":1}');
  const forIn = [];
  for (const k in o) forIn.push(k);
  expect(forIn).toEqual(["a"]);
  expectNonEnumerableStack(o);
  expect(typeof o.stack).toBe("string");
  o.stack = "overwritten";
  expect(o.stack).toBe("overwritten");
  expectNonEnumerableStack(o);

  // plain object with Error.prepareStackTrace set. Inside the callback, .stack
  // holds the temporary default-formatted string; observing it there pins the
  // attribute on that write, which the final putDirect would otherwise mask.
  let insidePrepare;
  Error.prepareStackTrace = (err, sites) => {
    insidePrepare = {
      keys: Object.keys(err),
      enumerable: Object.getOwnPropertyDescriptor(err, "stack").enumerable,
    };
    return "from-prepare";
  };
  try {
    const o2 = {};
    Error.captureStackTrace(o2);
    expect(insidePrepare).toEqual({ keys: [], enumerable: false });
    expect(Object.keys(o2)).toEqual([]);
    expectNonEnumerableStack(o2);
    expect(o2.stack).toBe("from-prepare");
  } finally {
    Error.prepareStackTrace = origPrepareStackTrace;
  }

  // Object.keys must run before any descriptor lookup: getOwnPropertyDescriptor trips
  // ErrorInstance::materializeErrorInfoIfNeeded, which overwrites with its own DontEnum
  // and would mask the attribute captureStackTrace installed on the accessor path.
  const lazy = new Error("lazy");
  Error.captureStackTrace(lazy);
  expect(Object.keys(lazy)).toEqual([]);
  expectNonEnumerableStack(lazy);

  // ErrorInstance whose .stack has already been materialized
  const materialized = new Error("materialized");
  void materialized.stack;
  Error.captureStackTrace(materialized);
  expect(Object.keys(materialized)).toEqual([]);
  expectNonEnumerableStack(materialized);
  materialized.stack = "overwritten";
  expect(materialized.stack).toBe("overwritten");
  expectNonEnumerableStack(materialized);
});

test("prepare stack trace call sites", () => {
  function f1() {
    f2();
  }

  function f2() {
    f3();
  }

  function f3() {
    let e = { message: "bad error!" };
    // let e = new Error("bad error!");
    let prevPrepareStackTrace = Error.prepareStackTrace;
    Error.prepareStackTrace = (e, s) => {
      expect(s[0].getThis !== undefined).toBe(true);
      expect(s[0].getTypeName !== undefined).toBe(true);
      expect(s[0].getFunction !== undefined).toBe(true);
      expect(s[0].getFunctionName !== undefined).toBe(true);
      expect(s[0].getMethodName !== undefined).toBe(true);
      expect(s[0].getFileName !== undefined).toBe(true);
      expect(s[0].getLineNumber !== undefined).toBe(true);
      expect(s[0].getColumnNumber !== undefined).toBe(true);
      expect(s[0].getEvalOrigin !== undefined).toBe(true);
      expect(s[0].isToplevel !== undefined).toBe(true);
      expect(s[0].isEval !== undefined).toBe(true);
      expect(s[0].isNative !== undefined).toBe(true);
      expect(s[0].isConstructor !== undefined).toBe(true);
      expect(s[0].isAsync !== undefined).toBe(true);
      expect(s[0].isPromiseAll !== undefined).toBe(true);
      expect(s[0].getPromiseIndex !== undefined).toBe(true);
    };
    Error.captureStackTrace(e);
    expect(e.stack === undefined).toBe(true);
    Error.prepareStackTrace = prevPrepareStackTrace;
  }

  f1();
});

test("sanity check", () => {
  function f1() {
    f2();
  }

  function f2() {
    f3();
  }

  function f3() {
    let e = new Error("bad error!");
    let prevPrepareStackTrace = Error.prepareStackTrace;
    Error.prepareStackTrace = (e, s) => {
      // getThis returns undefined in strict mode
      expect(s[0].getThis()).toBe(undefined);
      expect(s[0].getTypeName()).toBe("undefined");
      // getFunction returns undefined in strict mode
      expect(s[0].getFunction()).toBe(undefined);
      expect(s[0].getFunctionName()).toBe("f3");
      expect(s[0].getMethodName()).toBe("f3");
      expect(typeof s[0].getLineNumber()).toBe("number");
      expect(typeof s[0].getColumnNumber()).toBe("number");
      expect(s[0].getFileName().includes("capture-stack-trace.test.js")).toBe(true);

      expect(s[0].getEvalOrigin()).toBe(undefined);
      expect(s[0].isToplevel()).toBe(true);
      expect(s[0].isEval()).toBe(false);
      expect(s[0].isNative()).toBe(false);
      expect(s[0].isConstructor()).toBe(false);
      expect(s[0].isAsync()).toBe(false);
      expect(s[0].isPromiseAll()).toBe(false);
      expect(s[0].getPromiseIndex()).toBe(null);
    };
    Error.captureStackTrace(e);
    expect(e.stack === undefined).toBe(true);
    Error.prepareStackTrace = prevPrepareStackTrace;
  }

  f1();
});

test("CallFrame isEval works as expected", () => {
  let prevPrepareStackTrace = Error.prepareStackTrace;

  let name, fn;

  Error.prepareStackTrace = (e, s) => {
    return s;
  };

  name = "f1";
  const stack = eval(`(function ${name}() {
    return new Error().stack;
  })()`);

  Error.prepareStackTrace = prevPrepareStackTrace;
  // TODO: 0 and 1 should both return true here.
  expect(stack[1].isEval()).toBe(true);
  expect(stack[0].getFunctionName()).toBe(name);
});

test("CallFrame isTopLevel returns false for Function constructor", () => {
  let prevPrepareStackTrace = Error.prepareStackTrace;
  const sloppyFn = new Function("let e=new Error();Error.captureStackTrace(e);return e.stack");
  sloppyFn.displayName = "sloppyFnWow";
  noInline(sloppyFn);
  const that = {};

  Error.prepareStackTrace = (e, s) => {
    expect(s[0].getFunctionName()).toBe(sloppyFn.displayName);
    expect(s[0].getFunction()).toBe(sloppyFn);

    expect(s[0].isToplevel()).toBe(false);
    expect(s[0].isEval()).toBe(false);

    // Strict-mode functions shouldn't have getThis or getFunction
    // available.
    expect(s[1].getThis()).toBe(undefined);
    expect(s[1].getFunction()).toBe(undefined);
  };

  sloppyFn.call(that);

  Error.prepareStackTrace = prevPrepareStackTrace;
});

test("CallFrame.p.getThisgetFunction: strict/sloppy mode interaction", () => {
  let prevPrepareStackTrace = Error.prepareStackTrace;

  const strictFn = new Function('"use strict";let e=new Error();Error.captureStackTrace(e);return e.stack');
  const sloppyFn = new Function("x", "x()");
  const that = {};

  Error.prepareStackTrace = (e, s) => {
    // The first strict mode function encounted during stack unwinding
    // stops subsequent frames from having getThis\getFunction.
    for (const t of s) {
      expect(t.getThis()).toBe(undefined);
      expect(t.getFunction()).toBe(undefined);
    }
  };

  sloppyFn.call(that, strictFn);

  Error.prepareStackTrace = prevPrepareStackTrace;
});

test("CallFrame.p.isConstructor", () => {
  let prevPrepareStackTrace = Error.prepareStackTrace;

  class C {
    constructor() {
      Error.captureStackTrace(new Error(""));
    }
  }

  Error.prepareStackTrace = (e, s) => {
    expect(s[0].isConstructor()).toBe(true);
    // TODO: should be false: this is an instance of C
    expect(s[0].isToplevel()).toBe(true);
    // TODO: should return the class name
    // expect(s[0].getTypeName()).toBe('C');

    expect(s[1].isConstructor()).toBe(false);
    expect(s[1].isToplevel()).toBe(true);
  };
  new C();
  Error.prepareStackTrace = prevPrepareStackTrace;
});

test("CallFrame.p.isNative", () => {
  let prevPrepareStackTrace = Error.prepareStackTrace;
  Error.prepareStackTrace = (e, s) => {
    expect(s[0].isNative()).toBe(false);
    expect(s[1].isNative()).toBe(true);
    expect(s[2].isNative()).toBe(false);
  };

  nativeFrameForTesting(() => {
    const err = new Error("");
    Error.captureStackTrace(err);
    return 0;
  });
  Error.prepareStackTrace = prevPrepareStackTrace;
});

test("nativeFrameForTesting throws for a value that can't be called", () => {
  const error = new TypeError("nativeFrameForTesting needs a function to call");
  expect(() => nativeFrameForTesting({})).toThrow(error);
  expect(() => nativeFrameForTesting()).toThrow(error);
});

// getFunction() must report undefined for a callee that user code could never
// have called: a host function, a builtin, an async or generator body function,
// a wasm frame, a program frame. A call to a body function crashed the process.
// `...Caller=self` rows: a frame below one of those keeps its own function.
// `...IsToplevel=false` rows: hiding a callee does not change isToplevel().
// The fixture is CommonJS because a strict frame already reports undefined.
test.concurrent("CallFrame.p.getFunction hides internal callees from sloppy code", async () => {
  using dir = tempDir("callsite-internal-callee", {
    "internal-callee-fixture.cjs": `
      const { nativeFrameForTesting } = require("bun:internal-for-testing");
      Error.prepareStackTrace = (e, sites) => sites;

      const out = [];
      const show = v => (typeof v === "function" ? "function/" + v.length : typeof v === "object" && v !== null ? "object" : String(v));
      const named = (sites, name) => sites.find(s => s.getFunctionName() === name);

      function sloppy() {
        out.push("sloppy=" + (new Error().stack[0].getFunction() === sloppy ? "self" : "?"));
      }
      sloppy();

      nativeFrameForTesting(function underNativeFrame() {
        const sites = new Error().stack;
        out.push("nativeIsNative=" + sites[1].isNative());
        out.push("native=" + show(sites[1].getFunction()));
        return 0;
      });

      function hostCaller() {
        [0].map(function underHostFunction() {
          const sites = new Error().stack;
          const host = named(sites, "map");
          out.push("hostFound=" + !!host);
          out.push("host=" + show(host && host.getFunction()));
          out.push("hostIsToplevel=" + (host && host.isToplevel()));
          const caller = named(sites, "hostCaller");
          out.push("hostCaller=" + (caller && caller.getFunction() === hostCaller ? "self" : show(caller && caller.getFunction())));
        });
      }
      hostCaller();

      // A program frame's callee is a JSCallee, not a function at all. Stock bun
      // handed the JSCallee object itself to getFunction().
      out.push("evalProgram=" + show(eval("new Error().stack")[0].getFunction()));

      // A wasm frame has no JSFunction callee either, and merely reading
      // getFunction() on one crashed stock bun.
      const wasmBytes = new Uint8Array([0,0x61,0x73,0x6d,1,0,0,0, 1,4,1,0x60,0,0, 2,7,1,1,0x65,1,0x66,0,0, 3,2,1,0, 7,7,1,3,0x72,0x75,0x6e,0,1, 10,6,1,4,0,0x10,0,0x0b]);
      function wasmCaller() {
        const instance = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {
          e: {
            f() {
              const sites = new Error().stack;
              const wasmFrames = sites.filter(s => s.getFileName() === "[wasm code]");
              out.push("wasmFrames=" + (wasmFrames.length > 0));
              out.push("wasm=" + [...new Set(wasmFrames.map(s => show(s.getFunction())))].join(","));
              const caller = named(sites, "wasmCaller");
              out.push("wasmCaller=" + (caller && caller.getFunction() === wasmCaller ? "self" : show(caller && caller.getFunction())));
            },
          },
        });
        instance.exports.run();
      }
      wasmCaller();

      function asyncPrefixCaller() {
        // Read the stack before the first await: JSC runs even the synchronous
        // prefix of an async function in the body function.
        return (async function af() {
          const sites = new Error().stack;
          out.push("asyncPrefix=" + show(sites[0].getFunction()));
          out.push("asyncPrefixIsToplevel=" + sites[0].isToplevel());
          const caller = named(sites, "asyncPrefixCaller");
          out.push("asyncPrefixCaller=" + (caller && caller.getFunction() === asyncPrefixCaller ? "self" : show(caller && caller.getFunction())));
          await 1;

          const asyncBodySite = new Error().stack[0];
          const asyncBody = asyncBodySite.getFunction();
          out.push("asyncBody=" + show(asyncBody));
          out.push("asyncBodyIsToplevel=" + asyncBodySite.isToplevel());
          if (typeof asyncBody === "function") asyncBody();

          function* gen() {
            yield 1;
            const generatorBodySite = new Error().stack[0];
            const generatorBody = generatorBodySite.getFunction();
            out.push("generatorBody=" + show(generatorBody));
            out.push("generatorBodyIsToplevel=" + generatorBodySite.isToplevel());
            if (typeof generatorBody === "function") generatorBody();
          }
          const it = gen();
          it.next();
          it.next();

          console.log(out.join("\\n"));
        })();
      }
      asyncPrefixCaller();
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "internal-callee-fixture.cjs"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout.trim().split("\n")).toEqual([
    "sloppy=self",
    "nativeIsNative=true",
    "native=undefined",
    "hostFound=true",
    "host=undefined",
    "hostIsToplevel=false",
    "hostCaller=self",
    "evalProgram=undefined",
    "wasmFrames=true",
    "wasm=undefined",
    "wasmCaller=self",
    "asyncPrefix=undefined",
    "asyncPrefixIsToplevel=false",
    "asyncPrefixCaller=self",
    "asyncBody=undefined",
    "asyncBodyIsToplevel=false",
    "generatorBody=undefined",
    "generatorBodyIsToplevel=false",
  ]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

// Bun installs native promise reactions so that a pending user promise can
// resume native work. Each reaction reads its trailing argument as a native
// context, so each of the three below crashed the process when user code got
// hold of it and called it. Every fixture keeps the nameless native function
// that getFunction() reports and then calls it.
const grabNativeReaction = `
  let leaked;
  let namelessNativeSites = 0;
  function grabNativeReaction() {
    const previous = Error.prepareStackTrace;
    Error.prepareStackTrace = (e, sites) => sites;
    for (const site of new Error().stack) {
      if (site.isNative() && !site.getFunctionName()) namelessNativeSites++;
      let fn;
      try {
        fn = site.getFunction();
      } catch {}
      if (typeof fn === "function" && site.isNative() && !fn.name) leaked = fn;
    }
    Error.prepareStackTrace = previous;
  }
  function reportAndCallLeaked() {
    // The reaction frame has to be on the stack, or "leaked=undefined" would
    // hold for a reason that has nothing to do with getFunction().
    console.log("reactionFrameSeen=" + (namelessNativeSites > 0));
    console.log("leaked=" + typeof leaked);
    if (typeof leaked === "function") leaked({}, undefined);
    console.log("survived");
  }
`;

async function runNativeReactionFixture(prefix, files) {
  using dir = tempDir(prefix, files);

  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.cjs"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout.trim().split("\n")).toEqual(["reactionFrameSeen=true", "leaked=undefined", "survived"]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
}

test.concurrent("CallFrame.p.getFunction does not expose the HTMLRewriter reaction", async () => {
  await runNativeReactionFixture("callsite-rewriter-reaction", {
    "fixture.cjs": `
      ${grabNativeReaction}

      new HTMLRewriter()
        .on("p", {
          element() {
            grabNativeReaction();
            // The rewriter suspends only while this promise is pending. The
            // suspension installs the reaction whose frame the handler for the
            // second <p> can see.
            return new Promise(resolve => setTimeout(resolve, 1));
          },
        })
        .transform(new Response("<p>a</p><p>b</p>"))
        .text()
        .then(reportAndCallLeaked);
    `,
  });
});

test.concurrent("CallFrame.p.getFunction does not expose the serve reject reaction", async () => {
  await runNativeReactionFixture("callsite-serve-reaction", {
    "fixture.cjs": `
      ${grabNativeReaction}

      // error() runs under the reaction that rejected the fetch() promise.
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => new Promise((resolve, reject) => setTimeout(() => reject(new Error("x")), 1)),
        error() {
          grabNativeReaction();
          return new Response("e");
        },
      });

      fetch(server.url)
        .then(response => response.text())
        .then(async () => {
          await server.stop(true);
          reportAndCallLeaked();
        });
    `,
  });
});

test.concurrent("CallFrame.p.getFunction does not expose the module loader reaction", async () => {
  await runNativeReactionFixture("callsite-module-loader-reaction", {
    "mod.xyzzy": "",
    "fixture.cjs": `
      ${grabNativeReaction}

      // The reaction reads the plugin result object, so this getter runs under
      // its frame.
      Bun.plugin({
        name: "x",
        setup(build) {
          build.onLoad({ filter: /\\.xyzzy$/ }, () =>
            new Promise(resolve =>
              setTimeout(
                () =>
                  resolve({
                    get contents() {
                      grabNativeReaction();
                      return "export default 1";
                    },
                    loader: "js",
                  }),
                1,
              ),
            ),
          );
        },
      });

      import(require("path").join(__dirname, "mod.xyzzy")).then(reportAndCallLeaked);
    `,
  });
});

test("return non-strings from Error.prepareStackTrace", () => {
  // This behavior is allowed by V8 and used by the node-depd npm package.
  let prevPrepareStackTrace = Error.prepareStackTrace;
  Error.prepareStackTrace = (e, s) => s;
  const e = new Error();
  Error.captureStackTrace(e);
  expect(Array.isArray(e.stack)).toBe(true);
  Error.prepareStackTrace = prevPrepareStackTrace;
});

test("CallFrame.p.toString", () => {
  let prevPrepareStackTrace = Error.prepareStackTrace;
  Error.prepareStackTrace = (e, s) => s;
  const e = new Error();
  Error.captureStackTrace(e);
  expect(e.stack[0].toString().includes("<anonymous>")).toBe(true);
});

// TODO: line numbers are wrong in a release build
test("err.stack should invoke prepareStackTrace", () => {
  var lineNumber = -1;
  var functionName = "";
  var parentLineNumber = -1;
  var referenceStack = "";
  // Line numbers of the first two frames of a default-formatted stack string.
  function defaultStackLineNumbers(stack) {
    return String(stack)
      .split("\n")
      .map(line => /:(\d+):\d+\)?\s*$/.exec(line))
      .filter(Boolean)
      .slice(0, 2)
      .map(match => Number(match[1]));
  }
  function functionWithAName() {
    // This is V8's behavior.
    let prevPrepareStackTrace = Error.prepareStackTrace;

    Error.prepareStackTrace = (e, s) => {
      lineNumber = s[0].getLineNumber();
      functionName = s[0].getFunctionName();
      parentLineNumber = s[1].getLineNumber();
      expect(s[0].getFileName().includes("capture-stack-trace.test.js")).toBe(true);
      expect(s[1].getFileName().includes("capture-stack-trace.test.js")).toBe(true);
    };
    // `reference` shares `e`'s line so the default formatter (consulted after the
    // hook is removed) must report the same call-site lines prepareStackTrace saw.
    const [reference, e] = [new Error(), new Error()];
    e.stack;
    Error.prepareStackTrace = prevPrepareStackTrace;
    referenceStack = reference.stack;
  }

  functionWithAName();

  const [expectedLineNumber, expectedParentLineNumber] = defaultStackLineNumbers(referenceStack);
  expect(referenceStack).toContain("at functionWithAName");
  expect(expectedLineNumber).toBeGreaterThan(0);
  expect(expectedParentLineNumber).toBeGreaterThan(expectedLineNumber);
  expect(functionName).toBe("functionWithAName");
  expect(lineNumber).toBe(expectedLineNumber);
  expect(parentLineNumber).toBe(expectedParentLineNumber);
});

test("Error.prepareStackTrace inside a node:vm works", () => {
  const { runInNewContext } = require("node:vm");
  Error.prepareStackTrace = null;
  const result = runInNewContext(
    `
    Error.prepareStackTrace = (err, stack) => {
      if (typeof err.stack !== "string") {
        throw new Error("err.stack is not a string");
      }

      return "custom stack trace";
    };

    const err = new Error();
    err.stack;
    `,
  );
  expect(result).toBe("custom stack trace");
  expect(Error.prepareStackTrace).toBeNull();
});

test("Error.captureStackTrace inside error constructor works", () => {
  class ExtendedError extends Error {
    constructor() {
      super();
      Error.captureStackTrace(this, ExtendedError);
    }
  }

  class AnotherError extends ExtendedError {}

  expect(() => {
    throw new AnotherError();
  }).toThrow();
});

import { bunRun } from "harness";
import { join } from "path";

test("Error.prepareStackTrace has a default implementation which behaves the same as being unset", async () => {
  expect(await bunRun(join(import.meta.dirname, "error-prepare-stack-default-fixture.js"))).toSpawn();
});

test("Error.prepareStackTrace returns a CallSite object", () => {
  Error.prepareStackTrace = function (err, stack) {
    return stack;
  };
  const error = new Error();
  expect(error.stack[0]).not.toBeString();
  expect(error.stack[0][Symbol.toStringTag]).toBe("CallSite");
});

test("Error.captureStackTrace updates the stack property each call, even if Error.prepareStackTrace is set", () => {
  const prevPrepareStackTrace = Error.prepareStackTrace;
  var didCallPrepareStackTrace = false;

  let error = new Error();
  const firstStack = error.stack;
  Error.prepareStackTrace = function (err, stack) {
    expect(err.stack).not.toBe(firstStack);
    didCallPrepareStackTrace = true;
    return stack;
  };
  function outer() {
    inner();
  }
  function inner() {
    Error.captureStackTrace(error);
  }
  outer();
  const secondStack = error.stack;
  expect(firstStack).not.toBe(secondStack);
  expect(firstStack).toBeString();
  expect(firstStack).not.toContain("outer");
  expect(firstStack).not.toContain("inner");
  expect(didCallPrepareStackTrace).toBe(true);
  expect(secondStack.find(a => a.getFunctionName() === "outer")).toBeTruthy();
  expect(secondStack.find(a => a.getFunctionName() === "inner")).toBeTruthy();
  Error.prepareStackTrace = prevPrepareStackTrace;
});

test("Error.captureStackTrace updates the stack property each call", () => {
  let error = new Error();
  const firstStack = error.stack;
  function outer() {
    inner();
  }
  function inner() {
    Error.captureStackTrace(error);
  }
  outer();
  const secondStack = error.stack;
  expect(firstStack).not.toBe(secondStack);
  expect(firstStack.length).toBeLessThan(secondStack.length);
  expect(firstStack).not.toContain("outer");
  expect(firstStack).not.toContain("inner");
  expect(secondStack).toContain("outer");
  expect(secondStack).toContain("inner");
});

test("calling .stack later uses the stored StackTrace", function hey() {
  let error = new Error();
  let stack;
  function outer() {
    inner();
  }
  function inner() {
    stack = error.stack;
  }
  outer();

  expect(stack).not.toContain("outer");
  expect(stack).not.toContain("inner");
  expect(stack).toContain("hey");
});

test("calling .stack on a non-materialized Error updates the stack properly", function hey() {
  let error = new Error();
  let stack;
  function outer() {
    inner();
  }
  function inner() {
    stack = error.stack;
  }
  function wrapped() {
    Error.captureStackTrace(error);
  }
  wrapped();
  outer();

  expect(stack).not.toContain("outer");
  expect(stack).not.toContain("inner");
  expect(stack).toContain("hey");
  expect(stack).toContain("wrapped");
});

test("Error.prepareStackTrace on an array with non-CallSite objects doesn't crash", () => {
  const result = Error.prepareStackTrace(new Error("ok"), [{ a: 1 }, { b: 2 }, { c: 3 }]);
  expect(result).toBe("Error: ok\n    at [object Object]\n    at [object Object]\n    at [object Object]");
});

test("Error.prepareStackTrace calls toString()", () => {
  const result = Error.prepareStackTrace(new Error("ok"), [
    { a: 1 },
    { b: 2 },
    {
      c: 3,
      toString() {
        return "potato";
      },
    },
  ]);
  expect(result).toBe("Error: ok\n    at [object Object]\n    at [object Object]\n    at potato");
});

test("Error.prepareStackTrace propagates exceptions", () => {
  expect(() =>
    Error.prepareStackTrace(new Error("ok"), [
      { a: 1 },
      { b: 2 },
      {
        c: 3,
        toString() {
          throw new Error("hi");
        },
      },
    ]),
  ).toThrow("hi");
});

// The header of the default formatter is Error.prototype.toString() of the error, as in V8: code that
// wraps the default (source-map-support, depd) calls it by hand, and error.stack inside a
// prepareStackTrace callback is what it returns.
test("the default Error.prepareStackTrace heads the stack with the error's name and message", () => {
  class Custom extends Error {}
  class Named extends Error {}
  Named.prototype.name = "Named";
  const shapes = {
    "TypeError: boom": () => new TypeError("boom"),
    "RangeError": () => new RangeError(),
    "Renamed: boom": () => Object.assign(new Error("boom"), { name: "Renamed" }),
    "boom": () => Object.assign(new Error("boom"), { name: "" }),
    "": () => Object.assign(new Error(""), { name: "" }),
    "Error: boom": () => new Custom("boom"),
    "Named: boom": () => new Named("boom"),
    "FromGetter: boom": () => Object.defineProperty(new Error("boom"), "name", { get: () => "FromGetter" }),
    "Error: undefined name": () => Object.assign(new Error("undefined name"), { name: undefined }),
    "7: boom": () => Object.assign(new Error("boom"), { name: 7 }),
    "Error: 42.5": () => Object.assign(new Error(), { message: 42.5 }),
    "Error": () => Object.assign(new Error("x"), { message: undefined }),
  };
  const byHand = {};
  const insideACallback = {};
  for (const [header, make] of Object.entries(shapes)) {
    Error.prepareStackTrace = (error, callSites) => origPrepareStackTrace(error, callSites);
    byHand[header] = make().stack.split("\n")[0];
    let seen;
    Error.prepareStackTrace = error => ((seen = error.stack), "");
    void make().stack;
    insideACallback[header] = seen.split("\n")[0];
  }
  const expected = Object.fromEntries(Object.keys(shapes).map(header => [header, header]));
  expect({ byHand, insideACallback }).toEqual({ byHand: expected, insideACallback: expected });
});

// As V8: a caller of the default formatter gets the throw, and the error.stack a prepareStackTrace
// callback sees describes it, so reading .stack does not throw because a callback is installed.
// A message that throws is read lazily here (V8 captured it at construction) and still throws.
test("a name that throws: the default Error.prepareStackTrace throws, error.stack inside a callback says so", () => {
  const shapes = {
    "name getter throws": () =>
      Object.defineProperty(new Error("boom"), "name", {
        get() {
          throw new RangeError("from name");
        },
      }),
    "name is a Symbol": () => Object.assign(new Error("boom"), { name: Symbol("s") }),
    "name.toString throws": () =>
      Object.assign(new Error("boom"), {
        name: {
          toString() {
            throw new RangeError("from toString");
          },
        },
      }),
    "message getter throws": () =>
      Object.defineProperty(new Error("boom"), "message", {
        get() {
          throw new RangeError("from message");
        },
      }),
    // What was thrown is described with Error.prototype.toString(), which does not call its toString().
    "name getter throws an object": () =>
      Object.defineProperty(new Error("boom"), "name", {
        get() {
          throw {
            message: "thrown object",
            toString() {
              throw 1;
            },
          };
        },
      }),
    "name getter throws a string": () =>
      Object.defineProperty(new Error("boom"), "name", {
        get() {
          throw "thrown string";
        },
      }),
    "describing the throw throws": () =>
      Object.defineProperty(new Error("boom"), "name", {
        get() {
          throw {
            get name() {
              throw 1;
            },
          };
        },
      }),
  };
  const byHand = {};
  const insideACallback = {};
  for (const [shape, make] of Object.entries(shapes)) {
    Error.prepareStackTrace = (error, callSites) => origPrepareStackTrace(error, callSites);
    try {
      void make().stack;
      byHand[shape] = "did not throw";
    } catch (thrown) {
      byHand[shape] = String(thrown?.message ?? typeof thrown);
    }
    let seen;
    Error.prepareStackTrace = error => ((seen = error.stack), "");
    try {
      void make().stack;
      insideACallback[shape] = seen.split("\n")[0];
      expect(seen.split("\n")[1]).toStartWith("    at ");
    } catch (thrown) {
      insideACallback[shape] = "threw " + thrown.message;
    }
  }
  expect({ byHand, insideACallback }).toEqual({
    byHand: {
      "name getter throws": "from name",
      "name is a Symbol": "Cannot convert a symbol to a string",
      "name.toString throws": "from toString",
      "message getter throws": "from message",
      "name getter throws an object": "thrown object",
      "name getter throws a string": "string",
      "describing the throw throws": "object",
    },
    insideACallback: {
      "name getter throws": "<error: RangeError: from name>",
      "name is a Symbol": "<error: TypeError: Cannot convert a symbol to a string>",
      "name.toString throws": "<error: RangeError: from toString>",
      "message getter throws": "threw from message",
      "name getter throws an object": "<error: Error: thrown object>",
      "name getter throws a string": "<error>",
      "describing the throw throws": "<error>",
    },
  });
});

// https://github.com/oven-sh/bun/issues/41151
test.each([
  ["both arguments", (error, callSites) => origPrepareStackTrace(error, callSites)],
  ["the first argument alone", error => origPrepareStackTrace(error)],
])(
  "Error.captureStackTrace on an object that inherits from an Error, with a callback that passes on %s",
  (_, callback) => {
    Error.prepareStackTrace = callback;
    function CustomError() {
      Error.captureStackTrace(this, this.constructor);
    }
    CustomError.prototype = new Error();
    // `this.constructor` is Error, which is not on the stack, so no frame is left.
    expect(new CustomError().stack).toBe("Error");
  },
);

// How follow-redirects makes its error types. A derived type constructs its base while the module loads.
function createErrorType(code, message, baseClass) {
  function CustomError() {
    Error.captureStackTrace(this, this.constructor);
    this.code = code;
    this.message = message;
  }
  CustomError.prototype = new baseClass();
  Object.defineProperties(CustomError.prototype, {
    constructor: { value: CustomError },
    name: { value: `Error [${code}]` },
  });
  return CustomError;
}

test("the error types of follow-redirects, with a callback that calls the default", () => {
  Error.prepareStackTrace = (error, callSites) => origPrepareStackTrace(error, callSites);
  const Derived = createErrorType("ERR_DERIVED", "derived", createErrorType("ERR_BASE", "base", Error));
  function constructs() {
    const error = new Derived();
    return error;
  }
  const error = constructs();
  expect(String(error)).toBe("Error [ERR_DERIVED]: derived");
  const [header, frame] = error.stack.split("\n");
  expect(header).toStartWith("Error [ERR_DERIVED]: ");
  expect(frame).toStartWith(`    at constructs (${import.meta.path}:`);

  // @babel/core hands the default a list of its own, with frames that are not CallSite objects.
  Error.prepareStackTrace = (error, callSites) =>
    origPrepareStackTrace(error, [{ toString: () => "virtual.js" }, callSites[0].getFunctionName()]);
  expect(constructs().stack.split("\n").slice(1)).toEqual(["    at virtual.js", "    at constructs"]);
});

// The header is "Error [ERR_DERIVED]: base": the stack of an object that is not an Error is formatted at the capture, and V8 formats it at the first read.
test.todo("the stack of an object that is not an Error has the message that is assigned after the capture", () => {
  Error.prepareStackTrace = (error, callSites) => origPrepareStackTrace(error, callSites);
  const Derived = createErrorType("ERR_DERIVED", "derived", createErrorType("ERR_BASE", "base", Error));
  expect(new Derived().stack.split("\n")[0]).toBe("Error [ERR_DERIVED]: derived");
});

test.each([
  ["an empty object", () => ({}), "Error"],
  ["an object with no prototype", () => Object.create(null), "Error"],
  ["a name and a message", () => ({ name: "Named", message: "boom" }), "Named: boom"],
  ["a message alone", () => ({ message: "boom" }), "Error: boom"],
  ["an empty name", () => ({ name: "", message: "boom" }), "boom"],
  ["an empty name and message", () => ({ name: "", message: "" }), ""],
  ["a null name and message", () => ({ name: null, message: null }), "null: null"],
  ["a toString() of its own", () => ({ name: "Named", toString: () => "not called" }), "Named"],
  ["Object.create(RangeError.prototype)", () => Object.create(RangeError.prototype), "RangeError"],
  ["an object that inherits from an Error", () => Object.create(new TypeError("boom")), "TypeError: boom"],
  ["a function", () => function fn() {}, "fn"],
  ["an array", () => [], "Error"],
  ["a DOMException", () => new DOMException("boom", "AbortError"), "AbortError: boom"],
])("the default Error.prepareStackTrace formats an object that is not an Error: %s", (_, make, header) => {
  const byHand = make();
  const keys = Reflect.ownKeys(byHand);
  expect(origPrepareStackTrace(byHand, [])).toBe(header);
  expect(origPrepareStackTrace(byHand, ["a", "b"])).toBe(`${header}\n    at a\n    at b`);
  expect(Reflect.ownKeys(byHand)).toEqual(keys);

  Error.prepareStackTrace = (error, callSites) => origPrepareStackTrace(error, callSites);
  const captured = make();
  function captures() {
    Error.captureStackTrace(captured);
  }
  captures();
  expect(captured.stack).toStartWith(`${header}\n    at captures (${import.meta.path}:`);
});

test("the default Error.prepareStackTrace formats objects that Error.captureStackTrace rejects", () => {
  const reads = [];
  const proxy = new Proxy(new TypeError("boom"), { get: (target, key) => (reads.push(key), target[key]) });
  expect({
    proxy: origPrepareStackTrace(proxy, ["a"]),
    reads,
    wasmStruct: origPrepareStackTrace(createWasmStruct(), ["a"]),
  }).toEqual({
    proxy: "TypeError: boom\n    at a",
    reads: ["name", "message"],
    wasmStruct: "Error\n    at a",
  });
});

test("the default Error.prepareStackTrace formats an object of a node:vm context", () => {
  const object = runInContext(
    `Error.prepareStackTrace = (error, callSites) => "in the context: " + original(error, callSites);
     ({ name: "Named", message: "boom" })`,
    createContext({ original: origPrepareStackTrace }),
  );
  function captures() {
    Error.captureStackTrace(object);
  }
  captures();
  expect(object.stack).toStartWith(`in the context: Named: boom\n    at captures (${import.meta.path}:`);
});

test.each(["name", "message"])(
  "the default Error.prepareStackTrace throws what the %s getter of an object that is not an Error throws",
  key => {
    const thrown = new RangeError(`from ${key}`);
    const object = Object.defineProperty({}, key, {
      get() {
        throw thrown;
      },
    });
    let caught;
    try {
      origPrepareStackTrace(object, []);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(thrown);
  },
);

test.each([[undefined], [null], [true], [1], [1n], ["a string"], [Symbol("a symbol")]])(
  "the default Error.prepareStackTrace throws a TypeError for %p",
  primitive => {
    expect(() => origPrepareStackTrace(primitive, [])).toThrow(
      expect.objectContaining({
        name: "TypeError",
        message: "Error.prepareStackTrace requires the first argument be an object",
      }),
    );
  },
);

test("CallFrame.p.getScriptNameOrSourceURL inside eval", () => {
  let prevPrepareStackTrace = Error.prepareStackTrace;
  const prepare = mock((e, s) => {
    expect(s[0].getScriptNameOrSourceURL()).toBe("https://zombo.com/welcome-to-zombo.js");
    expect(s[1].getScriptNameOrSourceURL()).toBe("https://zombo.com/welcome-to-zombo.js");
    expect(s[2].getScriptNameOrSourceURL()).toBe("[native code]");
    expect(s[3].getScriptNameOrSourceURL()).toBe(import.meta.path);
    expect(s[4].getScriptNameOrSourceURL()).toBe(import.meta.path);
  });
  Error.prepareStackTrace = prepare;
  let evalScript = `(function() {
    throw new Error("bad error!");
  })() //# sourceURL=https://zombo.com/welcome-to-zombo.js`;

  try {
    function insideAFunction() {
      eval(evalScript);
    }
    insideAFunction();
  } catch (e) {
    e.stack;
  }
  Error.prepareStackTrace = prevPrepareStackTrace;

  expect(prepare).toHaveBeenCalledTimes(1);
});

test("CallFrame.p.isAsync", async () => {
  let prevPrepareStackTrace = Error.prepareStackTrace;
  const prepare = mock((e, s) => {
    expect(s[0].isAsync()).toBeFalse();
    expect(s[1].isAsync()).toBeTrue();
    expect(s[2].isAsync()).toBeTrue();
    expect(s[3].isAsync()).toBeTrue();
  });
  Error.prepareStackTrace = prepare;
  async function foo() {
    await bar();
  }
  async function bar() {
    await baz();
  }
  async function baz() {
    await 1;
    throw new Error("error from baz");
  }

  try {
    await foo();
  } catch (e) {
    e.stack;
  }
  Error.prepareStackTrace = prevPrepareStackTrace;

  expect(prepare).toHaveBeenCalledTimes(1);
});

test("a function is in the stack of what it calls outside of tail position", () => {
  function stored() {
    const error = new TypeError("stored");
    return error;
  }
  function returned() {
    return new Error("returned");
  }
  function either(isFirst) {
    return isFirst ? new RangeError("first") : new SyntaxError("second");
  }
  const arrow = () => new Error("arrow");
  function compiled() {
    return new Function("}");
  }
  function aggregate() {
    return new AggregateError(1);
  }
  function required() {
    const loaded = require("./throws-while-it-loads-fixture.cjs");
    return loaded;
  }
  function stackAbove(fn) {
    const target = {};
    Error.captureStackTrace(target, fn);
    return target.stack;
  }
  function hidden() {
    const stack = stackAbove(hidden);
    return stack;
  }
  function shown() {
    const stack = hidden();
    return stack;
  }
  function thrownBy(fn) {
    try {
      fn();
    } catch (error) {
      return error;
    }
  }
  const functionsIn = stack => Array.from(stack.matchAll(/^ +at (?:new )?(\w+) \(/gm), match => match[1]);

  expect({
    stored: functionsIn(stored().stack)[0],
    returned: functionsIn(returned().stack)[0],
    first: functionsIn(either(true).stack)[0],
    second: functionsIn(either(false).stack)[0],
    arrow: functionsIn(arrow().stack)[0],
    compiled: functionsIn(thrownBy(compiled).stack).slice(0, 3),
    aggregate: functionsIn(thrownBy(aggregate).stack).slice(0, 3),
    // A debug build also lists the frames of `require`.
    required: functionsIn(thrownBy(required).stack)
      .filter(name => name !== "anonymous" && name !== "require")
      .slice(0, 2),
    shown: functionsIn(shown())[0],
  }).toEqual({
    stored: "stored",
    returned: "returned",
    first: "either",
    second: "either",
    arrow: "arrow",
    compiled: ["Function", "compiled", "thrownBy"],
    aggregate: ["AggregateError", "aggregate", "thrownBy"],
    required: ["required", "thrownBy"],
    shown: "shown",
  });
});

test("captureStackTrace with constructor function not in stack returns error string", () => {
  // When the second argument to captureStackTrace is a function that isn't in
  // the call stack, all frames are filtered out and .stack should still return
  // the error name and message (matching Node.js behavior).
  function notInStack() {}

  // Case 1: stack not accessed before captureStackTrace
  {
    const e = new Error("test");
    Error.captureStackTrace(e, notInStack);
    expect(e.stack).toBe("Error: test");
  }

  // Case 2: stack accessed before captureStackTrace
  {
    const e = new Error("test");
    void e.stack;
    Error.captureStackTrace(e, notInStack);
    expect(e.stack).toBe("Error: test");
  }

  // Case 3: empty message
  {
    const e = new Error();
    Error.captureStackTrace(e, notInStack);
    expect(e.stack).toBe("Error");
  }

  // Case 4: custom error name
  {
    const e = new TypeError("bad type");
    Error.captureStackTrace(e, notInStack);
    expect(e.stack).toBe("TypeError: bad type");
  }
});

test("Error.captureStackTrace includes async frames from the await chain", async () => {
  async function innerAsync() {
    await new Promise(r => setImmediate(r));
    const err = new Error("async test");
    Error.captureStackTrace(err);
    return err;
  }
  noInline(innerAsync);

  async function outerAsync() {
    return await innerAsync();
  }
  noInline(outerAsync);

  const err = await outerAsync();
  expect(err.stack).toContain("at innerAsync");
  expect(err.stack).toContain("at async outerAsync");
});

test("Error.captureStackTrace with caller argument preserves async frames", async () => {
  async function innerAsync() {
    await new Promise(r => setImmediate(r));
    const err = new Error("async test");
    Error.captureStackTrace(err, innerAsync);
    return err;
  }
  noInline(innerAsync);

  async function middleAsync() {
    return await innerAsync();
  }
  noInline(middleAsync);

  async function outerAsync() {
    return await middleAsync();
  }
  noInline(outerAsync);

  const err = await outerAsync();
  // innerAsync should be filtered out, but async parents should remain
  expect(err.stack).not.toContain("at innerAsync");
  expect(err.stack).toContain("at async middleAsync");
  expect(err.stack).toContain("at async outerAsync");
});

test("Error.captureStackTrace with caller not in stack clears async frames too", async () => {
  function notInStack() {}

  async function innerAsync() {
    await new Promise(r => setImmediate(r));
    const err = new Error("async test");
    Error.captureStackTrace(err, notInStack);
    return err;
  }
  noInline(innerAsync);

  async function outerAsync() {
    return await innerAsync();
  }
  noInline(outerAsync);

  const err = await outerAsync();
  // When caller is not found, V8 clears everything
  expect(err.stack).toBe("Error: async test");
});

test("Error.captureStackTrace applies stackTraceLimit after caller removal", () => {
  // Build a deep call chain so the caller sits beyond stackTraceLimit.
  // If the limit were applied before removal, all collected frames would
  // be above the caller and get removed, yielding an empty trace.
  const origLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 3;
  try {
    function target() {
      const err = {};
      Error.captureStackTrace(err, target);
      return err;
    }
    noInline(target);

    function recurse(depth) {
      if (depth === 0) return target();
      // Not a tail call — keeps each frame on the stack.
      return recurse(depth - 1) || null;
    }
    noInline(recurse);

    const err = recurse(20);
    const frames = err.stack.split("\n").filter(l => l.includes("    at "));
    // Should have exactly 3 frames (the limit), all below target()
    expect(frames.length).toBe(3);
    expect(err.stack).not.toContain("at target");
    expect(err.stack).toContain("at recurse");
  } finally {
    Error.stackTraceLimit = origLimit;
  }
});

test("captureStackTrace does not crash when stackTraceLimit is non-numeric", () => {
  const origLimit = Error.stackTraceLimit;
  try {
    Error.stackTraceLimit = "foo";
    const obj = {};
    expect(() => Error.captureStackTrace(obj)).not.toThrow();
    expect(typeof obj.stack).toBe("string");

    delete Error.stackTraceLimit;
    const obj2 = {};
    expect(() => Error.captureStackTrace(obj2)).not.toThrow();
    expect(typeof obj2.stack).toBe("string");
  } finally {
    Error.stackTraceLimit = origLimit;
  }
});

test.concurrent.each([
  ["NaN", `Error.stackTraceLimit = NaN;`],
  ["a string", `Error.stackTraceLimit = "foo";`],
  ["an accessor", `Object.defineProperty(Error, "stackTraceLimit", { get: () => 10 });`],
  ["deleted", `delete Error.stackTraceLimit;`],
])("Error.appendStackTrace does not crash when stackTraceLimit is %s", async (_, setup) => {
  // An error made under such a limit has no frames, so appendStackTrace captures them first.
  const src = `${setup}
    const source = new Error("source"), destination = new Error("destination");
    Error.appendStackTrace(source, destination);
    console.log(typeof destination.stack);`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), signalCode: proc.signalCode }).toEqual({ stdout: "undefined", signalCode: null });
  expect(exitCode).toBe(0);
});

test("Error.appendStackTrace keeps the stack trace when the source and destination are the same error", () => {
  function f(n) {
    if (n > 0) return f(n - 1) + 1;
    try {
      null();
    } catch (e) {
      Error.appendStackTrace(e, e);
      expect(e.stack).toContain("at f ");
    }
    return 0;
  }
  f(64);
});

test("Error.stackTraceLimit default matches the limit captureStackTrace applies", async () => {
  // Run in a fresh process so nothing has written to Error.stackTraceLimit yet.
  const src = `
    function depth(n) {
      if (n) return 0 + depth(n - 1);
      const e = {};
      Error.captureStackTrace(e);
      return e.stack.split("\\n").length - 1;
    }
    const reported = Error.stackTraceLimit;
    const before = depth(30);
    Error.stackTraceLimit = Error.stackTraceLimit;
    const after = depth(30);
    process.stdout.write(JSON.stringify({ reported, before, after }));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const { reported, before, after } = JSON.parse(stdout);
  // Node.js defaults to 10 and the reported value must match the applied limit.
  expect({ reported, before, after, exitCode }).toEqual({ reported: 10, before: 10, after: 10, exitCode: 0 });
});

test.concurrent("Error.stackTraceLimit assignments keep applying after the assignment site gets hot", async () => {
  // Runs in a fresh process so that the JIT state of each assignment site starts cold.
  const src = `
    // try/finally keeps each call out of tail position, so every helper stays on the stack.
    function f3() { return new Error("L").stack.split("\\n").length - 1; }
    function f2() { try { return f3(); } finally {} }
    function f1() { try { return f2(); } finally {} }
    function f0() { try { return f1(); } finally {} }

    function store(n) { Error.stackTraceLimit = n; }
    const key = "stackTraceLimit";
    function storeByVal(n) { Error[key] = n; }
    // The load gives the optimizing JIT a proven structure for the base of the store.
    function loadThenStore(n) { const previous = Error.stackTraceLimit; Error.stackTraceLimit = n; return previous; }

    const failures = [];
    for (const site of [store, storeByVal, loadThenStore]) {
      for (let i = 0; i < 3000; i++) {
        const want = 1 + (i % 3);
        site(want);
        // Creating an Error is slow in debug builds. Check the first iterations, then a sample.
        if (i >= 64 && i % 199 !== 0) continue;
        const got = f0();
        if (got !== want) {
          failures.push({ site: site.name, iteration: i, assigned: want, readback: Error.stackTraceLimit, frames: got });
          break;
        }
      }
    }
    process.stdout.write(JSON.stringify(failures));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    // Without compiler threads each site reaches the optimizing JIT at a fixed iteration.
    env: { ...bunEnv, BUN_JSC_useConcurrentJIT: "0" },
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("[]");
  expect(exitCode).toBe(0);
});

test("call sites inside a WebSocket message listener only contain script frames when the message arrives with the upgrade response", async () => {
  // Runs in its own process: which dispatch path delivers the message (and therefore
  // which frames are on the stack under the listener) depends on prior event-loop state.
  const src = [
    `const { createHash } = require("node:crypto");`,
    `const buffers = new Map();`,
    `const server = Bun.listen({`,
    `  hostname: "127.0.0.1",`,
    `  port: 0,`,
    `  socket: {`,
    `    data(socket, chunk) {`,
    `      const previous = buffers.get(socket) ?? Buffer.alloc(0);`,
    `      const request = Buffer.concat([previous, chunk]);`,
    `      buffers.set(socket, request);`,
    `      const text = request.toString("latin1");`,
    `      if (!text.includes("\\r\\n\\r\\n")) return;`,
    `      const key = /^Sec-WebSocket-Key:\\s*(.+?)\\r\\n/im.exec(text)?.[1];`,
    `      if (!key) { console.error("missing Sec-WebSocket-Key header"); process.exit(1); }`,
    `      const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");`,
    `      const response = "HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n";`,
    `      socket.write(Buffer.concat([Buffer.from(response, "latin1"), Buffer.from([0x81, 0x02, 0x68, 0x69])]));`,
    `    },`,
    `    error() { process.exit(1); },`,
    `  },`,
    `});`,
    `const ws = new WebSocket("ws://127.0.0.1:" + server.port);`,
    `ws.addEventListener("close", event => { console.error("closed " + event.code); process.exit(1); });`,
    `ws.addEventListener("message", event => {`,
    `  const previousPrepareStackTrace = Error.prepareStackTrace;`,
    `  let callSites;`,
    `  try {`,
    `    Error.prepareStackTrace = (_error, stack) => stack;`,
    `    const error = new Error();`,
    `    Error.captureStackTrace(error);`,
    `    callSites = error.stack;`,
    `  } finally {`,
    `    Error.prepareStackTrace = previousPrepareStackTrace;`,
    `  }`,
    `  console.log(event.data, callSites.filter(callSite => callSite.isNative()).length);`,
    `  process.exit(0);`,
    `});`,
  ].join("\n");
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe("hi 0");
  expect(exitCode).toBe(0);
});

test("printing an error whose message getter calls Error.captureStackTrace on itself prints normally", async () => {
  const fixture = [
    `const vm = require("node:vm");`,
    `let src = "function f0() {\\n";`,
    `src += "  const e = new Error('first');\\n";`,
    `src += "  Object.defineProperty(e, 'message', { get() { Error.captureStackTrace(e); return 'second'; } });\\n";`,
    `src += "  return e;\\n";`,
    `src += "}\\n";`,
    `for (let i = 1; i < 12; i++) src += "function f" + i + "() { return f" + (i - 1) + "(); }\\n";`,
    `src += "f11();\\n";`,
    `const err = vm.runInThisContext(src, { filename: "frame-index-fixture.js" });`,
    `console.log(err);`,
    `console.log("after");`,
  ].join("\n");

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ lastLine: stdout.trimEnd().split("\n").pop(), exitCode }).toEqual({ lastLine: "after", exitCode: 0 });
});

// https://github.com/oven-sh/bun/issues/34095
test("lazy error-info materialization does not store an empty stack value when the compute hook throws", async () => {
  const src = `
    Error.prepareStackTrace = (e, s) => "custom-stack";
    const e = new Error("x");
    Object.defineProperty(e, "message", { get() { throw new TypeError("msg-boom"); } });
    let first = "no-throw";
    try { void e.stack; } catch (err) { first = err.message; }
    console.log(JSON.stringify({ first, secondType: typeof e.stack }));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), signalCode: proc.signalCode }).toEqual({
    stdout: JSON.stringify({ first: "msg-boom", secondType: "undefined" }),
    signalCode: null,
  });
  expect(exitCode).toBe(0);
});

// A collection that finds a frame of an unread trace dead turns the frames into a string before they are
// lost (ErrorInstance::reconcileWeakReferencesAtGCEnd), and `.stack` must then read as it does when it
// is materialized on access. Known exceptions: an installed Error.prepareStackTrace (it needs the
// trace), a SyntaxError's "at <parse>" line, and the positions of node:vm frames in a transpiled file.
//
// Whether the collection materializes a given stack is not up to the test, so each shape makes several
// errors, each under its own functions that are garbage once they return, and each with a twin: a plain
// Error made in the same frames, so a collection that materializes the twin's stack (its frames are
// among the error's) materializes the error's too. A prepareStackTrace installed for a read is consulted
// only if the stack is not a string yet, which the twin tells whatever the error's name, message or
// realm is. The errors whose twin was materialized are the ones compared, and there must be one.
const materializedByACollection = `
  const SAMPLES = 8;
  const twins = new WeakMap();
  // The finally blocks keep every return out of tail position.
  const capture = make => {
    const [error, twin] = new Function(
      "make",
      '"use strict"; function thrower() { try { return [make(), new Error("twin")]; } finally {} } try { return thrower(); } finally {}',
    )(make);
    twins.set(error, twin);
    return error;
  };
  // One on-access error and SAMPLES more from one call site, so every trace reads the same to the column.
  const captureAll = make => Array.from({ length: 1 + SAMPLES }, () => capture(make));
  const collect = async () => {
    await new Promise(resolve => setImmediate(resolve));
    Bun.gc(true);
  };
  const materialized = error => {
    let consulted = false;
    const builtin = Error.prepareStackTrace;
    Error.prepareStackTrace = () => ((consulted = true), "");
    void twins.get(error).stack;
    Error.prepareStackTrace = builtin;
    return !consulted;
  };
  // read(error) for each sample the collection materialized.
  const readMaterialized = (samples, read) => samples.filter(materialized).map(read);
`;

test.concurrent("a stack that a collection materializes reads the same as one materialized on access", async () => {
  const src = `
    import vm from "node:vm";
    ${materializedByACollection}
    const shapes = {
      // How the name and the message are joined.
      "TypeError with a message": () => new TypeError("boom"),
      "no message": () => new Error(),
      "empty own name": () => Object.assign(new Error("boom"), { name: "" }),
      // They are read when the stack is first read, whichever way the frames were formatted.
      "message is a Symbol": () => Object.assign(new Error(), { message: Symbol("m") }),
      "message changed before the first read": () => new Error("boom"),
      "name is a Symbol": () => Object.assign(new Error("boom"), { name: Symbol("n") }),
      "name changed before the first read": () => new Error("boom"),
      "AggregateError": () => new AggregateError([new Error("inner")], "boom"),
      "with a cause": () => new RangeError("boom", { cause: new Error("why") }),
      "from a node:vm context": () => vm.runInNewContext("new TypeError('boom')"),
      "captured in a node:vm context": () =>
        vm.runInNewContext("(function inner() { const e = new RangeError('boom'); Error.captureStackTrace(e); return e; })()"),
      "captured in a node:vm context below a function": () =>
        vm.runInNewContext("(function outer() { function inner() { const e = new RangeError('boom'); Error.captureStackTrace(e, inner); return e; } return inner(); })()"),
      // Frames whose text says more than a function name and a position.
      "created in a constructor": () => new (class Widget { constructor() { this.error = new Error("boom"); } })().error,
      "created by eval code": () => (0, eval)("new Error('boom')"),
      "created under a builtin": () => [0].map(() => { try { return new Error("boom"); } finally {} })[0],
      // How a frame's function is named.
      "created in a function whose name was redefined": () => {
        function original() { try { return new Error("boom"); } finally {} }
        Object.defineProperty(original, "name", { value: "renamed" });
        try { return original(); } finally {}
      },
      "created in a nameless function with a displayName": () => {
        const nameless = (() => function () { try { return new Error("boom"); } finally {} })();
        nameless.displayName = "Shown";
        try { return nameless(); } finally {}
      },
      "created in a function whose name is a getter": () => {
        function original() { try { return new Error("boom"); } finally {} }
        Object.defineProperty(original, "name", { get: () => "fromGetter" });
        try { return original(); } finally {}
      },
      "created in a bound function": () => {
        function target() { try { return new Error("boom"); } finally {} }
        const bound = target.bind(null);
        try { return bound(); } finally {}
      },
      "created in a method": () => {
        const holder = { method() { try { return new Error("boom"); } finally {} } };
        try { return holder.method(); } finally {}
      },
      "created in a static method": () => {
        class Factory { static make() { try { return new Error("boom"); } finally {} } }
        try { return Factory.make(); } finally {}
      },
      "created in an arrow function": () => {
        const arrow = () => { try { return new Error("boom"); } finally {} };
        try { return arrow(); } finally {}
      },
    };
    // The frames, from the top, whose text the test spells out.
    const framesToShow = {
      "captured in a node:vm context": 1,
      "captured in a node:vm context below a function": 1,
      "created in a constructor": 1,
      "created by eval code": 1,
      "created under a builtin": 2,
      "created in a function whose name was redefined": 1,
      "created in a nameless function with a displayName": 1,
      "created in a function whose name is a getter": 1,
      "created in a bound function": 1,
      "created in a method": 1,
      "created in a static method": 1,
      "created in an arrow function": 1,
    };
    const beforeTheFirstRead = {
      "message changed before the first read": error => void (error.message = "changed"),
      "name changed before the first read": error => void (error.name = "Renamed"),
    };
    const read = shape => error => {
      beforeTheFirstRead[shape]?.(error);
      try {
        return error.stack;
      } catch (thrown) {
        return "throws " + thrown.message;
      }
    };
    const cases = Object.entries(shapes).map(([shape, make]) => {
      const [onAccess, ...samples] = captureAll(make);
      return { shape, expected: read(shape)(onAccess), samples };
    });
    await collect();
    const rows = {};
    for (const { shape, expected, samples } of cases) {
      const texts = readMaterialized(samples, read(shape));
      const lines = (texts[0] ?? "").split("\\n");
      const frames = lines.slice(1, 1 + (framesToShow[shape] ?? 0)).map(line => line.trim().replace(/ ?\\(.*$/, ""));
      rows[shape] = { materializedByACollection: texts.length > 0, header: lines[0], frames, sameText: texts.every(text => text === expected) };
    }
    console.log(JSON.stringify(rows));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const row = (header, frames = []) => ({ materializedByACollection: true, header, frames, sameText: true });
  const expectedRows = {
    "TypeError with a message": row("TypeError: boom"),
    "no message": row("Error"),
    "empty own name": row("boom"),
    "message is a Symbol": row("throws Cannot convert a symbol to a string"),
    "message changed before the first read": row("Error: changed"),
    "name is a Symbol": row("throws Cannot convert a symbol to a string"),
    "name changed before the first read": row("Renamed: boom"),
    "AggregateError": row("AggregateError: boom"),
    "with a cause": row("RangeError: boom"),
    "from a node:vm context": row("TypeError: boom"),
    "captured in a node:vm context": row("RangeError: boom", ["at inner"]),
    "captured in a node:vm context below a function": row("RangeError: boom", ["at outer"]),
    "created in a constructor": row("Error: boom", ["at new Widget"]),
    "created by eval code": row("Error: boom", ["at <anonymous>"]),
    "created under a builtin": row("Error: boom", ["at <anonymous>", "at map"]),
    "created in a function whose name was redefined": row("Error: boom", ["at renamed"]),
    "created in a nameless function with a displayName": row("Error: boom", ["at Shown"]),
    "created in a function whose name is a getter": row("Error: boom", ["at original"]),
    "created in a bound function": row("Error: boom", ["at target"]),
    "created in a method": row("Error: boom", ["at method"]),
    "created in a static method": row("Error: boom", ["at make"]),
    "created in an arrow function": row("Error: boom", ["at arrow"]),
  };
  expect(JSON.parse(stdout)).toEqual(expectedRows);
  expect(exitCode).toBe(0);
});

test.concurrent(
  "an error whose stack a collection materialized behaves as one whose stack is materialized on access",
  async () => {
    const src = `
    ${materializedByACollection}
    const operations = {
      "line, column, sourceURL": error => [error.line, error.column, typeof error.sourceURL],
      "assign stack": error => ((error.stack = "assigned"), error.stack),
      "delete stack": error => [delete error.stack, error.stack ?? null],
      "define stack": error => (Object.defineProperty(error, "stack", { value: "defined" }), error.stack),
      // A clone is made from the complete string: it must not get a second first line.
      "structuredClone": error => structuredClone(error).stack.split("\\n").filter(line => line.includes("boom")),
      "Bun.inspect": error => Bun.inspect(error).split("\\n").map(line => line.trim()).filter(line => line.startsWith("TypeError")),
      "JSON.stringify": error => JSON.stringify(error),
    };
    const rows = {};
    for (const [name, operation] of Object.entries(operations)) {
      const [onAccess, ...samples] = captureAll(() => new TypeError("boom"));
      const expected = JSON.stringify(operation(onAccess));
      await collect();
      const results = readMaterialized(samples, error => JSON.stringify(operation(error)));
      rows[name] = { materializedByACollection: results.length > 0, same: results.every(result => result === expected), onAccess: JSON.parse(expected) };
    }
    console.log(JSON.stringify(rows));
  `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const row = onAccess => ({ materializedByACollection: true, same: true, onAccess });
    expect(JSON.parse(stdout)).toEqual({
      "line, column, sourceURL": row([expect.any(Number), expect.any(Number), "string"]),
      "assign stack": row("assigned"),
      "delete stack": row([true, null]),
      "define stack": row("defined"),
      "structuredClone": row(["TypeError: boom"]),
      "Bun.inspect": row([expect.stringContaining("TypeError: boom")]),
      "JSON.stringify": row(expect.any(String)),
    });
    expect(exitCode).toBe(0);
  },
);

test.concurrent("a stack that a collection materializes reads the same in a Worker", async () => {
  const src = `
    import { Worker, isMainThread, parentPort } from "node:worker_threads";
    ${materializedByACollection}
    if (isMainThread) {
      const worker = new Worker(new URL(import.meta.url));
      const rows = await new Promise((resolve, reject) => {
        worker.once("message", resolve);
        worker.once("error", reject);
      });
      await worker.terminate();
      console.log(JSON.stringify(rows));
    } else {
      const shapes = {
        "TypeError with a message": () => new TypeError("boom"),
        "created in a constructor": () => new (class Widget { constructor() { this.error = new Error("boom"); } })().error,
      };
      const rows = {};
      for (const [shape, make] of Object.entries(shapes)) {
        const [onAccess, ...samples] = captureAll(make);
        const expected = onAccess.stack;
        await collect();
        const texts = readMaterialized(samples, error => error.stack);
        rows[shape] = { materializedByACollection: texts.length > 0, firstTwoLines: (texts[0] ?? "").split("\\n").slice(0, 2).map(line => line.trim().replace(/ ?\\(.*$/, "")), sameText: texts.every(text => text === expected) };
      }
      parentPort.postMessage(rows);
    }
  `;
  using dir = tempDir("stack-materialized-in-worker", { "main.mjs": src });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    "TypeError with a message": {
      materializedByACollection: true,
      firstTwoLines: ["TypeError: boom", expect.any(String)],
      sameText: true,
    },
    "created in a constructor": {
      materializedByACollection: true,
      firstTwoLines: ["Error: boom", "at new Widget"],
      sameText: true,
    },
  });
  expect(exitCode).toBe(0);
});

// Materializing the stack can throw (a Symbol message). Asking for the property's descriptor must throw
// that, not report the property found with the exception still pending, however the stack is materialized.
test.concurrent(
  "Object.getOwnPropertyDescriptor(error, 'stack') throws what materializing the stack threw",
  async () => {
    const src = `
    ${materializedByACollection}
    const describe = error => {
      try {
        Object.getOwnPropertyDescriptor(error, "stack");
        return ["did not throw", typeof error.stack];
      } catch (thrown) {
        return [thrown.message, typeof error.stack];
      }
    };
    const [onAccess, ...samples] = captureAll(() => Object.assign(new Error(), { message: Symbol("m") }));
    const rows = { onAccess: describe(onAccess) };
    await collect();
    rows.afterACollection = [...new Set(readMaterialized(samples, describe).map(result => JSON.stringify(result)))];
    console.log(JSON.stringify(rows));
  `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      onAccess: ["Cannot convert a symbol to a string", "undefined"],
      afterACollection: [JSON.stringify(["Cannot convert a symbol to a string", "undefined"])],
    });
    expect(exitCode).toBe(0);
  },
);

// Error.captureStackTrace() replaces the trace. With no frames left after the constructor it names,
// the stack is the header alone, also for an error whose old frames a collection had already formatted.
test.concurrent("Error.captureStackTrace replaces a stack that a collection materialized", async () => {
  const src = `
    ${materializedByACollection}
    function notOnTheStack() {}
    const errors = captureAll(() => new TypeError("boom"));
    await collect();
    const stacks = new Set();
    for (const error of errors) {
      Error.captureStackTrace(error, notOnTheStack);
      stacks.add(error.stack);
    }
    // With frames left, they are the new ones.
    const recaptured = new Set();
    function recapture(error) {
      Error.captureStackTrace(error);
      const lines = error.stack.split("\\n");
      recaptured.add(JSON.stringify([lines[0], lines[1].trim().replace(/ ?\\(.*$/, ""), lines.some(line => line.includes("thrower"))]));
    }
    const more = captureAll(() => new TypeError("boom"));
    await collect();
    for (const error of more) recapture(error);
    console.log(JSON.stringify({ noFramesLeft: [...stacks], framesLeft: [...recaptured].map(row => JSON.parse(row)) }));
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    noFramesLeft: ["TypeError: boom"],
    framesLeft: [["TypeError: boom", "at recapture", false]],
  });
  expect(exitCode).toBe(0);
});

// An error holds the functions in its trace weakly. These functions are strict, so the call sites do
// not retain them either, and they are garbage by the time `.stack` is first read. The `finally`
// blocks keep each `return` out of tail position, so every frame stays in the trace.
const errorWithDeadFrames = `new Function('"use strict"; function inner() { try { return new Error("x"); } finally {} } try { return inner(); } finally {}')()`;
test.concurrent.each([
  [
    "Bun.gc(true) in Error.prepareStackTrace",
    `const e = ${errorWithDeadFrames};
     Error.prepareStackTrace = (err, callSites) => { Bun.gc(true); return "formatted " + callSites[0].getFunctionName(); };
     console.log(e.stack);`,
    "formatted inner",
  ],
  [
    "v8.getHeapStatistics() in Error.prepareStackTrace, error from an arrow that has returned",
    `import v8 from "node:v8";
     Error.prepareStackTrace = (err, callSites) => { v8.getHeapStatistics(); return "formatted " + callSites[1].getFunctionName(); };
     async function handler() {
       const e = (() => { try { return new Error("request failed"); } finally {} })();
       await 1;
       return e.stack;
     }
     console.log(await handler());`,
    "formatted handler",
  ],
  [
    "Bun.gc(true) in a message getter",
    `const e = ${errorWithDeadFrames};
     Object.defineProperty(e, "message", { get() { Bun.gc(true); return "from getter"; } });
     Error.prepareStackTrace = (err, callSites) => err.stack.split("\\n")[0] + " | " + callSites[0].getFunctionName();
     console.log(e.stack);`,
    "Error: from getter | inner",
  ],
  [
    "Bun.gc(true) in a node:vm Error.prepareStackTrace getter",
    `import vm from "node:vm";
     const context = vm.createContext({ collect: () => Bun.gc(true) });
     const e = vm.runInContext(${JSON.stringify(errorWithDeadFrames)}, context);
     vm.runInContext('Object.defineProperty(Error, "prepareStackTrace", { get() { collect(); } })', context);
     console.log(e.stack.split("\\n")[0] + " | " + /at (\\w+)/.exec(e.stack)[1]);`,
    "Error: x | inner",
  ],
  [
    "Error.appendStackTrace onto the error being formatted, then Bun.gc(true)",
    `const e = ${errorWithDeadFrames};
     const other = ${errorWithDeadFrames};
     Error.prepareStackTrace = (err, callSites) => { Error.appendStackTrace(other, err); Bun.gc(true); return "formatted " + callSites[0].getFunctionName(); };
     console.log(e.stack);
     Error.prepareStackTrace = undefined;
     console.log(/at (\\w+)/.exec(other.stack)[1]);`,
    "formatted inner\ninner",
  ],
  [
    "a node:vm Error.prepareStackTrace getter reads the lazy .stack accessor of the same error",
    `import vm from "node:vm";
     let e, entered = false;
     const context = vm.createContext({ readStack() { if (entered) return; entered = true; return e.stack; } });
     e = vm.runInContext('new Error("x")', context);
     (function capture() { Error.captureStackTrace(e); })();
     vm.runInContext('Object.defineProperty(Error, "prepareStackTrace", { get() { readStack(); } })', context);
     console.log(e.stack.split("\\n")[0] + " | " + /at (\\w+)/.exec(e.stack)?.[1]);`,
    "Error: x | capture",
  ],
])("user JS that runs while .stack is being formatted cannot invalidate the trace: %s", async (_, source, expected) => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", source],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), signalCode: proc.signalCode }).toEqual({ stdout: expected, signalCode: null });
  expect(exitCode).toBe(0);
});

// The code of a suspended async function is not on the stack, so a collection can drop it for old age.
const targetsFormattedAtCapture = [
  ["a plain object", `({})`],
  ["an Error whose stack was read", `(error => (error.stack, error))(new Error("x"))`],
];
const asyncCallSites = `(_, sites) => sites.filter(s => s.isAsync()).map(s => s.getFunctionName() + ":" + s.getLineNumber()).join()`;
const collectsInVmGetter = (target, returned) =>
  `const context = vm.createContext({ collect: () => Bun.gc(true) });
   const target = vm.runInContext(${JSON.stringify(target)}, context);
   vm.runInContext(${JSON.stringify(`Object.defineProperty(Error, "prepareStackTrace", { get() { collect(); return ${returned}; } })`)}, context);
   const capture = () => { Error.captureStackTrace(target); };`;
test.concurrent.each(
  targetsFormattedAtCapture.flatMap(([name, target]) => [
    [name, "a node:vm Error.prepareStackTrace getter that returns nothing", collectsInVmGetter(target, "undefined")],
    [
      name,
      "a node:vm Error.prepareStackTrace getter that returns a function",
      collectsInVmGetter(target, asyncCallSites),
    ],
    [
      name,
      // The call sites of the synchronous frames come first, and take more than gcMaxHeapSize.
      "the allocation of the call sites",
      `const target = ${target};
       Error.stackTraceLimit = Infinity;
       Error.prepareStackTrace = ${asyncCallSites};
       function capture(depth = 3000) { if (depth) capture(depth - 1); else Error.captureStackTrace(target); }`,
    ],
  ]),
)("Error.captureStackTrace on %s keeps its async frames through a collection in %s", async (_, __, setup) => {
  const source = [
    // heapSize() counts marked cells, so only a collection changes it.
    `async function a() { await 1; const size = heapSize(); capture(); console.log("collected:", heapSize() !== size); }`,
    `async function b() {`,
    `  await a(); }`, // 3
    `async function c() {`,
    `  await b(); }`, // 5
    `async function d() {`,
    `  await c(); }`, // 7
    `import vm from "node:vm";`,
    `import { heapSize } from "bun:jsc";`,
    setup,
    `Bun.gc(true);`,
    `await d();`,
    `const lines = [...target.stack.matchAll(/at async (\\w+) \\(.*:(\\d+):\\d+\\)/g)];`,
    `console.log(lines.length ? lines.map(([, name, line]) => name + ":" + line).join() : target.stack);`,
  ].join("\n");
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", source],
    env: {
      ...bunEnv,
      BUN_JSC_forceCodeBlockToJettisonDueToOldAge: "1",
      BUN_JSC_gcMaxHeapSize: String(64 * 1024),
      BUN_JSC_useConcurrentGC: "0",
      // A read of a dead cell crashes in a release build too.
      BUN_JSC_useZombieMode: "1",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // The lines of the awaits. A frame that had lost its code before the walk has the line where its function starts.
  expect({ stdout: stdout.trim(), stderr, signalCode: proc.signalCode }).toEqual({
    stdout: "collected: true\nb:3,c:5,d:7",
    stderr: "",
    signalCode: null,
  });
  expect(exitCode).toBe(0);
});

test("Error.prepareStackTrace call sites keep their own file when a hidden frame is on the stack", async () => {
  // A bound function call is a frame with private implementation visibility. JSC omits it from the
  // trace unless showPrivateScriptsInStackTraces is on (debug builds turn it on); Bun then has to
  // drop it while building the CallSites, and the frames after it must keep their own file.
  using dir = tempDir("prepare-stack-trace-hidden-frame", {
    "main.cjs": [
      `const { outer, viaAsyncLocalStorage } = require("./callers.cjs");`,
      `function inner() {`,
      `  const error = new Error("boom");`,
      `  return error;`,
      `}`,
      `function main() {`,
      `  const error = outer(inner.bind(null));`,
      `  return error;`,
      `}`,
      `const { basename } = require("node:path");`,
      `const wanted = new Set(["inner", "outer", "main", "run", "viaAsyncLocalStorage"]);`,
      `Error.prepareStackTrace = (_error, callSites) =>`,
      `  callSites`,
      `    .filter(callSite => wanted.has(callSite.getFunctionName()))`,
      `    .map(callSite => ({`,
      `      name: callSite.getFunctionName(),`,
      `      file: basename(callSite.getFileName()),`,
      `      line: callSite.getLineNumber(),`,
      `    }));`,
      `console.log(JSON.stringify({ bound: main().stack, asyncLocalStorage: viaAsyncLocalStorage(inner.bind(null)).stack }));`,
    ].join("\n"),
    "callers.cjs": [
      `const { AsyncLocalStorage } = require("node:async_hooks");`,
      `exports.outer = function outer(callback) {`,
      `  const error = callback();`,
      `  return error;`,
      `};`,
      `const storage = new AsyncLocalStorage();`,
      `exports.viaAsyncLocalStorage = function viaAsyncLocalStorage(callback) {`,
      `  const error = storage.run("store", callback);`,
      `  return error;`,
      `};`,
    ].join("\n"),
  });

  const results = await Promise.all(
    ["0", "1"].map(async showPrivateScriptsInStackTraces => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "main.cjs"],
        cwd: String(dir),
        env: { ...bunEnv, BUN_JSC_showPrivateScriptsInStackTraces: showPrivateScriptsInStackTraces },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { showPrivateScriptsInStackTraces, callSites: stdout && JSON.parse(stdout), stderr, exitCode };
    }),
  );

  const expected = {
    bound: [
      { name: "inner", file: "main.cjs", line: 3 },
      { name: "outer", file: "callers.cjs", line: 3 },
      { name: "main", file: "main.cjs", line: 7 },
    ],
    asyncLocalStorage: [
      { name: "inner", file: "main.cjs", line: 3 },
      { name: "run", file: "node:async_hooks", line: expect.any(Number) },
      { name: "viaAsyncLocalStorage", file: "callers.cjs", line: 8 },
    ],
  };
  expect(results).toEqual([
    { showPrivateScriptsInStackTraces: "0", callSites: expected, stderr: "", exitCode: 0 },
    { showPrivateScriptsInStackTraces: "1", callSites: expected, stderr: "", exitCode: 0 },
  ]);
});

// JSC skips an already-seen nested function body via its SourceProviderCache. After skipping a body whose last token
// spans lines (a template literal ending an arrow's expression body) it used to resume on the line that token *started*
// on, so every position after it in the enclosing function was reported lines too early. Positions must be the same
// whether the body was skipped or parsed.
test.concurrent.each([[{}], [{ BUN_JSC_useSourceProviderCache: "0" }]])(
  "line numbers after a multi-line template literal ending an arrow body (%o)",
  async env => {
    const source = [
      "function outer() {", // 1
      "  const f = x => `a", // 2
      "b", // 3
      "c`;", // 4
      '  return new Error("here").stack.split("\\n")[1];', // 5
      "}",
      "console.log(outer());",
    ].join("\n");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", source],
      env: { ...bunEnv, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toEndWith("[eval]:5:14)"); // 2:18 when the lexer resumed on the template literal's first line
    expect(exitCode).toBe(0);
  },
);

// The message and the frames of a stack trace come from JS. A trace past
// `WTF::String::MaxLength` (2**31 - 1 characters) aborted the process (exit code
// 134) while it was formatted. It now keeps the "name: message" header and drops
// the frames. The length is what is under test, so the child needs a string of
// about 2 GiB, and the test skips on small machines. The child touches about
// 6 GB of pages, which takes longer than the default limit in a debug build.
// `repeat` and not `Buffer.alloc(n, fill).toString()`: for one character at this
// size it is faster in a debug build (1.6 s against 3.3 s), and it does not hold
// a second 2 GiB.
test.skipIf(totalmem() < 10 * 1024 ** 3)(
  "a stack trace past the string length limit drops its frames instead of aborting the process",
  async () => {
    const length = 2 ** 31 - 10;
    const src = `
      const long = "q".repeat(${length});
      const describe = stack => typeof stack + " " + stack.length + " " + JSON.stringify(stack.slice(0, 9));
      console.log(".stack: " + describe(new Error(long).stack));
      Bun.gc(true);
      const frames = [{ toString: () => "frame" }];
      console.log("default Error.prepareStackTrace: " + describe(Error.prepareStackTrace(new Error(long), frames)));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
      stdout: [
        `.stack: string ${"Error: ".length + length} "Error: qq"`,
        `default Error.prepareStackTrace: string ${"Error: ".length + length} "Error: qq"`,
      ],
      stderr: "",
      exitCode: 0,
    });
  },
  30_000,
);

test.each([
  ["a Proxy", () => new Proxy({}, {})],
  ["a Proxy of an Error", () => new Proxy(new Error("target"), {})],
  [
    "a revoked Proxy",
    () => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return proxy;
    },
  ],
  ["import.meta.env", () => import.meta.env],
])("Error.captureStackTrace throws for %s, as V8 does for a Proxy", (_, object) => {
  expect(() => Error.captureStackTrace(object())).toThrow(
    expect.objectContaining({ name: "TypeError", message: "invalid_argument" }),
  );
});

test("Error.captureStackTrace accepts objects that aren't themselves a Proxy", () => {
  const context = createContext({});
  const inherits = Object.create(new Proxy({}, {}));
  Error.captureStackTrace(inherits);
  function fn() {}
  Error.captureStackTrace(fn);
  expect({
    // Like Node, neither call throws and neither leaves a `stack` property behind.
    globalOfContextFromInside: runInContext("Error.captureStackTrace(globalThis); typeof globalThis.stack", context),
    globalOfContextFromOutside: Error.captureStackTrace(runInContext("this", context)),
    inherits: typeof inherits.stack,
    fn: typeof fn.stack,
  }).toEqual({
    globalOfContextFromInside: "undefined",
    globalOfContextFromOutside: undefined,
    inherits: "string",
    fn: "string",
  });
});

// A node:vm context has Bun's Error.captureStackTrace, not JavaScriptCore's. These are rows where Bun gives what
// Node v26.3.0 gives. The differences from Node that a context has in common with the main realm are below the table.
const firstTwoLines = `.stack.split("\\n").slice(0, 2).map(line => line.replace(/ \\(.*\\)$/, ""))`;
const captureInContextRows = {
  "an Error target": [`const e = new Error("m"); Error.captureStackTrace(e); e.stack.split("\\n")[0]`, "Error: m"],
  "an object target": [`const o = {}; Error.captureStackTrace(o); o.stack.split("\\n")[0]`, "Error"],
  // V8 and JavaScriptCore give a call a different column.
  "the text of a frame": [
    `function here() { const o = {}; Error.captureStackTrace(o); return o.stack; } here().split("\\n")[1].replace(/\\d+\\)$/, "column)")`,
    "    at here (evalmachine.<anonymous>:1:column)",
  ],
  "Error.prepareStackTrace of the context, an object target": [
    `Error.prepareStackTrace = (e, s) => "hook " + typeof s[0].getFileName; const o = {}; Error.captureStackTrace(o); o.stack`,
    "hook function",
  ],
  "Error.prepareStackTrace of the context, an Error target": [
    `Error.prepareStackTrace = (e, s) => "hook " + typeof s[0].getFileName; const e = new Error("m"); Error.captureStackTrace(e); e.stack`,
    "hook function",
  ],
  // depd and callsites read the call sites this way.
  "Error.prepareStackTrace that returns the call sites": [
    `Error.prepareStackTrace = (_, s) => s;
     function here() { const o = {}; Error.captureStackTrace(o); return o.stack; }
     const s = here(); [Array.isArray(s), s[0].getFunctionName(), s[0].getFileName()]`,
    [true, "here", "evalmachine.<anonymous>"],
  ],
  "Error.prepareStackTrace set after the capture of an Error": [
    `const e = new Error("m"); Error.captureStackTrace(e); Error.prepareStackTrace = () => "late"; e.stack`,
    "late",
  ],
  // Jest's expect makes its error this way.
  "a function as the second argument": [
    `class MyErr extends Error { constructor(m) { super(m); this.name = "MyErr"; Error.captureStackTrace(this, MyErr); } }
     function make() { return new MyErr("mm"); }
     make()${firstTwoLines}`,
    ["MyErr: mm", "    at make"],
  ],
  "a function that is not on the stack as the second argument": [
    `function notOnTheStack() {}
     function here() { const o = {}; Error.captureStackTrace(o, notOnTheStack); return o.stack; }
     here()`,
    "Error",
  ],
  "a function of another realm as the second argument": [
    `function inner() { const o = {}; Error.captureStackTrace(o, callFromMain); return o; }
     function outer() { return callFromMain(inner); }
     outer()${firstTwoLines}`,
    ["Error", "    at outer"],
  ],
  "a second argument that is no function": [
    `function here(caller) { const o = {}; Error.captureStackTrace(o, caller); return o${firstTwoLines}[1]; }
     [here({}), here([]), here(1), here("here"), here(null)]`,
    ["    at here", "    at here", "    at here", "    at here", "    at here"],
  ],
  // V8 looks for a plain function only. A call through each of these has the frame of the function below it.
  "a bound function or a Proxy of a function as the second argument": [
    `function through(wrap, readsName) {
       let caller;
       function inner() { const e = new Error("m"); Error.captureStackTrace(e, caller); return e; }
       caller = wrap(inner);
       if (readsName) caller.name;
       function outer() { return caller(); }
       return outer()${firstTwoLines}[1];
     }
     [through(fn => fn.bind(null)), through(fn => fn.bind(null), true), through(fn => new Proxy(fn, {}))]`,
    ["    at inner", "    at inner", "    at inner"],
  ],
  "two captures": [
    `const e = new Error("m"); Error.captureStackTrace(e); Error.captureStackTrace(e); e.stack.split("\\n")[0]`,
    "Error: m",
  ],
  "a capture after a read of the stack": [
    `function here() { const e = new Error("m"); e.stack; Error.captureStackTrace(e); return e; } here()${firstTwoLines}`,
    ["Error: m", "    at here"],
  ],
  // The frames stay alive here. "a stack that a collection materializes" has the case where they do not.
  "a full collection before the first read": [
    `function here() { const e = new RangeError("m"); Error.captureStackTrace(e); return e; }
     const e = here(); collect(); e${firstTwoLines}`,
    ["RangeError: m", "    at here"],
  ],
  "TypeError.captureStackTrace": [
    `const o = {}; TypeError.captureStackTrace(o); [TypeError.captureStackTrace === Error.captureStackTrace, o.stack.split("\\n")[0]]`,
    [true, "Error"],
  ],
  "captureStackTrace of a subclass": [
    `class E extends Error {} const e = new E("m"); E.captureStackTrace(e); e.stack.split("\\n")[0]`,
    "Error: m",
  ],
  "length": ["Error.captureStackTrace.length", 2],
  "property": [
    `const d = Object.getOwnPropertyDescriptor(Error, "captureStackTrace"); [d.writable, d.enumerable, d.configurable]`,
    [true, false, true],
  ],
  "own names of Error": [
    `const names = Object.getOwnPropertyNames(Error); [names.includes("prepareStackTrace"), names.includes("appendStackTrace")]`,
    [false, false],
  ],
  "the realm of the function": [
    `[Error.captureStackTrace === captureStackTraceOfMain, Error.captureStackTrace instanceof Function]`,
    [false, true],
  ],
  "a primitive target": [`try { Error.captureStackTrace(1); } catch (error) { error.constructor === TypeError }`, true],
  "a Proxy target": [
    `try { Error.captureStackTrace(new Proxy({}, {})); } catch (error) { error.constructor === TypeError }`,
    true,
  ],
  "the stack property of an object target": [
    `const o = {}; Error.captureStackTrace(o); const d = Object.getOwnPropertyDescriptor(o, "stack"); [d.enumerable, d.configurable]`,
    [false, true],
  ],
};
const globalsForCapture = () => ({
  captureStackTraceOfMain: Error.captureStackTrace,
  collect: () => Bun.gc(true),
  // The finally block keeps the call out of tail position.
  callFromMain: fn => {
    try {
      return fn();
    } finally {
    }
  },
});
const scriptOptions = { filename: "evalmachine.<anonymous>" };

test.each([
  ["vm.runInContext()", code => runInContext(code, createContext(globalsForCapture()))],
  ["vm.runInNewContext()", code => runInNewContext(code, globalsForCapture())],
  [
    "vm.Script#runInContext()",
    code => new Script(code, scriptOptions).runInContext(createContext(globalsForCapture())),
  ],
  ["vm.Script#runInNewContext()", code => new Script(code, scriptOptions).runInNewContext(globalsForCapture())],
  [
    "a vm.constants.DONT_CONTEXTIFY context",
    code => {
      const context = createContext(constants.DONT_CONTEXTIFY);
      Object.assign(context, globalsForCapture());
      return runInContext(code, context);
    },
  ],
])("Error.captureStackTrace in code of %s formats the stack as V8 does", (_, run) => {
  const actual = {};
  const expected = {};
  for (const [name, [code, value]] of Object.entries(captureInContextRows)) {
    actual[name] = run(code);
    expected[name] = value;
  }
  expect(actual).toEqual(expected);
});

test("Error.captureStackTrace in a function of vm.compileFunction() with a parsingContext formats the stack as V8 does", () => {
  const fn = compileFunction(
    `Error.prepareStackTrace = (e, s) => typeof s[0].getFileName;
     const hooked = new Error("m");
     Error.captureStackTrace(hooked);
     const ofHook = hooked.stack;
     Error.prepareStackTrace = undefined;
     const o = {}, e = new Error("m");
     Error.captureStackTrace(o);
     Error.captureStackTrace(e);
     return [ofHook, o.stack.split("\\n")[0], e.stack.split("\\n")[0], Error.captureStackTrace.length];`,
    [],
    { parsingContext: createContext({}) },
  );
  expect(fn()).toEqual(["function", "Error", "Error: m", 2]);
});

// Where Bun's Error.captureStackTrace differs from Node, a node:vm context differs the same way as the main realm,
// so a fix of the function reaches both: an Error.stackTraceLimit that is no number from 1 up
// (https://github.com/oven-sh/bun/pull/47632), the first line for a target that is no Error
// (https://github.com/oven-sh/bun/pull/43390), and Error.prepareStackTrace at the capture for such a target
// (https://github.com/oven-sh/bun/issues/16418).
test.each([
  ...["0", "-1", "0.5", "NaN", "undefined", "null", `"5"`].map(limit => [
    `Error.stackTraceLimit = ${limit}`,
    `Error.stackTraceLimit = ${limit};`,
    "{}",
  ]),
  ["a target with a name and a message", "", `{ name: "N", message: "M" }`],
  [
    "a target of a class made with a function",
    `function Old(message) { this.message = message; }
     Old.prototype = Object.create(Error.prototype, { name: { value: "Old" } });`,
    `new Old("m")`,
  ],
  ["Error.prepareStackTrace", `Error.prepareStackTrace = () => "made by call " + ++calls;`, "{}"],
])("Error.captureStackTrace in a node:vm context gives what the main realm gives: %s", (_, setup, target) => {
  const code = `(() => {
    const limit = Error.stackTraceLimit, prepareStackTrace = Error.prepareStackTrace;
    let calls = 0;
    try {
      ${setup}
      function here(target) { Error.captureStackTrace(target); return [calls, typeof target.stack, target.stack]; }
      const [callsAtCapture, type, stack] = here(${target});
      const lines = type === "string" ? stack.split("\\n") : [];
      return {
        callsAtCapture,
        type,
        firstLine: lines[0],
        frames: lines.filter(line => line.includes("evalmachine")).map(line => line.trim().replace(/ \\(.*\\)$/, "")),
      };
    } finally {
      Error.stackTraceLimit = limit;
      Error.prepareStackTrace = prepareStackTrace;
    }
  })()`;
  const inMain = runInThisContext(code, scriptOptions);
  expect(inMain.type).toBe("string");
  expect(runInNewContext(code, {}, scriptOptions)).toEqual(inMain);
});

test("the Error.captureStackTrace of a node:vm context formats a target of another realm as that realm does", () => {
  const captureOfContext = runInContext(
    `Error.prepareStackTrace = () => "the hook of the context"; Error.captureStackTrace`,
    createContext({}),
  );
  function here() {
    const object = {};
    const error = new Error("m");
    captureOfContext(object);
    captureOfContext(error);
    return [object.stack, error.stack].map(
      stack => stack.split("\n")[0] + stack.split("\n")[1].replace(/ \(.*\)$/, ""),
    );
  }
  expect(here()).toEqual(["Error    at here", "Error: m    at here"]);

  // The workaround of https://github.com/oven-sh/bun/issues/51336 stays valid.
  const context = createContext({});
  runInContext("Error", context).captureStackTrace = Error.captureStackTrace;
  expect(
    runInContext(
      `const e = new Error("m"); Error.captureStackTrace(e);
       Error.prepareStackTrace = (e, s) => "hook " + typeof s[0].getFileName; const o = {}; Error.captureStackTrace(o);
       [e.stack, o.stack]`,
      context,
    ),
  ).toEqual(["hook function", "hook function"]);
});

// V8 looks for the second argument on the stack only when it is a function that is not bound. kafka-node passes
// `this` from the constructor of an error.
test("Error.captureStackTrace keeps every frame for a second argument that V8 does not look for", () => {
  const secondLine = stack => stack.split("\n")[1]?.replace(/ \(.*\)$/, "");
  function here(target, caller) {
    Error.captureStackTrace(target, caller);
    return secondLine(target.stack);
  }
  function errorThatWasRead() {
    const error = new Error("m");
    error.stack;
    return error;
  }
  for (const caller of [{}, [], { name: "here" }, 1, "here", null, Symbol("here"), 1n]) {
    expect([here({}, caller), here(new Error("m"), caller), here(errorThatWasRead(), caller)]).toEqual([
      "    at here",
      "    at here",
      "    at here",
    ]);
  }

  class ErrorThatPassesItself extends Error {
    constructor() {
      super("m");
      Error.captureStackTrace(this, this);
    }
  }
  expect(secondLine(new ErrorThatPassesItself().stack)).toBe("    at new ErrorThatPassesItself");

  // A call through a bound function, a Proxy or a function of a ShadowRealm has the frame of the function below it.
  const wrapInShadowRealm = new ShadowRealm().evaluate("fn => () => fn()");
  function through(wrap, makeTarget, readsName) {
    let caller;
    function inner() {
      const target = makeTarget();
      Error.captureStackTrace(target, caller);
      return target.stack;
    }
    caller = wrap(inner);
    if (readsName) caller.name;
    return secondLine(caller());
  }
  for (const makeTarget of [() => ({}), () => new Error("m"), errorThatWasRead]) {
    expect([
      through(fn => fn.bind(null), makeTarget),
      through(fn => fn.bind(null), makeTarget, true),
      through(fn => fn.bind(null).bind(null), makeTarget),
      through(fn => new Proxy(fn, {}), makeTarget),
      through(wrapInShadowRealm, makeTarget),
    ]).toEqual(["    at inner", "    at inner", "    at inner", "    at inner", "    at inner"]);
  }

  // A function that is not on the stack still selects no frame.
  expect(here({}, function notOnTheStack() {})).toBeUndefined();
});

function createWasmStruct() {
  // (type $s (struct (field (mut i32))))
  // (func (export "mk") (result (ref null $s)) struct.new_default $s)
  // prettier-ignore
  const bytes = new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    1, 10, 2, 0x5f, 1, 0x7f, 1, 0x60, 0, 1, 0x63, 0,
    3, 2, 1, 1,
    7, 6, 1, 2, 0x6d, 0x6b, 0, 0,
    10, 7, 1, 5, 0, 0xfb, 1, 0, 0x0b,
  ]);
  return new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.mk();
}

test("Error.captureStackTrace rejects a WebAssembly GC object", () => {
  const struct = createWasmStruct();
  expect(() => Error.captureStackTrace(struct)).toThrow(new TypeError("invalid_argument"));
});

// Error.prepareStackTrace is a data property to a script, and native code keeps the function it calls. Each store of
// the fixture ends in a definition of the value on Error, and that definition has to reach the native side: a
// definition that puts a plain value in the property's place leaves every later store without effect.
// A class field is left out. It says that the property is enumerable, and Error.prepareStackTrace is not: a definition
// that changes an attribute puts a plain value in the property's place.
const storesOnError = Object.keys(storesThatEndInADefinition).filter(what => !what.startsWith("a class field"));

test.concurrent(
  "Error.prepareStackTrace: every store that ends in a definition on Error installs the function",
  async () => {
    const src = `
    const fixture = require(${JSON.stringify(storesFixture)});
    const stores = Object.fromEntries(${JSON.stringify(storesOnError)}.map(what => [what, fixture[what]]));
    const { getCallSites } = require("node:util");
    // Code of a node:vm context reaches the property of this realm's Error too.
    const inContext = require("node:vm").runInNewContext;
    Object.assign(stores, {
      "a proxy made in a node:vm context": (target, name, value) => {
        inContext("target => new Proxy(target, {})")(target)[name] = value;
      },
      "a proxy, by code of a node:vm context": inContext(
        "(target, name, value) => { new Proxy(target, {})[name] = value; }",
      ),
      "Object.defineProperty with a value, by code of a node:vm context": inContext(
        "(target, name, value) => { Object.defineProperty(target, name, { value }); }",
      ),
    });
    const formatter = who => (error, callSites) =>
      who + " formats " + error.message + " from " + (Array.isArray(callSites) ? "call sites" : typeof callSites);
    function callSitesHere() {
      return getCallSites();
    }
    const results = {};
    for (const [what, store] of Object.entries(stores)) {
      const first = formatter("the first");
      store(Error, "prepareStackTrace", first);
      const readBack = Error.prepareStackTrace === first;
      const stored = new Error("one").stack;
      Error.prepareStackTrace = formatter("the second");
      const storedDirectly = new Error("two").stack;
      // util.getCallSites() stores a function of its own for one capture, and the previous one again.
      const callSites = callSitesHere();
      const afterGetCallSites = new Error("three").stack;
      new Proxy(Error, {}).prepareStackTrace = undefined;
      const cleared = new Error("four").stack.split("\\n")[0];
      results[what] = [
        readBack,
        stored,
        storedDirectly,
        Array.isArray(callSites) ? callSites[0].functionName : typeof callSites,
        afterGetCallSites,
        cleared,
        JSON.stringify(Object.getOwnPropertyDescriptor(Error, "prepareStackTrace")),
      ];
    }
    console.log(JSON.stringify(results));
  `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const names = [
      ...storesOnError,
      "a proxy made in a node:vm context",
      "a proxy, by code of a node:vm context",
      "Object.defineProperty with a value, by code of a node:vm context",
    ];
    expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
      stdout: Object.fromEntries(
        names.map(what => [
          what,
          [
            true,
            "the first formats one from call sites",
            "the second formats two from call sites",
            "callSitesHere",
            "the second formats three from call sites",
            "Error: four",
            `{"writable":true,"enumerable":false,"configurable":true}`,
          ],
        ]),
      ),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  },
);

test.concurrent("a stack taken while a CommonJS module loads names the frame of require() anonymous", async () => {
  using dir = tempDir("stack-while-commonjs-loads", {
    "main.cjs": `require("./child.cjs");`,
    "child.cjs": [
      `const line = new Error().stack.split("\\n")[2];`,
      `Error.prepareStackTrace = (_error, callSites) => callSites[1];`,
      `const callSite = new Error().stack;`,
      `console.log(JSON.stringify({ line, name: callSite.getFunctionName(), text: String(callSite) }));`,
    ].join("\n"),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.cjs"],
    cwd: String(dir),
    // Debug builds show the frames of builtin JavaScript unless this is off.
    env: { ...bunEnv, BUN_JSC_showPrivateScriptsInStackTraces: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
    stdout: { line: "    at anonymous (unknown)", name: "anonymous", text: "anonymous (native)" },
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

test("a call site has a CallSite constructor that cannot be called", () => {
  Error.prepareStackTrace = (_, sites) => sites;
  const [site] = new Error().stack;
  Error.prepareStackTrace = origPrepareStackTrace;

  const CallSite = site.constructor;
  expect({ name: CallSite.name, length: CallSite.length }).toEqual({ name: "CallSite", length: 0 });
  expect(CallSite.prototype).toBe(Object.getPrototypeOf(site));
  expect(() => CallSite()).toThrow(new Error("Not supported"));
  expect(() => new CallSite()).toThrow(new Error("Not supported"));
});
