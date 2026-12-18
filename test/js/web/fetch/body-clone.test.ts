import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir, tempDirWithFiles } from "harness";
import { closeSync, openSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";

test("Request with streaming body can be cloned", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue("Hello");
      controller.enqueue(" ");
      controller.enqueue("World");
      controller.close();
    },
  });

  const request = new Request("https://example.com", { method: "POST", body: stream });
  const clonedRequest = request.clone();

  const originalBody = await request.text();
  const clonedBody = await clonedRequest.text();

  expect(originalBody).toBe("Hello World");
  expect(clonedBody).toBe("Hello World");
});

test("Response with streaming body can be cloned", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue("Test");
      controller.enqueue(" ");
      controller.enqueue("Data");
      controller.close();
    },
  });

  const response = new Response(stream);
  const clonedResponse = response.clone();

  const originalBody = await response.text();
  const clonedBody = await clonedResponse.text();

  expect(originalBody).toBe("Test Data");
  expect(clonedBody).toBe("Test Data");
});

test("Request with large streaming body can be cloned", async () => {
  let largeData = "x".repeat(1024 * 1024); // 1MB of data
  let chunks: string[] = [];
  for (let chunkSize = 1024; chunkSize <= 1024 * 1024; chunkSize *= 2) {
    chunks.push(largeData.slice(0, chunkSize));
  }
  largeData = chunks.join("");
  const stream = new ReadableStream({
    start(controller) {
      for (let chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

  const request = new Request("https://example.com", { method: "POST", body: stream });
  const clonedRequest = request.clone();

  const originalBody = await request.text();
  const clonedBody = await clonedRequest.text();

  expect(originalBody).toBe(largeData);
  expect(clonedBody).toBe(largeData);
});

test("Request with large streaming body can be cloned (pull)", async () => {
  let largeData = "x".repeat(1024 * 1024); // 1MB of data
  let chunks: string[] = [];
  for (let chunkSize = 1024; chunkSize <= 1024 * 1024; chunkSize *= 2) {
    chunks.push(largeData.slice(0, chunkSize));
  }
  largeData = chunks.join("");
  const stream = new ReadableStream({
    async pull(controller) {
      await 42;
      for (let chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

  const request = new Request("https://example.com", { method: "POST", body: stream });
  const clonedRequest = request.clone();

  const originalBody = await request.text();
  const clonedBody = await clonedRequest.text();

  expect(originalBody).toBe(largeData);
  expect(clonedBody).toBe(largeData);
});

test("Response with chunked streaming body can be cloned", async () => {
  const chunks = ["Chunk1", "Chunk2", "Chunk3"];
  const stream = new ReadableStream({
    async start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      controller.close();
    },
  });

  const response = new Response(stream);
  const clonedResponse = response.clone();

  const originalBody = await response.text();
  const clonedBody = await clonedResponse.text();

  expect(originalBody).toBe(chunks.join(""));
  expect(clonedBody).toBe(chunks.join(""));
});

test("Request with streaming body can be cloned multiple times", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue("Multi");
      controller.enqueue("Clone");
      controller.enqueue("Test");
      controller.close();
    },
  });

  const request = new Request("https://example.com", { method: "POST", body: stream });
  const clonedRequest1 = request.clone();
  const clonedRequest2 = request.clone();

  const originalBody = await request.text();
  const clonedBody1 = await clonedRequest1.text();
  const clonedBody2 = await clonedRequest2.text();

  expect(originalBody).toBe("MultiCloneTest");
  expect(clonedBody1).toBe("MultiCloneTest");
  expect(clonedBody2).toBe("MultiCloneTest");
});

test("Request with string body can be cloned", async () => {
  const body = "Hello, world!";
  const request = new Request("https://example.com", { method: "POST", body });
  const clonedRequest = request.clone();

  const originalBody = await request.text();
  const clonedBody = await clonedRequest.text();

  expect(originalBody).toBe(body);
  expect(clonedBody).toBe(body);
});

test("Response with string body can be cloned", async () => {
  const body = "Hello, world!";
  const response = new Response(body);
  const clonedResponse = response.clone();

  const originalBody = await response.text();
  const clonedBody = await clonedResponse.text();

  expect(originalBody).toBe(body);
  expect(clonedBody).toBe(body);
});

test("Request with ArrayBuffer body can be cloned", async () => {
  const body = new ArrayBuffer(8);
  new Uint8Array(body).set([1, 2, 3, 4, 5, 6, 7, 8]);
  const request = new Request("https://example.com", { method: "POST", body });
  const clonedRequest = request.clone();

  const originalBody = new Uint8Array(await request.arrayBuffer());
  const clonedBody = new Uint8Array(await clonedRequest.arrayBuffer());

  expect(originalBody).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  expect(clonedBody).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
});

test("Response with ArrayBuffer body can be cloned", async () => {
  const body = new ArrayBuffer(8);
  new Uint8Array(body).set([1, 2, 3, 4, 5, 6, 7, 8]);
  const response = new Response(body);
  const clonedResponse = response.clone();

  const originalBody = new Uint8Array(await response.arrayBuffer());
  const clonedBody = new Uint8Array(await clonedResponse.arrayBuffer());

  expect(originalBody).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  expect(clonedBody).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
});

test("Request with Uint8Array body can be cloned", async () => {
  const body = new Uint8Array([1, 2, 3, 4, 5]);
  const request = new Request("https://example.com", { method: "POST", body });
  const clonedRequest = request.clone();

  const originalBody = new Uint8Array(await request.arrayBuffer());
  const clonedBody = new Uint8Array(await clonedRequest.arrayBuffer());

  expect(originalBody).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  expect(clonedBody).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
});

test("Response with Uint8Array body can be cloned", async () => {
  const body = new Uint8Array([1, 2, 3, 4, 5]);
  const response = new Response(body);
  const clonedResponse = response.clone();

  const originalBody = new Uint8Array(await response.arrayBuffer());
  const clonedBody = new Uint8Array(await clonedResponse.arrayBuffer());

  expect(originalBody).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  expect(clonedBody).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
});

test("Request with mixed body types can be cloned", async () => {
  const bodies = [
    "Hello, world!",
    new ArrayBuffer(8),
    new Uint8Array([1, 2, 3, 4, 5]),
    new ReadableStream({
      start(controller) {
        controller.enqueue("Stream");
        controller.close();
      },
    }),
  ];

  for (const body of bodies) {
    const request = new Request("https://example.com", { method: "POST", body });
    const clonedRequest = request.clone();

    let originalBody, clonedBody;

    if (typeof body === "string") {
      originalBody = await request.text();
      clonedBody = await clonedRequest.text();
    } else {
      originalBody = new Uint8Array(await request.arrayBuffer());
      clonedBody = new Uint8Array(await clonedRequest.arrayBuffer());
    }

    expect(originalBody).toEqual(clonedBody);
  }
});

test("Response with mixed body types can be cloned", async () => {
  const bodies = [
    "Hello, world!",
    new ArrayBuffer(8),
    new Uint8Array([1, 2, 3, 4, 5]),
    new ReadableStream({
      start(controller) {
        controller.enqueue("Stream");
        controller.close();
      },
    }),
  ];

  for (const body of bodies) {
    const response = new Response(body);
    const clonedResponse = response.clone();

    let originalBody, clonedBody;

    if (typeof body === "string") {
      originalBody = await response.text();
      clonedBody = await clonedResponse.text();
    } else {
      originalBody = new Uint8Array(await response.arrayBuffer());
      clonedBody = new Uint8Array(await clonedResponse.arrayBuffer());
    }

    expect(originalBody).toEqual(clonedBody);
  }
});

test("Request with non-ASCII string body can be cloned", async () => {
  const body = "Hello, 世界! 🌍 Здравствуй, мир!";
  const request = new Request("https://example.com", { method: "POST", body });
  const clonedRequest = request.clone();

  const originalBody = await request.text();
  const clonedBody = await clonedRequest.text();

  expect(originalBody).toBe(body);
  expect(clonedBody).toBe(body);
});

test("Response with non-ASCII string body can be cloned", async () => {
  const body = "こんにちは、世界! 🌎 Bonjour, le monde!";
  const response = new Response(body);
  const clonedResponse = response.clone();

  const originalBody = await response.text();
  const clonedBody = await clonedResponse.text();

  expect(originalBody).toBe(body);
  expect(clonedBody).toBe(body);
});

test("Request with streaming non-ASCII body can be cloned", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue("Hello, ");
      controller.enqueue("世界");
      controller.enqueue("! 🌏 ");
      controller.enqueue("Olá, mundo!");
      controller.close();
    },
  });

  const request = new Request("https://example.com", { method: "POST", body: stream });
  const clonedRequest = request.clone();

  const originalBody = await request.text();
  const clonedBody = await clonedRequest.text();

  expect(originalBody).toBe("Hello, 世界! 🌏 Olá, mundo!");
  expect(clonedBody).toBe("Hello, 世界! 🌏 Olá, mundo!");
});

