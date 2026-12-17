import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isMacOS, tempDir } from "harness";

function systemKnowsLettersOfUnicode17() {
  try {
    new Function("var \u088f, _\u30fb;");
    return true;
  } catch {
    return false;
  }
}

const programs: Record<
  string,
  { code: string; output: string; file?: string; type?: string; runs?: string[]; skip?: boolean }
> = {
  "a function in a block of sloppy code": {
    code: `
      console.log(typeof inBlock, typeof inIf, typeof inSwitch);
      { function inBlock() {} }
      if (true) function inIf() {}
      switch (2) { case 1: function inSwitch() {} case 2: console.log(typeof inSwitch); }
      console.log(typeof inBlock, typeof inIf);
      (function () {
        { function nested() { return 1; } nested = 2; }
        console.log(typeof nested);
      })();`,
    output: "undefined undefined undefined\nfunction\nfunction function\nfunction",
  },
  ...Object.fromEntries(
    [
      `var module = module || {}; module.require = own`,
      `var module = module || {}; module["require"] = own`,
      `var module = module || {}; Object.assign(module, { require: own })`,
      `var module = typeof module === "object" ? module : {}; module.require = own`,
      `var module = typeof module !== "undefined" ? module : {}; module.require = own`,
      `if (typeof module === "undefined") var module = {}; module.require = own`,
    ].map(declaration => [
      `module.require() after ${declaration}`,
      {
        code: `const own = path => "own " + path; ${declaration}; console.log(module.require("./missing"));`,
        output: "own ./missing",
        runs: ["run", "--no-bundle", "--no-bundle --minify"],
      },
    ]),
  ),
  "a function in a block below a catch parameter of its name": {
    code: `
      function test() {
        try { throw 1; } catch (f) { { function f() { return 2; } } console.log(f); }
        console.log(f());
      }
      test();`,
    output: "1\n2",
  },
  "the text of a function in a block that is not hoisted": {
    code: `
      function test(f) { { function f() {} console.log(String(f)); } console.log(f); }
      test(1);`,
    output: "function f() {}\n1",
    runs: ["run"],
  },
  "the text of a function in a block beside a let": {
    code: `
      function a() { let f = 1; { function f() {} console.log(String(f)); } return f; }
      function b() { { function f() {} console.log(String(f)); } return 2; let f; }
      console.log(a(), b());`,
    output: "function f() {}\nfunction f() {}\n1 2",
    runs: ["run"],
  },
  "a function in a block that is named let, like a parameter": {
    code: `function test(let) { { function let() {} console.log(typeof let); } } test();`,
    output: "function",
    runs: ["run"],
  },
  "a function in a case beside an unreachable declaration": {
    code: `
      var f = "outer";
      function a(x) { done: { switch (x) { case 1: function f() {} } break done; class f {} } return f; }
      function b(x) { done: { switch (x) { case 1: function f() {} } break done; const [f] = x; } return f; }
      console.log(a(1), b(1));`,
    output: "outer outer",
    runs: ["run"],
  },
  "a function in a block beside an unreachable let": {
    code: `
      var f = "outer";
      function a(x) { if (x) { return; let f; { function f() {} } } return f; }
      function b() { done: { { function f() {} } break done; let f; } return f; }
      console.log(a(), b());`,
    output: "outer outer",
    runs: ["run"],
  },
  "a function in a block beside an enum": {
    file: "entry.cts",
    code: `
      enum E { A }
      { function E() {} console.log(String(E)); }
      { function E() { E = 1; } E(); console.log(E); }
      switch (process.pid) { default: function E() {} }
      console.log(typeof E);
      module.exports = E;`,
    output: "function E() {}\n1\nobject",
    runs: ["run"],
  },
  "module.require beside another require": {
    code: `
      const log = [];
      const isPath = it => log.push(it?.posix?.sep === "/");
      (function () { { function require() {} } isPath(module.require("node:path")); })();
      (function (require) { isPath(module.require("node:path")); })();
      (function () { var require = () => {}; isPath(module.require("node:" + "path")); })();
      (function () { let require = () => {}; isPath((() => module.require("node:path"))()); })();
      try { throw () => {}; } catch (require) { isPath(module.require("node:path")); }
      console.log(log.join());`,
    output: "true,true,true,true,true",
  },
  "module.require beside another require of the whole file": {
    code: `var require = () => "local"; console.log(module.require("node:path").posix.sep, require("node:path"));`,
    output: "/ local",
  },
  "a require() in dead code that stays": {
    code: `
      if (false) {
        function load(fs = require("fs"), { [require("fs")]: a = require("fs") } = {}) {}
        function* generator(fs = require("fs")) {}
        async function wait(fs = require(load ? "fs" : "path")) {}
        switch (require("fs")) { case require("path"): var b; }
      }
      console.log(typeof load, b);`,
    output: "undefined undefined",
  },
  "a require() in a with statement in dead code": {
    code: `if (false) with (require("fs")) { var a; } console.log(a);`,
    output: "undefined",
    runs: ["run"],
  },
  "module.require in a with statement": {
    code: `with ({ require: () => ({}) }) console.log(module.require("node:path").posix?.sep);`,
    output: "/",
    runs: ["run"],
  },
  "module.require of the file's own module": {
    code: `var module = { require: it => "own " + it }; console.log(module.require("node:path"));`,
    output: "own node:path",
  },
  "module.require as the only sign of CommonJS": {
    file: "entry.js",
    code: `function f() { return module.require("node:path"); } console.log(f().posix.sep);`,
    output: "/",
  },
  "a function in a block of strict code": {
    code: `
      "use strict";
      { function inBlock() {} }
      switch (2) { case 1: function inSwitch() { return 1; } case 2: console.log(typeof inSwitch, inSwitch()); }
      console.log(typeof inBlock, typeof inSwitch);`,
    output: "function 1\nundefined undefined",
  },
  "two functions of one name in a block that control leaves between them": {
    code: `
      function afterBreak() { out: { function f() { return 1; } break out; function f() { return 2; } } return f(); }
      function afterThrow() { try { { function f() { return 1; } throw 0; function f() { return 2; } } } catch {} return f(); }
      function threeOfThem() { out: { function f() { return 1; } break out; function f() { return 2; } function f() { return 3; } } return f(); }
      function inLoop() { for (var i = 0, seen = []; i < 2; i++) { seen.push(typeof f); function f() { return 1; } continue; function f() { return 2; } } return seen + f(); }
      function assigned() { out: { function f() { return 1; } f = 5; break out; function f() { return 2; } } return f(); }
      function besideVar() { var f = 0; out: { function f() { return 1; } break out; function f() { return 2; } } return f(); }
      function labeled() { out: { a: function f() { return 1; } break out; b: function f() { return 2; } } return f(); }
      function besideLet() { let f = 0; { function f() { return 1; } function f() { return 2; } return f(); } }
      out: { function atTopLevel() { return 1; } break out; function atTopLevel() { return 2; } }
      console.log(afterBreak(), afterThrow(), threeOfThem(), inLoop(), assigned(), besideVar(), labeled(), besideLet(), atTopLevel());`,
    output: "2 2 3 function,function2 2 2 2 2 2",
  },
  // From JSTests/stress/sloppy-mode-function-hoisting.js of WebKit.
  "two functions of one name in a block that assigns to the name between them": {
    code: `
      function test() {
        function outer() { return f; }
        const seen = [outer()];
        { seen.push(outer(), f()); f = 100; seen.push(outer()); function f() { return 1; } seen.push(outer()); f = 200; seen.push(outer()); function f() { return 2; } seen.push(outer()); }
        return seen.join();
      }
      console.log(test());`,
    output: ",,2,,100,100,200",
  },
  // A parameter or a `let` of the name keeps the engine from hoisting. Nothing is stored, so one declaration is enough.
  "two functions of one name in a block beside a parameter or a let of that name": {
    code: `
      function besideParameter(f) { out: { function f() { return 1; } break out; function f() { return 2; } } return typeof f; }
      function besideLet() { let f = 0; out: { function f() { return 1; } break out; function f() { return 2; } } return typeof f; }
      console.log(besideParameter(0), besideLet(), (String(besideParameter) + besideLet).match(/function f/g).length);`,
    output: "number number 2",
    runs: ["run"],
  },
  "two functions of one name in a block of a generator, an async function, an arrow and a method": {
    code: `
      function* inGenerator() { out: { function f() { return 1; } break out; function f() { return 2; } } yield f(); }
      async function inAsyncFunction() { out: { function f() { return 1; } break out; function f() { return 2; } } return f(); }
      const inArrow = () => { out: { function f() { return 1; } break out; function f() { return 2; } } return f(); };
      const object = { inMethod() { out: { function f() { return 1; } break out; function f() { return 2; } } return f(); } };
      inAsyncFunction().then(value => console.log(...inGenerator(), value, inArrow(), object.inMethod()));`,
    output: "2 2 2 2",
  },
  // V8 also stores the function of the inner block, so Node.js prints 3. JavaScriptCore and test262
  // (annexB/language/function-code/block-decl-nested-blocks-with-fun-decl.js) do not.
  "two functions of one name in a block around a block with another": {
    code: `
      function test() { out: { function f() { return 1; } { function f() { return 3; } } break out; function f() { return 2; } } return f(); }
      console.log(test());`,
    output: "2",
    runs: ["run"],
  },
  "two functions of one name in a switch that control leaves between them": {
    code: `
      function inTwoCases(x) { switch (x) { case 1: function f() { return 1; } break; case 2: function f() { return 2; } } return f(); }
      function inOneCase() { switch (1) { case 1: function f() { return 1; } break; function f() { return 2; } } return f(); }
      function inBlockOfCase() { switch (1) { case 1: { function f() { return 1; } break; function f() { return 2; } } } return f(); }
      switch (1) { case 1: function atTopLevel() { return 1; } break; case 2: function atTopLevel() { return 2; } }
      console.log(inTwoCases(1), inTwoCases(2), inOneCase(), inBlockOfCase(), atTopLevel());`,
    output: "2 2 2 2 2",
    runs: ["run"],
  },
  "two functions of one name in a block that control leaves beside eval": {
    code: `
      function test() { out: { function f() { return 1; } eval(""); break out; function f() { return 2; } } return f(); }
      console.log(test());`,
    output: "2",
    runs: ["run"],
  },
  // In a generator the parser stores the function itself, so it keeps no declaration there: the text of `generator`
  // has one, and the text of `plain` has two.
  "two functions named arguments in a block": {
    code: `
      function plain() { out: { function arguments() { return 1; } break out; function arguments() { return 2; } } return arguments(); }
      function* generator() { out: { function arguments() { return 1; } break out; function arguments() { return 2; } } yield arguments(); }
      async function asyncFunction() { out: { function arguments() { return 1; } break out; function arguments() { return 2; } } return arguments(); }
      function* underCatch() { try { throw 0; } catch (arguments) { out: { function arguments() { return 1; } break out; function arguments() { return 2; } } } yield typeof arguments; }
      function* underWith() { with ({}) { out: { function arguments() { return 1; } break out; function arguments() { return 2; } } } yield typeof arguments; }
      const declarations = fn => String(fn).match(/function arguments/g).length;
      asyncFunction().then(value => console.log(plain(), ...generator(), value, ...underCatch(), ...underWith(), declarations(plain), declarations(generator)));`,
    output: "2 2 2 function function 2 1",
    runs: ["run"],
  },
  "two functions of one name in a block of a file that uses module.exports": {
    file: "entry.js",
    code: `
      function test() { out: { function f() { return 1; } break out; function f() { return 2; } } return f(); }
      module.exports = test();
      console.log(module.exports);`,
    output: "2",
  },
  // A file with no sign of CommonJS runs as a module, which is strict code: its text holds the last declaration only.
  "two functions of one name in a block of a file that runs as a module": {
    file: "entry.js",
    code: `
      function test() { out: { console.log(f()); function f(a, a) { var x; return delete x; } break out; function f() { return 2; } } }
      test();
      console.log(String(test).replace(/\\s+/g, " "));`,
    output: "2\nfunction test() { out: { console.log(f()); break out; function f() { return 2; } } }",
    runs: ["run"],
  },
  // Node.js rejects this file, because strict code may not declare a function twice in a block: #14273, #40827.
  "two functions of one name in a block of an .mjs file": {
    file: "entry.mjs",
    code: `out: { console.log(f()); function f(a, a) { var x; return delete x; } break out; function f() { return 2; } }`,
    output: "2",
    runs: ["run"],
  },
  "a function in a block of a file with `export =`": {
    file: "entry.cts",
    code: `
      function f() { return 1; }
      function g() { if (!Date) { function f() { return 2; } } return f(); }
      function h() { { function f() { return 3; } } return f(); }
      console.log(g(), h());
      export = f;`,
    output: "1 1",
  },
  "a function in a switch of a file with `export =`": {
    file: "entry.cts",
    code: `
      function f() { return 1; }
      function inCase(x) { switch (x) { case 0: function f() { return 2; } } return f(); }
      function fromCase(x) { switch (x) { case 0: function f() { return 3; } case 1: return f(); } }
      function inValue() { switch (f()) { case 1: return f(); case 2: function f() { return 4; } } }
      function nested(x) {
        label: switch (x) {
          case 1: switch (f()) { case 5: function f() { return 5; } case 1: break label; }
          default: return "wrong";
        }
        return f();
      }
      console.log(inCase(0), inCase(1), fromCase(0), fromCase(1), inValue(), nested(1));
      export = f;`,
    output: "1 1 3 3 4 1",
  },
  "a function beside eval in a switch of a file with `export =`": {
    file: "entry.cts",
    code: `
      function f() { return 1; }
      function g(x) { switch (x) { case 0: function f() { return eval("2"); } } return f(); }
      console.log(g(0), g(1));
      export = f;`,
    output: "1 1",
    runs: ["run", "--format=cjs"],
  },
  "a function in a block of a file with `import x = require()`": {
    file: "entry.cts",
    code: `
      import path = require("path");
      function f() { return path.sep.length; }
      function g() { if (!Date) { function f() { return 2; } } return f(); }
      console.log(g());`,
    output: "1",
  },
  "a function in a block below other statements": {
    code: `
      function early() { return typeof f + " " + typeof g + " " + typeof h; }
      { console.log(early()); label: function f() {} console.log(early()); function g() {} function h() {} console.log(early()); }
      function leaves(x) {
        block: { if (x) break block; function inner() {} }
        return typeof inner;
      }
      console.log(leaves(true), leaves(false));`,
    output:
      "undefined undefined undefined\nfunction undefined undefined\nfunction function function\nundefined function",
  },
  "a function in a block below other statements and a catch parameter of its name": {
    code: `
      function outer() { return typeof f; }
      try { throw 1; } catch (f) { { console.log(outer(), typeof f); function f() {} console.log(outer()); } console.log(typeof f); }`,
    output: "undefined function\nfunction\nnumber",
  },
  "a function in a block below other statements and beside eval": {
    code: `
      function outer() { return typeof f; }
      { console.log(outer(), typeof f); function f() {} eval(""); console.log(outer()); }`,
    output: "undefined function\nfunction",
    runs: ["run", "--format=cjs"],
  },
  "a labelled function above a block with a function of its name beside eval": {
    code: `
      L: function f() { return 1; }
      console.log(f());
      { function f() { return 2; } eval(""); }`,
    output: "1",
    runs: ["run", "--format=cjs", "--no-bundle --minify"],
  },
  "a function in a block beside an unreachable declaration of its name": {
    code: `
      var f = 1, g = 2, h = 3;
      a: { switch (1) { case 1: function f() {} } break a; let f; }
      b: { switch (1) { case 1: function g() {} } break b; class g {} }
      c: { switch (1) { case 1: function h() {} } break c; const { x: [h] } = {}; }
      var i = 4;
      function dead() { if (false) { { eval(""); function i() {} } let i; } return i; }
      var j = 5;
      d: { switch (1) { case 1: function j() {} default: eval(""); } break d; let j; }
      console.log(typeof f, typeof g, typeof h, typeof dead(), typeof j);`,
    output: "number number number number number",
    runs: ["run", "--format=cjs --minify", "--no-bundle --minify-syntax", "--no-bundle --minify"],
  },
  "two functions of one name in a block beside eval": {
    code: `
      const read = () => typeof f;
      { function f() {} console.log(read()); function g() {} function f() { return 1; } eval(""); console.log(f()); }
      function t(h) { { function h() {} function h() { return 2; } eval(""); return h(); } }
      console.log(t());`,
    output: "function\n1\n2",
    runs: ["--format=cjs", "--format=cjs --minify"],
  },
  "two functions of one name in a block beside eval, in a file without exports": {
    file: "entry.js",
    code: `function t(h) { { function h() {} function h() { return 2; } eval(""); return h(); } } console.log(t());`,
    output: "2",
    runs: ["run", "--target=bun", "--format=esm --minify", "--format=iife"],
  },
  "two functions of one name in an unreachable switch with eval": {
    code: `
      if (false) { switch (1) { case 0: function f() {} function g() {} break; case 1: eval(""); function f() {} } }
      console.log(typeof f, typeof g);`,
    output: "undefined undefined",
    runs: ["run", "--format=cjs", "--format=cjs --minify"],
  },
  "a function in a dead switch beside eval": {
    code: `
      function test() {
        if (0) { switch (y) { case 1: function f() {} break; default: eval(""); } }
        return typeof f;
      }
      console.log(test());`,
    output: "undefined",
    runs: ["run", "--format=cjs", "--format=cjs --minify"],
  },
  "a function in a block named like a parameter of the CommonJS wrapper": {
    code: `
      try { throw 1; } catch (module) { { function module() {} } }
      { function exports() {} }
      if (true) { function __filename() {} }
      switch (1) { case 1: function __dirname() {} }
      console.log(typeof module, typeof exports, typeof __filename, typeof __dirname);`,
    output: "object object string string",
    runs: ["run", "--target=bun", "--minify", "--no-bundle --minify"],
  },
  "a function in a block named like a parameter of the CommonJS wrapper, in TypeScript": {
    file: "entry.cts",
    code: `{ function module() {} function require() { return 1; } } console.log(typeof module, require("node:path").sep.length);`,
    output: "object 1",
  },
  "a function in a block named like a parameter of the CommonJS wrapper, in a CommonJS package": {
    file: "entry.js",
    type: "commonjs",
    code: `{ function module() {} function exports() {} } console.log(typeof module, typeof exports);`,
    output: "object object",
  },
  "a switch on a variable named like the one that holds its value": {
    file: "entry.cts",
    code: `
      let __switchValue = 1, switchValue = 2;
      switch (__switchValue) { case 1: function f() { return __switchValue + switchValue; } console.log(f()); }
      switch (switchValue) { case 2: function g() { return switchValue; } switch (g()) { case 2: function h() { return 4; } console.log(h()); } }
      export = 1;`,
    output: "3\n4",
  },
  "a function named arguments in a block below another arguments": {
    file: "entry.cjs",
    code: `
      function* a(arguments) { { function arguments() {} } yield arguments; }
      function* b() { let arguments = 1; { function arguments() {} } yield arguments; }
      async function c() { const arguments = 2; { function arguments() {} } return arguments; }
      function* d() { { let arguments = 3; { function arguments() {} } yield arguments; } yield arguments.length; }
      function* e({ arguments }) { { function arguments() {} } yield arguments; }
      function* f() { for (const arguments of [4]) { { function arguments() {} } yield arguments; } yield arguments.length; }
      c().then(c => console.log(a(0).next().value, b().next().value, c, ...d(1, 2), e({ arguments: 5 }).next().value, ...f(1)));`,
    output: "0 1 2 3 2 5 4 1",
    runs: ["run"],
  },
  "a function named arguments in a block": {
    file: "entry.cjs",
    code: `
      function* a() { yield arguments.length; { function arguments() {} } yield typeof arguments; }
      async function b() { const n = arguments.length; if (n) function arguments() {} return n + typeof arguments; }
      async function* c(x) { yield arguments.length; switch (x) { case 0: function arguments() {} case 1: yield typeof arguments; } yield typeof arguments; }
      const o = { *d() { yield arguments.length; { yield arguments(); function arguments() { return 3; } } yield arguments(); } };
      function e() { const n = arguments.length; { function arguments() {} } return n + typeof arguments; }
      (async () => {
        console.log(...a(1, 2), await b(1, 2), ...(await Array.fromAsync(c(0, 2))), ...(await Array.fromAsync(c(1, 2))), ...o.d(1, 2), e(1, 2));
      })();`,
    output: "2 function 2function 2 function function 2 function object 2 3 3 2function",
    runs: ["run"],
  },
  "a const enum of an earlier case": {
    file: "entry.ts",
    code: `
      const level = Number("7");
      switch (true) { case level === 0: const enum E { A = 7 } break; case level === E.A: console.log("seven"); }
      switch (1) { case 1: enum F { A } break; case 2: require("missing"); }`,
    output: "seven",
  },
  "a function that gets no name": {
    code: `
      var a = (0, function () {}), { b = (0, () => {}) } = {}, c, d = { e: (0, class {}) }, f = true ? (0, () => {}) : 1, g;
      c = (0, () => {});
      g ??= (0, () => {});
      class K { x = (0, () => {}); static y = (0, () => {}); }
      let [h = (0, () => {})] = [];
      let i; [i = (0, () => {})] = [];
      let j; ({ j = (0, () => {}) } = {});
      for (var k = (0, () => {}); false; );
      console.log(JSON.stringify([a, b, c, d.e, f, g, new K().x, K.y, h, i, j, k].map(it => it.name)));`,
    output: JSON.stringify(Array(12).fill("")),
  },
  "a function that has the name of its property": {
    code: `const x = { property: () => {} }.property; console.log(x.name);`,
    output: "property",
    runs: ["run"],
  },
  "a template tag that is the last of a list": {
    code: `
      "use strict";
      const o = { f() { return this === o; } };
      console.log((0, o.f)\`\`, (true ? o.f : 0)\`\`, (null ?? o.f)\`\`, (false || o.f)\`\`, (true && o.f)\`\`, o.f\`\`);`,
    output: "false false false false false true",
  },
  "an indirect call of charCodeAt": {
    code: `try { console.log((0, "abc".charCodeAt)(1)); } catch (e) { console.log(e.name); }`,
    output: "TypeError",
  },
  "a template tag that is the last of a list, in the default of a parameter": {
    code: `
      "use strict";
      const o = { f() { return this === o; } };
      const tag = value => (a = (0, value.f)\`\`, { b = (0, value.f)\`\` } = {}, c = value.f\`\`) => [a, b, c].join();
      class Class {
        static property = (0, o.f)\`\`;
      }
      console.log(tag(o)(), Class.property);`,
    output: "false,false,true false",
  },
  "the length of a constant string": {
    code: `
      "use strict";
      const errors = [() => delete "abc".length, () => ("abc".length = 1), () => ("abc".length += 1), () => "abc".length++].map(f => {
        try { f(); return "none"; } catch (e) { return e.name; }
      });
      console.log("abc".length, errors.join());`,
    output: "3 TypeError,TypeError,TypeError,TypeError",
  },
  "require.main in a variable of an ES module": {
    file: "entry.mjs",
    code: `export function f() { const main = require.main; if (main === module) console.log("main"); } f();`,
    output: "main",
    runs: ["run", "--minify"],
  },
  "a variable that holds a directive": {
    file: "entry.cjs",
    code: `function f(fail) { let a = "use strict"; a || fail(); return typeof this; } console.log(f());`,
    output: "object",
    runs: ["run"],
  },
  "module.require through a variable": {
    file: "entry.js",
    code: `function f(name) { const m = module; return m.require(name).posix.sep || 0; } console.log(f("node:path"));`,
    output: "/",
    runs: ["run", "--minify"],
  },
  "module.require through a variable beside a local require": {
    file: "entry.cjs",
    code: `function f(require) { const m = module; return m.require("node:path").posix.sep || 0; } console.log(f());`,
    output: "/",
    runs: ["run"],
  },
  "a variable that is read before the getter of a spread assigns it": {
    file: "entry.cjs",
    code: `
      console.log([
        a => { var o = { get x() { a++; } }; { var a; const v = a; return { ...o, v }; } },
        b => { var o = { get x() { set(); } }; { const v = b; return { ...o, v }; } function set() { b++; } },
        (c, o, r) => { do { const v = c; r = { ...o, v }; } while (!o && (o = { get x() { c++; } })); return r; },
        function (d) { var o = { all: arguments, get x() { this.all[0]++; } }; const v = d; return { ...o, v }; },
        function (e, o) { for (;;) { if (o) { const v = e; return { ...o, v }; } o = { all: arguments, get x() { this.all[0]++; } }; } },
      ].map(f => f(1).v).join());`,
    output: "1,1,1,1,1",
    runs: ["run"],
  },
  "return undefined in an async generator": {
    code: `
      const log = [];
      const generators = [
        async function* () { return undefined; },
        async function* () { return void 0; },
        async function* () { return; },
      ];
      generators.forEach((g, i) => g().next().then(() => log.push(i)));
      Promise.resolve().then(() => log.push("first")).then(() => log.push("second")).then(() => {}).then(() => console.log(log.join()));`,
    output: "2,first,0,1,second",
  },
  "a loop with a pattern after a return": {
    code: `
      function f(o) { console.log(a, b); return o; for (var [a, b] of o); }
      function g(o) { return [a, b]; for (var { a, b } in o); }
      f(), console.log(...g());`,
    output: "undefined undefined\nundefined undefined",
  },
  "a let after a call and a return": {
    code: `
      function f() { console.log(read()); return 1; let x; function read() { try { return typeof x; } catch (e) { return e.name; } } }
      f();`,
    output: "ReferenceError",
    runs: ["--minify"],
  },
  "this before super()": {
    code: `
      class A { constructor() { this; } }
      class B extends A { constructor() { this; super(); } }
      class C extends A { constructor() { super(); this; } }
      console.log([A, B, C].map(K => { try { new K(); return "none"; } catch (e) { return e.name; } }).join());`,
    output: "none,ReferenceError,none",
  },
  "Symbol.for of an object that throws": {
    code: `
      const key = { toString() { throw new Error("thrown"); } };
      try { Symbol.for(key); console.log("none"); } catch (e) { console.log(e.message); }`,
    output: "thrown",
  },
  "assigning to a using declaration that is null": {
    code: `try { using a = null; a = {}; } catch (e) { console.log(e.name); }`,
    output: "TypeError",
    runs: ["run"],
  },
  "eval and arguments as variables": {
    code: `
      function f() { arguments = 1; arguments++; [arguments] = [arguments + 1]; return arguments; }
      console.log(f());`,
    output: "3",
    runs: ["run", "--format=cjs"],
  },
  "two parameters of one name": {
    code: `function f(a, b, a) { return a; } console.log(f(1, 2, 3));`,
    output: "3",
    runs: ["run", "--format=cjs"],
  },
  "await as a name": {
    file: "entry.cjs",
    code: `var await = 1; function f() { return await; } console.log(await, f(), [await].length, { await }.await); await = 2; console.log(await);`,
    output: "1 1 1 1\n2",
    runs: ["run"],
  },
  "await called as a function": {
    file: "entry.cjs",
    code: `function await(x) { return x + 1; } console.log(await(1), [await(2)].length);`,
    output: "2 1",
    runs: ["run"],
  },
  "top-level await beside a type that calls something await": {
    file: "entry.mts",
    code: `
      declare function run(await: boolean): void;
      declare function await(): void;
      declare const await: any;
      declare class A { m(await: boolean): void; }
      declare namespace N { const await: any; }
      declare global { var await: any; }
      abstract class B { abstract m(await: boolean): void; }
      function f(await: boolean): void;
      function f(value: boolean) {}
      const x = await Promise.resolve(1);
      console.log(x);`,
    output: "1",
    runs: ["run"],
  },
  "await in the field of a class in an async function": {
    file: "entry.cjs",
    code: `var await = 1; async function f() { return class { x = await; }; } f().then(C => console.log(new C().x));`,
    output: "1",
    runs: ["run"],
  },
  "sloppy code behind a return in a block with a function": {
    file: "entry.js",
    code: `function block(a) { if (true) return 1; { function f() {} delete a; } } function catches(a) { if (true) return 2; try { function f() {} } catch (e) { delete a; } } console.log(block(), catches());`,
    output: "1 2",
    runs: ["run"],
  },
  "a function named arguments in a block below a catch parameter or a with statement": {
    file: "entry.cjs",
    code: `
      function* a() { try { throw 1; } catch (arguments) { { function arguments() {} } yield typeof arguments; } }
      async function b() { try { throw 1; } catch (arguments) { { function arguments() {} } return typeof arguments; } }
      async function* c() { try { throw 1; } catch (arguments) { if (1) { function arguments() {} } yield typeof arguments; } }
      function* d(object) { with (object) { { function arguments() {} } } yield typeof object.arguments; }
      (async () => console.log(...a(), await b(), (await c().next()).value, ...d({ arguments: 1 })))();`,
    output: "number number number number",
    runs: ["run"],
  },
  "functions in many nested blocks behind a return": {
    code: `
      function blocks() { return 1; ${Buffer.alloc(200, "{").toString()} function f() {} ${Buffer.alloc(200, "}").toString()} }
      function tries() { return 2; ${Array(200).fill("try {").join(" ")} function f() {} ${Array(200).fill("} catch {}").join(" ")} }
      console.log(blocks(), tries());`,
    output: "1 2",
  },
  "a labeled function beside a variable of its name": {
    file: "entry.js",
    code: `early(); var early; label: function early() { console.log("early", typeof early); } label: function late() {} { var late; } var value = 1; label: function value() {} console.log(typeof late, typeof value);`,
    output: "early function\nfunction number",
  },
  "a labeled function beside a variable of its name, in CommonJS": {
    file: "entry.cjs",
    code: `early(); var early; label: function early() { console.log("early", typeof early); } label: function late() {} { var late; } var value = 1; label: function value() {} console.log(typeof late, typeof value);`,
    output: "early function\nfunction number",
  },
  "a labeled function that is declared again": {
    code: `{ function f() { return 1; } label: function f() { return 2; } console.log(f()); } console.log(f());`,
    output: "2\n2",
  },
  "a labeled function that is declared again behind a variable": {
    code: `console.log(f(), g(), h()); label: function f() { return 1; } var f; function f() { return 2; } label: function g() { return 1; } var g = () => 3; label: function g() { return 2; } label: function h() { return 1; } var h; function h() { return 2; } label: function h() { return 3; } console.log(f(), g(), h());`,
    output: "2 2 3\n2 3 3",
  },
  "the name of a function or class in a constant condition": {
    code: `
      var Conditional = true ? class Conditional {} : class Other {};
      var other = true && function And() {};
      var object = { key: false || class Or {} };
      let assigned;
      assigned = null ?? function Nullish() {};
      var { property = true ? class Default {} : null } = {};
      var comma = (0, class Comma {});
      console.log(Conditional.name, other.name, object.key.name, assigned.name, property.name, comma.name);
      console.log(JSON.stringify((true ? () => {} : null).name));`,
    output: 'Conditional And Or Nullish Default Comma\n""',
    runs: ["run", "--minify-syntax"],
  },
  "a function with several labels": {
    code: `console.log(f()); a: b: c: function f() { return 1; } { d: e: function g() { return 2; } } console.log(g());`,
    output: "1\n2",
  },
  "a backslash before a letter that is not ASCII": {
    code: `console.log(JSON.stringify((x => [x[0], x.raw[0]])\`\\é\\\\é\\\u2028\`));`,
    output: JSON.stringify(["é\\é", "\\é\\\\é\\\u2028"]),
  },
  "a line continuation in a tagged template": {
    code: `console.log(JSON.stringify((x => [x.length, x[0], x.raw[0]])\`$\\\u2028{1}$\\\u2029\\\u2028{2}\\0\\\u20291\`));`,
    output: JSON.stringify([1, "${1}${2}\u00001", "$\\\u2028{1}$\\\u2029\\\u2028{2}\\0\\\u20291"]),
  },
  "a backslash before a letter that is not ASCII in a regular expression": {
    code: `console.log(/^\\é[\\é]\\\\é$/.test("éé\\\\é"));`,
    output: "true",
  },
  "for await (async of x)": {
    code: `let async; (async () => { for await (async of [7]); console.log(async); })();`,
    output: "7",
  },
  "an assignment to import.meta.hot": {
    file: "entry.mjs",
    code: `import.meta.hot = console.log(1); [import.meta.hot] = [];`,
    output: "1",
    runs: ["run", "--format=cjs"],
  },
  "keys that are BigInts": {
    code: `class A { 1n = "a"; static 2n = "b"; 3n() { return "c"; } } console.log(new A()[1], A[2], new A()[3]());`,
    output: "a b c",
  },
  "names with letters of Unicode 17": {
    code: "var \u088f = 1, _\u30fb = 2; console.log(\u088f, _\u30fb);",
    output: "1 2",
    skip: isMacOS && !systemKnowsLettersOfUnicode17(),
  },
  "the name of an anonymous default export": {
    file: "entry.mjs",
    code: `import it from "./entry.mjs"; console.log(it(), it.name); export default function () { return 1; }`,
    output: "1 default",
    runs: ["run"],
  },
};

