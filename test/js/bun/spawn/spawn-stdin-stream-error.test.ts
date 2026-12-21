import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import net from "node:net";

const echo = [bunExe(), "-e", "process.stdin.pipe(process.stdout)"];

function failingStream(fail: (controller: ReadableStreamDefaultController) => void) {
  let pulls = 0;
  return new ReadableStream({
    async pull(controller) {
      await Bun.sleep(0);
      if (pulls++) fail(controller);
      else controller.enqueue("before");
    },
  });
}

async function spawnWith(stdin: any, cmd = echo) {
  const calls: unknown[][] = [];
  const exit = Promise.withResolvers<void>();
  await using proc = Bun.spawn({
    cmd,
    stdin,
    stdout: "pipe",
    env: bunEnv,
    onExit(_, ...args) {
      calls.push(args);
      exit.resolve();
    },
  });
  // `exited` resolves before onExit is called.
  const [output] = await Promise.all([proc.stdout.text(), proc.exited, exit.promise]);
  return { output, calls };
}

describe.concurrent("onExit gets the error of the stream that is stdin", () => {
  const boom = new Error("boom");
  test.each([
    ["controller.error()", () => failingStream(c => c.error(boom))],
    [
      "pull() that throws",
      () =>
        failingStream(() => {
          throw boom;
        }),
    ],
    ["the body of a Response", () => new Response(failingStream(c => c.error(boom)))],
    [
      "an async iterator",
      () =>
        new Response(
          (async function* () {
            yield "before";
            throw boom;
          })(),
        ),
    ],
    [
      "a direct stream",
      () =>
        new ReadableStream({
          type: "direct",
          async pull(controller: any) {
            controller.write("before");
            await controller.flush();
            throw boom;
          },
        } as any),
    ],
  ])("%s", async (_, stream) => {
    const { output, calls } = await spawnWith(stream());
    expect(output).toBe("before");
    expect(calls).toEqual([[0, null, boom]]);
    expect(calls[0][2]).toBe(boom);
  });

  test("an error that is not an Error", async () => {
    const { calls } = await spawnWith(failingStream(c => c.error("text")));
    expect(calls).toEqual([[0, null, "text"]]);
  });

  test("controller.error() without an error", async () => {
    const { calls } = await spawnWith(failingStream(c => c.error()));
    expect(calls).toEqual([[0, null, new Error("The stream failed without an error")]]);
  });

  test("the body of a request whose client goes away", async () => {
    const result = Promise.withResolvers<Awaited<ReturnType<typeof spawnWith>>>();
    const started = Promise.withResolvers<void>();
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        if (request.method === "GET") return new Response("alive");
        result.resolve(spawnWith(request.body));
        started.resolve();
        await result.promise;
        return new Response();
      },
    });
    const client = net.connect(server.port!, "127.0.0.1");
    client.on("error", () => {});
    client.write("POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100\r\n\r\nbefore");
    await started.promise;
    client.destroy();

    const { output, calls } = await result.promise;
    expect("before").toStartWith(output);
    expect(calls).toEqual([[0, null, expect.any(Error)]]);
    expect(await (await fetch(server.url)).text()).toBe("alive");
  });
});

describe.concurrent("onExit gets no error", () => {
  test("if the stream ends", async () => {
    const { output, calls } = await spawnWith(failingStream(c => c.close()));
    expect(output).toBe("before");
    expect(calls).toEqual([[0, null, undefined]]);
  });

  test("if the process exits before the stream fails", async () => {
    let controller!: ReadableStreamDefaultController;
    const stream = new ReadableStream({ start: c => void (controller = c) });
    const { calls } = await spawnWith(stream, [bunExe(), "-e", "process.exit(0)"]);
    try {
      controller.error(new Error("boom"));
    } catch {
      // It may have been canceled.
    }
    await Bun.sleep(0);
    expect(calls).toEqual([[0, null, undefined]]);
  });

  test("if the process stops reading", async () => {
    const chunk = Buffer.alloc(256 * 1024, "x");
    const stream = new ReadableStream({
      async pull(controller) {
        await Bun.sleep(0);
        controller.enqueue(chunk);
      },
    });
    const script = "require('fs').closeSync(0); setTimeout(() => {}, 100)";
    const { calls } = await spawnWith(stream, [bunExe(), "-e", script]);
    expect(calls).toEqual([[0, null, undefined]]);
  });
});

// In a process of its own, which an unhandled rejection would reach.
test.concurrent.each([
  ["that fails later, with onExit", false, true, ["onExit boom"]],
  ["that fails later, without onExit", false, false, []],
  ["that has failed, with onExit", true, true, ["onExit boom"]],
  ["that has failed, without onExit", true, false, ["unhandled boom"]],
])("a stream %s", async (_, hasFailed, hasOnExit, expected) => {
  const script = `
    const said = [];
    process.on("unhandledRejection", error => said.push("unhandled " + error.message));
    const stdin = new ReadableStream({
      async pull(controller) {
        await Bun.sleep(0);
        controller.error(new Error("boom"));
      },
      start(controller) {
        if (${hasFailed}) controller.error(new Error("boom"));
      },
    });
    const onExit = ${hasOnExit} ? (_, code, signal, error) => said.push("onExit " + error?.message) : undefined;
    await Bun.spawn({ cmd: [process.execPath, "-e", "process.stdin.resume()"], stdin, onExit }).exited;
    await Bun.sleep(10);
    console.log(JSON.stringify(said));
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "inherit" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual(expected);
  expect(exitCode).toBe(0);
});
