import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import net from "net";

/**
 * Count the number of complete RESP commands in a buffer.
 * Each command starts with '*' (array) followed by the element count.
 * We count top-level '*' markers that begin a new command frame.
 */
function countRespCommands(data: Buffer): number {
  const str = data.toString();
  let count = 0;
  let pos = 0;
  while (pos < str.length) {
    if (str[pos] === "*") {
      count++;
      // Skip past this command: find the array length line
      const crlfIdx = str.indexOf("\r\n", pos);
      if (crlfIdx === -1) break;
      const arrayLen = parseInt(str.substring(pos + 1, crlfIdx), 10);
      if (isNaN(arrayLen) || arrayLen < 0) break;
      // Skip past arrayLen bulk-string elements (each is $<len>\r\n<data>\r\n)
      let elemPos = crlfIdx + 2;
      for (let i = 0; i < arrayLen; i++) {
        if (elemPos >= str.length || str[elemPos] !== "$") break;
        const lenEnd = str.indexOf("\r\n", elemPos);
        if (lenEnd === -1) break;
        const bulkLen = parseInt(str.substring(elemPos + 1, lenEnd), 10);
        if (isNaN(bulkLen) || bulkLen < 0) break;
        elemPos = lenEnd + 2 + bulkLen + 2; // skip $<len>\r\n<data>\r\n
      }
      pos = elemPos;
    } else {
      pos++;
    }
  }
  return count;
}

/**
 * Creates a minimal mock Redis server that parses incoming RESP command
 * frames. The first command (HELLO handshake) gets +OK; each subsequent
 * command receives the next crafted payload (the last one is repeated when
 * there are more commands than payloads). Handles the case where multiple
 * commands arrive in a single TCP chunk.
 */
function createMockRedisServer(payload: Buffer | Buffer[]): Promise<{ server: net.Server; port: number }> {
  const payloads = Array.isArray(payload) ? payload : [payload];
  return new Promise((resolve, reject) => {
    const server = net.createServer(socket => {
      let commandsSeen = 0;

      socket.on("data", (data: Buffer) => {
        const numCmds = countRespCommands(data);
        for (let i = 0; i < numCmds; i++) {
          if (commandsSeen === 0) {
            // Respond to HELLO handshake with a simple OK
            socket.write("+OK\r\n");
          } else {
            // Each subsequent command gets the next crafted payload
            socket.write(payloads[Math.min(commandsSeen - 1, payloads.length - 1)]);
          }
          commandsSeen++;
        }
      });

      socket.on("error", () => {
        // Ignore socket errors from client disconnecting
      });
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      resolve({ server, port: addr.port });
    });

    server.on("error", reject);
  });
}

/**
 * Test suite for RESP protocol nesting depth limits.
 * Ensures the parser handles deeply nested aggregate types gracefully.
 */
