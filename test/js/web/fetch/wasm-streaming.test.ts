import { describe, expect, test } from "bun:test";
import { tmpdirSync } from "harness";

import { ok } from "node:assert/strict";

const wasmDataUriPrefix = "data:application/wasm;base64,";

// (module
//   (import "env" "reciprocal" (func $reciprocal (param f64) (result f64)))
//   (export "div" (func $div))
//   (func $div (param f64 f64) (result f64)
//     (f64.mul
//       (local.get 0)
//       (call $reciprocal (local.get 1))
//     )
//   )
// )
const simpleWasm = "AGFzbQEAAAABDAJgAXwBfGACfHwBfAISAQNlbnYKcmVjaXByb2NhbAAAAwIBAQcHAQNkaXYAAQoLAQkAIAAgARAAogs=";
const simpleWasmUri = wasmDataUriPrefix + simpleWasm;

// (module
//   (export "add" (func $add))
//   (func $add (param i32 i32) (result i32)
//     (i32.add (local.get 0) (local.get 1))
//   )
// )
const simplerWasmUri = wasmDataUriPrefix + "AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=";

// (module
//   (export "foo" (func $foo))
//   (func $foo (param i64) (result f64)
//     local.get 0
//     i64.extend8_s ;; 0xC2
//     f64.reinterpret_i64 ;; 0xBF
//   )
// )
const validUtf8Wasm =
  // The ¿ near the end of the string is represented by two bytes (0xC2 and 0xBF) in UTF-8.
  "\x00asm\x01\x00\x00\x00\x01\x06\x01`\x01~\x01|\x03\x02\x01\x00\x07\x07\x01\x03foo\x00\x00\n\b\x01\x06\x00 \x00¿\x0B";

const responseFromStream = (pull: (controller: ReadableStreamDefaultController<any>) => void | PromiseLike<void>) =>
  new Response(new ReadableStream({ pull }), {
    headers: {
      "Content-Type": "application/wasm",
    },
  });

