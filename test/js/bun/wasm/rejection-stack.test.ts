import { describe, expect, test } from "bun:test";

// The engine makes these errors and rejects with them itself: in the job that has the last byte, or in a task
// that runs when the compiler threads are done. No function of the program is on the stack then, so the error
// takes its frames from the async functions that await the call.

const wasmHeaders = { "Content-Type": "application/wasm" };
const wasm = (...sections: number[][]) => new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...sections.flat()]);

const modules = {
  // The version is 9.9.9.9.
  unparsable: new Uint8Array([0, 97, 115, 109, 9, 9, 9, 9]),
  // (func (result i32)) with an empty body
  invalidFunction: wasm([1, 5, 1, 0x60, 0, 1, 0x7f], [3, 2, 1, 0], [10, 4, 1, 2, 0, 0x0b]),
  // (import "env" "f" (func))
  importsFunction: wasm([1, 4, 1, 0x60, 0, 0], [2, 9, 1, 3, 101, 110, 118, 1, 102, 0, 0]),
  // (memory 0) (data (i32.const 1) "\aa")
  dataOutOfBounds: wasm([5, 3, 1, 0, 0], [11, 7, 1, 0, 0x41, 1, 0x0b, 1, 0xaa]),
  // (import "env" "f" (func)) (start 0)
  startsWithImport: wasm([1, 4, 1, 0x60, 0, 0], [2, 9, 1, 3, 101, 110, 118, 1, 102, 0, 0], [8, 1, 0]),
  // (func unreachable) (start 0)
  startTraps: wasm([1, 4, 1, 0x60, 0, 0], [3, 2, 1, 0], [8, 1, 0], [10, 5, 1, 3, 0, 0x00, 0x0b]),
};

const responseOfBytes = (bytes: Uint8Array) => new Response(bytes, { headers: wasmHeaders });
// The stream gives the chunks, then it ends, or it fails if there is a reason.
const responseOfStream = (chunks: Uint8Array[], failure?: { reason: unknown }) =>
  new Response(
    new ReadableStream({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk) controller.enqueue(chunk);
        else if (failure) controller.error(failure.reason);
        else controller.close();
      },
    }),
    { headers: wasmHeaders },
  );

type Imports = Bun.WebAssembly.Imports | undefined;
// How the bytes reach the engine.
const compilers = {
  "WebAssembly.compile(bytes)": (bytes: Uint8Array) => WebAssembly.compile(bytes),
  "WebAssembly.compileStreaming(a Response of bytes)": (bytes: Uint8Array) =>
    WebAssembly.compileStreaming(responseOfBytes(bytes)),
  "WebAssembly.compileStreaming(a Response of a stream)": (bytes: Uint8Array) =>
    WebAssembly.compileStreaming(responseOfStream([bytes])),
};
const instantiators = {
  "WebAssembly.instantiate(bytes)": (bytes: Uint8Array, imports?: Imports) => WebAssembly.instantiate(bytes, imports),
  "WebAssembly.instantiateStreaming(a Response of bytes)": (bytes: Uint8Array, imports?: Imports) =>
    WebAssembly.instantiateStreaming(responseOfBytes(bytes), imports),
  "WebAssembly.instantiateStreaming(a Response of a stream)": (bytes: Uint8Array, imports?: Imports) =>
    WebAssembly.instantiateStreaming(responseOfStream([bytes]), imports),
};
const instantiateModule = {
  "WebAssembly.instantiate(module)": (bytes: Uint8Array, imports?: Imports) =>
    WebAssembly.instantiate(new WebAssembly.Module(bytes), imports),
};

type Run = (call: () => Promise<unknown>) => Promise<unknown>;
// What runs the jobs. A process.nextTick callback runs them below a function of Bun, which is no frame of the
// program.
const runners: Record<string, Run> = {
  "": call => call(),
  ", below a process.nextTick callback": call =>
    new Promise((resolve, reject) => process.nextTick(() => call().then(resolve, reject))),
};
const withEachRunner = <Call>(shapes: Record<string, Call>) =>
  Object.entries(shapes).flatMap(([shape, call]) =>
    Object.entries(runners).map(([where, run]) => ({ shape, where, call, run })),
  );

