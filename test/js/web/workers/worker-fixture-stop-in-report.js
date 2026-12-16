// One worker of worker-stop-in-report-fixture.js. It raises one value. A hook in that value, or the worker's own
// 'error' listener, then does what the row says while the report of the value runs.
const fs = require("node:fs");
const { parentPort } = require("node:worker_threads");
const [, does, valueName, raise] = JSON.parse(process.env.ROW);

let hooked = false;
// Only script that runs after the hook writes here.
function ran(what) {
  if (hooked) fs.appendFileSync(process.env.RAN, what + "\n");
}
function hook(event) {
  if (hooked) return ran("the hook, again");
  hooked = true;
  if (does === "process.exit()") {
    process.exit(3);
  } else if (does === "terminate()") {
    // The parent calls terminate() when this message arrives. Only the stop ends the loop.
    (parentPort ?? globalThis).postMessage("inside the hook");
    for (;;) {}
  } else if (does === "throws") {
    throw new Error("the hook throws");
  } else if (does === "changes the error") {
    event.error.code = "E_CHANGED";
  }
}

// The print calls these two.
const getter = {
  get $$typeof() {
    hook();
  },
};
const inspectHook = {
  [Symbol.for("nodejs.util.inspect.custom")]() {
    hook();
  },
};
// The print shows this one as [Getter]. The clone that a node:worker_threads worker sends to its parent calls it.
const plainGetter = {
  get x() {
    hook();
  },
};
const accessor = (error, name) =>
  Object.defineProperty(error, name, {
    enumerable: true,
    get() {
      hook();
      return name;
    },
  });

// What prints after the hook.
const later = {
  get $$typeof() {
    ran("a getter");
  },
  get [Symbol.for("nodejs.util.inspect.custom")]() {
    ran("the read of an inspect hook");
  },
};
const proxy = new Proxy(
  {},
  {
    ownKeys(target) {
      ran("an ownKeys trap");
      return Reflect.ownKeys(target);
    },
    getPrototypeOf(target) {
      ran("a getPrototypeOf trap");
      return Reflect.getPrototypeOf(target);
    },
  },
);
const laterError = Object.defineProperties(new Error("second"), {
  message: { get: () => (ran("a message accessor"), "second") },
  stack: { get: () => (ran("a stack accessor"), "stack") },
  cause: { get: () => (ran("a cause accessor"), "cause") },
});

const values = {
  "getter of a property": () => ({ k: getter, later }),
  "inspect hook of a property": () => ({ k: inspectHook, later }),
  "inspect hook of a Map key": () => ({ map: new Map([[inspectHook, 1]]), later }),
  "getter under a Proxy prototype": () => Object.assign(Object.create(proxy), { k: getter }),
  "inspect hook in a Response body": () => ({
    response: new Response(Object.assign(new ReadableStream(), { k: inspectHook })),
    later,
  }),
  "getter in an Error": () => Object.assign(new Error("x"), { k: { n: getter }, later }),
  "getter in an AggregateError member": () =>
    new AggregateError([
      Object.assign(new Error("first"), { k: { n: getter } }),
      Object.assign(new Error("second"), { later }),
    ]),
  "message accessor of an AggregateError member": () =>
    new AggregateError([accessor(new Error("first"), "message"), laterError]),
  // Node prints a value in the worker only when it cannot clone it.
  "inspect hook of an uncloneable value": () => ({ k: inspectHook, later, f() {} }),
  "plain getter": () => ({ k: plainGetter }),
  "name accessor of an Error": () =>
    new (class extends Error {
      get name() {
        hook();
        return "Error";
      }
    })("x"),
  "stack accessor of an Error": () => accessor(new Error("x"), "stack"),
  "code accessor of an Error": () => accessor(new Error("x"), "code"),
  // After the hook, these two never return. Only a stop that still holds ends them.
  "getter, then an endless getter": () => ({
    k: getter,
    later: {
      get $$typeof() {
        if (hooked) for (;;) {}
      },
    },
  }),
  "endless plain getter": () => ({
    get x() {
      if (hooked) for (;;) {}
      return 1;
    },
  }),
  "TypeError with a code": () => Object.assign(new TypeError("x"), { code: "E_VALUE" }),
};
const value = values[valueName]();

const raises = {
  "entry point": () => {
    throw value;
  },
  "rejection": () => {
    Promise.reject(value);
  },
  "timer": () => {
    setTimeout(() => {
      throw value;
    }, 0);
  },
  // These two raise the value beneath script, where the stop stays pending.
  "microtask": () => {
    queueMicrotask(() => {
      throw value;
    });
  },
  "reportError()": () => {
    reportError(value);
    ran("the statement after reportError()");
  },
  // Bun.serve() reports what its handler throws. That report is not the worker's own.
  "Bun.serve() handler": () => {
    const server = Bun.serve({
      port: 0,
      development: false,
      fetch() {
        throw value;
      },
    });
    fetch(server.url).then(
      response => response.text(),
      () => {},
    );
  },
  // Here the hook is the worker's own 'error' listener. The parent's copy of the value is made before it runs.
  "own 'error' listener": () => {
    addEventListener("error", hook);
    throw value;
  },
};
raises[raise]();