test("Response with streaming non-ASCII body can be cloned", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue("Здравствуй, ");
      controller.enqueue("мир");
      controller.enqueue("! 🌍 ");
      controller.enqueue("Hola, mundo!");
      controller.close();
    },
  });

  const response = new Response(stream);
  const clonedResponse = response.clone();

  const originalBody = await response.text();
  const clonedBody = await clonedResponse.text();

  expect(originalBody).toBe("Здравствуй, мир! 🌍 Hola, mundo!");
  expect(clonedBody).toBe("Здравствуй, мир! 🌍 Hola, mundo!");
});

test("Request with mixed non-ASCII body types can be cloned", async () => {
  const bodies = [
    "Hello, 世界! 🌍",
    new TextEncoder().encode("こんにちは、世界! 🌎"),
    new ReadableStream({
      start(controller) {
        controller.enqueue("Здравствуй, ");
        controller.enqueue("мир");
        controller.enqueue("! 🌏");
        controller.close();
      },
    }),
  ];

  for (const body of bodies) {
    const request = new Request("https://example.com", { method: "POST", body });
    const clonedRequest = request.clone();

    let originalBody, clonedBody;

    if (typeof body === "string") {
      originalBody = await request.text();
      clonedBody = await clonedRequest.text();
    } else if (body instanceof Uint8Array) {
      originalBody = new TextDecoder().decode(await request.arrayBuffer());
      clonedBody = new TextDecoder().decode(await clonedRequest.arrayBuffer());
    } else {
      originalBody = await request.text();
      clonedBody = await clonedRequest.text();
    }

    expect(originalBody).toEqual(clonedBody);
  }
});

test("ReadableStream with mixed content (starting with string) can be converted to text", async () => {
  const mixedContent = [
    "Hello, 世界! 🌍",
    new Uint8Array([240, 159, 140, 141]), // 🌍 emoji
    new ArrayBuffer(4),
    "Здравствуй, мир!",
  ];

  let index = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      await 1; // Delay in a microtask
      if (index < mixedContent.length) {
        controller.enqueue(mixedContent[index++]);
      } else {
        controller.close();
      }
    },
  });

  const text = await stream.text();
  expect(typeof text).toBe("string");
  expect(text).toContain("Hello, 世界!");
  expect(text).toContain("🌍");
  expect(text).toContain("Здравствуй, мир!");
});

test("ReadableStream with mixed content (starting with Uint8Array) can be converted to ArrayBuffer", async () => {
  const mixedContent = [
    new Uint8Array([72, 101, 108, 108, 111]), // "Hello" in ASCII
    "世界! 🌍",
    new ArrayBuffer(4),
    "Здравствуй, мир!",
  ];

  let index = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      await 1; // Delay in a microtask
      if (index < mixedContent.length) {
        controller.enqueue(mixedContent[index++]);
      } else {
        controller.close();
      }
    },
  });

  const arrayBuffer = await Bun.readableStreamToArrayBuffer(stream);
  expect(arrayBuffer).toBeInstanceOf(ArrayBuffer);
  const text = new TextDecoder().decode(arrayBuffer);
  expect(text).toContain("Hello");
  expect(text).toContain("世界!");
  expect(text).toContain("🌍");
  expect(text).toContain("Здравствуй, мир!");
});

test("ReadableStream with mixed content (starting with ArrayBuffer) can be converted to Uint8Array", async () => {
  const mixedContent = [
    new ArrayBuffer(4),
    "Hello, 世界! 🌍",
    new Uint8Array([240, 159, 140, 141]), // 🌍 emoji
    "Здравствуй, мир!",
  ];

  let index = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      await 1; // Delay in a microtask
      if (index < mixedContent.length) {
        controller.enqueue(mixedContent[index++]);
      } else {
        controller.close();
      }
    },
  });

  const uint8Array = await Bun.readableStreamToBytes(stream);
  expect(uint8Array).toBeInstanceOf(Uint8Array);
  const text = new TextDecoder().decode(uint8Array);
  expect(text).toContain("Hello, 世界!");
  expect(text).toContain("🌍");
  expect(text).toContain("Здравствуй, мир!");
});

test("ReadableStream with mixed content (starting with string) can be converted to ArrayBuffer using Response", async () => {
  const mixedContent = [
    "Hello, ",
    "世界! ",
    new Uint8Array([240, 159, 140, 141]), // 🌍 emoji
    "Здравствуй, мир!",
  ];

  let index = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      await 1; // Delay in a microtask
      if (index < mixedContent.length) {
        controller.enqueue(mixedContent[index++]);
      } else {
        controller.close();
      }
    },
  });

  const response = new Response(stream);
  const arrayBuffer = await response.arrayBuffer();
  expect(arrayBuffer).toBeInstanceOf(ArrayBuffer);
  const text = new TextDecoder().decode(arrayBuffer);
  expect(text).toContain("Hello");
  expect(text).toContain("世界!");
  expect(text).toContain("🌍");
  expect(text).toContain("Здравствуй, мир!");
});

test("ReadableStream with mixed content (starting with ArrayBuffer) can be converted to Uint8Array using Response", async () => {
  const mixedContent = [
    new ArrayBuffer(4),
    "Hello, 世界! 🌍",
    new Uint8Array([240, 159, 140, 141]), // 🌍 emoji
    "Здравствуй, мир!",
  ];

  let index = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      await 1; // Delay in a microtask
      if (index < mixedContent.length) {
        controller.enqueue(mixedContent[index++]);
      } else {
        controller.close();
      }
    },
  });

  const response = new Response(stream);
  const uint8Array = await response.bytes();
  expect(uint8Array).toBeInstanceOf(Uint8Array);
  const text = new TextDecoder().decode(uint8Array);
  expect(text).toStartWith("\0\0\0\0");
  expect(text).toContain("Hello, 世界!");
  expect(text).toContain("🌍");
  expect(text).toContain("Здравствуй, мир!");
});

// On purpose, and unlike the spec: a copy of each chunk costs the size of the body for each clone.
test.each(["Request", "Response"])(
  "%s.clone(): the cloned branch receives the same chunk object, not a copy",
  async kind => {
    const backing = new Uint8Array(1 << 20);
    const chunk = backing.subarray(17, 17 + 64);
    chunk.fill(7);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(chunk);
        controller.close();
      },
    });

    const target =
      kind === "Request" ? new Request("https://example.com", { method: "POST", body: stream }) : new Response(stream);
    const clone = target.clone();

    const [originalBytes, clonedRead] = await Promise.all([target.bytes(), clone.body!.getReader().read()]);
    const clonedChunk = clonedRead.value as Uint8Array<ArrayBuffer>;

    expect(originalBytes).toEqual(chunk);
    expect(clonedChunk).toBe(chunk);
    expect(clonedChunk.buffer).toBe(backing.buffer);
  },
);

describe("the bodies of a clone chain share each chunk", () => {
  const chunk = new Uint8Array([1, 2, 3]);
  const makeStream = () =>
    new ReadableStream({
      start(controller) {
        controller.enqueue(chunk);
        controller.close();
      },
    });
  const readers: [string, (stream: ReadableStream) => Promise<Uint8Array>][] = [
    ["reader.read()", async stream => (await stream.getReader().read()).value],
    [
      "for await",
      async stream => {
        for await (const chunk of stream) return chunk;
        throw new Error("The stream had no chunk.");
      },
    ],
    [
      "pipeTo()",
      async stream => {
        const chunks: Uint8Array[] = [];
        await stream.pipeTo(new WritableStream({ write: chunk => void chunks.push(chunk) }));
        return chunks[0];
      },
    ],
    ["reader.readMany()", async stream => (await (stream.getReader() as any).readMany()).value[0]],
    ["Bun.readableStreamToArray()", async stream => (await Bun.readableStreamToArray(stream))[0]],
    ["tee()", async stream => (await stream.tee()[1].getReader().read()).value],
  ];
  test.each(readers)("%s", async (_, readFirstChunk) => {
    const original = new Request("https://example.com", { method: "POST", body: makeStream() });
    const clone = original.clone();
    const bodies = [original, clone, clone.clone(), new Request("https://example.com/other", original)];
    const chunks = await Promise.all(bodies.map(({ body }) => readFirstChunk(body!)));
    expect(chunks.map(it => it === chunk)).toEqual([true, true, true, true]);
  });

  test("a chunk that isn't bytes is passed through", async () => {
    const chunks = ["text", { a: 1 }, () => {}];
    const clone = new Response(
      new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      }),
    ).clone();
    const values = await Bun.readableStreamToArray(clone.body!);
    expect(values.length).toBe(3);
    for (let i = 0; i < chunks.length; i++) expect(values[i]).toBe(chunks[i]);
  });

  test("like the branches of ReadableStream.prototype.tee()", async () => {
    const [a, b] = makeStream().tee();
    expect((await b.getReader().read()).value).toBe((await a.getReader().read()).value);
  });
});