async function rejectionOf(call: () => Promise<unknown>, run: Run = runners[""]) {
  async function level2() {
    await call();
  }
  async function level1() {
    await level2();
  }
  try {
    await run(level1);
  } catch (error) {
    return error as any;
  }
  throw new Error("the call did not reject");
}
const listsTheAwaitingFunctions = /^[^\n]+\n {4}at async level2 \([^\n]*\)\n {4}at async level1 \(/;

describe("a rejection that the engine makes lists the async functions that await the call", () => {
  test.each(withEachRunner({ ...compilers, ...instantiators }))(
    "$shape of bytes that do not parse$where",
    async ({ call, run }) => {
      const error = await rejectionOf(() => call(modules.unparsable), run);
      expect(error).toBeInstanceOf(WebAssembly.CompileError);
      expect(error.stack).toMatch(listsTheAwaitingFunctions);
    },
  );

  test.each(withEachRunner({ ...compilers, ...instantiators }))(
    "$shape of a function that does not validate$where",
    async ({ call, run }) => {
      const error = await rejectionOf(() => call(modules.invalidFunction), run);
      expect(error).toBeInstanceOf(WebAssembly.CompileError);
      expect(error.stack).toMatch(listsTheAwaitingFunctions);
    },
  );

  test.each(withEachRunner(instantiators))(
    "$shape without the import object that the module needs$where",
    async ({ call, run }) => {
      const error = await rejectionOf(() => call(modules.importsFunction), run);
      expect(error).toBeInstanceOf(TypeError);
      expect(error.stack).toMatch(listsTheAwaitingFunctions);
    },
  );

  test.each(withEachRunner(instantiators))("$shape with an import that is no function$where", async ({ call, run }) => {
    const error = await rejectionOf(() => call(modules.importsFunction, { env: { f: 1 as any } }), run);
    expect(error).toBeInstanceOf(WebAssembly.LinkError);
    expect(error.stack).toMatch(listsTheAwaitingFunctions);
  });

  test.each(withEachRunner({ ...instantiators, ...instantiateModule }))(
    "$shape of a data segment that is out of bounds$where",
    async ({ call, run }) => {
      const error = await rejectionOf(() => call(modules.dataOutOfBounds), run);
      expect(error).toBeInstanceOf(WebAssembly.RuntimeError);
      expect(error.stack).toMatch(listsTheAwaitingFunctions);
    },
  );

  // The server sends the head and 8 of 1000 bytes. It closes the connection when the call reads the body.
  test.each(["compileStreaming", "instantiateStreaming"] as const)(
    "WebAssembly.%s of a download that the server cuts",
    async method => {
      const sockets: { end(): unknown }[] = [];
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data(socket) {
            sockets.push(socket);
            socket.write("HTTP/1.1 200 OK\r\nContent-Type: application/wasm\r\nContent-Length: 1000\r\n\r\n");
            socket.write(wasm());
            socket.flush();
          },
        },
      });
      const response = await fetch(`http://127.0.0.1:${server.port}/`);
      const error = await rejectionOf(() => {
        const promise = WebAssembly[method](response);
        for (const socket of sockets) socket.end();
        return promise;
      });

      expect(error).toBeInstanceOf(Error);
      expect(error.stack).toMatch(listsTheAwaitingFunctions);
    },
  );

  test("a handler in front of the await reads the frames", async () => {
    let seen: unknown;
    async function level2() {
      await WebAssembly.compile(modules.unparsable).catch(error => {
        seen = error.stack;
      });
    }
    async function level1() {
      await level2();
    }
    await level1();

    expect(seen).toMatch(listsTheAwaitingFunctions);
  });

  test("no frame is made up when no async function awaits the call", async () => {
    const { promise, resolve } = Promise.withResolvers<any>();
    WebAssembly.compile(modules.unparsable).catch(resolve);
    const error = await promise;

    expect(error).toBeInstanceOf(WebAssembly.CompileError);
    expect(String(error.stack)).not.toContain("at async");
  });

  // 0 allows no frame. A value that is no number turns stack traces off.
  test.each([0, "off"])("no frame is made up while Error.stackTraceLimit is %p", async limit => {
    const previous = Error.stackTraceLimit;
    Error.stackTraceLimit = limit as number;
    let error: any;
    try {
      error = await rejectionOf(() => WebAssembly.compile(modules.unparsable));
    } finally {
      Error.stackTraceLimit = previous;
    }

    expect(error).toBeInstanceOf(WebAssembly.CompileError);
    expect(String(error.stack)).not.toContain("at async");
  });
});

