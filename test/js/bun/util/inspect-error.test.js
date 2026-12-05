import { describe, expect, jest, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

test("error.cause", () => {
  const err = new Error("error 1");
  const err2 = new Error("error 2", { cause: err });
  expect(
    Bun.inspect(err2)
      .replaceAll("\\", "/")
      .replaceAll(import.meta.dir.replaceAll("\\", "/"), "[dir]"),
  ).toMatchInlineSnapshot(`
"1 | import { describe, expect, jest, test } from "bun:test";
2 | import { bunEnv, bunExe, tempDir } from "harness";
3 | 
4 | test("error.cause", () => {
5 |   const err = new Error("error 1");
6 |   const err2 = new Error("error 2", { cause: err });
                       ^
error: error 2
      at <anonymous> ([dir]/inspect-error.test.js:6:20)

1 | import { describe, expect, jest, test } from "bun:test";
2 | import { bunEnv, bunExe, tempDir } from "harness";
3 | 
4 | test("error.cause", () => {
5 |   const err = new Error("error 1");
                      ^
error: error 1
      at <anonymous> ([dir]/inspect-error.test.js:5:19)
"
`);
});

test("Error", () => {
  const err = new Error("my message");
  expect(
    Bun.inspect(err)
      .replaceAll("\\", "/")
      .replaceAll(import.meta.dir.replaceAll("\\", "/"), "[dir]"),
  ).toMatchInlineSnapshot(`
"30 | "
31 | \`);
32 | });
33 | 
34 | test("Error", () => {
35 |   const err = new Error("my message");
                       ^
error: my message
      at <anonymous> ([dir]/inspect-error.test.js:35:19)
"
`);
});

test("BuildMessage", async () => {
  try {
    await import("./inspect-error-fixture-bad.js");
    expect.unreachable();
  } catch (e) {
    expect(
      Bun.inspect(e)
        .replaceAll("\\", "/")
        .replaceAll(import.meta.dir.replaceAll("\\", "/"), "[dir]"),
    ).toMatchInlineSnapshot(`
"2 | const duplicateConstDecl = 456;
          ^
error: "duplicateConstDecl" has already been declared
    at [dir]/inspect-error-fixture-bad.js:2:7

1 | const duplicateConstDecl = 123;
          ^
note: "duplicateConstDecl" was originally declared here
   at [dir]/inspect-error-fixture-bad.js:1:7"
`);
  }
});

const normalizeError = str =>
  // remove debug-only stack trace frames of bun's own builtins, which have a
  // position but no file, like "at require (51:24)"
  str
    .split("\n")
    .filter(line => !/^\s*at \S+ \(:?\d+:\d+\)$/.test(line))
    .join("\n");

test("Error inside minified file (no color) ", () => {
  try {
    require("./inspect-error-fixture.min.js");
    expect.unreachable();
  } catch (e) {
    expect(
      normalizeError(
        Bun.inspect(e, { colors: false })
          .replaceAll("\\", "/")
          .replaceAll(import.meta.dir.replaceAll("\\", "/"), "[dir]")
          .trim(),
      ),
    ).toMatchInlineSnapshot(`
      "21 | exports.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Z;
      22 | exports.cache=function(a){return function(){var b=U.current;if(!b)return a.apply(null,arguments);var c=b.getCacheForType(V);b=c.get(a);void 0===b&&(b=W(),c.set(a,b));c=0;for(var f=arguments.length;c<f;c++){var d=arguments[c];if("function"===typeof d||"object"===typeof d&&null!==d){var e=b.o;null===e&&(b.o=e=new WeakMap);b=e.get(d);void 0===b&&(b=W(),e.set(d,b))}else e=b.p,null===e&&(b.p=e=new Map),b=e.get(d),void 0===b&&(b=W(),e.set(d,b))}if(1===b.s)return b.v;if(2===b.s)throw b.v;try{var g=a.apply(null,
      23 | arguments);c=b;c.s=1;return c.v=g}catch(h){throw g=b,g.s=2,g.v=h,h;}}};
      24 | exports.cloneElement=function(a,b,c){if(null===a||void 0===a)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+a+".");var f=C({},a.props),d=a.key,e=a.ref,g=a._owner;if(null!=b){void 0!==b.ref&&(e=b.ref,g=K.current);void 0!==b.key&&(d=""+b.key);if(a.type&&a.type.defaultProps)var h=a.type.defaultProps;for(k in b)J.call(b,k)&&!L.hasOwnProperty(k)&&(f[k]=void 0===b[k]&&void 0!==h?h[k]:b[k])}var k=arguments.length-2;if(1===k)f.children=c;else if(1<k){h=Array(k);
      25 | for(var m=0;m<k;m++)h[m]=arguments[m+2];f.children=h}return{$$typeof:l,type:a.type,key:d,ref:e,props:f,_owner:g}};exports.createContext=function(a){a={$$typeof:u,_currentValue:a,_currentValue2:a,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null};a.Provider={$$typeof:t,_context:a};return a.Consumer=a};exports.createElement=M;exports.createFactory=function(a){var b=M.bind(null,a);b.type=a;return b};exports.createRef=function(){return{current:null}};
      26 | exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};expo

      error: error inside long minified file!
            at <anonymous> ([dir]/inspect-error-fixture.min.js:26:2850)
            at <anonymous> ([dir]/inspect-error-fixture.min.js:26:2890)
            at <anonymous> ([dir]/inspect-error.test.js:87:5)"
    `);
  }
});

test("Error inside minified file (color) ", () => {
  try {
    require("./inspect-error-fixture.min.js");
    expect.unreachable();
  } catch (e) {
    expect(
      // TODO: remove this workaround once snapshots work better
      normalizeError(
        Bun.stripANSI(Bun.inspect(e, { colors: true }))
          .replaceAll("\\", "/")
          .replaceAll(import.meta.dir.replaceAll("\\", "/"), "[dir]")
          .trim(),
      ),
    ).toMatchInlineSnapshot(`
      "21 | exports.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Z;
      22 | exports.cache=function(a){return function(){var b=U.current;if(!b)return a.apply(null,arguments);var c=b.getCacheForType(V);b=c.get(a);void 0===b&&(b=W(),c.set(a,b));c=0;for(var f=arguments.length;c<f;c++){var d=arguments[c];if("function"===typeof d||"object"===typeof d&&null!==d){var e=b.o;null===e&&(b.o=e=new WeakMap);b=e.get(d);void 0===b&&(b=W(),e.set(d,b))}else e=b.p,null===e&&(b.p=e=new Map),b=e.get(d),void 0===b&&(b=W(),e.set(d,b))}if(1===b.s)return b.v;if(2===b.s)throw b.v;try{var g=a.apply(null,
      23 | arguments);c=b;c.s=1;return c.v=g}catch(h){throw g=b,g.s=2,g.v=h,h;}}};
      24 | exports.cloneElement=function(a,b,c){if(null===a||void 0===a)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+a+".");var f=C({},a.props),d=a.key,e=a.ref,g=a._owner;if(null!=b){void 0!==b.ref&&(e=b.ref,g=K.current);void 0!==b.key&&(d=""+b.key);if(a.type&&a.type.defaultProps)var h=a.type.defaultProps;for(k in b)J.call(b,k)&&!L.hasOwnProperty(k)&&(f[k]=void 0===b[k]&&void 0!==h?h[k]:b[k])}var k=arguments.length-2;if(1===k)f.children=c;else if(1<k){h=Array(k);
      25 | for(var m=0;m<k;m++)h[m]=arguments[m+2];f.children=h}return{$$typeof:l,type:a.type,key:d,ref:e,props:f,_owner:g}};exports.createContext=function(a){a={$$typeof:u,_currentValue:a,_currentValue2:a,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null};a.Provider={$$typeof:t,_context:a};return a.Consumer=a};exports.createElement=M;exports.createFactory=function(a){var b=M.bind(null,a);b.type=a;return b};exports.createRef=function(){return{current:null}};
      26 | exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};exports.forwardRef=function(a){return{$$typeof:v,render:a}};expo | ... truncated 

      error: error inside long minified file!
            at <anonymous> ([dir]/inspect-error-fixture.min.js:26:2850)
            at <anonymous> ([dir]/inspect-error-fixture.min.js:26:2890)
            at <anonymous> ([dir]/inspect-error.test.js:115:5)"
    `);
  }
});

test("Inserted originalLine and originalColumn do not appear in node:util.inspect", () => {
  const err = new Error("my message");
  expect(
    require("util")
      .inspect(err)
      .replaceAll("\\", "/")
      .replaceAll(import.meta.path.replaceAll("\\", "/"), "[file]"),
  ).toMatchInlineSnapshot(`
"Error: my message
    at <anonymous> ([file]:143:19)"
`);
});

describe("observable properties", () => {
  for (let property of ["sourceURL", "line", "column"]) {
    test(`${property} is observable`, () => {
      const mock = jest.fn();
      const err = new Error("my message");
      Object.defineProperty(err, property, {
        get: mock,
        enumerable: true,
        configurable: true,
      });
      expect(mock).not.toHaveBeenCalled();
      Bun.inspect(err);
      expect(mock).not.toHaveBeenCalled();
    });
  }
});

describe("error.code is a String object that has no primitive value", () => {
  const codes = {
    "toString throws": `Object.assign(new String("E_X"), { toString() { throw new Error("toString threw"); } })`,
    "no prototype": `Object.setPrototypeOf(new String("E_X"), null)`,
    "Symbol.toPrimitive returns an object": `Object.assign(new String("E_X"), { [Symbol.toPrimitive]() { return {}; } })`,
  };

  async function run(source) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", source],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode, signalCode: proc.signalCode };
  }

  describe.each(Object.entries(codes))("%s", (_, code) => {
    // The own-property printer converts a String object with `toString`, so
    // both calls can throw that error to the caller.
    test.concurrent("Bun.inspect and console.error return to the caller", async () => {
      const { stdout, stderr, exitCode, signalCode } = await run(`
        const e = new Error("boom");
        e.code = ${code};
        try { Bun.inspect(e); } catch {}
        try { console.error(e); } catch {}
        console.log("survived");
      `);
      expect(stderr).toContain("error: boom");
      expect({ stdout, exitCode, signalCode }).toEqual({ stdout: "survived\n", exitCode: 0, signalCode: null });
    });

    test.concurrent.each([
      ["an uncaught throw", "throw e;"],
      ["an unhandled rejection", "Promise.reject(e);"],
    ])("%s prints the error", async (_, raise) => {
      const { stdout, stderr, exitCode, signalCode } = await run(`
        const e = new Error("boom");
        e.code = ${code};
        ${raise}
      `);
      expect(stderr).toContain("error: boom");
      expect({ stdout, exitCode, signalCode }).toEqual({ stdout: "", exitCode: 1, signalCode: null });
    });
  });

  test("a String object that has a primitive value is printed", () => {
    const e = new Error("boom");
    e.code = new String("E_X");
    expect(Bun.inspect(e)).toContain(`code: "E_X"`);
  });
});