test("fetch().clone(): chunks buffered for the unread clone share the original branch's buffers", async () => {
  const total = 8 * 1024 * 1024;
  const chunk = new Uint8Array(64 * 1024).fill(42);
  await using server = Bun.serve({
    port: 0,
    fetch() {
      let sent = 0;
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (sent >= total) return controller.close();
            controller.enqueue(chunk);
            sent += chunk.byteLength;
          },
        }),
      );
    },
  });

  const response = await fetch(server.url);
  const clone = response.clone();

  const r0 = response.body!.getReader();
  const r1 = clone.body!.getReader();
  let bytes = 0;
  while (true) {
    const [a, b] = await Promise.all([r0.read(), r1.read()]);
    if (a.done) {
      expect(b.done).toBe(true);
      break;
    }
    expect(b.value).toBe(a.value);
    bytes += a.value!.byteLength;
  }
  expect(bytes).toBe(total);
});

// clone() on a locked-stream body must throw a single catchable TypeError.
// It must not also report the error as uncaught: that sets exit code 1 and
// clears the pending exception even though the user handled the throw.
test.each(["Request", "Response"])(
  "%s.clone() on a locked stream body throws a catchable TypeError and does not fail the process",
  async kind => {
    const construct =
      kind === "Request"
        ? `new Request("http://example.com/", { method: "POST", body: stream, duplex: "half" })`
        : `new Response(stream)`;
    const script = `
      const stream = new ReadableStream({ start() {} });
      const target = ${construct};
      target.body.getReader(); // lock the body stream
      try {
        target.clone();
        console.log("no throw");
      } catch (e) {
        console.log("caught " + e.constructor.name + ": " + e.message);
      }
      // Give the event loop a turn so a deferred error report would surface.
      await new Promise(resolve => setImmediate(resolve));
      console.log("done");
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
      stdout: ["caught TypeError: Body is disturbed or locked", "done"],
      stderr: "",
      exitCode: 0,
    });
  },
);

// clone()'s usability check now fires before the stream is teed, so the
// readableStreamTee C++ bridge's exception propagation (which used to be
// covered by the test above) is exercised via `new Request(lockedRequest)`,
// which still tees. It must throw a single catchable TypeError, not also
// report it as uncaught (exit code 1) or surface a bogus follow-up error.
test("new Request(request) with a locked stream body throws a catchable TypeError from the tee and does not fail the process", async () => {
  const script = `
    const stream = new ReadableStream({ start() {} });
    const source = new Request("http://example.com/", { method: "POST", body: stream, duplex: "half" });
    source.body.getReader(); // lock the body stream
    try {
      new Request(source);
      console.log("no throw");
    } catch (e) {
      console.log("caught " + e.constructor.name + ": " + e.message);
    }
    // Give the event loop a turn so a deferred error report would surface.
    await new Promise(resolve => setImmediate(resolve));
    console.log("done");
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
    stdout: ["caught TypeError: Invalid state: ReadableStream is locked", "done"],
    stderr: "",
    exitCode: 0,
  });
});

test("new Request(request) has a used body while a reader holds the body of a request made from a string", async () => {
  const source = new Request("http://example.com/", { method: "POST", body: "body" });
  source.body!.getReader();
  const copy = new Request(source);
  expect(copy.bodyUsed).toBe(true);
  expect(await copy.text().catch(error => error)).toBeInstanceOf(TypeError);
});

// https://fetch.spec.whatwg.org/#dom-request-clone (step 1)
// https://fetch.spec.whatwg.org/#dom-response-clone (step 1)
// clone() must throw a TypeError when "this is unusable": the body is non-null
// and its stream is disturbed or locked. Without the check, the clone of a
// consumed body "succeeds" and silently carries an empty body.
describe("clone() throws when the body is disturbed or locked", () => {
  function expectUnusable(target: Request | Response) {
    expect(() => target.clone()).toThrow(TypeError);
    expect(() => target.clone()).toThrow("Body is disturbed or locked");
  }

  test("Request: consumed string body", async () => {
    const request = new Request("http://example.com/", { method: "POST", body: "hello world" });
    await request.text();
    expectUnusable(request);
  });

  test("Request: consumed user ReadableStream body", async () => {
    const request = new Request("http://example.com/", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("hello"));
          controller.close();
        },
      }),
    });
    await request.text();
    expectUnusable(request);
  });

  test("Request: consumed FormData body", async () => {
    const form = new FormData();
    form.append("name", "value");
    const request = new Request("http://example.com/", { method: "POST", body: form });
    await request.text();
    expectUnusable(request);
  });

  test("Request: locked body (reader acquired, never read)", () => {
    const request = new Request("http://example.com/", { method: "POST", body: "hello world" });
    request.body!.getReader();
    expectUnusable(request);
  });

  test("Request: read in flight on a stream body", async () => {
    let controller!: ReadableStreamDefaultController;
    const request = new Request("http://example.com/", {
      method: "POST",
      body: new ReadableStream({
        start(c) {
          controller = c;
        },
      }),
    });
    const pending = request.text();
    expectUnusable(request);
    // The original read must still complete after the rejected clone.
    controller.enqueue(new TextEncoder().encode("hello"));
    controller.close();
    expect(await pending).toBe("hello");
  });

  test("Response: consumed string body", async () => {
    const response = new Response("hello world");
    await response.text();
    expectUnusable(response);
  });

  test("Response: consumed Blob body", async () => {
    const response = new Response(new Blob(["hello world"]));
    await response.arrayBuffer();
    expectUnusable(response);
  });

  test("Response: consumed user ReadableStream body", async () => {
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("hello"));
          controller.close();
        },
      }),
    );
    await response.text();
    expectUnusable(response);
  });

  test("Response: locked body (reader acquired, never read)", () => {
    const response = new Response("hello world");
    response.body!.getReader();
    expectUnusable(response);
  });

  test("Response: fetch() response disturbed by a reader", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch: () => new Response("hello from server"),
    });
    const response = await fetch(server.url);
    const reader = response.body!.getReader();
    await reader.read();
    expectUnusable(response);
  });

  test("Bun.serve: clone() of an already-read incoming request throws", async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const original = await req.text();
        try {
          req.clone();
          resolve(`no throw (original=${JSON.stringify(original)})`);
        } catch (e) {
          resolve(`${(e as Error).constructor.name}: ${(e as Error).message}`);
        }
        return new Response("ok");
      },
    });
    await fetch(server.url, { method: "POST", body: "hello" });
    expect(await promise).toBe("TypeError: Body is disturbed or locked");
  });

  test("Bun.serve: clone() of an unread incoming request still works", async () => {
    const { promise, resolve, reject } = Promise.withResolvers<string[]>();
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        try {
          const cloned = req.clone();
          resolve(await Promise.all([req.text(), cloned.text()]));
        } catch (e) {
          reject(e);
        }
        return new Response("ok");
      },
    });
    await fetch(server.url, { method: "POST", body: "hello" });
    expect(await promise).toEqual(["hello", "hello"]);
  });

  // `routes:` handlers receive a BunRequest subclass whose own `clone` is a
  // separate native entry point (BunRequest::clone) from
  // Request.prototype.clone; it must run the same usability check.
  test("Bun.serve routes: clone() of an already-read BunRequest throws", async () => {
    const results: string[] = [];
    const handler = async (req: Request) => {
      await req.text();
      try {
        const cloned = req.clone();
        results.push(`no throw, clone.text()=${JSON.stringify(await cloned.text())}`);
      } catch (e) {
        results.push(`${(e as Error).constructor.name}: ${(e as Error).message}`);
      }
      return new Response("ok");
    };
    await using server = Bun.serve({
      port: 0,
      routes: { "/param/:id": handler, "/static": handler },
    });
    await fetch(new URL("/param/1", server.url), { method: "POST", body: "hello" });
    await fetch(new URL("/static", server.url), { method: "POST", body: "hello" });
    expect(results).toEqual(["TypeError: Body is disturbed or locked", "TypeError: Body is disturbed or locked"]);
  });

  test("Bun.serve routes: clone() of an unread BunRequest still works", async () => {
    const results: string[][] = [];
    await using server = Bun.serve({
      port: 0,
      routes: {
        "/param/:id": async (req: Request) => {
          const cloned = req.clone();
          results.push(await Promise.all([req.text(), cloned.text()]));
          return new Response("ok");
        },
      },
    });
    await fetch(new URL("/param/1", server.url), { method: "POST", body: "hello" });
    expect(results).toEqual([["hello", "hello"]]);
  });

  test("clone() still succeeds on a null body", () => {
    expect(new Request("http://example.com/").clone().body).toBeNull();
    expect(new Response(null).clone().body).toBeNull();
  });

  test("clone() still succeeds after the body getter materialized a stream", async () => {
    // Accessing .body locks nothing and disturbs nothing; clone must work.
    const response = new Response("hello world");
    expect(response.body!.locked).toBe(false);
    const cloned = response.clone();
    expect(await Promise.all([response.text(), cloned.text()])).toEqual(["hello world", "hello world"]);
  });
});

