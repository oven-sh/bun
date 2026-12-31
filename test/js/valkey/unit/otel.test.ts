import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import * as utils from "../test-utils";
import { ConnectionType, createClient, ctx, isEnabled } from "../test-utils";

describe.skipIf(!isEnabled)("Valkey: OpenTelemetry", () => {
  const spans: any[] = [];
  // The pipeline is process-global; leave nothing behind for later files.
  afterAll(() => Bun.otel.shutdown());
  beforeEach(() => {
    if (ctx.redis?.connected) ctx.redis.close?.();
    ctx.redis = createClient(ConnectionType.TCP);
    Bun.otel.start({
      serviceName: "valkey-otel-test",
      exporters: [{ export: (b: any[]) => spans.push(...b) }],
      instrumentations: { redis: "always" },
    });
  });

  async function collect() {
    await Bun.sleep(0);
    await Bun.otel.forceFlush();
    return spans.splice(0, spans.length).filter(s => s.scope.name === "bun.redis");
  }

  test("one CLIENT span per command with db semconv; values and credentials are not recorded", async () => {
    const redis = ctx.redis;
    const key = ctx.generateKey("otel");
    await redis.set(key, "secret-value");
    await redis.get(key);
    await redis.send("AUTH", ["hunter2"]).catch(() => {});
    const got = (await collect()).filter(s => ["SET", "GET", "AUTH"].includes(s.attributes["db.operation.name"]));
    // semconv: `{operation} {db.namespace}` (the SELECT index, 0 by default).
    expect(got.map(s => [s.name, s.attributes["db.query.text"], s.status.code])).toEqual([
      ["SET 0", `SET ${key} ...`, 0],
      ["GET 0", `GET ${key}`, 0],
      ["AUTH 0", undefined, 2],
    ]);
    expect(JSON.stringify(got)).not.toContain("secret-value");
    expect(JSON.stringify(got)).not.toContain("hunter2");
    const url = new URL(utils.DEFAULT_REDIS_URL);
    expect(got[0]).toMatchObject({
      kind: 2,
      attributes: {
        "db.system.name": "redis",
        "db.namespace": "0",
        "db.operation.name": "SET",
        "server.address": url.hostname,
        "server.port": Number(url.port),
      },
    });
  });

  test("db.namespace follows the database that the server confirmed", async () => {
    await ctx.redis.send("SELECT", ["3"]);
    await ctx.redis.get("key");
    await ctx.redis.send("SELECT", ["99999"]).catch(() => {});
    await ctx.redis.get("key");
    expect((await collect()).map(s => [s.name, s.attributes["db.namespace"]])).toEqual([
      ["SELECT 0", "0"],
      ["GET 3", "3"],
      ["SELECT 3", "3"],
      ["GET 3", "3"],
    ]);
  });

  test("replies as bytes: inside MULTI, and with a key that an object cannot hold", async () => {
    const key = ctx.generateKey("otel-bytes");
    await ctx.redis.send("HSET", [key, Buffer.from([0xff]), "secret"]);
    await ctx.redis.send("MULTI", []);
    await ctx.redis.send("HLEN", [key]);
    await ctx.redis.send("EXEC", [], { buffer: true });
    await ctx.redis.hgetall(key, { buffer: true }).catch(() => {});
    const got = await collect();
    expect(got.map(s => [s.name, s.status.code, s.attributes["error.type"]])).toEqual([
      ["HSET 0", 0, undefined],
      ["MULTI 0", 0, undefined],
      ["HLEN 0", 0, undefined],
      ["EXEC 0", 0, undefined],
      ["HGETALL 0", 2, "ERR_ENCODING_INVALID_ENCODED_DATA"],
    ]);
    expect(JSON.stringify(got)).not.toContain("secret");
  });

  test("neither ECHO nor the reply to an unknown command reveals a value", async () => {
    await ctx.redis.send("ECHO", ["secret"]);
    await ctx.redis.send("MADEUP", ["key", "secret"]).catch(() => {});
    await ctx.redis.send("CONFIG", ["secret"]).catch(() => {});
    const got = await collect();
    expect(got.map(s => s.attributes["db.query.text"])).toEqual(["ECHO", "MADEUP key ...", undefined]);
    expect(JSON.stringify(got)).not.toContain("secret");
  });

  test("captureDbStatement: false keeps the message of the server", async () => {
    Bun.otel.start({ exporters: [{ export: (b: any[]) => spans.push(...b) }], captureDbStatement: false });
    await ctx.redis.send("GET", []).catch(() => {});
    await ctx.redis.send("CONFIG", ["secret"]).catch(() => {});
    expect((await collect()).map(s => s.status.message)).toEqual([expect.stringContaining("wrong number"), "ERR"]);
  });

  test("subscribe() has a span, and what a reconnect restores has none", async () => {
    const [first, second] = [ctx.generateKey("otel-first"), ctx.generateKey("otel-second")];
    const subscriber = createClient(ConnectionType.TCP);
    try {
      const id = await subscriber.send("CLIENT", ["ID"]);
      const message = Promise.withResolvers<string>();
      await subscriber.subscribe([first, second], message.resolve);
      await ctx.redis.send("CLIENT", ["KILL", "ID", String(id)]);
      while ((await ctx.redis.publish(second, "secret")) === 0);
      expect(await message.promise).toBe("secret");
      await subscriber.unsubscribe();
    } finally {
      subscriber.close();
    }
    const got = (await collect()).filter(s => s.name.includes("SUBSCRIBE"));
    expect(got.map(s => [s.name, s.attributes["db.query.text"], s.status.code])).toEqual([
      ["SUBSCRIBE 0", `SUBSCRIBE ${first} ...`, 0],
      ["UNSUBSCRIBE 0", "UNSUBSCRIBE", 0],
    ]);
  });

  test("a subscribe() that the server refuses is an error", async () => {
    const user = ctx.generateKey("otel-user");
    await ctx.redis.send("ACL", ["SETUSER", user, "on", "nopass", "+@all", "resetchannels"]);
    const subscriber = createClient(ConnectionType.TCP);
    try {
      await subscriber.send("AUTH", [user, "any"]);
      await subscriber.subscribe("channel", () => {}).catch(() => {});
    } finally {
      subscriber.close();
      await ctx.redis.send("ACL", ["DELUSER", user]);
    }
    const got = (await collect()).filter(s => s.name.includes("SUBSCRIBE"));
    expect(got.map(s => [s.name, s.status.code, s.attributes["error.type"]])).toEqual([["SUBSCRIBE 0", 2, "NOPERM"]]);
  });

  test("commands issued inside an active span are its children", async () => {
    const redis = ctx.redis;
    const tracer = Bun.otel.tracer("test");
    await tracer.startActiveSpan("parent", async parent => {
      await redis.incr(ctx.generateKey("otel-counter"));
      parent.end();
    });
    const [incr] = (await collect()).filter(s => s.attributes["db.operation.name"] === "INCR");
    expect(incr.parentSpanId).toEqual(expect.any(String));
  });
});