describe("WebAssembly.compileStreaming", () => {
  test("compiles a non-streaming Response", async () => {
    const response = await fetch(simpleWasmUri);
    expect(WebAssembly.compileStreaming(response)).resolves.toBeInstanceOf(WebAssembly.Module);
  });

  test("compiles a resolved Promise to a non-streaming Response", async () => {
    const promise = Promise.resolve(await fetch(simpleWasmUri));
    expect(WebAssembly.compileStreaming(promise)).resolves.toBeInstanceOf(WebAssembly.Module);
  });

  test("compiles a pending Promise to a non-streaming Response", async () => {
    const response = await fetch(simpleWasmUri);
    const promise = Bun.sleep(100).then(() => response);
    expect(WebAssembly.compileStreaming(promise)).resolves.toBeInstanceOf(WebAssembly.Module);
  });

  // Errors:

  test("doesn't compile a rejected Promise", async () => {
    const error = new Error("sudden explosion");
    const promise = Promise.reject(error);
    expect(WebAssembly.compileStreaming(promise)).rejects.toBe(error);
  });

  test("doesn't compile a non-Response", async () => {
    const nonResponse = Buffer.from("not a Response");
    // @ts-expect-error nonResponse is not a Response
    await expect(WebAssembly.compileStreaming(nonResponse)).rejects.toThrow(
      `The "source" argument must be an instance of Response or an Promise resolving to Response. Received an instance of Buffer`,
    );
  });

  test("doesn't compile a response with the wrong MIME type", async () => {
    const response = await fetch("data:image/png;base64," + simpleWasm);
    expect(WebAssembly.compileStreaming(response)).rejects.toThrow(
      "WebAssembly response has unsupported MIME type 'image/png'",
    );
  });

  // https://webassembly.github.io/spec/web-api/#compile-a-potential-webassembly-response
  // requires a byte-case-insensitive match for `application/wasm`, with no
  // parameters. Mirrors WPT wasm/webapi/contenttype.any.js.
  describe("Content-Type matching", () => {
    const wasmBody = () => Buffer.from(simpleWasm, "base64");

    test.each(["application/wasm", "APPLICATION/wasm", "APPLICATION/WASM"])(
      "accepts Content-Type %j",
      async contentType => {
        const response = new Response(wasmBody(), { headers: { "Content-Type": contentType } });
        await expect(WebAssembly.compileStreaming(response)).resolves.toBeInstanceOf(WebAssembly.Module);
      },
    );

    test("accepts a case-insensitive Content-Type over HTTP", async () => {
      await using server = Bun.serve({
        port: 0,
        fetch: () => new Response(wasmBody(), { headers: { "Content-Type": "APPLICATION/WASM" } }),
      });
      const response = await fetch(server.url);
      expect(response.headers.get("content-type")).toBe("APPLICATION/WASM");
      await expect(WebAssembly.compileStreaming(response)).resolves.toBeInstanceOf(WebAssembly.Module);
    });

    test.each([
      "",
      // A case-insensitive prefix of "application/wasm" must not match.
      "application",
      "application/javascript",
      "application/octet-stream",
      "text/wasm",
      "application/wasm;",
      "application/wasm;x",
      "application/wasm;charset=UTF-8",
    ])("rejects Content-Type %j", async contentType => {
      const response = new Response(wasmBody(), { headers: { "Content-Type": contentType } });
      // An empty Content-Type header value reads back as absent, so it echoes as 'null'.
      const echoed = contentType === "" ? "null" : contentType;
      await expect(WebAssembly.compileStreaming(response)).rejects.toThrow(
        `WebAssembly response has unsupported MIME type '${echoed}'`,
      );
    });

    test("rejects a missing Content-Type", async () => {
      const response = new Response(wasmBody());
      response.headers.delete("Content-Type");
      await expect(WebAssembly.compileStreaming(response)).rejects.toThrow(
        "WebAssembly response has unsupported MIME type 'null'",
      );
    });
  });

  test("doesn't compile a Response that isn't OK", async () => {
    const response = new Response(Buffer.from(simpleWasm), {
      headers: {
        "Content-Type": "application/wasm",
      },
      status: 418,
    });

    expect(WebAssembly.compileStreaming(response)).rejects.toThrow("WebAssembly response has status code 418");
  });

  test("doesn't compile a used streaming response", async () => {
    let i = 0;
    const response = responseFromStream(async controller => {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      if (i == 3) controller.close();
      i++;
    });

    // @ts-expect-error ReadableStreams are in fact async iterables
    for await (const _ of response.body); // Consume the stream
    ok(response.bodyUsed);

    expect(WebAssembly.compileStreaming(response)).rejects.toThrow("WebAssembly response body has already been used");
  });

  test("doesn't compile a streaming response that throws while streaming", async () => {
    let i = 0;
    const error = new Error("sudden explosion in stream");
    const response = responseFromStream(async controller => {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      if (i == 3) throw error;
      i++;
    });

    expect(WebAssembly.compileStreaming(response)).rejects.toBe(error);
  });

  test("doesn't compile a streaming response that yields neither ArrayBuffer nor ArrayBufferView", async () => {
    const response = responseFromStream(async controller => {
      controller.enqueue("something random");
    });

    expect(WebAssembly.compileStreaming(response)).rejects.toThrow(
      "chunk must be an ArrayBufferView or an ArrayBuffer",
    );
  });

  test("doesn't compile a streaming response that yields a detached TypedArray", async () => {
    const response = responseFromStream(async controller => {
      const array = new Uint8Array(123);
      array.buffer.transfer();
      controller.enqueue(array);
    });

    expect(WebAssembly.compileStreaming(response)).rejects.toThrow(
      "Underlying ArrayBuffer has been detached from the view or out-of-bounds",
    );
  });

  test("doesn't compile a streaming response that yields a detached ArrayBuffer", async () => {
    const response = responseFromStream(async controller => {
      const buffer = new ArrayBuffer(123);
      buffer.transfer();
      controller.enqueue(buffer);
    });

    expect(WebAssembly.compileStreaming(response)).rejects.toThrow(
      "Underlying ArrayBuffer has been detached from the view or out-of-bounds",
    );
  });

  test("doesn't compile a response that isn't valid WebAssembly", async () => {
    const response = await fetch("data:application/wasm,This is not actually Wasm");
    expect(WebAssembly.compileStreaming(response)).rejects.toBeInstanceOf(WebAssembly.CompileError);
  });
});