// hono's app.mount() copies the request with `new Request(url, request)`, also after a middleware has read the body.
test("a copy of a used Request has its method and headers and an empty body", async () => {
  const used = new Request("http://example.com/sub/x", { method: "POST", body: "once", headers: { "x-a": "1" } });
  await used.text();
  for (const copy of [new Request("http://example.com/x", used), new Request(used)]) {
    expect([copy.method, copy.headers.get("x-a"), copy.bodyUsed, await copy.text()]).toEqual(["POST", "1", false, ""]);
  }
  expect(new Request("http://example.com/x", used).url).toBe("http://example.com/x");

  await using server = Bun.serve({
    port: 0,
    fetch: async req => new Response(`${req.method} ${JSON.stringify(await req.text())}`),
  });
  const sent = new Request(server.url as any, { method: "POST", body: "once" });
  await sent.text();
  expect(await (await server.fetch(sent)).text()).toBe('POST ""');
});

test("new Request(request, init) copies an empty body instead of sharing the stream", async () => {
  const source = new Request("http://example.com/", { method: "POST", body: "" });
  const copy = new Request(source, {});
  expect(copy.body).not.toBe(source.body);
  expect(await Promise.all([source.text(), copy.text()])).toEqual(["", ""]);

  const response = new Response("");
  const fromResponse = new Request("http://example.com/", response);
  expect(await Promise.all([response.text(), fromResponse.text()])).toEqual(["", ""]);
});

// https://fetch.spec.whatwg.org/#concept-body-clone: clone() tees the body
// stream and *replaces* this's body stream with one tee branch. If `.body`
// was observed before the clone, the original's `.body` must become a fresh
// branch carrying every byte; the pre-clone stream object becomes the (now
// locked) tee source. The `if (res.body) { cache.put(res.clone()); use
// res.body }` middleware shape depends on this.
describe.concurrent("clone() after `.body` was observed returns a fresh tee branch for both sides", () => {
  async function drain(stream: ReadableStream<Uint8Array>): Promise<number> {
    let n = 0;
    for await (const chunk of stream) n += chunk.byteLength;
    return n;
  }

  type Observed = { before: ReadableStream; after: ReadableStream; cloned: Request | Response };

  function observeThenClone(target: Request | Response): Observed {
    const before = target.body!;
    expect(before.locked).toBe(false);
    expect(target.bodyUsed).toBe(false);

    const cloned = target.clone() as Request | Response;
    const after = target.body!;

    // Spec: .body is a new tee branch; the pre-clone stream is the tee
    // source and is now locked.
    expect(after).not.toBe(before);
    expect(before.locked).toBe(true);
    expect(target.bodyUsed).toBe(false);
    return { before, after, cloned };
  }

  async function checkBytes({ after, cloned }: Observed, n: number) {
    const [origBytes, cloneBytes] = await Promise.all([drain(after), drain(cloned.body!)]);
    expect({ origBytes, cloneBytes }).toEqual({ origBytes: n, cloneBytes: n });
  }

  // Each body type hits a different internal representation at clone() time:
  //   - fetch() with the full body buffered → InternalBlob, then .body
  //     materializes a Blob-backed stream (the reported bug)
  //   - new Response(string) → WTFStringImpl, then .body materializes a
  //     Blob-backed stream
  //   - new Response(Uint8Array) → Blob, then .body materializes a
  //     Blob-backed stream
  //   - new Response(ReadableStream) → Locked with a user stream already
  //     rooted in the JS-side stream slot
  //   - new Response(Bun.file()) → Blob over a file store, then .body
  //     materializes a file-backed stream
  //   - new Response(Bun.file().stream()) → Locked with an unread
  //     file-backed stream
  const N = 8192;
  const payload = Buffer.alloc(N, "a");
  const fileDir = tempDirWithFiles("body-clone-observe", { "payload.bin": payload });
  const cases: Array<[string, () => Promise<Request | Response>]> = [
    ["Response with a Bun.file() body", async () => new Response(Bun.file(join(fileDir, "payload.bin")))],
    [
      "Response with a Bun.file() stream body",
      async () => new Response(Bun.file(join(fileDir, "payload.bin")).stream()),
    ],
    [
      "fetch() Response with a buffered body",
      async () => {
        // `using` on the outer server closes it after fetch() returns; the
        // whole body has been received by then.
        await using server = Bun.serve({
          port: 0,
          fetch: () => new Response(payload, { headers: { "content-length": String(N) } }),
        });
        return await fetch(server.url);
      },
    ],
    ["Response with a string body", async () => new Response(payload.toString("latin1"))],
    ["Response with a Uint8Array body", async () => new Response(payload)],
    [
      "Response with a user ReadableStream body",
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(Uint8Array.from(payload));
              controller.close();
            },
          }),
        ),
    ],
    [
      "Request with a string body",
      async () =>
        new Request("http://example.com/", {
          method: "POST",
          body: payload.toString("latin1"),
        }),
    ],
    [
      "Request with a user ReadableStream body",
      async () =>
        new Request("http://example.com/", {
          method: "POST",
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(Uint8Array.from(payload));
              controller.close();
            },
          }),
          duplex: "half",
        }),
    ],
  ];

  for (const [label, make] of cases) {
    test(`${label}: reading .body after observe+clone yields the full payload on both sides`, async () => {
      await checkBytes(observeThenClone(await make()), N);
    });

    test(`${label}: .text() after observe+clone yields the full payload on both sides`, async () => {
      const target = await make();
      void target.body; // observe only; no reader, no lock
      const cloned = target.clone();
      const [origText, cloneText] = await Promise.all([target.text(), cloned.text()]);
      expect(origText.length).toBe(N);
      expect(cloneText.length).toBe(N);
    });
  }

  // `routes:` handlers receive a BunRequest subclass whose own `clone` is a
  // separate native entry point (BunRequest::clone); it
  // must repoint the source's cached `.body` the same way.
  test("Bun.serve routes: BunRequest observe+clone yields a fresh tee branch carrying the full payload", async () => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    await using server = Bun.serve({
      port: 0,
      routes: {
        "/p/:id": async (req: Request) => {
          try {
            await checkBytes(observeThenClone(req), N);
            resolve();
          } catch (e) {
            reject(e);
          }
          return new Response("ok");
        },
      },
    });
    await fetch(new URL("/p/1", server.url), { method: "POST", body: payload });
    await promise;
  });

  test("fetch() Response: second clone after observe still yields full payload", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch: () => new Response(payload),
    });
    const response = await fetch(server.url);
    void response.body;
    const c1 = response.clone();
    void response.body;
    const c2 = response.clone();
    const [orig, b1, b2] = await Promise.all([drain(response.body!), drain(c1.body!), drain(c2.body!)]);
    expect({ orig, b1, b2 }).toEqual({ orig: N, b1: N, b2: N });
  });
});

// The two-arg `new Request(src, init)` constructor tees the source body via a
// separate path from single-arg / .clone(); with a user ReadableStream body
// (migrated into the source wrapper's stream cache at construction) it must
// consult that cache instead of teeing the now-empty native slot, or the
// derived request's body is a branch of a disconnected stream and reads hang.
// After the tee, the source's cached stream must also be repointed to its own
// branch so reading the source still works.
test("new Request(src, init) with a user ReadableStream body: both derived and source read the bytes", async () => {
  const stream = () =>
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });
  const make = () => new Request("http://example.com/", { method: "POST", body: stream(), duplex: "half" });
  const bytes = async (r: Request | Response) => [...new Uint8Array(await r.arrayBuffer())];

  const twoArgSrc = make();
  const twoArg = new Request(twoArgSrc, { headers: { "x-a": "1" } });
  const oneArgSrc = make();
  const oneArg = new Request(oneArgSrc);
  // Bun extension: a Response as the second argument contributes its body via
  // the sibling Response-source branch in construct_into.
  const responseSrc = new Response(stream());
  // Bun accepts a Response as init
  const fromResponse = new Request("http://example.com/", responseSrc);
  expect({
    twoArg: { derived: await bytes(twoArg), src: await bytes(twoArgSrc) },
    oneArg: { derived: await bytes(oneArg), src: await bytes(oneArgSrc) },
    fromResponse: { derived: await bytes(fromResponse), src: await bytes(responseSrc) },
  }).toEqual({
    twoArg: { derived: [1, 2, 3], src: [1, 2, 3] },
    oneArg: { derived: [1, 2, 3], src: [1, 2, 3] },
    fromResponse: { derived: [1, 2, 3], src: [1, 2, 3] },
  });
});