describe.concurrent.each(Object.entries(programs))(
  "%s",
  (_, { code, output, file = "entry.cjs", type, runs = ["run", "--target=bun", "--minify"], skip = false }) => {
    test.skipIf(skip).each(runs)("%s", async mode => {
      using dir = tempDir("language", { [file]: code, "package.json": JSON.stringify({ type }) });
      async function run(...args: string[]) {
        await using proc = Bun.spawn({
          cmd: [bunExe(), ...args],
          env: bunEnv,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stdout: stdout.trim(), stderr, exitCode };
      }
      if (mode !== "run") {
        const built = await run("build", "--target=bun", ...mode.split(" "), file, "--outfile=built.js");
        expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      }
      expect(await run("run", mode === "run" ? file : "built.js")).toEqual({ stdout: output, stderr: "", exitCode: 0 });
    });
  },
);

async function runIn(files: Record<string, string>, ...cmd: string[]) {
  using dir = tempDir("language", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...cmd],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const twoInABlock = `function test() { out: { function f() { return 1; } break out; function f() { return 2; } } return f(); }`;

test.concurrent("two functions of one name in a block of a CommonJS file that is imported", async () => {
  const imported = `${twoInABlock} module.exports = test();`;
  const entry = `import fromStatement from "./static.cjs"; console.log(fromStatement, (await import("./dynamic.cjs")).default);`;
  expect(await runIn({ "entry.mjs": entry, "static.cjs": imported, "dynamic.cjs": imported }, "entry.mjs")).toEqual({
    stdout: "2 2",
    stderr: "",
    exitCode: 0,
  });
});

// These entries print a CommonJS text without its wrapper and run it as a script. `module.exports;` makes the text
// CommonJS: without a sign of that, the parser takes it for a module.
test.concurrent.each(["-e", "-p", "stdin"])("two functions of one name in a block of the text of %s", async mode => {
  const code = `module.exports; ${twoInABlock}
      out: { function atTopLevel() { return 1; } break out; function atTopLevel() { return 2; } }
      console.log(test(), atTopLevel());`;
  await using proc = Bun.spawn({
    cmd: mode === "stdin" ? [bunExe(), "-"] : [bunExe(), mode, code],
    env: bunEnv,
    stdin: mode === "stdin" ? Buffer.from(code) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: mode === "-p" ? "2 2\nundefined" : "2 2",
    stderr: "",
    exitCode: 0,
  });
});

// As in Node.js: the second declaration is a SyntaxError in strict code.
test.concurrent("two functions of one name in a block of a file that a strict wrapper runs", async () => {
  const entry = `
    const Module = require("module");
    Module.wrapper[0] += '"use strict";';
    try { require("./wrapped.cjs"); } catch (error) { console.log(error.name); }`;
  expect(
    await runIn({ "entry.cjs": entry, "wrapped.cjs": `${twoInABlock} module.exports = test();` }, "entry.cjs"),
  ).toEqual({
    stdout: "SyntaxError",
    stderr: "",
    exitCode: 0,
  });
});

// The React Compiler builds the body of a hook again from the statements that are left of it.
test.concurrent("two functions of one name in a block of a function that the React Compiler compiles", async () => {
  const files = {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      version: "19.0.0",
      exports: { ".": "./index.js", "./compiler-runtime": "./compiler-runtime.js" },
    }),
    "node_modules/react/index.js": "",
    "node_modules/react/compiler-runtime.js": `export const c = size => Array(size).fill(Symbol.for("react.memo_cache_sentinel"));`,
    "hook.js": `
      function useOne() { return 1; }
      function useTwice(x) { const one = useOne(); if (x) { function f() { return 1; } const both = [f, one]; function f() { return 2; } return both; } return [one, x]; }
      globalThis.useTwice = useTwice;`,
    "hook.test.js": `
      import { expect, test } from "bun:test";
      import "./hook.js";
      test("the function keeps its name", () => {
        expect(String(useTwice)).toContain("$[0]");
        expect(useTwice(1)[0].name + useTwice(1)[0]()).toBe("f2");
      });`,
  };
  expect(await runIn(files, "test", "--react-compiler", "./hook.test.js")).toMatchObject({
    stderr: expect.stringContaining(" 1 pass\n 0 fail"),
    exitCode: 0,
  });
});