// Both functions check their source in a job of the promise that holds it. The function that called
// them is not on the stack then, so the error takes its frames from the functions that await the call.
describe.each(["compileStreaming", "instantiateStreaming"] as const)(
  "WebAssembly.%s rejects an unusable source with the frames of the async functions that await it",
  method => {
    const wasmHeaders = { "Content-Type": "application/wasm" };
    const wasmBody = () => Buffer.from(simpleWasm, "base64");

    const unusable = [
      {
        what: "a value that is not a Response",
        make: () => ({}),
        code: "ERR_INVALID_ARG_TYPE",
        message: `The "source" argument must be an instance of Response or an Promise resolving to Response. Received an instance of Object`,
      },
      {
        what: "a Response with the wrong MIME type",
        make: () => new Response(wasmBody(), { headers: { "Content-Type": "text/plain" } }),
        code: "ERR_WEBASSEMBLY_RESPONSE",
        message: "WebAssembly response has unsupported MIME type 'text/plain'",
      },
      {
        what: "a Response that is not OK",
        make: () => new Response(wasmBody(), { headers: wasmHeaders, status: 404 }),
        code: "ERR_WEBASSEMBLY_RESPONSE",
        message: "WebAssembly response has status code 404",
      },
      {
        what: "a Response with a used body",
        make: async () => {
          const response = new Response(wasmBody(), { headers: wasmHeaders });
          await response.arrayBuffer();
          return response;
        },
        code: "ERR_WEBASSEMBLY_RESPONSE",
        message: "WebAssembly response body has already been used",
      },
    ];

    // How the value reaches the function.
    const given = [
      { as: "", wrap: (value: unknown) => value },
      { as: "a Promise of ", wrap: (value: unknown) => Promise.resolve(value) },
      {
        as: "a thenable of ",
        wrap: (value: unknown) => ({ then: (resolve: (value: unknown) => void) => resolve(value) }),
      },
    ];

    // What runs the job. `process.nextTick` callbacks run below a function of Bun, which
    // the error would list otherwise.
    const runners = [
      { from: "the test", run: (call: () => Promise<unknown>) => call() },
      {
        from: "a process.nextTick callback",
        run: (call: () => Promise<unknown>) =>
          new Promise((resolve, reject) => process.nextTick(() => call().then(resolve, reject))),
      },
    ];

    const rows = runners.flatMap(({ from, run }) =>
      unusable.flatMap(({ what, make, code, message }) =>
        given.map(({ as, wrap }) => ({ name: `${as}${what}, called from ${from}`, run, make, wrap, code, message })),
      ),
    );

    async function rejectionOf(run: (call: () => Promise<unknown>) => Promise<unknown>, source: any) {
      async function level2() {
        await WebAssembly[method](source);
      }
      async function level1() {
        await level2();
      }
      try {
        await run(level1);
      } catch (e) {
        return e as any;
      }
      throw new Error("the call did not reject");
    }
    const listsTheAwaitingFunctions = /^TypeError: .*\n {4}at async level2 \(.*\)\n {4}at async level1 \(.*\)/;

    test.each(rows)("$name", async ({ run, make, wrap, code, message }) => {
      const caught = await rejectionOf(run, wrap(await make()));

      expect(caught).toBeInstanceOf(TypeError);
      expect({ code: caught.code, message: caught.message }).toEqual({ code, message });
      expect(caught.stack).toMatch(listsTheAwaitingFunctions);
    });

    // The head and a body that does not decode arrive in one read, so fetch() resolves with a
    // Response whose body has failed already. The check makes the error of that body.
    const sendsABodyThatDoesNotDecode = {
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket: { end(data: string): unknown }) {
          socket.end(
            "HTTP/1.1 200 OK\r\nContent-Type: application/wasm\r\nContent-Encoding: gzip\r\nContent-Length: 16\r\nConnection: close\r\n\r\nthis is not gzip",
          );
        },
      },
    };

    test.each(runners)("a Response whose body failed before the call, called from $from", async ({ run }) => {
      using server = Bun.listen(sendsABodyThatDoesNotDecode);
      const response = await fetch(`http://127.0.0.1:${server.port}/`);
      const caught = await rejectionOf(run, response);

      expect(caught).toBeInstanceOf(TypeError);
      expect(caught.code).toBe("ZlibError");
      expect(caught.stack).toMatch(listsTheAwaitingFunctions);
    });

    // The Response keeps the error of its body. A second call must not get it with the frames of the first.
    test("a second call with a Response whose body failed gets an error of its own", async () => {
      using server = Bun.listen(sendsABodyThatDoesNotDecode);
      const response = await fetch(`http://127.0.0.1:${server.port}/`);
      const first = await rejectionOf(runners[0].run, response);
      async function secondCaller() {
        await WebAssembly[method](response);
      }
      const second = await secondCaller().catch(error => error);

      expect(first.code).toBe("ZlibError");
      expect(second).not.toBe(first);
      expect({ code: second.code, message: second.message }).toEqual({
        code: "ERR_WEBASSEMBLY_RESPONSE",
        message: "WebAssembly response body has already been used",
      });
      expect(second.stack).toMatch(/^TypeError: .*\n {4}at async secondCaller \(/);
    });

    // An error that the program made keeps the frames that it has.
    function makeReason() {
      return new Error("made by the program");
    }
    const keepsItsFrames = /^Error: made by the program\n {4}at makeReason \(/;

    const whoseGetterThrows = (reason: unknown) => ({
      get constructor() {
        throw reason;
      },
    });
    // A Response whose body has failed with the reason.
    async function downloadAbortedWith(reason: unknown) {
      const server = Bun.serve({
        port: 0,
        fetch: () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(wasmBody().subarray(0, 8));
              },
            }),
            { headers: wasmHeaders },
          ),
      });
      try {
        const controller = new AbortController();
        const response = await fetch(server.url, { signal: controller.signal });
        controller.abort(reason);
        return { response, [Symbol.asyncDispose]: () => server.stop(true) };
      } catch (error) {
        await server.stop(true);
        throw error;
      }
    }

    test.each(runners)(
      "an error that a getter of the source throws keeps its frames, called from $from",
      async ({ run }) => {
        const reason = makeReason();
        const caught = await rejectionOf(run, whoseGetterThrows(reason));

        expect(caught).toBe(reason);
        expect(caught.stack).toMatch(keepsItsFrames);
        expect(caught.stack).not.toContain("at async level2");
      },
    );

    test.each(runners)(
      "the reason that the program aborted the download with keeps its frames, called from $from",
      async ({ run }) => {
        const reason = makeReason();
        await using download = await downloadAbortedWith(reason);
        const caught = await rejectionOf(run, download.response);

        expect(caught).toBe(reason);
        expect(caught.stack).toMatch(keepsItsFrames);
        expect(caught.stack).not.toContain("at async level2");
      },
    );

    // An error without a frame is the program's too, once something has decided its stack.
    function madeWithoutFrames() {
      const limit = Error.stackTraceLimit;
      Error.stackTraceLimit = 0;
      try {
        return new Error("made by the program");
      } finally {
        Error.stackTraceLimit = limit;
      }
    }
    const fromTheTest = runners[0].run;

    test.each([
      {
        through: "a getter of the source",
        source: async (reason: unknown) => ({ response: whoseGetterThrows(reason), async [Symbol.asyncDispose]() {} }),
      },
      { through: "the body of a download", source: downloadAbortedWith },
    ])("an error keeps the stack that the program assigned, thrown through $through", async ({ source }) => {
      const reason = madeWithoutFrames();
      reason.stack = "assigned by the program";
      await using given = await source(reason);
      const caught = await rejectionOf(fromTheTest, given.response);

      expect(caught).toBe(reason);
      expect(caught.stack).toBe("assigned by the program");
    });

    test("a frozen error gains no property", async () => {
      const reason = Object.freeze(madeWithoutFrames());
      const caught = await rejectionOf(fromTheTest, whoseGetterThrows(reason));

      expect(caught).toBe(reason);
      expect({ frozen: Object.isFrozen(caught), own: Object.getOwnPropertyNames(caught) }).toEqual({
        frozen: true,
        own: ["message"],
      });
    });

    test("a SyntaxError keeps the place that the parser gave it", async () => {
      // Only the engine's parser reads the groups of a regular expression. It makes the error when the module
      // is linked, with no function on the stack.
      const module = `data:text/javascript,export const method = "${method}";%0Aexport const expression = /(?<a>x)(?<a>y)/;`;
      const reason = await import(module).catch(error => error);
      expect(reason).toBeInstanceOf(SyntaxError);
      const caught = await rejectionOf(fromTheTest, whoseGetterThrows(reason));

      expect(caught).toBe(reason);
      expect(caught.line).toBe(2);
      expect(String(caught.stack)).not.toContain("at async");
    });

    test("an error keeps the frames that a collection turned into text", async () => {
      // The function that the frames name is dead at the collection.
      const reason = new Function(
        "return (function madeByADeadFunction() { return new Error('made by the program'); })()",
      )();
      Bun.gc(true);
      const caught = await rejectionOf(fromTheTest, whoseGetterThrows(reason));

      expect(caught).toBe(reason);
      // Text has no call sites: a list of frames would go through Error.prepareStackTrace.
      const previous = Error.prepareStackTrace;
      Error.prepareStackTrace = () => "made from call sites";
      try {
        expect(caught.stack).toMatch(/^Error: made by the program\n {4}at madeByADeadFunction \(/);
      } finally {
        Error.prepareStackTrace = previous;
      }
    });

    // 0 allows no frame. A value that is no number turns stack traces off.
    test.each([0, "off"])("no frame is made up while Error.stackTraceLimit is %p", async limit => {
      const previous = Error.stackTraceLimit;
      Error.stackTraceLimit = limit as number;
      let caught: any;
      try {
        caught = await rejectionOf(fromTheTest, {});
      } finally {
        Error.stackTraceLimit = previous;
      }

      expect(caught).toBeInstanceOf(TypeError);
      expect(String(caught.stack)).not.toContain("at async");
    });

    test("no frame is made up when no async function awaits the call", async () => {
      const { promise, resolve } = Promise.withResolvers<any>();
      WebAssembly[method]({} as any).catch(resolve);
      const caught = await promise;

      expect(caught).toBeInstanceOf(TypeError);
      expect(String(caught.stack)).not.toContain("at async");
    });

    test("Error.prepareStackTrace gets the awaiting functions as async call sites", async () => {
      async function level2() {
        await WebAssembly[method]({} as any);
      }
      async function level1() {
        await level2();
      }

      const calls: string[][] = [];
      const previous = Error.prepareStackTrace;
      Error.prepareStackTrace = (_, sites) => {
        calls.push(sites.map(site => `${site.isAsync() ? "async " : ""}${site.getFunctionName()}`));
        return "prepared";
      };
      let stack: unknown;
      try {
        stack = (await level1().catch(e => e)).stack;
      } finally {
        Error.prepareStackTrace = previous;
      }

      expect(stack).toBe("prepared");
      expect(calls).toHaveLength(1);
      expect(calls[0].slice(0, 2)).toEqual(["async level2", "async level1"]);
    });
  },
);