// The readers and Bun.serve move an unread Bun.file()/Blob stream back into
// the Blob it came from, type included. clone() must do the same instead of
// teeing it into two plain JS streams, or the clone (and, once `.body` was
// observed, the original too) answers differently from an un-cloned body.
describe("clone() of a body over an unread native stream keeps the Blob behind it", () => {
  const dir = tempDirWithFiles("body-clone-type", { "page.html": "<p>hi</p>" });
  const file = () => Bun.file(join(dir, "page.html"));
  const typed = () => new Blob(["<p>hi</p>"], { type: "text/html;charset=utf-8" });

  async function typesAndText(original: Request | Response) {
    const clone = original.clone();
    const [a, b] = await Promise.all([original.blob(), clone.blob()]);
    return { original: [a.type, await a.text()], clone: [b.type, await b.text()] };
  }
  const expected = {
    original: ["text/html;charset=utf-8", "<p>hi</p>"],
    clone: ["text/html;charset=utf-8", "<p>hi</p>"],
  };

  test("Response over Bun.file().stream()", async () => {
    expect(await typesAndText(new Response(file().stream()))).toEqual(expected);
  });

  test("Request over Bun.file().stream()", async () => {
    expect(await typesAndText(new Request("http://example.com/", { method: "POST", body: file().stream() }))).toEqual(
      expected,
    );
  });

  test("Response over Bun.file() after .body was observed", async () => {
    const response = new Response(file());
    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(await typesAndText(response)).toEqual(expected);
  });

  test("Response over a typed Blob after .body was observed", async () => {
    const response = new Response(typed());
    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(await typesAndText(response)).toEqual(expected);
  });

  test("the stream given to the constructor is locked after clone() and .body is a fresh stream", async () => {
    const stream = file().stream();
    const response = new Response(stream);
    expect(response.body).toBe(stream);
    const clone = response.clone();
    expect(stream.locked).toBe(true);
    expect(response.body).not.toBe(stream);
    expect(await Promise.all([response.text(), clone.text()])).toEqual(["<p>hi</p>", "<p>hi</p>"]);
  });

  test("Bun.serve sends the file's Content-Type for a cloned Response over Bun.file().stream()", async () => {
    await using server = Bun.serve({
      port: 0,
      fetch: req =>
        new URL(req.url).pathname === "/clone"
          ? (new Response(file().stream()).clone() as Response)
          : new Response(file().stream()),
    });
    const results: Record<string, [string | null, string]> = {};
    for (const path of ["/direct", "/clone"]) {
      const res = await fetch(new URL(path, server.url));
      results[path] = [res.headers.get("content-type"), await res.text()];
    }
    expect(results).toEqual({
      "/direct": ["text/html;charset=utf-8", "<p>hi</p>"],
      "/clone": ["text/html;charset=utf-8", "<p>hi</p>"],
    });
  });

  // A pipe yields its bytes once, so two Blobs over it would compete for
  // them. A body over such a store is read as one stream and teed instead,
  // whether it was given as a stream or as the Blob itself, and both bodies
  // see the whole input.
  async function cloneInChild(bodyExpr: string, fifo?: string) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const r = new Response(${bodyExpr});
         const c = r.clone();
         const [a, b] = await Promise.all([r.text(), c.text()]);
         console.log(JSON.stringify([a, b]));`,
        ...(fifo ? [fifo] : []),
      ],
      env: bunEnv,
      // A child that reads the FIFO never reads stdin and can exit before a write to it, which is EPIPE.
      stdin: fifo ? "ignore" : "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.stdin) {
      proc.stdin.write("hello ");
      await proc.stdin.flush();
      proc.stdin.write("world");
      await proc.stdin.end();
    }
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim(), stderr, exitCode };
  }
  const bothBodiesReadStdin = { stdout: `["hello world","hello world"]`, stderr: "", exitCode: 0 };

  test("a body over Bun.stdin.stream() is still teed", async () => {
    expect(await cloneInChild("Bun.stdin.stream()")).toEqual(bothBodiesReadStdin);
  });

  test("a body over Bun.stdin itself is teed, not duped", async () => {
    expect(await cloneInChild("Bun.stdin")).toEqual(bothBodiesReadStdin);
  });

  // Reads of one fd share its offset, so the second Blob would start where the first one ended.
  test("a body over a regular file given by file descriptor is teed, not duped", async () => {
    const fd = openSync(join(tempDirWithFiles("body-clone-fd", { "a.txt": "hello world" }), "a.txt"), "r");
    try {
      const original = new Response(Bun.file(fd));
      const clone = original.clone();
      expect(await Promise.all([original.text(), clone.text()])).toEqual(["hello world", "hello world"]);
    } finally {
      closeSync(fd);
    }
  });

  // The same store kind reached by path: stat says it is not a regular file.
  test.skipIf(isWindows)("a body over a FIFO opened by path is still teed", async () => {
    const fifo = join(tempDirWithFiles("body-clone-fifo", {}), "body.fifo");
    expect(Bun.spawnSync({ cmd: ["mkfifo", fifo] }).exitCode).toBe(0);
    await using writer = Bun.spawn({
      cmd: ["sh", "-c", `printf 'hello world' > "$1"`, "sh", fifo],
      stdout: "ignore",
      stderr: "inherit",
    });
    expect(await cloneInChild("Bun.file(process.argv.at(-1)).stream()", fifo)).toEqual(bothBodiesReadStdin);
    expect(await writer.exited).toBe(0);
  });

  test.skipIf(isWindows)("a body over a FIFO given by path as the Blob itself is teed, not duped", async () => {
    const fifo = join(tempDirWithFiles("body-clone-fifo-blob", {}), "body.fifo");
    expect(Bun.spawnSync({ cmd: ["mkfifo", fifo] }).exitCode).toBe(0);
    await using writer = Bun.spawn({
      cmd: ["sh", "-c", `printf 'hello world' > "$1"`, "sh", fifo],
      stdout: "ignore",
      stderr: "inherit",
    });
    expect(await cloneInChild("Bun.file(process.argv.at(-1))", fifo)).toEqual(bothBodiesReadStdin);
    expect(await writer.exited).toBe(0);
  });

  // The body shares its store with the Bun.file() it was made from. A stat cached
  // there is what `size`, `lastModified`, `exists()` and a later `.body` answer from.
  describe("clone() of a Bun.file() body does not change what the Bun.file() answers", () => {
    const post = (body: Bun.BunFile) => new Request("http://example.com/", { method: "POST", body });
    const cloners: Array<[string, (file: Bun.BunFile) => unknown]> = [
      ["Response.clone()", file => new Response(file).clone()],
      ["Request.clone()", file => post(file).clone()],
      ["new Request(request)", file => new Request(post(file))],
      ["new Request(request, init)", file => new Request(post(file), { headers: { "x-test": "1" } })],
      // Bun takes a Response as init and clones its body.
      ["new Request(url, response)", file => new Request("http://example.com/", new Response(file))],
    ];

    async function afterClone<T>(
      clone: (file: Bun.BunFile) => unknown,
      change: (path: string) => void,
      read: (file: Bun.BunFile) => T | Promise<T>,
    ) {
      const path = join(tempDirWithFiles("body-clone-answers", { "log.txt": "12345" }), "log.txt");
      const file = Bun.file(path);
      clone(file);
      change(path);
      return await read(file);
    }
    const grow = (path: string) => writeFileSync(path, "123456789");

    test.each(cloners)("%s: size and a later body see a file that grew", async (_, clone) => {
      expect({
        size: await afterClone(clone, grow, file => file.size),
        body: await afterClone(clone, grow, file => Bun.readableStreamToText(new Response(file).body!)),
      }).toEqual({ size: 9, body: "123456789" });
    });

    test("lastModified and exists() see a file that changed", async () => {
      const clone = cloners[0][1];
      const mtime = new Date("2033-05-18T03:33:20.000Z");
      expect({
        lastModified: await afterClone(
          clone,
          path => utimesSync(path, mtime, mtime),
          file => file.lastModified,
        ),
        exists: await afterClone(clone, unlinkSync, file => file.exists()),
      }).toEqual({ lastModified: mtime.getTime(), exists: false });
    });

    test("both bodies see a file that grew", async () => {
      const path = join(tempDirWithFiles("body-clone-grew", { "log.txt": "12345" }), "log.txt");
      const original = new Response(Bun.file(path));
      const clone = original.clone();
      grow(path);
      expect(await Promise.all([original.body, clone.body].map(body => Bun.readableStreamToText(body!)))).toEqual([
        "123456789",
        "123456789",
      ]);
    });

    test("exists() sees a file that was created before the clone", async () => {
      const path = join(tempDirWithFiles("body-clone-created", {}), "later.txt");
      const file = Bun.file(path);
      expect(await file.exists()).toBe(false);
      writeFileSync(path, "12345");
      new Response(file).clone();
      expect(await file.exists()).toBe(true);
    });

    test("the size console.log prints for the clone", () => {
      const sizeOf = (change: (path: string) => void, body: (file: Bun.BunFile) => Blob) => {
        const path = join(tempDirWithFiles("body-clone-label", { "log.txt": "12345" }), "log.txt");
        const clone = new Response(body(Bun.file(path))).clone();
        change(path);
        return [Bun.inspect(clone), Bun.inspect(clone)].map(printed => printed.split("\n")[0]).join(" ");
      };
      expect({
        whole: sizeOf(
          () => {},
          file => file,
        ),
        slice: sizeOf(
          () => {},
          file => file.slice(1, 4),
        ),
        grew: sizeOf(grow, file => file),
        deleted: sizeOf(unlinkSync, file => file),
      }).toEqual({
        whole: "Response (5 bytes) { Response (5 bytes) {",
        slice: "Response (3 bytes) { Response (3 bytes) {",
        grew: "Response (9 bytes) { Response (9 bytes) {",
        deleted: "Response { Response {",
      });
    });

    // procfs reports `st_size == 0` for a file that has content, so with that stat cached all three read "".
    test.skipIf(!isLinux)("a procfs file is read whole", async () => {
      const file = Bun.file("/proc/sys/kernel/ostype");
      const original = new Response(file);
      const clone = original.clone();
      expect({
        original: await original.text(),
        clone: await clone.text(),
        file: await file.text(),
      }).toEqual({ original: "Linux\n", clone: "Linux\n", file: "Linux\n" });
    });
  });

  // No bytes to compete for: it is duped like a regular file, and each body fails when it is read.
  describe("clone() of a body that cannot be read does not throw", () => {
    const sizeRead = (file: Bun.BunFile) => (file.size, file);
    const directory = () => tempDirWithFiles("body-clone-dir", {});

    async function codes(file: Bun.BunFile) {
      const original = new Response(file);
      const clone = original.clone();
      const results = await Promise.allSettled([original.text(), clone.text()]);
      return results.map(result => (result.status === "rejected" ? result.reason?.code : result.status));
    }

    test("a directory by path", async () => {
      expect({
        fresh: await codes(Bun.file(directory())),
        sizeRead: await codes(sizeRead(Bun.file(directory()))),
      }).toEqual({ fresh: ["EISDIR", "EISDIR"], sizeRead: ["EISDIR", "EISDIR"] });
    });

    test("a directory by file descriptor", async () => {
      const fd = openSync(directory(), "r");
      try {
        expect({
          fresh: await codes(Bun.file(fd)),
          sizeRead: await codes(sizeRead(Bun.file(fd))),
        }).toEqual({ fresh: ["EISDIR", "EISDIR"], sizeRead: ["EISDIR", "EISDIR"] });
      } finally {
        closeSync(fd);
      }
    });

    test("a file descriptor that is not open", async () => {
      expect(await codes(Bun.file(1_000_000))).toEqual(["EBADF", "EBADF"]);
    });
  });
});

test("Blob type from a consumed Response keeps the original content-type after clones with different content-types are consumed", async () => {
  // The Response and its clones share one underlying body store. Consuming a clone
  // with a different Content-Type must not change (or invalidate) the type of a Blob
  // that was already returned from a previous .blob() call on a sibling.
  const script = `
    const originalType = "application/x-original-type-0000000000000001";
    const replacementType = "application/x-replaced-type-0000000000000002";
    const churnType = "application/x-scribble-type-0000000000000003";

    const r1 = new Response(new Blob(["x"]), { headers: { "content-type": originalType } });
    const clones = [];
    for (let i = 0; i < 8; i++) clones.push(r1.clone());

    // Consume the original first; its Blob's type should remain originalType.
    const b1 = await r1.blob();

    // Consume every clone (same shared store) with a different, same-length content-type.
    const cloneTypes = [];
    for (const clone of clones) {
      clone.headers.set("content-type", replacementType);
      cloneTypes.push((await clone.blob()).type);
    }

    // Consume a batch of unrelated bodies whose content-type has the same length,
    // recycling any recently released same-sized native allocations.
    const churned = [];
    for (let i = 0; i < 64; i++) {
      const r = new Response(new Blob(["y"]), { headers: { "content-type": churnType } });
      churned.push(await r.blob());
    }

    console.log(b1.type);
    console.log(cloneTypes.every(type => type === replacementType) ? "clone-ok" : "clone-bad");
    console.log(churned.every(b => b.type === churnType) ? "churn-ok" : "churn-bad");
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

  expect(stdout.trim().split("\n")).toEqual(["application/x-original-type-0000000000000001", "clone-ok", "churn-ok"]);
  expect(exitCode).toBe(0);
});