test("error.stack throwing an error doesn't lead to a crash", () => {
  const err = new Error("my message");
  Object.defineProperty(err, "stack", {
    get: () => {
      throw new Error("my message");
    },
    enumerable: true,
    configurable: true,
  });
  expect(() => {
    throw err;
  }).toThrow();
});

// Once script has read error.stack, the frames are read back from that text.
test("a folder named in parentheses, in the stack of an error whose stack was read", async () => {
  using dir = tempDir("inspect-error-parentheses", {
    "(group)/throws.js": `throw new Error("at the top level");`,
    "(group)/fails.js": `export function fails() { throw new Error("in a function"); }`,
    "index.js": `
      for (const run of [() => import("./(group)/throws.js"), async () => (await import("./(group)/fails.js")).fails()]) {
        try {
          await run();
        } catch (error) {
          void error.stack;
          console.log(Bun.inspect(error).split("\\n").find(line => /^\\s+at /.test(line)).trim());
        }
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.replaceAll("\\", "/").replaceAll(String(dir).replaceAll("\\", "/"), "[dir]").split("\n")).toEqual([
    "at [dir]/(group)/throws.js:1:11",
    "at fails ([dir]/(group)/fails.js:1:37)",
    "",
  ]);
  expect(exitCode).toBe(0);
});

test("an uncaught error whose message getter throws exits with code 1", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `class E extends Error { get message() { throw new RangeError("from the getter"); } }
      setTimeout(() => { setImmediate(() => console.log("immediate")); throw new E(); }, 0);
      console.log("after");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("throw new E()");
  expect(stdout).toBe("after\nimmediate\n");
  expect(exitCode).toBe(1);
});

describe("source map remapping of the printed stack", () => {
  // The "at ..." lines that mention one of `files`, with the temp dir removed
  // from the paths.
  function frames(text, dir, files) {
    const prefix = dir.replaceAll("\\", "/") + "/";
    return text
      .replaceAll("\\", "/")
      .split("\n")
      .map(line => line.trim())
      .filter(line => line.startsWith("at ") && files.some(file => line.includes(file)))
      .map(line => line.replaceAll(prefix, ""));
  }

  async function run(files) {
    using dir = tempDir("inspect-error-sourcemap", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The JSON is the last line of stdout.
    return { dir: String(dir), out: JSON.parse(stdout.trimEnd().split("\n").at(-1)), stdout, stderr, exitCode };
  }

  // A prebuilt file whose map names a source that is neither on disk nor in
  // `sourcesContent` (the shape of a deployed `bun build --target=bun
  // --sourcemap` artifact with the sources stripped). The original source can't
  // be shown, but the frames still have to be remapped, exactly like
  // error.stack is.
  test.concurrent("external map whose original source is unavailable", async () => {
    const main = [
      "// @bun",
      'function thrower() { throw new Error("HOSTILE"); }',
      "const out = {};",
      "try { thrower(); } catch (e) { out.inspect = Bun.inspect(e); }",
      "try { thrower(); } catch (e) { out.stack = e.stack; }",
      "console.log(JSON.stringify(out));",
      "thrower();",
    ];
    // One segment at column 0 of each generated line below, so every position on
    // a line maps to the same original position: line 1 -> orig.ts:11:5, line 3
    // -> 21:5, line 4 -> 31:5, line 6 -> 41:5. (Column 5 rather than 1 because
    // error.stack prints no column at all for column 1.)
    const map = {
      version: 3,
      sources: ["orig.ts"],
      sourcesContent: [null],
      names: [],
      mappings: ";AAUI;;AAUA;AAUA;;AAUA",
    };
    const { dir, out, stderr, exitCode } = await run({
      "main.js": main.join("\n") + "\n//# sourceMappingURL=main.js.map\n",
      "main.js.map": JSON.stringify(map),
    });

    const files = ["orig.ts", "main.js"];
    expect({
      stack: frames(out.stack, dir, files),
      inspect: frames(out.inspect, dir, files),
      uncaught: frames(stderr, dir, files),
    }).toEqual({
      stack: ["at thrower (orig.ts:11:5)", "at orig.ts:31:5"],
      inspect: ["at thrower (orig.ts:11:5)", "at orig.ts:21:5"],
      uncaught: ["at thrower (orig.ts:11:5)", "at orig.ts:41:5"],
    });
    expect(exitCode).toBe(1);
  });

  // A segment with one field marks generated code that comes from no source,
  // such as the glue a bundler adds. A frame in it is not remapped: it keeps
  // the position it has when the file has no map at all.
  test.concurrent("external map with a segment that has no source", async () => {
    const main = [
      "// @bun",
      'function app() { throw new Error("APP"); } function glue() { throw new Error("GLUE"); }',
      "const out = {};",
      "try { app(); } catch (e) { out.appInspect = Bun.inspect(e); }",
      "try { app(); } catch (e) { out.appStack = e.stack; }",
      "try { glue(); } catch (e) { out.glueInspect = Bun.inspect(e); }",
      "try { glue(); } catch (e) { out.glueStack = e.stack; }",
      "console.log(JSON.stringify(out));",
      "glue();",
    ];
    expect(main[1].indexOf("function glue")).toBe(43);
    // Line 1 maps to orig.ts:11:5 up to column 43, where the one-field segment
    // "2C" starts. Lines 3, 4, 5, 6 and 8 map to orig.ts:21:5, 31:5, 41:5, 51:5
    // and 61:5.
    const mappings = ";AAUI,2C;;AAUA;AAUA;AAUA;AAUA;;AAUA";
    const source = main.join("\n") + "\n";
    const withMap = moreLines => ({
      "main.js": source + "//# sourceMappingURL=main.js.map\n",
      "main.js.map": JSON.stringify({
        version: 3,
        sources: ["orig.ts"],
        sourcesContent: [null],
        names: [],
        mappings: mappings + moreLines,
      }),
    });
    const files = ["orig.ts", "main.js"];
    const read = ({ dir, out, stderr, exitCode }) => ({
      appInspect: frames(out.appInspect, dir, files),
      appStack: frames(out.appStack, dir, files),
      glueInspect: frames(out.glueInspect, dir, files),
      glueStack: frames(out.glueStack, dir, files),
      uncaught: frames(stderr, dir, files),
      exitCode,
    });

    // A `mappings` string of 128 bytes or more is read by the SIMD decoder, a
    // shorter one by the scalar decoder.
    const [unmapped, scalar, simd] = (
      await Promise.all([run({ "main.js": source }), run(withMap("")), run(withMap(Buffer.alloc(128, ";").toString()))])
    ).map(read);

    const inMain = expect.stringMatching(/^at glue \(main\.js:2:\d+\)$/);
    expect([unmapped.glueInspect[0], unmapped.glueStack[0], unmapped.uncaught[0]]).toEqual([inMain, inMain, inMain]);
    const expected = {
      appInspect: ["at app (orig.ts:11:5)", "at orig.ts:21:5"],
      appStack: ["at app (orig.ts:11:5)", "at orig.ts:31:5"],
      glueInspect: [unmapped.glueInspect[0], "at orig.ts:41:5"],
      glueStack: [unmapped.glueStack[0], "at orig.ts:51:5"],
      uncaught: [unmapped.uncaught[0], "at orig.ts:61:5"],
      exitCode: 1,
    };
    expect({ scalar, simd }).toEqual({ scalar: expected, simd: expected });
  });

  // The same for a segment that ends the `mappings` string. Node.js through
  // v26.13.0 gives such a segment the source of the segment before it:
  // https://github.com/nodejs/node/pull/66264
  test.concurrent("external map that ends with a segment that has no source", async () => {
    const program = last =>
      [
        "// @bun",
        "const out = {};",
        "try { glue(); } catch (e) { out.glueInspect = Bun.inspect(e); }",
        "try { glue(); } catch (e) { out.glueStack = e.stack; }",
        "console.log(JSON.stringify(out));",
        ...last,
      ].join("\n") + "\n";
    const glue = 'function glue() { throw new Error("GLUE"); } glue();';
    const onTheLine = program([`function app() { return 1; } ${glue}`]);
    const onALaterLine = program(["function app() { return 1; }", glue]);
    expect(onTheLine.split("\n")[5].indexOf(glue)).toBe(29);

    // Lines 3 and 4 map to orig.ts:11:5 and 21:5, and the line of `app` to
    // orig.ts:31:5. The one-field segment starts where `glue` does: "6B" is
    // column 29 of the line of `app`, "A" is column 0 of the line after it.
    const withMap = (source, map) => ({
      "main.js": source + "//# sourceMappingURL=main.js.map\n",
      "main.js.map": JSON.stringify({ version: 3, names: [], ...map }),
    });
    const files = ["orig.ts", "main.js"];
    const read = ({ dir, out, stderr, exitCode }) => ({
      glueInspect: frames(out.glueInspect, dir, files),
      glueStack: frames(out.glueStack, dir, files),
      uncaught: frames(stderr, dir, files),
      exitCode,
    });
    const [unmappedOnTheLine, unmappedOnALaterLine, afterAMappedSegment, aloneOnTheLastLine, withoutSources] = (
      await Promise.all([
        run({ "main.js": onTheLine }),
        run({ "main.js": onALaterLine }),
        run(withMap(onTheLine, { sources: ["orig.ts"], sourcesContent: [null], mappings: ";;AAUI;AAUA;;AAUA,6B" })),
        run(withMap(onALaterLine, { sources: ["orig.ts"], sourcesContent: [null], mappings: ";;AAUI;AAUA;;AAUA;A" })),
        run(withMap(onTheLine, { sources: [], sourcesContent: [], mappings: ";;;;;6B" })),
      ])
    ).map(read);

    const inMain = [
      expect.stringMatching(/^at glue \(main\.js:\d+:\d+\)$/),
      expect.stringMatching(/^at main\.js:\d+:\d+$/),
    ];
    expect({
      glueInspect: unmappedOnTheLine.glueInspect,
      glueStack: unmappedOnTheLine.glueStack,
      uncaught: unmappedOnTheLine.uncaught,
    }).toEqual({ glueInspect: inMain, glueStack: inMain, uncaught: inMain });
    const mapped = unmapped => ({
      glueInspect: [unmapped.glueInspect[0], "at orig.ts:11:5"],
      glueStack: [unmapped.glueStack[0], "at orig.ts:21:5"],
      uncaught: unmapped.uncaught,
      exitCode: 1,
    });
    expect({ afterAMappedSegment, aloneOnTheLastLine, withoutSources }).toEqual({
      afterAMappedSegment: mapped(unmappedOnTheLine),
      aloneOnTheLastLine: mapped(unmappedOnALaterLine),
      withoutSources: unmappedOnTheLine,
    });
  });

  // Modules bun transpiled itself. `present.ts` stays on disk; `deleted.ts` is
  // removed after it was loaded, so the code frame can no longer be read back.
  // Reading error.stack first makes the printer start from the already
  // remapped frames of that string instead of the raw JSC frames; those must
  // not be remapped a second time (https://github.com/oven-sh/bun/issues/15859).
  test.concurrent("transpiled modules: source deleted, and frames already remapped by error.stack", async () => {
    const module = message =>
      [
        "type Padding1 = { a: number };",
        "type Padding2 = { b: string };",
        "type Padding3 = { c: boolean };",
        "export function thrower(): never {",
        `  throw new Error(${JSON.stringify(message)});`,
        "}",
        "export function caller(onError: (e: Error) => string): string {",
        "  try {",
        "    thrower();",
        "  } catch (e) {",
        "    return onError(e as Error);",
        "  }",
        "  return 'unreachable';",
        "}",
        "",
      ].join("\n");
    const { dir, out, stderr, exitCode } = await run({
      "present.ts": module("present"),
      "deleted.ts": module("deleted"),
      "main.js": [
        'import { unlinkSync } from "node:fs";',
        'import { join } from "node:path";',
        'import * as present from "./present.ts";',
        'import * as deleted from "./deleted.ts";',
        'unlinkSync(join(import.meta.dir, "deleted.ts"));',
        "const out = {",
        "  presentStack: present.caller(e => e.stack),",
        "  presentInspect: present.caller(e => Bun.inspect(e)),",
        "  presentStackThenInspect: present.caller(e => (e.stack, Bun.inspect(e))),",
        "  deletedStack: deleted.caller(e => e.stack),",
        "  deletedInspect: deleted.caller(e => Bun.inspect(e)),",
        "  deletedStackThenInspect: deleted.caller(e => (e.stack, Bun.inspect(e))),",
        "};",
        "console.log(JSON.stringify(out));",
        "present.caller(e => { e.stack; throw e; });",
        "",
      ].join("\n"),
    });

    const files = ["present.ts", "deleted.ts"];
    const positions = text => frames(text, dir, files);
    // The throw is on line 5 and the call to thrower() on line 9 of the
    // original module; after type stripping they are on lines 2 and 6.
    const expected = file => [
      expect.stringMatching(new RegExp(`^at thrower \\(${file}:5:\\d+\\)$`)),
      expect.stringMatching(new RegExp(`^at caller \\(${file}:9:\\d+\\)$`)),
    ];
    expect(positions(out.presentStack)).toEqual(expected("present.ts"));
    expect(positions(out.deletedStack)).toEqual(expected("deleted.ts"));

    expect({
      presentInspect: positions(out.presentInspect),
      presentStackThenInspect: positions(out.presentStackThenInspect),
      deletedInspect: positions(out.deletedInspect),
      deletedStackThenInspect: positions(out.deletedStackThenInspect),
      uncaughtAfterStack: positions(stderr),
    }).toEqual({
      presentInspect: positions(out.presentStack),
      presentStackThenInspect: positions(out.presentStack),
      deletedInspect: positions(out.deletedStack),
      deletedStackThenInspect: positions(out.deletedStack),
      uncaughtAfterStack: positions(out.presentStack),
    });
    expect(exitCode).toBe(1);
  });

  // A file loaded through a blob: URL keeps the relative path it was opened
  // with as its source URL. Loading it again replaces its source map, and the
  // printer runs the `cause` getter between remapping the frames and printing
  // them.
  test.concurrent("a `cause` getter that loads the throwing file again", async () => {
    const map = {
      version: 3,
      sources: ["orig.ts"],
      sourcesContent: [
        'function thrower() { throw new Error("RELOADED"); }\nexport function caller() { thrower(); }\n',
      ],
      names: [],
      // Line 2 -> orig.ts:1:5, line 3 -> orig.ts:2:5.
      mappings: ";;AAAI;AACA",
    };
    const { dir, out, stdout, stderr, exitCode } = await run({
      "rel.js": [
        "// @bun @bun-cjs",
        "(function(exports, require, module, __filename, __dirname) {",
        'function thrower() { throw new Error("RELOADED"); }',
        "module.exports = function caller() { thrower(); };",
        "})",
        "//# sourceMappingURL=data:application/json;base64," + Buffer.from(JSON.stringify(map)).toString("base64"),
      ].join("\n"),
      "main.js": [
        'const load = () => require(URL.createObjectURL(Bun.file("rel.js")));',
        "let reloads = 0;",
        "function thrown() {",
        "  let error;",
        "  try { load()(); } catch (e) { error = e; }",
        '  Object.defineProperty(error, "cause", { get() { reloads++; load(); } });',
        "  return error;",
        "}",
        "const out = { inspect: Bun.inspect(thrown()), stack: thrown().stack };",
        'process.on("exit", () => console.log(JSON.stringify({ ...out, reloads })));',
        "console.log(thrown());",
        "console.error(thrown());",
        "throw thrown();",
      ].join("\n"),
    });

    const files = ["orig.ts", "rel.js"];
    const expected = ["at thrower (orig.ts:1:5)", "at caller (orig.ts:2:5)"];
    expect({
      reloads: out.reloads,
      inspect: frames(out.inspect, dir, files),
      consoleLog: frames(stdout, dir, files),
      consoleErrorThenUncaught: frames(stderr, dir, files),
      stack: frames(out.stack, dir, files),
    }).toEqual({
      // Bun.inspect, console.log, console.error and the uncaught error. Reading `stack` does not read `cause`.
      reloads: 4,
      inspect: expected,
      consoleLog: expected,
      consoleErrorThenUncaught: [...expected, ...expected],
      stack: expected,
    });
    expect(exitCode).toBe(1);
  });
});

// The printer replaces an AggregateError with the members of its `errors`
// property. When there is nothing to walk it has to print the AggregateError
// itself. A deleted `errors` used to crash the process (the empty value was
// passed to the iteration, which read it as a cell at address 0), an accessor
// was passed to it as well, the other shapes printed nothing, and a
// non-iterable `errors` made console.error throw.
describe.concurrent("AggregateError whose errors cannot be walked", () => {
  async function run(cmd, files) {
    using dir = tempDir("inspect-aggregate-error", files ?? {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...cmd],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  const header = "AggregateError: outer message";
  const make = 'const e = new AggregateError([new Error("inner")], "outer message");';
  const shapes = {
    "errors was deleted": "delete e.errors;",
    "errors is an empty array": "e.errors = [];",
    "errors is not iterable": "e.errors = {};",
    "errors is null": "e.errors = null;",
    "errors is a primitive": "e.errors = 1;",
    "the errors getter throws": 'Object.defineProperty(e, "errors", { get() { throw new Error("getter"); } });',
  };

  for (const [name, shape] of Object.entries(shapes)) {
    test(`console.error: ${name}`, async () => {
      const { stdout, stderr, exitCode } = await run([
        "-e",
        `${make} ${shape} console.error(e); console.log("after");`,
      ]);
      expect(stderr).toContain(header);
      expect(stdout).toBe("after\n");
      expect(exitCode).toBe(0);
    });

    test(`uncaught: ${name}`, async () => {
      const { stderr, exitCode } = await run(["-e", `${make} ${shape} throw e;`]);
      expect(stderr).toContain(header);
      expect(exitCode).toBe(1);
    });
  }

  test("Bun.inspect: errors was deleted", async () => {
    const { stdout, stderr, exitCode } = await run([
      "-e",
      `${make} delete e.errors; console.log(JSON.stringify(Bun.inspect(e)));`,
    ]);
    expect(JSON.parse(stdout)).toContain(header);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("errors is an accessor: the members it returns are printed", async () => {
    const { stdout, stderr, exitCode } = await run([
      "-e",
      `${make}
       Object.defineProperty(e, "errors", { get() { return [new Error("from the getter")]; } });
       console.error(e);
       console.log("after");`,
    ]);
    expect(stderr).toContain("error: from the getter");
    expect(stderr).not.toContain(header);
    expect(stdout).toBe("after\n");
    expect(exitCode).toBe(0);
  });

  test("members are still printed in place of the AggregateError", async () => {
    const { stderr, exitCode } = await run([
      "-e",
      'throw new AggregateError([new Error("first member"), new TypeError("second member")], "outer message");',
    ]);
    expect(stderr).toContain("error: first member");
    expect(stderr).toContain("TypeError: second member");
    expect(stderr).not.toContain(header);
    expect(exitCode).toBe(1);
  });

  // Without any user code: a module with two or more build errors rejects its
  // first load with an AggregateError of BuildMessages. JSC settles every later
  // load of it from the module registry with a copy made by
  // JSModuleLoader::duplicateError, which keeps the error type and message but
  // not the `errors` property.
  const broken = {
    "broken.ts": "export function f() {\n  const v = {b: {},),r,};\n}\n",
  };

  test("the error a second load of a module that failed to build rejects with", async () => {
    const { stdout, stderr, exitCode } = await run(["main.ts"], {
      ...broken,
      "main.ts": `
        const seen = [];
        for (let i = 0; i < 2; i++) {
          try {
            await import("./broken.ts");
          } catch (e) {
            seen.push(e.constructor.name);
            if (i === 1) console.error(e);
          }
        }
        console.log(JSON.stringify(seen));
      `,
    });
    expect(stdout).toBe('["AggregateError","AggregateError"]\n');
    expect(stderr).toContain("broken.ts");
    expect(exitCode).toBe(0);
  });

  // https://github.com/oven-sh/bun/issues/36963
  test("bun test: two files import a module that failed to build", async () => {
    const importer = 'import { f } from "./broken.ts";\nf();\n';
    const { stderr, exitCode } = await run(["test", "./a.test.ts", "./b.test.ts"], {
      ...broken,
      "a.test.ts": importer,
      "b.test.ts": importer,
    });
    expect(stderr).toContain("a.test.ts:");
    expect(stderr).toContain("b.test.ts:");
    expect(stderr).toContain("across 2 files");
    expect(exitCode).toBe(1);
  });
});

describe("an error with a circular reference to itself", () => {
  // Drops the source preview, stack frames, blank lines and the version line.
  function rendered(text) {
    return text
      .split("\n")
      .filter(line => !/^\s*\d+ \| /.test(line) && !/^\s*\^\s*$/.test(line) && !/^\s+at /.test(line))
      .filter(line => line.trim() !== "" && !line.startsWith("Bun v"));
  }

  test("prints [Circular] under the key that closes the cycle", () => {
    const self = new Error("x");
    self.self = self;
    expect(rendered(Bun.inspect(self))).toEqual(["error: x", " self: [Circular],"]);

    const a = new Error("a");
    a.cause = new Error("b", { cause: a });
    expect(rendered(Bun.inspect(a))).toEqual(["error: a", "error: b", " cause: [Circular],"]);

    const outer = new Error("a");
    const inner = new Error("b");
    outer.x = [inner];
    inner.y = inner;
    expect(rendered(Bun.inspect(outer))).toEqual(["error: a", " x: [", "error: b", " y: [Circular],", "],"]);
  });

  test("is printed once when thrown", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", 'const e = new Error("cyc"); e.cause = e; e.errors = [e]; throw e;'],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ lines: rendered(stderr), exitCode }).toEqual({
      lines: ["error: cyc", "  cause: [Circular],", " errors: [", "  [Circular]", "],"],
      exitCode: 1,
    });
  });

  test("an error that appears twice without a cycle is printed in full each time", () => {
    const e = new Error("twice");
    e.meta = {};
    const lines = rendered(Bun.inspect([e, { a: e, b: { c: e } }]));
    expect(lines.filter(line => line.trim() === "error: twice").length).toBe(3);
    expect(lines.filter(line => line.includes("[Circular]"))).toEqual([]);
  });
});

// `Malloc=1` lets ASAN catch a read past the end of the source.
test.concurrent("prints the source preview for an error positioned at the end of the source text", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `(0, eval)("xyz");`],
    env: { ...bunEnv, NO_COLOR: "1", Malloc: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, excerpt: stderr.split("\n").slice(0, 3) }).toEqual({
    stdout: "",
    excerpt: ["1 | xyz", "       ^", "ReferenceError: xyz is not defined"],
  });
  expect(exitCode).toBe(1);
});

test.concurrent.each([
  {
    frames: "only built-in modules",
    source: `require("dns").resolve4("a..b", err => console.log(err));`,
    first: "error: queryA EBADNAME a..b",
  },
  {
    frames: "an internal module above the script",
    source: `require("dns").setServers(["x"]);`,
    first: `1 | require("dns").setServers(["x"]);`,
  },
])("the source preview leaves out built-in code if the stack has $frames", async ({ source, first }) => {
  using dir = tempDir("inspect-error-built-in", { "index.js": source });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect((stdout + stderr).split(/\r?\n/)[0]).toBe(first);
});

test.concurrent("reports the right position for a multi-line `new` expression in a 16-bit source", async () => {
  const source = `/* 中 */
function code() {
  throw new (class Boom extends Error {
    constructor(message) {
      super(message);
    }
  })("boom");
}
code();`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `(0, eval)(${JSON.stringify(source)});`],
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(stderr).toMatch(/error: boom\n +at code \(.*:3:9\)\n/);
  expect(exitCode).toBe(1);
});