// A program that declares `f` several times in blocks and leaves them by jumps.
function blockFunctionProgram(seed: number) {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(random() * n);
  let id = 0;
  const read = `log.push(typeof f === "function" ? f() : String(f));`;
  const statements = (depth: number, jump: string): string => {
    const kinds = [
      () => `function f() { return ${++id}; }`,
      () => `function f() { return ${++id}; }`,
      () => `function f() { return ${++id}; }`,
      () => read,
      () => `if (x === ${int(2)}) ${jump}`,
      () => jump,
      () => `f = "v${++id}";`,
      () => `{ ${statements(depth + 1, jump)} }`,
      () => `try { ${statements(depth + 1, "throw 0;")} } catch {}`,
    ];
    return Array.from({ length: 2 + int(5) }, () => kinds[int(depth < 2 ? 9 : 7)]()).join(" ");
  };
  const containers = [
    () => `out: { ${statements(0, "break out;")} }`,
    () =>
      `switch (x) { case 0: ${statements(0, "break;")} case 1: ${statements(0, "break;")} default: ${statements(0, "break;")} }`,
    () => `for (var i = 0; i < 2; i++) { ${statements(0, "continue;")} }`,
    () => `try { ${statements(0, "throw 0;")} } catch {}`,
    () => `if (x < 2) { ${statements(0, "return log.join();")} }`,
  ];
  const around = ["", "", "", "var f;", "let f = 0;", "function f() { return 0; }"][int(6)];
  return `var log = []; ${around} ${read} ${containers[int(5)]()} ${read} return log.join();`;
}