describe("Response.clone() of a stream body shares chunk references between tee branches", () => {
  // Deep-copying every chunk per branch turns an N-deep clone chain into O(N * body bytes) of retained memory.
  test("deep clone chain does not retain O(depth * bytes)", async () => {
    // A 4 MB streaming body cloned 50 deep previously retained ~50 separate copies of every
    // 64 KB chunk (~200 MB). With shared chunk references only one copy of the body bytes is
    // live at a time.
    const script = `
      const MB = 1 << 20, DEPTH = 50, SIZE = 4 * MB;
      let pulled = 0;
      const src = new ReadableStream({
        pull(c) {
          if (pulled >= SIZE) { c.close(); return; }
          c.enqueue(new Uint8Array(65536));
          pulled += 65536;
        },
      });
      const base = process.memoryUsage().rss;
      let cur = new Response(src);
      const chain = [cur];
      for (let i = 0; i < DEPTH; i++) { cur = cur.clone(); chain.push(cur); }
      const read = (await chain.at(-1).arrayBuffer()).byteLength;
      const rssDeltaMB = (process.memoryUsage().rss - base) / MB;
      console.log(JSON.stringify({ read, rssDeltaMB }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const { read, rssDeltaMB } = JSON.parse(stdout);
    expect(read).toBe(4 << 20);
    // Before the fix: ~200 MB. After: well under 50 MB even on debug+ASAN builds.
    const threshold = isASAN || isDebug ? 120 : 80;
    expect(rssDeltaMB).toBeLessThan(threshold);
    expect(exitCode).toBe(0);
  });
});

// A `Bun.serve` handler that calls `req.clone()` and responds without reading
// either body. The server stops feeding the request body once the response
// ends, so it must also settle the native byte stream behind the tee: an
// unsettled pull kept its promise GC-protected, and with it both tee branches,
// the reader, and the controllers of every such request, forever.
describe("Bun.serve: clone() of an incoming request whose body nobody reads", () => {
  test("does not leak the teed body streams", async () => {
    const requests = 100;
    const script = `
      const { heapStats } = require("bun:jsc");
      const body = Buffer.alloc(256, "a").toString();
      using server = Bun.serve({
        port: 0,
        routes: {
          // BunRequest has its own native clone entry point.
          "/bun-request": req => {
            req.clone();
            return new Response("k");
          },
        },
        fetch(req) {
          // Tee through the stream that the body getter already materialized.
          if (req.url.endsWith("/observed")) req.body;
          req.clone();
          return new Response("k");
        },
      });
      const paths = ["/plain", "/observed", "/bun-request"];
      const hit = async path => {
        const res = await fetch(new URL(path, server.url), { method: "POST", body });
        if ((await res.text()) !== "k") throw new Error("bad response for " + path);
      };
      const counts = () => {
        Bun.gc(true);
        Bun.gc(true);
        const stats = heapStats();
        return {
          ReadableStream: stats.objectTypeCounts.ReadableStream ?? 0,
          StreamTeeState: stats.objectTypeCounts.StreamTeeState ?? 0,
          protectedPromise: stats.protectedObjectTypeCounts.Promise ?? 0,
        };
      };
      for (const path of paths) await hit(path);
      const before = counts();
      for (const path of paths) for (let i = 0; i < ${requests}; i++) await hit(path);
      const after = counts();
      const delta = {};
      for (const key in before) delta[key] = after[key] - before[key];
      console.log(JSON.stringify(delta));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (exitCode !== 0 || !stdout.startsWith("{")) {
      throw new Error(`fixture failed (exit code ${exitCode}):\n${stderr}\n${stdout}`);
    }
    // Leaking retained 3 ReadableStream + 1 StreamTeeState + 1 protected Promise
    // per request (x 3 paths x `requests`); a settled tee is collectable at once.
    const delta = JSON.parse(stdout);
    expect(delta.ReadableStream).toBeWithin(-10, 10);
    expect(delta.StreamTeeState).toBeWithin(-4, 4);
    expect(delta.protectedPromise).toBeWithin(-4, 4);
  });

  // The two ways the server stops feeding a body that has not arrived: the
  // handler responds first, or the client goes away first. Either must reject
  // a read parked on the clone's branch instead of leaving it pending forever.
  async function serveCloneReader(park: boolean) {
    let state = "handler not reached";
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        if (new URL(req.url).pathname === "/state") return new Response(state);
        state = "pending";
        req
          .clone()
          .text()
          .then(
            text => (state = `resolved: ${JSON.stringify(text)}`),
            e => (state = `rejected: ${e?.name}: ${e?.message}`),
          );
        return park ? new Promise<Response>(() => {}) : new Response("k");
      },
    });
    const readState = async () => (await fetch(new URL("/state", server.url))).text();
    // Announce a body but never send it.
    const received = Promise.withResolvers<string>();
    let data = "";
    const socket = await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port!,
      socket: {
        data(_socket, chunk) {
          data += chunk.toString();
          const bodyAt = data.indexOf("\r\n\r\n");
          if (bodyAt !== -1 && data.length > bodyAt + 4) received.resolve(data);
        },
        close() {
          // The abort case ends the socket itself and never reads `response`.
          received.resolve(data);
        },
        error(_socket, err) {
          received.reject(err);
        },
      },
    });
    socket.write("POST /upload HTTP/1.1\r\nHost: example.com\r\nContent-Type: text/plain\r\nContent-Length: 5\r\n\r\n");
    return { server, socket, response: received.promise, readState };
  }

  test("a read started on the clone rejects once the response ends ahead of the body", async () => {
    const { server, socket, response, readState } = await serveCloneReader(false);
    await using _server = server;
    using _socket = socket;
    expect(await response).toMatch(/^HTTP\/1\.1 200 OK\r\n[\s\S]*\r\n\r\nk$/);
    // The server settled the stream before it returned to the event loop, so
    // the very next request already observes the rejection.
    expect(await readState()).toBe("rejected: AbortError: The connection was closed.");
  });

  test("a read started on the clone rejects when the client disconnects before sending the body", async () => {
    const { server, socket, readState } = await serveCloneReader(true);
    await using _server = server;
    using _socket = socket;
    // The handler is parked; wait until it has run, then drop the connection.
    let state = await readState();
    for (let i = 0; i < 200 && state === "handler not reached"; i++) state = await readState();
    expect(state).toBe("pending");
    socket.end();
    // The abort is processed on the server's next loop turn; poll with a bound
    // instead of sleeping. Unfixed builds never leave "pending".
    for (let i = 0; i < 200 && state === "pending"; i++) state = await readState();
    expect(state).toBe("rejected: AbortError: The connection was closed.");
  });
});