describe("a rejection with an error of the program leaves that error as it is", () => {
  const instantiateShapes = Object.entries({ ...instantiators, ...instantiateModule });

  test.each(instantiateShapes)("%s of an import that makes an error and throws it", async (_, instantiate) => {
    let thrown: Error | undefined;
    const error = await rejectionOf(() =>
      instantiate(modules.startsWithImport, {
        env: {
          f() {
            throw (thrown = new Error("made by the import"));
          },
        },
      }),
    );

    expect(error).toBe(thrown);
    expect(error.stack).toMatch(/^Error: made by the import\n {4}at f \(/);
  });

  test.each(instantiateShapes)("%s of a start function that traps", async (_, instantiate) => {
    const error = await rejectionOf(() => instantiate(modules.startTraps));

    expect(error).toBeInstanceOf(WebAssembly.RuntimeError);
    // The frame of the WebAssembly function.
    expect(error.stack).toMatch(/^[^\n]+\n {4}at /);
    expect(error.stack).not.toContain("at async");
  });

  // How an error that the program made before reaches the engine.
  const paths: Record<string, (reason: unknown) => Promise<unknown>> = {
    ...Object.fromEntries(
      instantiateShapes.map(([shape, instantiate]) => [
        `an import throws it in ${shape}`,
        (reason: unknown) =>
          instantiate(modules.startsWithImport, {
            env: {
              f() {
                throw reason;
              },
            },
          }),
      ]),
    ),
    "the body fails with it in WebAssembly.compileStreaming()": reason =>
      WebAssembly.compileStreaming(responseOfStream([wasm()], { reason })),
    "the body fails with it in WebAssembly.instantiateStreaming()": reason =>
      WebAssembly.instantiateStreaming(responseOfStream([wasm()], { reason })),
  };

  function madeWithoutFrames() {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 0;
    try {
      return new Error("made by the program");
    } finally {
      Error.stackTraceLimit = limit;
    }
  }
  function madeWithFrames() {
    return new Error("made by the program");
  }
  let modulesWithASyntaxError = 0;

  // What decided the stack of the error, and what shows that the error is as it was.
  const decisions: Record<string, { make: () => unknown; isAsItWas: (error: any) => void }> = {
    "frames of its own": {
      make: madeWithFrames,
      isAsItWas: error => expect(error.stack).toMatch(/^Error: made by the program\n {4}at madeWithFrames \(/),
    },
    "a stack that the program assigned": {
      make: () => Object.assign(madeWithoutFrames(), { stack: "assigned by the program" }),
      isAsItWas: error => expect(error.stack).toBe("assigned by the program"),
    },
    "no frames, and it is frozen": {
      make: () => Object.freeze(madeWithoutFrames()),
      isAsItWas: error =>
        expect({ frozen: Object.isFrozen(error), own: Object.getOwnPropertyNames(error) }).toEqual({
          frozen: true,
          own: ["message"],
        }),
    },
    "the place that the parser gave it": {
      // Only the engine's parser reads the groups of a regular expression. It makes the error when the module is
      // linked, with no function on the stack.
      make: () =>
        import(
          `data:text/javascript,export const module = ${modulesWithASyntaxError++};%0Aexport const expression = /(?<a>x)(?<a>y)/;`
        ).catch(error => error),
      isAsItWas: error => {
        expect(error).toBeInstanceOf(SyntaxError);
        expect(error.line).toBe(2);
        expect(String(error.stack)).not.toContain("at async");
      },
    },
    "frames that a collection turned into text": {
      // The function that the frames name is dead at the collection.
      make: () => {
        const error = new Function(
          "return (function madeByADeadFunction() { return new Error('made by the program'); })()",
        )();
        Bun.gc(true);
        return error;
      },
      isAsItWas: error => expect(error.stack).toMatch(/^Error: made by the program\n {4}at madeByADeadFunction \(/),
    },
  };

  test.each(
    Object.entries(decisions).flatMap(([decision, { make, isAsItWas }]) =>
      Object.entries(paths).map(([path, reject]) => ({ decision, path, make, isAsItWas, reject })),
    ),
  )("an error with $decision, when $path", async ({ make, isAsItWas, reject }) => {
    const reason = await make();
    const error = await rejectionOf(() => reject(reason));

    expect(error).toBe(reason);
    isAsItWas(error);
  });
});