test.concurrent("functions of one name in blocks give what the engine gives for the text as written", async () => {
  const bodies = Array.from({ length: 48 }, (_, seed) => blockFunctionProgram(seed + 1));
  const entry = `
    const run = (fn, x) => { try { return fn(x); } catch (error) { return error.name; } };
    const different = [];
    require("./bodies.json").forEach((body, i) => {
      const written = new Function("x", body), loaded = require("./program" + i + ".cjs");
      for (const x of [0, 1, 2]) if (run(written, x) !== run(loaded, x)) different.push({ body, x, written: run(written, x), loaded: run(loaded, x) });
    });
    console.log(JSON.stringify(different));`;
  const programs = bodies.map((body, i) => [`program${i}.cjs`, `module.exports = function (x) { ${body} };`]);
  const files = { "entry.cjs": entry, "bodies.json": JSON.stringify(bodies), ...Object.fromEntries(programs) };
  expect(await runIn(files, "entry.cjs")).toEqual({ stdout: "[]", stderr: "", exitCode: 0 });
});

test("Bun.Transpiler prints one of two functions of one name in a block", () => {
  // Its text can run as a module, where a second declaration of the name is a SyntaxError. Nothing is kept and taken
  // back either: that would keep the statements around the first declaration apart.
  const transpiler = new Bun.Transpiler({ loader: "js", minify: { syntax: true } });
  const printed = transpiler.transformSync(
    `module.exports = function (g) { { let x = g(); function f() { return 1; } return x.y; function f() { return 2; } } };`,
  );
  expect(printed).toBe(
    "module.exports = function(g) {\n  {\n    return g().y;\n    function f() {\n      return 2;\n    }\n  }\n};\n",
  );
});