// After `clone()` the body points at a tee branch instead of the native byte
// stream. When the body fails mid-stream, a read parked on either branch must
// reject with the error a read on an un-cloned body gets. The original's branch
// used to be cancelled instead of errored, so its reader ended with
// `{ done: true }` on a truncated body.
describe("clone() of a body that fails mid-stream", () => {
  const announced = 64 * 1024;
  const sent = 16 * 1024;
  const payload = Buffer.alloc(sent, "a");
  const chunkedPayload = Buffer.concat([Buffer.from(sent.toString(16) + "\r\n"), payload, Buffer.from("\r\n")]);

  async function drain(body: ReadableStream<Uint8Array>, onBytes: (received: number) => void) {
    const reader = body.getReader();
    let received = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return { received, outcome: "done" };
        received += value.byteLength;
        onBytes(received);
      }
    } catch (e: any) {
      return { received, outcome: "rejected", error: `${e?.name}: ${e?.message}` };
    }
  }

  // POST a first body part to a handler that clones the request and drains one
  // side. Once the handler holds those bytes, `fail(client)` breaks the body.
  async function serveUpload(
    side: "original" | "clone",
    opts: { framing: string; firstPart: Buffer; maxRequestBodySize?: number; fail(client: net.Socket): void },
  ) {
    const partial = Promise.withResolvers<void>();
    const result = Promise.withResolvers<Awaited<ReturnType<typeof drain>>>();
    await using server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      maxRequestBodySize: opts.maxRequestBodySize,
      async fetch(req) {
        const clone = req.clone();
        const body = (side === "original" ? req : clone).body!;
        result.resolve(await drain(body, received => received >= sent && partial.resolve()));
        return new Response("k");
      },
      error(err) {
        result.reject(err);
        return new Response("handler threw", { status: 500 });
      },
    });
    const client = net.connect(server.port!, "127.0.0.1");
    try {
      client.on("error", () => {});
      client.write(
        `POST / HTTP/1.1\r\nHost: example.com\r\nContent-Type: application/octet-stream\r\n${opts.framing}\r\n\r\n`,
      );
      client.write(opts.firstPart);
      // A drain that ends before `sent` bytes arrived settles `result` instead.
      await Promise.race([partial.promise, result.promise]);
      opts.fail(client);
      return await result.promise;
    } finally {
      client.destroy();
    }
  }

  test.each(["original", "clone"] as const)(
    "Bun.serve: a reader on the %s request rejects when the client disconnects",
    async side => {
      const result = await serveUpload(side, {
        framing: `Content-Length: ${announced}`,
        firstPart: payload,
        fail: client => client.destroy(),
      });
      expect(result).toEqual({ received: sent, outcome: "rejected", error: "AbortError: The connection was closed." });
    },
  );

  test.each(["original", "clone"] as const)(
    "Bun.serve: a reader on the %s request rejects when a chunked body outgrows maxRequestBodySize",
    async side => {
      const result = await serveUpload(side, {
        // No Content-Length, so only the streamed byte count can enforce the cap.
        framing: "Transfer-Encoding: chunked",
        firstPart: chunkedPayload,
        maxRequestBodySize: sent + 1024,
        fail: client => client.write(chunkedPayload),
      });
      expect(result).toEqual({
        received: sent,
        outcome: "rejected",
        error: "Error: Request body exceeded maxRequestBodySize",
      });
    },
  );

  test.each(["original", "clone"] as const)(
    "fetch(): a reader on the %s response rejects when the server disconnects",
    async side => {
      const hangup = Promise.withResolvers<void>();
      const accepted: net.Socket[] = [];
      const server = net.createServer(socket => {
        accepted.push(socket);
        socket.on("error", () => {});
        socket.once("data", () => {
          socket.write(
            `HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: ${announced}\r\n\r\n`,
          );
          socket.write(payload);
          hangup.promise.then(() => socket.destroy());
        });
      });
      const listening = Promise.withResolvers<void>();
      server.listen(0, "127.0.0.1", () => listening.resolve());
      await listening.promise;
      try {
        const res = await fetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`);
        const clone = res.clone();
        const body = (side === "original" ? res : clone).body!;
        const result = await drain(body, received => received >= sent && hangup.resolve());
        expect(result).toEqual({
          received: sent,
          outcome: "rejected",
          error: expect.stringContaining("The socket connection was closed unexpectedly"),
        });
      } finally {
        for (const socket of accepted) socket.destroy();
        server.close();
      }
    },
  );
});

describe("the GC counts the bytes that a Blob, a Request and a Response hold once, while any of them is alive", () => {
  const size = 8 * 1024 * 1024;

  // One process for each case, so that the garbage of another case cannot change the numbers. `kept` is an
  // expression for an array of objects to keep. The process prints by how much `extraMemorySize` grew once a full
  // collection has run with them alive, and the shallow size of the first two. `script` prints its own numbers.
  async function measure(test: { kept: string } | { script: string }) {
    const source = `
      const { edenGC, estimateShallowMemoryUsageOf, heapStats } = require("bun:jsc");
      const size = ${size};
      const bytes = (length = size) => new Uint8Array(length).fill(66);
      // A body for json() to read: the result is an empty array. What bytes() and text() return is as large as
      // the body, and the GC counts that too while it lives.
      const json = () => Object.assign(bytes().fill(32), { 0: 91, [size - 1]: 93 });
      const request = () => new Request("https://example.com", { method: "POST", body: bytes() });
      const times = (count, make) => Array.from({ length: count }, make);
      const live = type => heapStats().objectTypeCounts[type] ?? 0;
      Bun.gc(true);
      const before = heapStats().extraMemorySize;
      const reported = () => heapStats().extraMemorySize - before;
      ${
        "script" in test
          ? test.script
          : `const kept = await (async () => ${test.kept})();
      Bun.gc(true);
      console.log(JSON.stringify({ reported: reported(), shallow: kept.slice(0, 2).map(estimateShallowMemoryUsageOf) }));`
      }
    `;
    using dir = tempDir("shared-store", { "measure.js": source });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "measure.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr: exitCode === 0 && stdout.trim() ? "" : stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  // The objects that hold the bytes add far less than the margin, and the GC counts nothing else that is new.
  const once = (reported: number, bytes = size) => {
    expect(reported).toBeGreaterThan(bytes - bytes / 16);
    expect(reported).toBeLessThan(2 * bytes);
  };

  describe.concurrent("a body that only a copy still holds", () => {
    test.each([
      ["Response.clone()", "[new Response(bytes()).clone()]"],
      ["Request.clone()", "[request().clone()]"],
      ["new Request(request)", "[new Request(request())]"],
      ["new Response(blob)", "[new Response(new Blob([bytes()]))]"],
      [
        "new Response(formData)",
        "(form => (form.append('a', new Blob([bytes()])), [new Response(form)]))(new FormData())",
      ],
      [
        "a File of response.formData()",
        "(form => (form.append('a', new Blob([bytes()]), 'a'), new Response(form).formData().then(form => [form.get('a')])))(new FormData())",
      ],
    ])("%s", async (_, kept) => {
      const { reported, shallow } = await measure({ kept });
      once(reported);
      expect(shallow[0]).toBeGreaterThanOrEqual(size);
    });

    test("a small slice of a Blob", async () => {
      const kept = "(blob => times(100, () => blob.slice(0, 10)))(new Blob([bytes()]))";
      once((await measure({ kept })).reported);
    });

    test("the clone of a body that was read", async () => {
      const kept =
        "(async response => { const clone = response.clone(); await response.json(); return [clone, response]; })(new Response(json()))";
      const { reported, shallow } = await measure({ kept });
      once(reported);
      expect(shallow[0]).toBeGreaterThanOrEqual(size);
      expect(shallow[1]).toBeLessThan(size);
    });

    // Below 64 KiB each object reports the bytes that it views.
    test("64 clones of bodies of 32 KiB", async () => {
      const { reported } = await measure({ kept: "times(64, () => new Response(bytes(32 * 1024)).clone())" });
      once(reported, 64 * 32 * 1024);
    });
  });

  describe.concurrent("once for all that hold them", () => {
    test.each([
      [
        "a Response and 100 clones",
        "(response => [response, ...times(100, () => response.clone())])(new Response(bytes()))",
      ],
      ["a Request and 100 clones", "(request => [request, ...times(100, () => request.clone())])(request())"],
      ["a Blob and 100 slices", "(blob => [blob, ...times(100, () => blob.slice())])(new Blob([bytes()]))"],
      [
        "a Blob and 100 Responses of it",
        "(blob => [blob, ...times(100, () => new Response(blob))])(new Blob([bytes()]))",
      ],
      [
        "a Response and the Blob of its body",
        "(async response => [await response.blob(), response])(new Response(bytes()))",
      ],
    ])("%s", async (_, kept) => {
      const { reported, shallow } = await measure({ kept });
      once(reported);
      expect(shallow[0]).toBeGreaterThanOrEqual(size);
    });

    test("in collections of the young objects only", async () => {
      const { reported } = await measure({
        script: `const blob = new Blob([bytes()]);
        Bun.gc(true);
        // \`kept\` is in the output so that the objects live until then.
        const kept = [];
        for (let i = 0; i < 10; i++) {
          kept.push(blob.slice(), new Response(blob), kept.at(-1)?.clone());
          edenGC();
        }
        console.log(JSON.stringify({ reported: reported(), kept: kept.length }));`,
      });
      once(reported);
    });

    test("in each of two threads", async () => {
      const { reported, inWorker } = await measure({
        script: `const blob = new Blob([bytes()]);
        const url = URL.createObjectURL(blob);
        const worker = new Worker(URL.createObjectURL(new Blob([\`
          const { heapStats } = require("bun:jsc");
          Bun.gc(true);
          const before = heapStats().extraMemorySize;
          const response = await fetch("\${url}");
          const blob = await response.clone().blob();
          globalThis.kept = [response, blob, blob.slice(), new Response(blob)];
          Bun.gc(true);
          postMessage({ reported: heapStats().extraMemorySize - before, size: blob.size });
        \`], { type: "text/javascript" })));
        const inWorker = await new Promise((resolve, reject) => {
          worker.onmessage = event => resolve(event.data);
          worker.onerror = event => reject(new Error(event.message));
        });
        const kept = [blob, blob.slice(), new Response(blob)];
        Bun.gc(true);
        console.log(JSON.stringify({ reported: reported(), inWorker, kept: kept.length }));
        worker.terminate();`,
      });
      expect(inWorker.size).toBe(size);
      once(inWorker.reported);
      once(reported);
    });

    // A report of allocated bytes asks for a collection. Nothing holds the small Blobs and the slices, so one frees
    // some of them.
    test("a thread reports the allocation of bytes that came from another thread, once", async () => {
      const result = await measure({
        script: `const blobs = times(3, () => new Blob([bytes()]));
        const urls = blobs.map(blob => URL.createObjectURL(blob));
        // 0 while it is this thread's turn to make a slice, 1 while it is the other's.
        const turn = new Int32Array(new SharedArrayBuffer(4));
        const worker = new Worker(URL.createObjectURL(new Blob([\`
          const { heapStats } = require("bun:jsc");
          const { resolveObjectURL } = require("node:buffer");
          const live = () => heapStats().objectTypeCounts.Blob ?? 0;
          Bun.gc(true);
          for (let i = 0; i < 64; i++) new Blob(["small"]);
          const before = live();
          const blobs = \${JSON.stringify(urls)}.map(url => resolveObjectURL(url));
          // Other threads mark, and the collection ends at an allocation of this one.
          for (let i = 0; i < 300 && live() >= before; i++) {
            Bun.sleepSync(10);
            new Blob(["small"]);
          }
          const collected = live() < before;
          Bun.gc(true);
          const count = live();
          for (let i = 0; i < 256; i++) blobs[i % 3].slice();
          const made = live() - count;
          onmessage = ({ data: turn }) => {
            for (let i = 0; i < 256; i++) {
              Atomics.wait(turn, 0, 0);
              blobs[i % 3].slice();
              Atomics.store(turn, 0, 0);
              Atomics.notify(turn, 0);
            }
          };
          postMessage({ collected, made });
        \`], { type: "text/javascript" })));
        const inWorker = await new Promise((resolve, reject) => {
          worker.onmessage = event => resolve(event.data);
          worker.onerror = event => reject(new Error(event.message));
        });
        worker.postMessage(turn);
        Bun.gc(true);
        const count = live("Blob");
        for (let i = 0; i < 256; i++) {
          blobs[i % 3].slice();
          Atomics.store(turn, 0, 1);
          Atomics.notify(turn, 0);
          if (Atomics.wait(turn, 0, 1, 2000) === "timed-out") throw new Error("the other thread made no slice");
        }
        console.log(JSON.stringify({ ...inWorker, madeInTurns: live("Blob") - count }));
        worker.terminate();`,
      });
      // The other thread reported the bytes when it got them, and not for the 256 slices that it made then. Neither
      // thread reported them again for a slice that it made after the other thread made one.
      expect(result).toEqual({ collected: true, made: 256, madeInTurns: 256 });
    });

    // The same for two threads that both got the bytes from a third.
    test("each of two threads reports the allocation of bytes that came from a third, once", async () => {
      const result = await measure({
        script: `const urls = times(3, () => URL.createObjectURL(new Blob([bytes()])));
        // Which of the two threads makes the next slice.
        const turn = new Int32Array(new SharedArrayBuffer(4));
        const source = URL.createObjectURL(new Blob([\`
          const { heapStats } = require("bun:jsc");
          const { resolveObjectURL } = require("node:buffer");
          const live = () => heapStats().objectTypeCounts.Blob ?? 0;
          Bun.gc(true);
          for (let i = 0; i < 64; i++) new Blob(["small"]);
          const before = live();
          const blobs = \${JSON.stringify(urls)}.map(url => resolveObjectURL(url));
          // Other threads mark, and the collection ends at an allocation of this one.
          for (let i = 0; i < 300 && live() >= before; i++) {
            Bun.sleepSync(10);
            new Blob(["small"]);
          }
          const collected = live() < before;
          onmessage = ({ data: { turn, mine } }) => {
            Bun.gc(true);
            const count = live();
            for (let i = 0; i < 256; i++) {
              while (Atomics.load(turn, 0) !== mine)
                if (Atomics.wait(turn, 0, 1 - mine, 2000) === "timed-out") throw new Error("the other thread made no slice");
              blobs[i % 3].slice();
              Atomics.store(turn, 0, 1 - mine);
              Atomics.notify(turn, 0);
            }
            postMessage(live() - count);
          };
          postMessage(collected);
        \`], { type: "text/javascript" }));
        const workers = times(2, () => new Worker(source));
        const next = () => Promise.all(workers.map(worker => new Promise((resolve, reject) => {
          worker.onmessage = event => resolve(event.data);
          worker.onerror = event => reject(new Error(event.message));
        })));
        // The turns start once both threads have the bytes.
        const collected = await next();
        workers.forEach((worker, mine) => worker.postMessage({ turn, mine }));
        console.log(JSON.stringify({ collected, madeInTurns: await next() }));
        process.exit(0);`,
      });
      expect(result).toEqual({ collected: [true, true], madeInTurns: [256, 256] });
    });
  });

  describe.concurrent("nothing", () => {
    test.each([
      [
        "for a body and its clone once both are read",
        "(async response => { const clone = response.clone(); await response.json(); await clone.json(); return [response, clone]; })(new Response(json()))",
      ],
      ["for a body that was read", "(async response => (await response.json(), [response]))(new Response(json()))"],
      [
        "for the bytes of a file",
        `(async () => { await Bun.write("big.bin", bytes()); return [new Response(Bun.file("big.bin")), Bun.file("big.bin")]; })()`,
      ],
    ])("%s", async (_, kept) => {
      const { reported, shallow } = await measure({ kept });
      expect(reported).toBeLessThan(size);
      expect(shallow[0]).toBeLessThan(size);
    });
  });

  // Nothing holds the 256 objects. All of them are still there only if no collection ran, and one runs if each of
  // them reports the 8 MiB that it shares as allocated.
  test.concurrent.each([
    ["Blob", "blob.slice()"],
    ["Response", "new Response(blob)"],
    ["Response", "response.clone()"],
    ["Request", "new Request(original)"],
  ])("256 x %s from %s report no allocation of the bytes they share", async (type, share) => {
    const { made } = await measure({
      script: `const blob = new Blob([bytes()]);
      const response = new Response(bytes());
      const original = new Request("https://example.com", { method: "POST", body: blob });
      Bun.gc(true);
      const count = live("${type}");
      for (let i = 0; i < 256; i++) ${share};
      console.log(JSON.stringify({ made: live("${type}") - count }));`,
    });
    expect(made).toBe(256);
  });
});
