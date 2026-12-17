import { describe } from "bun:test";
import { itBundled } from "./expectBundled";

describe("bundler", () => {
  itBundled("drop/FunctionCall", {
    files: {
      "/a.js": `console.log("hello");`,
    },
    run: { stdout: "" },
    drop: ["console"],
    backend: "api",
  });
  itBundled("drop/DebuggerStmt", {
    files: {
      "/a.js": `if(true){debugger;debugger;};debugger;function y(){ debugger; }y()`,
    },
    drop: ["debugger"],
    backend: "api",
    onAfterBundle(api) {
      api.expectFile("out.js").not.toInclude("debugger");
    },
  });
  itBundled("drop/NoDisableDebugger", {
    files: {
      "/a.js": `if(true){debugger;debugger;};debugger;function y(){ debugger; }y();`,
    },
    backend: "api",
    onAfterBundle(api) {
      api.expectFile("out.js").toIncludeRepeated("debugger", 4);
    },
  });
  itBundled("drop/RemovesSideEffects", {
    files: {
      "/a.js": `console.log(alert());`,
    },
    run: { stdout: "" },
    drop: ["console"],
    backend: "api",
  });
  itBundled("drop/ReassignKeepsOutput", {
    files: {
      "/a.js": `var call = console.log; call("hello");`,
    },
    run: { stdout: "hello" },
    drop: ["console"],
    backend: "api",
  });
  itBundled("drop/AssignKeepsOutput", {
    files: {
      "/a.js": `var call = console.log("a"); globalThis.console.log(call);`,
    },
    run: { stdout: "undefined" },
    drop: ["console"],
    backend: "api",
  });
  itBundled("drop/UnaryExpression", {
    files: {
      "/a.js": `Bun.inspect(); console.log("hello");`,
    },
    run: { stdout: "" },
    drop: ["console"],
    backend: "api",
  });
  itBundled("drop/0Args", {
    files: {
      "/a.js": `console.log();`,
    },
    run: { stdout: "" },
    drop: ["console"],
  });
  itBundled("drop/BecomesUndefined", {
    files: {
      "/a.js": `console.log(Bun.inspect.table());`,
    },
    run: { stdout: "undefined" },
    drop: ["Bun.inspect.table"],
  });
  itBundled("drop/BecomesUndefinedNested1", {
    files: {
      "/a.js": `console.log(Bun.inspect.table());`,
    },
    run: { stdout: "undefined" },
    drop: ["Bun.inspect"],
  });
  itBundled("drop/BecomesUndefinedNested2", {
    files: {
      "/a.js": `console.log(Bun.inspect.table());`,
    },
    run: { stdout: "undefined" },
    drop: ["Bun"],
  });
  itBundled("drop/AssignTarget", {
    files: {
      "/a.js": `console.log(
      (
      Bun.inspect.table = (() => 123) 
    )());`,
    },
    run: { stdout: "123" },
    drop: ["Bun"],
  });
  itBundled("drop/DeleteAssignTarget", {
    files: {
      "/a.js": `console.log((delete Bun.inspect()));`,
    },
    run: { stdout: "true" },
    drop: ["Bun"],
  });
  itBundled("drop/BracketsAndOptionalChains", {
    files: {
      "/a.js": /* js */ `
        const { log } = console;
        log(console["log"](REMOVE), console[REMOVE](), console["log"].call(console, REMOVE));
        log(Bun?.inspect(REMOVE), Bun["inspect"](REMOVE), Bun.inspect["table"](REMOVE), Bun["stringWidth"]("a"));
      `,
    },
    dce: true,
    drop: ["console", "Bun.inspect"],
    run: { stdout: "undefined undefined undefined\nundefined undefined undefined 1" },
  });
  itBundled("drop/ComputedKeyEndsThePath", {
    files: {
      "/a.js": /* js */ `
        const { log } = console, key = JSON.parse('"log"');
        console.queues = { log: [] };
        log(typeof console[key].toString(), console.queues[key].push(1), typeof console[Symbol.asyncIterator]().next);
        console[Symbol["asyncIterator"]]().next;
        (Symbol => console[Symbol.asyncIterator](REMOVE))({ asyncIterator: key });
        log(console[key].call(console, REMOVE), console[key].apply(console, REMOVE), console[key].bind(console)());
      `,
    },
    dce: true,
    drop: ["console"],
    run: { stdout: "string 1 function\nundefined undefined undefined" },
  });
  itBundled("drop/KeyThatIsNotASCII", {
    files: { "/a.js": `console.log(logger["é"].info(missing));` },
    drop: ["logger"],
    run: { stdout: "undefined" },
  });
  itBundled("drop/BoundFunctionDoesNothing", {
    files: {
      "/a.js": /* js */ `
        const { log } = console;
        const bound = [console.log.bind(console), console["warn"]["bind"](console, 1), ASSERT?.bind(null)];
        log(...bound.map(fn => fn("printed")), keys.bind(missing), console.log.name);
      `,
    },
    drop: ["console", "ASSERT", "keys.bind"],
    run: { stdout: "undefined undefined undefined undefined log" },
  });
  for (const [name, options] of Object.entries({
    API: { backend: "api" },
    Minified: { backend: "cli", minifySyntax: true },
    NoBundle: { bundling: false },
  } as const)) {
    itBundled(`drop/Labels${name}`, {
      ...options,
      files: {
        "/a.js": /* js */ `
          DEV: require("./REMOVE");
          kept: for (const i of [1, 2]) {
            TEST: { REMOVE(); continue kept; }
            if (i === 1) DEV: REMOVE(); else console.log(i);
          }
          function f() {
            outer: DEV: return "REMOVE";
            if (Date) DEV: { var hoisted = REMOVE(); } else console.log("else");
            return hoisted;
          }
          DEV_2: console.log(f());
        `,
      },
      dce: true,
      dropLabels: ["DEV", "TEST"],
      run: { stdout: "2\nundefined" },
    });
  }
  itBundled("drop/IdentifierCall", {
    files: {
      "/a.js": `ASSERT("hello");`,
    },
    run: { stdout: "" },
    drop: ["ASSERT"],
    backend: "api",
  });
  // Without HMR, a call to a method of `import.meta.hot` is dropped. Reading the method drops nothing.
  describe.each([false, true])("minifySyntax: %p", minifySyntax => {
    itBundled(`drop/ReadingHotMethodKeepsNextCall${minifySyntax ? "Minified" : ""}`, {
      files: {
        "/a.js": `
          let x;
          const id = value => value;
          if (import.meta.hot) x = import.meta.hot.dispose;
          console.log("dead branch");
          x = import.meta.hot.accept;
          console.log("assigned");
          x = import.meta.hot["on"];
          console.log("string key");
          x = typeof import.meta.hot.off;
          console.log("typeof");
          id(import.meta.hot.send);
          console.log("argument");
          console.log(import.meta.hot.prune, id("next argument"));
          x = () => import.meta.hot.invalidate;
          console.log("arrow");
          import.meta.hot.accept(console.log("FAIL"));
          import.meta.hot["on"](console.log("FAIL"));
          import.meta.hot.on.call(null, console.log("FAIL"));
          console.log("called");
        `,
      },
      minifySyntax,
      run: {
        stdout: "dead branch\nassigned\nstring key\ntypeof\nargument\nundefined next argument\narrow\ncalled",
      },
    });
  });
});
