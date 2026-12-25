import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { EventEmitter } from "node:events";
import { inspect, types } from "node:util";

describe("DOMException in Node.js environment", () => {
  it("exists globally", () => {
    expect(typeof DOMException).toBe("function");
  });

  it("creates instance with message and name", () => {
    const error = new DOMException("Error message", "TestError");
    expect(error).toBeInstanceOf(DOMException);
    expect(error.message).toBe("Error message");
    expect(error.name).toBe("TestError");
    expect(error instanceof Error).toBe(true);
  });

  it("uses default name when only message is provided", () => {
    const error = new DOMException("Error message");
    expect(error.message).toBe("Error message");
    expect(error.name).toBe("Error");
  });

  it("creates instance with options object", () => {
    const cause = { reason: "test reason" };
    const error = new DOMException("Error with cause", { name: "CauseError", cause });

    expect(error.message).toBe("Error with cause");
    expect(error.name).toBe("CauseError");
    expect(error.cause).toBe(cause);
  });

  it("has standard error constants", () => {
    expect(DOMException.INDEX_SIZE_ERR).toBe(1);
    expect(DOMException.DOMSTRING_SIZE_ERR).toBe(2);
    expect(DOMException.HIERARCHY_REQUEST_ERR).toBe(3);
    expect(DOMException.WRONG_DOCUMENT_ERR).toBe(4);
    expect(DOMException.INVALID_CHARACTER_ERR).toBe(5);
    expect(DOMException.NO_DATA_ALLOWED_ERR).toBe(6);
    expect(DOMException.NO_MODIFICATION_ALLOWED_ERR).toBe(7);
    expect(DOMException.NOT_FOUND_ERR).toBe(8);
    expect(DOMException.NOT_SUPPORTED_ERR).toBe(9);
    expect(DOMException.INUSE_ATTRIBUTE_ERR).toBe(10);
    expect(DOMException.INVALID_STATE_ERR).toBe(11);
    expect(DOMException.SYNTAX_ERR).toBe(12);
    expect(DOMException.INVALID_MODIFICATION_ERR).toBe(13);
    expect(DOMException.NAMESPACE_ERR).toBe(14);
    expect(DOMException.INVALID_ACCESS_ERR).toBe(15);
    expect(DOMException.VALIDATION_ERR).toBe(16);
    expect(DOMException.TYPE_MISMATCH_ERR).toBe(17);
    expect(DOMException.SECURITY_ERR).toBe(18);
    expect(DOMException.NETWORK_ERR).toBe(19);
    expect(DOMException.ABORT_ERR).toBe(20);
    expect(DOMException.URL_MISMATCH_ERR).toBe(21);
    expect(DOMException.QUOTA_EXCEEDED_ERR).toBe(22);
    expect(DOMException.TIMEOUT_ERR).toBe(23);
    expect(DOMException.INVALID_NODE_TYPE_ERR).toBe(24);
    expect(DOMException.DATA_CLONE_ERR).toBe(25);
  });

  it("inherits prototype properties from Error", () => {
    const error = new DOMException("Test error");
    expect(error.toString()).toBe("Error: Test error");
    expect(error.stack).toBeDefined();
  });

  it("has [[ErrorData]] internal slot", () => {
    const error = new DOMException("boom", "AbortError");
    expect(Error.isError(error)).toBe(true);
    expect(Object.prototype.toString.call(error)).toBe("[object DOMException]");
  });

  it("Error.isError checks the internal error brand rather than prototypes", () => {
    const error = new DOMException("aborted", "AbortError");
    Object.setPrototypeOf(error, null);
    expect(Error.isError(error)).toBe(true);

    expect(Error.isError(Object.create(DOMException.prototype))).toBe(false);
    expect(Error.isError(new Proxy(new DOMException("wrapped"), {}))).toBe(false);
  });

  it("is a native error for util.types.isNativeError", () => {
    expect(types.isNativeError(new DOMException("boom", "AbortError"))).toBe(true);
  });

  it("an 'error' event with no listener rethrows the DOMException itself", () => {
    const error = new DOMException("boom", "AbortError");
    let thrown;
    try {
      new EventEmitter().emit("error", error);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBe(error);
  });

  it("captures a stack trace", () => {
    function inner() {
      return new DOMException("boom", "AbortError");
    }
    const error = inner();
    expect(typeof error.stack).toBe("string");
    expect(error.stack).toStartWith("AbortError: boom");
    expect(error.stack).toContain("inner");
    expect(Object.getOwnPropertyNames(error)).toContain("stack");
  });

  it("keeps name/message/code as prototype accessors", () => {
    const error = new DOMException("boom", "AbortError");
    const own = Object.getOwnPropertyNames(error);
    expect(own).not.toContain("name");
    expect(own).not.toContain("message");
    expect(own).not.toContain("code");

    const proto = Object.getPrototypeOf(error);
    expect(Object.getOwnPropertyDescriptor(proto, "name").get).toBeFunction();
    expect(Object.getOwnPropertyDescriptor(proto, "message").get).toBeFunction();
    expect(Object.getOwnPropertyDescriptor(proto, "code").get).toBeFunction();
  });

  it("AbortSignal.abort().reason is a DOMException with a stack", () => {
    const reason = AbortSignal.abort().reason;
    expect(reason).toBeInstanceOf(DOMException);
    expect(Error.isError(reason)).toBe(true);
    expect(reason.name).toBe("AbortError");
    expect(typeof reason.stack).toBe("string");
    expect(reason.stack).toStartWith("AbortError");
  });

  it("throwIfAborted rethrows the reason with the abort site's stack", () => {
    function cancel(controller) {
      controller.abort();
    }
    function alreadyAborted() {
      const signal = AbortSignal.abort();
      return signal;
    }
    const controller = new AbortController();
    cancel(controller);
    const aborted = alreadyAborted();
    for (const signal of [controller.signal, aborted]) {
      let thrown;
      try {
        signal.throwIfAborted();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBe(signal.reason);
      expect(thrown.stack).toContain("domexception-node.test.js");
    }
    expect(controller.signal.reason.stack).toContain("at cancel ");
    expect(aborted.reason.stack).toContain("at alreadyAborted ");
  });

  it.concurrent("console.log shows the original abort frame after throwIfAborted", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `function cancel(controller) {
           controller.abort();
         }
         const controller = new AbortController();
         cancel(controller);
         try { controller.signal.throwIfAborted(); } catch (error) { console.log(error); }`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toMatch(/AbortError: The operation was aborted\.\r?\n +at cancel \(.*:2:\d+\)/);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  it("AbortSignal.timeout() reason is a DOMException with a stack", async () => {
    // AbortSignal.timeout()'s timer is not ref'd and awaiting only its abort
    // event hangs the Windows test runner, so drive the loop with a ref'd
    // sleep and poll the aborted flag (same shape as web/abort/abort.test.ts).
    const signal = AbortSignal.timeout(0);
    for (let i = 0; i < 200 && !signal.aborted; i++) await Bun.sleep(10);
    expect(signal.aborted).toBe(true);
    const reason = signal.reason;
    expect(reason).toBeInstanceOf(DOMException);
    expect(Error.isError(reason)).toBe(true);
    expect(reason.name).toBe("TimeoutError");
    expect(typeof reason.stack).toBe("string");
    expect(reason.stack).toStartWith("TimeoutError: The operation timed out.");
  });

  it.concurrent("gets a header-only stack when no frames are captured", async () => {
    // Error.stackTraceLimit is process-global, so mutate it in a subprocess.
    // `undefined` makes getStackTrace return no trace; `0` returns an empty one.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `class Sub extends DOMException {}
         Error.stackTraceLimit = undefined;
         console.log(JSON.stringify(new DOMException("boom", "AbortError").stack));
         Error.stackTraceLimit = 0;
         console.log(JSON.stringify(new DOMException("boom", "AbortError").stack));
         console.log(JSON.stringify(new DOMException("", "AbortError").stack));
         console.log(JSON.stringify(new DOMException("boom", "").stack));
         console.log(JSON.stringify(new Sub("boom", "AbortError").stack));
         const renamed = new DOMException("boom", "AbortError");
         Object.defineProperty(renamed, "name", { value: "CustomError" });
         console.log(JSON.stringify(renamed.stack));`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: '"AbortError: boom"\n"AbortError: boom"\n"AbortError"\n"boom"\n"AbortError: boom"\n"CustomError: boom"\n',
      stderr: "",
      exitCode: 0,
    });
  });

  it("AbortController.abort() reason is a DOMException with a stack", () => {
    const c = new AbortController();
    c.abort();
    const reason = c.signal.reason;
    expect(reason).toBeInstanceOf(DOMException);
    expect(Error.isError(reason)).toBe(true);
    expect(reason.name).toBe("AbortError");
    expect(typeof reason.stack).toBe("string");
    expect(reason.stack).toStartWith("AbortError");
  });

  it("structuredClone preserves a DOMException including its stack", () => {
    const original = new DOMException("boom", "QuotaExceededError");
    const clone = structuredClone(structuredClone(original));
    expect(clone).toBeInstanceOf(DOMException);
    expect(Error.isError(clone)).toBe(true);
    expect(clone.stack).toContain("domexception-node.test.js");
    expect({ name: clone.name, message: clone.message, code: clone.code, stack: clone.stack }).toEqual({
      name: "QuotaExceededError",
      message: "boom",
      code: 22,
      stack: original.stack,
    });
    // The clone's own capture at the structuredClone call site is discarded: reading the
    // position properties must not materialize the clone site's line/column over the copy.
    (void clone.line, clone.column, clone.sourceURL);
    expect(Object.getOwnPropertyNames(clone)).toEqual(["stack"]);
  });

  it("structuredClone does not make up a stack when the original's is not a string", () => {
    const clones = [undefined, null, 5].map(stack => {
      const original = new DOMException("boom", "AbortError");
      original.stack = stack;
      const clone = structuredClone(original);
      return { stack: clone.stack, own: Object.getOwnPropertyNames(clone) };
    });
    expect(clones).toEqual([
      { stack: undefined, own: ["stack"] },
      { stack: undefined, own: ["stack"] },
      { stack: undefined, own: ["stack"] },
    ]);
  });

  it("postMessage preserves a DOMException including its stack", async () => {
    const original = new DOMException("boom", "AbortError");
    const { port1, port2 } = new MessageChannel();
    try {
      const { promise, resolve, reject } = Promise.withResolvers();
      port2.onmessageerror = reject;
      port2.onmessage = event => resolve(event.data);
      port1.postMessage(original);
      const received = await promise;
      expect(received).toBeInstanceOf(DOMException);
      expect(Error.isError(received)).toBe(true);
      expect({ name: received.name, message: received.message, stack: received.stack }).toEqual({
        name: "AbortError",
        message: "boom",
        stack: original.stack,
      });
    } finally {
      port1.close();
      port2.close();
    }
  });

  it("structuredClone reads a stack getter once per object and propagates its errors", () => {
    const error = new DOMException("boom", "AbortError");
    let reads = 0;
    Object.defineProperty(error, "stack", {
      get() {
        if (++reads > 1) throw new RangeError("stack read again");
        return structuredClone("custom stack");
      },
    });
    const [first, second] = structuredClone([error, error]);
    expect(first).toBe(second);
    expect(first.stack).toBe("custom stack");
    expect(reads).toBe(1);
    expect(() => structuredClone(error)).toThrow(new RangeError("stack read again"));
  });

  it("works with Error.captureStackTrace", () => {
    const error = new DOMException("boom", "NetworkError");
    function frameName() {
      Error.captureStackTrace(error);
    }
    frameName();
    expect(typeof error.stack).toBe("string");
    expect(error.stack).toStartWith("NetworkError: boom");
    expect(error.stack).toContain("frameName");
  });

  it("stack header omits the separator when the message is empty", () => {
    expect(new DOMException().stack.split("\n")[0]).toBe("Error");
    expect(new DOMException("", "AbortError").stack.split("\n")[0]).toBe("AbortError");
  });

  it("own name/message properties win in the stack header, like a plain Error", () => {
    const define = (error, name, message) => {
      Object.defineProperty(error, "name", { value: name, configurable: true });
      Object.defineProperty(error, "message", { value: message, configurable: true });
      return error.stack.split("\n")[0];
    };
    expect(define(new DOMException("boom", "AbortError"), "CustomError", "custom message")).toBe(
      define(new Error("boom"), "CustomError", "custom message"),
    );
    // Concatenation makes ropes; a number is a primitive like the strings.
    const long = Buffer.alloc(100, "A").toString();
    expect(define(new DOMException("boom", "AbortError"), long + "Error", long + "message")).toBe(
      define(new Error("boom"), long + "Error", long + "message"),
    );
    expect(define(new DOMException("boom", "AbortError"), 42, "custom message")).toBe(
      define(new Error("boom"), 42, "custom message"),
    );
  });

  it("the stack header reads name and message along the prototype chain, like a plain Error", () => {
    const header = error => error.stack.split("\n")[0];
    class SubDOMException extends DOMException {}
    class SubError extends Error {}
    for (const Sub of [SubDOMException, SubError])
      Object.defineProperty(Sub.prototype, "name", { value: "CustomError", configurable: true });
    const undefinedName = error => (Object.defineProperty(error, "name", { value: undefined }), header(error));
    const undefinedMessage = error => (Object.defineProperty(error, "message", { value: undefined }), header(error));

    const prototype = DOMException.prototype;
    const nameAttribute = Object.getOwnPropertyDescriptor(prototype, "name");
    delete prototype.name;
    let withoutNameAttribute;
    try {
      withoutNameAttribute = header(new DOMException("boom", "AbortError"));
    } finally {
      Object.defineProperty(prototype, "name", nameAttribute);
    }

    expect({
      subclass: header(new SubDOMException("boom", "AbortError")),
      undefinedName: undefinedName(new DOMException("boom", "AbortError")),
      undefinedMessage: undefinedMessage(new DOMException("boom", "AbortError")),
      withoutNameAttribute,
    }).toEqual({
      subclass: header(new SubError("boom")),
      undefinedName: undefinedName(new Error("boom")),
      // As in Node; a plain Error in Bun says "Error: undefined".
      undefinedMessage: "AbortError",
      withoutNameAttribute: "Error: boom",
    });
  });

  it.concurrent("own name property wins in the uncaught exception report", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const error = new DOMException("boom", "AbortError");
         Object.defineProperty(error, "name", { value: "CustomError" });
         throw error;`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The source line echoed above the report still says AbortError; only the report line must not.
    expect(stderr).not.toContain("\nAbortError: boom\n");
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr: expect.stringContaining("\nCustomError: boom\n"),
      exitCode: 1,
    });
  });

  it("util.inspect shows the error name and message", () => {
    const error = new DOMException("boom", "AbortError");
    const inspected = inspect(error);
    expect(inspected).toStartWith("DOMException [AbortError]: boom");
  });

  it("survives GC with intact stack traces", () => {
    function makeError() {
      return new DOMException("gc test", "AbortError");
    }
    const errors = [];
    for (let i = 0; i < 100; i++) errors.push(makeError());
    Bun.gc(true);
    for (const e of errors) {
      expect(Error.isError(e)).toBe(true);
      expect(typeof e.stack).toBe("string");
      expect(e.stack).toContain("makeError");
    }
    Bun.gc(true);
    for (const e of errors) {
      expect(e.name).toBe("AbortError");
      expect(e.message).toBe("gc test");
    }
  });

  it.concurrent("keeps its stack header when the function in its stack is collected", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `function make() {
           const fn = new Function("return new DOMException('dead frame', 'AbortError')");
           return [fn(), new WeakRef(fn)];
         }
         const [renamed, first] = make();
         const [original, second] = make();
         setImmediate(() => {
           Bun.gc(true);
           Object.defineProperty(renamed, "name", { value: "CustomError" });
           console.log(first.deref(), second.deref());
           console.log(JSON.stringify([renamed, original].map(e => e.stack.split("\\n")[0])));
           console.log([renamed, original].every(e => e.stack.includes("\\n    at ")));
         });`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: 'undefined undefined\n["CustomError: dead frame","AbortError: dead frame"]\ntrue\n',
      stderr: "",
      exitCode: 0,
    });
  });

  it("has proper instance properties", () => {
    const error = new DOMException("Test error", "TestName");
    expect(error.code).toBe(0); // Default code for custom names

    // Create an exception with known code
    const abortError = new DOMException("Aborted", "AbortError");
    expect(abortError.code).toBe(20); // ABORT_ERR
  });

  it.concurrent.each([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17])(
    "has its async callers in its stack with a collection every %d slow allocations",
    async period => {
      const source = `
        const run = () => (0, eval)(\`(async () => {
          async function a() { await 1; structuredClone(() => {}); }
          async function b() { await a(); }
          async function c() { await b(); }
          await c();
        })()\`);
        const callers = new Set();
        for (let i = 0; i < 20; i++) await run().catch(error => callers.add(error.name + ": " + error.stack.match(/async \\w+/g)));
        console.log([...callers].join("; "));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", source],
        env: {
          ...bunEnv,
          BUN_JSC_forceCodeBlockToJettisonDueToOldAge: "1",
          BUN_JSC_scribbleFreeCells: "1",
          BUN_JSC_slowPathAllocsBetweenGCs: String(period),
          BUN_JSC_sweepSynchronously: "1",
          BUN_JSC_useZombieMode: "1",
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, signalCode: proc.signalCode }).toEqual({
        stdout: "DataCloneError: async b,async c\n",
        stderr: "",
        signalCode: null,
      });
      expect(exitCode).toBe(0);
    },
  );
});