describe("WebAssembly.instantiateStreaming", () => {
  const imports = {
    env: {
      reciprocal: (x: number) => 1 / x,
    },
  };

  const instantiateAndGetExports = async (
    responseOrPromise: Response | PromiseLike<Response>,
    importsMaybe?: Bun.WebAssembly.Imports,
  ) => {
    const { instance } = await WebAssembly.instantiateStreaming(responseOrPromise, importsMaybe);
    return instance.exports;
  };

  test("instantiates a non-streaming response", async () => {
    const response = await fetch(simpleWasmUri);
    expect(instantiateAndGetExports(response, imports)).resolves.toHaveProperty("div");
  });

  test("instantiates a non-streaming response, without an import object", async () => {
    const response = await fetch(simplerWasmUri);
    expect(instantiateAndGetExports(response)).resolves.toHaveProperty("add");
  });

  test("instantiates a pending Promise to a non-streaming response", async () => {
    const response = await fetch(simpleWasmUri);
    const promise = Bun.sleep(100).then(() => response);
    expect(instantiateAndGetExports(promise, imports)).resolves.toHaveProperty("div");
  });

  test("instantiates a Bun.file() response", async () => {
    const path = tmpdirSync() + "/simple.wasm";
    await Bun.write(path, Buffer.from(simpleWasm, "base64"));

    const response = new Response(Bun.file(path));
    expect(instantiateAndGetExports(response, imports)).resolves.toHaveProperty("div");
  });

  test("instantiates a ReadableStream response", async () => {
    const buffer = Buffer.from(simpleWasm, "base64");
    let i = 0;
    const response = responseFromStream(async controller => {
      const chunkSize = 10;

      await Bun.sleep(10);
      controller.enqueue(buffer.subarray(i, i + chunkSize));

      i += chunkSize;
      if (i >= buffer.length) controller.close();
    });

    expect(instantiateAndGetExports(response, imports)).resolves.toHaveProperty("div");
  });

  test("instantiates a string response", async () => {
    const response = new Response(validUtf8Wasm, {
      headers: {
        "Content-Type": "application/wasm",
      },
    });

    expect(instantiateAndGetExports(response)).resolves.toHaveProperty("foo");
  });

  // Errors:

  test("doesn't instantiate a response without the correct import object", async () => {
    const response = await fetch(simpleWasmUri);
    expect(instantiateAndGetExports(response)).rejects.toThrow(
      "can't make WebAssembly.Instance because there is no imports Object and the WebAssembly.Module requires imports",
    );
  });
});