describe("Valkey: RESP Nesting Depth Handling", () => {
  /**
   * Helper: build a RESP payload consisting of `depth` nested single-element
   * arrays wrapping a final integer value `:0\r\n`.
   *
   *   depth=3 → "*1\r\n*1\r\n*1\r\n:0\r\n"
   */
  function buildNestedArrayPayload(depth: number): Buffer {
    const prefix = "*1\r\n";
    const leaf = ":0\r\n";
    return Buffer.from(prefix.repeat(depth) + leaf);
  }

  test("should reject responses that exceed the nesting depth limit", async () => {
    // 256 levels of nesting – well above the 128 limit
    const deepPayload = buildNestedArrayPayload(256);

    const { server, port } = await createMockRedisServer(deepPayload);
    try {
      const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`, {
        autoReconnect: false,
        connectionTimeout: 2000,
      });

      try {
        // The HELLO handshake should succeed (mock returns +OK).
        // The next command triggers the deeply nested response.
        await client.send("PING", []);
        expect.unreachable();
      } catch (error: any) {
        // The client should surface an error rather than crashing.
        expect(error.code).toBe("ERR_REDIS_INVALID_RESPONSE");
      } finally {
        client.close();
      }
    } finally {
      server.close();
    }
  });

  test("should accept responses within the nesting depth limit", async () => {
    // 3 levels of nesting – well within the 128 limit
    const shallowPayload = Buffer.from("*1\r\n*1\r\n*1\r\n:42\r\n");

    const { server, port } = await createMockRedisServer(shallowPayload);
    try {
      const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`, {
        autoReconnect: false,
        connectionTimeout: 2000,
      });

      try {
        const result = await client.send("PING", []);
        // Should get a nested array: [[[42]]]
        expect(result).toEqual([[[42]]]);
      } finally {
        client.close();
      }
    } finally {
      server.close();
    }
  });

  test("should not crash the process on extremely deep nesting", async () => {
    // Run in a subprocess to verify the process doesn't crash (e.g. SIGSEGV)
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import net from "net";
        const depth = 1000;
        const prefix = "*1\\r\\n";
        const leaf = ":0\\r\\n";
        const payload = Buffer.from(prefix.repeat(depth) + leaf);

        // Count top-level RESP command frames in a buffer
        function countRespCommands(data) {
          const str = data.toString();
          let count = 0, pos = 0;
          while (pos < str.length) {
            if (str[pos] === "*") {
              count++;
              const crlfIdx = str.indexOf("\\r\\n", pos);
              if (crlfIdx === -1) break;
              const arrayLen = parseInt(str.substring(pos + 1, crlfIdx), 10);
              if (isNaN(arrayLen) || arrayLen < 0) break;
              let elemPos = crlfIdx + 2;
              for (let i = 0; i < arrayLen; i++) {
                if (elemPos >= str.length || str[elemPos] !== "$") break;
                const lenEnd = str.indexOf("\\r\\n", elemPos);
                if (lenEnd === -1) break;
                const bulkLen = parseInt(str.substring(elemPos + 1, lenEnd), 10);
                if (isNaN(bulkLen) || bulkLen < 0) break;
                elemPos = lenEnd + 2 + bulkLen + 2;
              }
              pos = elemPos;
            } else { pos++; }
          }
          return count;
        }

        const server = net.createServer(socket => {
          let cmdsSeen = 0;
          socket.on("data", (data) => {
            const n = countRespCommands(data);
            for (let i = 0; i < n; i++) {
              if (cmdsSeen === 0) {
                socket.write("+OK\\r\\n");
              } else {
                socket.write(payload);
              }
              cmdsSeen++;
            }
          });
          socket.on("error", () => {});
        });

        server.listen(0, "127.0.0.1", async () => {
          const port = server.address().port;
          try {
            const client = new Bun.RedisClient("redis://127.0.0.1:" + port, {
              autoReconnect: false,
              connectionTimeout: 2000,
            });
            try {
              await client.send("PING", []);
              console.log("ERROR: should have thrown");
              process.exit(2);
            } catch (e) {
              console.log("OK: got error as expected");
              process.exit(0);
            } finally {
              client.close();
            }
          } catch (e) {
            console.log("OK: connection error");
            process.exit(0);
          } finally {
            server.close();
          }
        });
        `,
      ],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // The process should exit cleanly (not crash with SIGSEGV)
    expect(stdout).toContain("OK:");
    expect(exitCode).toBe(0);
  });
});

describe("Valkey: RESP line-terminated replies (>512KB)", () => {
  // The Zig parser scanned for CRLF over the whole buffer. A later hardening
  // pass capped the scan window at 512KB, which rejects valid RESP simple
  // strings and error replies that a real server emits (Lua
  // redis.status_reply(...) / redis.error_reply(...) with a long payload).
  // https://redis.io/docs/latest/develop/reference/protocol-spec/ places no
  // length limit on `+` / `-` lines.

  async function roundtrip(payload: Buffer): Promise<any> {
    const { server, port } = await createMockRedisServer([payload, Buffer.from("+PONG\r\n")]);
    try {
      const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`, {
        autoReconnect: false,
        connectionTimeout: 5000,
      });
      try {
        const reply = await client.send("PING", []);
        // The client must still be usable for the next command: a parse
        // failure here used to latch `failed` and reject forever.
        const pong = await client.send("PING", []);
        return { reply, pong };
      } finally {
        client.close();
      }
    } finally {
      server.close();
    }
  }

  test("accepts a simple string (`+`) reply longer than 512KB", async () => {
    const body = Buffer.alloc(600_000, "x").toString();
    const { reply, pong } = await roundtrip(Buffer.from(`+${body}\r\n`));
    expect(typeof reply).toBe("string");
    expect(reply.length).toBe(600_000);
    expect(pong).toBe("PONG");
  });

  test("accepts a simple string at exactly 512KB + 1 bytes", async () => {
    // 524288 worked, 524289 was rejected by an off-by-one in the scan window.
    const body = Buffer.alloc(512 * 1024 + 1, "y").toString();
    const { reply, pong } = await roundtrip(Buffer.from(`+${body}\r\n`));
    expect(reply.length).toBe(512 * 1024 + 1);
    expect(pong).toBe("PONG");
  });

  test("surfaces an error (`-`) reply longer than 512KB with its original text", async () => {
    const body = "ERR user_script:1: " + Buffer.alloc(600_000, "e").toString();
    const { server, port } = await createMockRedisServer([Buffer.from(`-${body}\r\n`), Buffer.from("+PONG\r\n")]);
    try {
      const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`, {
        autoReconnect: false,
        connectionTimeout: 5000,
      });
      try {
        const rejection = await client.send("EVAL", ["script", "0"]).then(
          () => null,
          (e: any) => e,
        );
        expect(rejection?.message).toBe(body);
        // Client must survive and serve the next command.
        expect(await client.send("PING", [])).toBe("PONG");
      } finally {
        client.close();
      }
    } finally {
      server.close();
    }
  });
});

describe("Valkey: RESP push frame routing", () => {
  test("resolves a pending command with its own reply when an out-of-band push frame precedes it", async () => {
    const payload = Buffer.from(
      ">4\r\n$8\r\npmessage\r\n$7\r\npattern\r\n$7\r\nchannel\r\n$7\r\npayload\r\n" + "+PONG\r\n",
    );

    const { server, port } = await createMockRedisServer(payload);
    try {
      const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`, {
        autoReconnect: false,
        connectionTimeout: 2000,
      });

      try {
        const result = await client.send("PING", []);
        expect(result).toBe("PONG");
      } finally {
        client.close();
      }
    } finally {
      server.close();
    }
  });

  test("a psubscribe ack push consumes its own promise pair without desyncing pipelined replies", async () => {
    const psubscribeAck = Buffer.from(">3\r\n$10\r\npsubscribe\r\n$6\r\nnews.*\r\n:1\r\n");
    const pong = Buffer.from("+PONG\r\n");

    const { server, port } = await createMockRedisServer([psubscribeAck, pong]);
    try {
      const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`, {
        autoReconnect: false,
        connectionTimeout: 2000,
      });

      try {
        const psubscribed = (client as any).psubscribe("news.*");
        const pinged = client.send("PING", []);

        expect(await psubscribed).toEqual({ type: "psubscribe", data: ["news.*", 1] });
        expect(await pinged).toBe("PONG");
      } finally {
        client.close();
      }
    } finally {
      server.close();
    }
  });

  const bulk = (s: string) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
  const ack = (kind: string, subject: string, remaining: number) =>
    Buffer.from(`>3\r\n${bulk(kind)}${bulk(subject)}:${remaining}\r\n`);
  const ok = Buffer.from("+OK\r\n");

  async function withMockClient(payloads: Buffer[], body: (client: Bun.RedisClient) => Promise<void>) {
    const { server, port } = await createMockRedisServer(payloads);
    const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`, {
      autoReconnect: false,
      connectionTimeout: 2000,
    });
    try {
      await body(client);
    } finally {
      client.close();
      server.close();
    }
  }

  describe("an unsubscribe ack that arrives outside subscriber mode", () => {
    test("resolves the second of two in-flight UNSUBSCRIBEs", async () => {
      // unsubscribe() drops the channel's handlers immediately, so the first ack already exits subscriber mode.
      const payloads = [
        ack("subscribe", "a", 1),
        ack("subscribe", "b", 2),
        ack("unsubscribe", "a", 1),
        ack("unsubscribe", "b", 0),
        ok,
      ];
      await withMockClient(payloads, async client => {
        await client.subscribe("a", () => {});
        await client.subscribe("b", () => {});
        expect(await Promise.all([client.unsubscribe("a"), client.unsubscribe("b")])).toEqual([undefined, undefined]);
        expect(await client.set("key", "value")).toBe("OK");
      });
    });

    test("resolves punsubscribe() on a client that never subscribed", async () => {
      await withMockClient([ack("punsubscribe", "news.*", 0), ok], async client => {
        expect(await client.punsubscribe("news.*")).toEqual({ type: "punsubscribe", data: ["news.*", 0] });
        expect(await client.set("key", "value")).toBe("OK");
      });
    });
  });

  describe("a subscription request never takes the reply to the command behind it", () => {
    const values = ["k1", "k2", "k3"];
    const replies = values.map(value => Buffer.from(bulk(value)));
    const getAll = (client: Bun.RedisClient) => values.map(key => client.get(key));

    test.each([0, 3])("after fewer acks than arguments and %d other replies", async between => {
      const payloads = [
        ack("punsubscribe", "a*", 0),
        ...replies.slice(0, between),
        ack("punsubscribe", "z*", 0),
        ...replies,
      ];
      await withMockClient(payloads, async client => {
        await client.punsubscribe("a*", "a*");
        for (const key of values.slice(0, between)) expect(await client.get(key)).toBe(key);
        const [request, ...rest] = [client.punsubscribe("z*"), ...getAll(client)];
        expect(await request).toEqual({ type: "punsubscribe", data: ["z*", 0] });
        expect(await Promise.all(rest)).toEqual(values);
      });
    });

    test.each([
      ["SSUBSCRIBE", "subscribe", 0],
      ["SUBSCRIBE", "unsubscribe", undefined],
      ["SPSUBSCRIBE", "spsubscribe", { type: "spsubscribe", data: ["x", 1] }],
    ])("%s acked as %s", async (command, kind, expected) => {
      await withMockClient([ack(kind, "x", 1), ...replies], async client => {
        const [request, ...rest] = [client.send(command, ["x"]), ...getAll(client)];
        expect(await request).toEqual(expected);
        expect(await Promise.all(rest)).toEqual(values);
      });
    });
  });

  test("a push of an unknown kind does not close a subscriber", async () => {
    const invalidate = Buffer.from(`>2\r\n${bulk("invalidate")}*1\r\n${bulk("key")}+PONG\r\n`);
    await withMockClient([ack("subscribe", "a", 1), invalidate], async client => {
      await client.subscribe("a", () => {});
      expect(await client.ping()).toBe("PONG");
    });
  });

  describe("a push that does not convert to a JS value", () => {
    // A map whose key is a map: the key has no prototype, so it cannot become a property name.
    const unconvertible = "%1\r\n%0\r\n:1\r\n";

    // The server answers the PING with `read` and ends the connection; the log is printed from onclose.
    async function run(beforePing: string, read: string) {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          const log = [];
          let pending = "";
          process.on("uncaughtException", err => log.push("uncaught " + err.name));
          const server = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              data(socket, chunk) {
                pending += chunk;
                for (let match; (match = /\\n(HELLO|SUBSCRIBE|PING)\\r\\n/.exec(pending)); ) {
                  pending = pending.slice(match.index + match[0].length);
                  if (match[1] === "HELLO") socket.write("+OK\\r\\n");
                  else if (match[1] === "PING") socket.end(${JSON.stringify(read)});
                  else socket.write(${JSON.stringify(String(ack("subscribe", "a", 1)))});
                }
              },
            },
          });
          const client = new Bun.RedisClient("redis://127.0.0.1:" + server.port, { autoReconnect: false });
          client.onclose = () => setImmediate(() => (console.log(log.join("\\n")), server.stop(true)));
          const note = name => [value => log.push(name + " " + value), err => log.push(name + " rejected " + err.name)];
          await client.subscribe("a", message => log.push("message " + message));
          ${beforePing}
          client.ping().then(...note("ping"));
          `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { log: stdout.trim().split(/\r?\n/), stderr, exitCode };
    }

    test.concurrent("an ack rejects the request it answers", async () => {
      const read = `>3\r\n${bulk("punsubscribe")}${unconvertible}:0\r\n+PONG\r\n`;
      expect(await run(`client.punsubscribe("x*").then(...note("punsubscribe"));`, read)).toEqual({
        log: ["punsubscribe rejected TypeError", "ping PONG"],
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent("a message is reported, and the rest of the read is handled", async () => {
      const message = (payload: string) => `>3\r\n${bulk("message")}${bulk("a")}${payload}`;
      expect(await run("", message(unconvertible) + message(bulk("next")) + "+PONG\r\n")).toEqual({
        log: ["uncaught TypeError", "message next", "ping PONG"],
        stderr: "",
        exitCode: 0,
      });
    });
  });

  test("a reply behind an attribute is routed like the bare reply", async () => {
    const attributed = (reply: string | Buffer) => Buffer.from(`|1\r\n+ttl\r\n:9\r\n${reply}`);
    const payloads = [
      attributed("-ERR no\r\n"),
      attributed(":1\r\n"),
      Buffer.concat([attributed(ack("invalidate", "key", 1)), ok]),
    ];
    await withMockClient(payloads, async client => {
      const outcomes = await Promise.allSettled([client.get("key"), client.exists("key"), client.set("key", "value")]);
      expect(outcomes).toEqual([
        { status: "rejected", reason: expect.objectContaining({ code: "ERR_REDIS_SERVER_ERROR", message: "ERR no" }) },
        { status: "fulfilled", value: true },
        { status: "fulfilled", value: "OK" },
      ]);
    });
  });

  describe("pattern subscriptions", () => {
    const push = (...parts: string[]) => Buffer.from(`>${parts.length}\r\n${parts.map(bulk).join("")}`);
    const pmessage = (pattern: string, channel: string, message: string) => push("pmessage", pattern, channel, message);
    const expectSubscriberMode = (client: Bun.RedisClient) => {
      let thrown: unknown;
      try {
        // Outside subscriber mode this is a request that nothing answers.
        client.get("key").catch(() => {});
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toMatchObject({
        code: "ERR_REDIS_INVALID_STATE",
        message: "RedisClient.prototype.get cannot be called while in subscriber mode.",
      });
    };

    test("psubscribe(pattern, listener) calls the listener with the message, the channel and the pattern", async () => {
      const payloads = [
        Buffer.concat([
          ack("psubscribe", "news.*", 1),
          pmessage("news.*", "news.sports", "hello"),
          pmessage("news.*", "news.weather", "rain"),
        ]),
      ];
      await withMockClient(payloads, async client => {
        const calls: unknown[][] = [];
        const delivered = Promise.withResolvers<void>();
        await client.psubscribe("news.*", (...args) => {
          calls.push(args);
          if (calls.length === 2) delivered.resolve();
        });
        await delivered.promise;
        expect(calls).toEqual([
          ["hello", "news.sports", "news.*"],
          ["rain", "news.weather", "news.*"],
        ]);
      });
    });

    test("a channel, each pattern that matches and each of its listeners get a message once", async () => {
      const payloads = [
        ack("subscribe", "news.*", 1),
        Buffer.concat([ack("psubscribe", "news.*", 2), ack("psubscribe", "n*", 3)]),
        Buffer.concat([
          ack("psubscribe", "n*", 3),
          push("message", "news.*", "m"),
          pmessage("news.*", "news.*", "m"),
          pmessage("n*", "news.*", "m"),
        ]),
        Buffer.from("+PONG\r\n"),
      ];
      await withMockClient(payloads, async client => {
        const calls: Record<string, unknown[][]> = { channel: [], patterns: [], second: [] };
        expect(await client.subscribe("news.*", (...args) => void calls.channel.push(args))).toBe(1);
        await client.psubscribe(["news.*", "n*"], (...args) => void calls.patterns.push(args));
        await client.psubscribe("n*", (...args) => void calls.second.push(args));
        // PONG is behind the three pushes.
        expect(await client.ping()).toBe("PONG");
        expect(calls).toEqual({
          channel: [["m", "news.*"]],
          patterns: [
            ["m", "news.*", "news.*"],
            ["m", "news.*", "n*"],
          ],
          second: [["m", "news.*", "n*"]],
        });
      });
    });

    test("punsubscribe(pattern, listener) sends PUNSUBSCRIBE for the last listener only", async () => {
      const payloads = [
        ack("psubscribe", "a*", 1),
        ack("psubscribe", "a*", 1),
        Buffer.concat([pmessage("a*", "ab", "m"), Buffer.from("+PONG\r\n")]),
        ack("punsubscribe", "a*", 0),
        ok,
      ];
      await withMockClient(payloads, async client => {
        const calls: string[] = [];
        const first = () => void calls.push("first");
        const second = () => void calls.push("second");
        await client.psubscribe("a*", first);
        await client.psubscribe("a*", second);

        // Neither sends a command: the mock answers the next one with the message and PONG.
        expect(await client.punsubscribe("a*", first)).toBeUndefined();
        expect(await client.punsubscribe("a*", () => {})).toBeUndefined();
        expect(await client.punsubscribe("b*", second)).toBeUndefined();
        expect(await client.ping()).toBe("PONG");
        expect(calls).toEqual(["second"]);
        expectSubscriberMode(client);

        await client.punsubscribe("a*", second);
        expect(await client.set("key", "value")).toBe("OK");
      });
    });

    describe("a pattern with a listener keeps subscriber mode", () => {
      test.each([
        ["unsubscribe(channel)", ["mode.a"]],
        ["unsubscribe()", []],
      ])("after %s", async (_, channels) => {
        const payloads = [
          ack("subscribe", "mode.a", 1),
          ack("psubscribe", "mode.*", 2),
          ack("unsubscribe", "mode.a", 1),
          ack("punsubscribe", "mode.*", 0),
          ok,
        ];
        await withMockClient(payloads, async client => {
          await client.subscribe("mode.a", () => {});
          await client.psubscribe("mode.*", () => {});
          await (client.unsubscribe as (...args: string[]) => Promise<void>)(...channels);
          expectSubscriberMode(client);
          await client.punsubscribe("mode.*");
          expect(await client.set("key", "value")).toBe("OK");
        });
      });

      test("until the last of two patterns is gone", async () => {
        const payloads = [
          ack("psubscribe", "a*", 1),
          ack("psubscribe", "b*", 2),
          ack("punsubscribe", "a*", 1),
          ack("punsubscribe", "b*", 0),
          ok,
        ];
        await withMockClient(payloads, async client => {
          for (const pattern of ["a*", "b*"]) await client.psubscribe(pattern, () => {});
          await client.punsubscribe("a*");
          expectSubscriberMode(client);
          await client.punsubscribe("b*");
          expect(await client.set("key", "value")).toBe("OK");
        });
      });

      test.each([
        ["punsubscribe()", []],
        ["punsubscribe(patterns)", [["a*", "b*"]]],
      ])("until the first acknowledgement of %s", async (_, patterns) => {
        const payloads = [
          ack("psubscribe", "a*", 1),
          ack("psubscribe", "b*", 2),
          ack("punsubscribe", "a*", 1),
          Buffer.concat([ack("punsubscribe", "b*", 0), ok]),
        ];
        await withMockClient(payloads, async client => {
          for (const pattern of ["a*", "b*"]) await client.psubscribe(pattern, () => {});
          expectSubscriberMode(client);
          await (client.punsubscribe as (...args: string[][]) => Promise<void>)(...patterns);
          expect(await client.set("key", "value")).toBe("OK");
        });
      });
    });

    // `replies` has one list for each connection, for the commands after HELLO. The server ends a connection at `null`.
    async function withReconnectingClient(
      replies: (Buffer | null)[][],
      options: Bun.RedisOptions,
      body: (client: Bun.RedisClient, reconnected: Promise<void>) => Promise<void>,
    ) {
      let connections = 0;
      const server = net.createServer(socket => {
        const mine = replies[connections++];
        let commandsSeen = 0;
        socket.on("data", data => {
          for (let i = countRespCommands(data); i > 0; i--) {
            const reply = commandsSeen++ === 0 ? "+OK\r\n" : mine[commandsSeen - 2];
            if (reply === null) return socket.destroy();
            socket.write(reply);
          }
        });
        socket.on("error", () => {});
      });
      const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
      server.listen(0, "127.0.0.1", onListening);
      await listening;
      const client = new Bun.RedisClient(`redis://127.0.0.1:${(server.address() as net.AddressInfo).port}`, options);
      try {
        await client.connect();
        const reconnected = Promise.withResolvers<void>();
        client.onconnect = () => reconnected.resolve();
        await body(client, reconnected.promise);
      } finally {
        client.close();
        server.close();
      }
    }

    test("punsubscribe() and psubscribe() after a reconnect deliver to the listener again", async () => {
      const replies = [
        [ack("psubscribe", "p*", 1), null],
        [
          Buffer.from(`>3\r\n${bulk("punsubscribe")}$-1\r\n:0\r\n`),
          Buffer.concat([ack("psubscribe", "p*", 1), pmessage("p*", "pq", "again")]),
        ],
      ];
      await withReconnectingClient(replies, {}, async (client, reconnected) => {
        const messages: string[] = [];
        const delivered = Promise.withResolvers<void>();
        const listener = (message: string) => {
          messages.push(message);
          delivered.resolve();
        };
        await client.psubscribe("p*", listener);
        await expect(client.ping()).rejects.toMatchObject({ code: "ERR_REDIS_CONNECTION_CLOSED" });
        await reconnected;

        await client.punsubscribe();
        await client.psubscribe("p*", listener);
        await delivered.promise;
        expect(messages).toEqual(["again"]);
      });
    });

    test.each([
      ["unsubscribe", "SUBSCRIBE", "a", push("message", "a", "m")],
      ["punsubscribe", "PSUBSCRIBE", "a*", pmessage("a*", "ab", "m")],
    ] as const)(
      "%s() that the client rejects without sending it removes no listener",
      async (method, wire, name, message) => {
        const subscribed = ack(wire.toLowerCase(), name, 1);
        const replies = [
          [subscribed, subscribed, null],
          [Buffer.concat([subscribed, message]), Buffer.from("+PONG\r\n")],
        ];
        await withReconnectingClient(replies, { enableOfflineQueue: false }, async (client, reconnected) => {
          const messages: string[] = [];
          const listener = (message: string) => void messages.push(message);
          const subscribe = method === "unsubscribe" ? "subscribe" : "psubscribe";
          // Twice: each registration of a listener gets the message.
          await client[subscribe](name, listener);
          await client[subscribe](name, listener);
          await expect(client.ping()).rejects.toMatchObject({ code: "ERR_REDIS_CONNECTION_CLOSED" });

          // The client waits to dial again, and a command cannot wait with it.
          const unsubscribe = client[method] as (...args: unknown[]) => Promise<void>;
          for (const args of [[], [name], [[name]], [name, listener]]) {
            await expect(unsubscribe.apply(client, args)).rejects.toMatchObject({
              code: "ERR_REDIS_CONNECTION_CLOSED",
              message: "Connection is closed and offline queue is disabled",
            });
          }

          await reconnected;
          await client.send(wire, [name]);
          expect(await client.ping()).toBe("PONG");
          expect(messages).toEqual(["m", "m"]);
        });
      },
    );

    test("psubscribe() on a fresh client with the offline queue off rejects and keeps no listener", async () => {
      const payloads = [
        Buffer.concat([ack("psubscribe", "p*", 1), pmessage("p*", "pq", "m")]),
        Buffer.from("+PONG\r\n"),
      ];
      const { server, port } = await createMockRedisServer(payloads);
      const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`, { enableOfflineQueue: false });
      try {
        const connected = Promise.withResolvers<void>();
        client.onconnect = () => connected.resolve();
        const calls: string[] = [];
        await expect(client.psubscribe("p*", message => void calls.push(message))).rejects.toMatchObject({
          code: "ERR_REDIS_CONNECTION_CLOSED",
          message: "Connection is closed and offline queue is disabled",
        });
        await connected.promise;
        await client.psubscribe("p*");
        expect(await client.ping()).toBe("PONG");
        expect(calls).toEqual([]);
      } finally {
        client.close();
        server.close();
      }
    });

    test("the listener forms check their arguments as subscribe() and unsubscribe() do", async () => {
      await withMockClient([ack("subscribe", "a", 1)], async client => {
        await client.subscribe("a", () => {});
        const listener = () => {};
        const type = (name: string, expected: string, method: string) =>
          `Expected ${name} to be a ${expected} for '${method}'.`;
        const calls: [call: (client: any) => unknown, message: string][] = [
          [c => c.subscribe("a"), type("listener", "function", "subscribe")],
          [c => c.subscribe(1, listener), type("channel", "string or array", "subscribe")],
          [c => c.subscribe([], listener), "subscribe requires at least one channel"],
          [c => c.subscribe([null], listener), type("channel", "string", "subscribe")],
          [c => c.unsubscribe(["a"], listener), type("channel", "string", "unsubscribe")],
          [c => c.unsubscribe("a", 1), type("listener", "function", "unsubscribe")],
          [c => c.unsubscribe([]), "unsubscribe requires at least one channel"],
          [c => c.unsubscribe([null]), type("channel", "string", "unsubscribe")],
          [c => c.unsubscribe(1), type("channel", "string or array", "unsubscribe")],
          [c => c.psubscribe(1, listener), type("pattern", "string or array", "psubscribe")],
          [c => c.psubscribe([], listener), "psubscribe requires at least one pattern"],
          [c => c.psubscribe([null], listener), type("pattern", "string", "psubscribe")],
          // A message names its pattern as a string.
          [c => c.psubscribe([Buffer.from([0xff])], listener), type("pattern", "UTF-8 string", "psubscribe")],
          [c => c.punsubscribe(["a*"], listener), type("pattern", "string", "punsubscribe")],
          [c => c.punsubscribe([]), "punsubscribe requires at least one pattern"],
          [c => c.punsubscribe([null]), type("pattern", "string", "punsubscribe")],
          // Without a listener the patterns are the arguments of the command.
          [c => c.psubscribe(["a*"]), type("additional arguments", "string or buffer", "psubscribe")],
          [c => c.psubscribe("a*", undefined), type("additional arguments", "string or buffer", "psubscribe")],
          [c => c.punsubscribe("a*", 1n), type("additional arguments", "string or buffer", "punsubscribe")],
        ];
        for (const [call, message] of calls) expect(() => call(client)).toThrow(message);
      });
    });

    test("an array with a name that is not one stores no listener and removes none", async () => {
      const payloads = [
        ack("subscribe", "a", 1),
        ack("psubscribe", "a*", 2),
        Buffer.concat([push("message", "a", "m"), pmessage("a*", "a", "m"), Buffer.from("+PONG\r\n")]),
      ];
      await withMockClient(payloads, async client => {
        const calls: string[] = [];
        const stored = () => void calls.push("stored by a call that threw");
        expect(() => client.subscribe(["a", null as never], stored)).toThrow("Expected channel to be a string");
        expect(() => client.psubscribe(["a*", null as never], stored)).toThrow("Expected pattern to be a string");
        await client.subscribe("a", () => void calls.push("channel"));
        await client.psubscribe("a*", () => void calls.push("pattern"));
        expect(() => client.unsubscribe(["a", null as never])).toThrow("Expected channel to be a string");
        expect(() => client.punsubscribe(["a*", null as never])).toThrow("Expected pattern to be a string");
        expect(await client.ping()).toBe("PONG");
        expect(calls).toEqual(["channel", "pattern"]);
      });
    });

    // The child has nothing but the subscription: its stdout is a pipe, and the server is here.
    test.concurrent.each([
      `client.punsubscribe()`,
      `client.punsubscribe("p*")`,
      `client.punsubscribe(["p*"])`,
      `client.punsubscribe("p*", listener)`,
    ])("a pattern listener keeps the process alive until %s", async punsubscribe => {
      const connection = Promise.withResolvers<net.Socket>();
      const server = net.createServer(socket => {
        let commandsSeen = 0;
        socket.on("data", data => {
          for (let i = countRespCommands(data); i > 0; i--) {
            socket.write(
              [Buffer.from("+OK\r\n"), ack("psubscribe", "p*", 1)][commandsSeen++] ?? ack("punsubscribe", "p*", 0),
            );
          }
        });
        socket.on("error", () => {});
        connection.resolve(socket);
      });
      const { promise: listening, resolve: onListening } = Promise.withResolvers<void>();
      server.listen(0, "127.0.0.1", onListening);
      await listening;
      try {
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            "-e",
            `
            const client = new Bun.RedisClient(process.env.MOCK_REDIS_URL, { autoReconnect: false });
            const listener = async message => {
              console.log("message " + message);
              await ${punsubscribe};
              console.log("unsubscribed");
            };
            await client.psubscribe("p*", listener);
            console.log("subscribed");
            `,
          ],
          env: { ...bunEnv, MOCK_REDIS_URL: `redis://127.0.0.1:${(server.address() as net.AddressInfo).port}` },
          stdout: "pipe",
          stderr: "pipe",
        });
        const decoder = new TextDecoder();
        let stdout = "";
        for await (const chunk of proc.stdout) {
          const before = stdout;
          stdout += decoder.decode(chunk, { stream: true });
          if (!before.includes("subscribed\n") && stdout.includes("subscribed\n")) {
            (await connection.promise).write(pmessage("p*", "pq", "hello"));
          }
        }
        const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({
          stdout: "subscribed\nmessage hello\nunsubscribed\n",
          stderr: "",
          exitCode: 0,
        });
      } finally {
        server.close();
      }
    });
  });
});