test("a long source line that is cut inside a character is printed as valid UTF-8", async () => {
  const text = Buffer.alloc(1600, "é").toString();
  // The two lines are one byte apart, so one of them has a character across the cut.
  using dir = tempDir("inspect-error-long-line", { "index.js": `//${text}\n// ${text}\nthrow new Error("boom");` });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.bytes(), proc.exited]);
  expect(new TextDecoder("utf-8", { fatal: true }).decode(stderr)).toContain("error: boom");
  expect(exitCode).toBe(1);
});

test.concurrent.each(["relative", "rooted"])("a %s source with backslashes in an external map", async kind => {
  using dir = tempDir("inspect-error-source-backslashes", {
    "src/o.ts": '// original\nthrow new Error("from the source");\n',
    "out/o.js": '// @bun\nthrow new Error("x");\n//# sourceMappingURL=o.js.map\n',
  });
  const original = `${dir}/src/o.ts`.replaceAll("\\", "/");
  const source = (kind === "relative" ? "../src/o.ts" : original.replace(/^[a-z]:/i, "")).replaceAll("/", "\\");
  const map = { version: 3, sources: [source], sourcesContent: [null], names: [], mappings: ";AACA,MAAM" };
  await Bun.write(`${dir}/out/o.js.map`, JSON.stringify(map));

  await using proc = Bun.spawn({ cmd: [bunExe(), "out/o.js"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(stderr).toContain('2 | throw new Error("from the source");');
  expect(stderr.replaceAll("\\", "/")).toContain(`at ${original}:2:7`);
  expect(exitCode).toBe(1);
});
