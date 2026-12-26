// Bun.RedisClient against a small server.
import { RedisClient } from "bun";
import { once } from "node:events";
import { inspect } from "node:util";
import { checkpoint } from "./common.js";
import { bulk, place, push, server, sockets } from "./redis-server.mjs";

function shown(x) {
  if (x instanceof Error)
    return `${x} ${Object.keys(x)} ${"reply" in x ? shown(x.reply) : (x.cause ?? "")}`.replaceAll(place, "place");
  return Array.isArray(x) ? `[${x.map(shown)}]` : inspect(x, { breakLength: Infinity });
}
async function outcome(f) {
  try {
    return await Promise.resolve(f()).then(shown, error => "rejects " + shown(error));
  } catch (error) {
    return "throws " + shown(error);
  }
}
const log = async (label, f) => console.log(label, await outcome(f));
const { prototype } = RedisClient;

for (const key of Reflect.ownKeys(prototype)) {
  const { value, get, set, ...flags } = Object.getOwnPropertyDescriptor(prototype, key);
  console.log(String(key), value?.name, value?.length, get?.name, set?.name, JSON.stringify(flags));
}
await log("call", () => RedisClient());
await log("getter", () => prototype.connected);
await log("setter", () => (prototype.onclose = 1));
for (const receiver of [undefined, null, 1, {}]) await log("receiver", () => prototype.get.call(receiver));
for (const url of [
  "",
  "http://a",
  "redis://a:0",
  "redis://a:65536",
  "redis+unix://",
  "redis://%ff@a",
  "a b",
  "a".repeat(2040),
])
  await log("url", () => new RedisClient(url).connected);
for (const maxRetries of [-1, 1.5, "1", null, NaN, 2 ** 32, Infinity])
  await log("retries", () => new RedisClient(place, { maxRetries }).connected);
await log("tls", () => new RedisClient(place, { tls: 1 }));

const client = new (class extends RedisClient {})(`redis://us%20er:p%C3%A9%@${place}/2`);
await log("hello", () => client.connect());
const bytes = new Uint16Array([0x6162, 0xff63]);
const [buffer, text] = [{ buffer: true }, { buffer: false }];
// prettier-ignore
const LISTS = [
  [], ["a"], [null], [1.5, -0], ["é\ud800", bytes, 3], ["a", null, "nx"], ["a", "b", undefined, "ex", 1], ["a", "b", "c", "d", null],
  [buffer], ["a", buffer], ["a", 1, buffer, undefined], ["a", "b", "c", buffer], ["a", text], ["a", { buffer: 1 }], ["a", { buffer: true, b: 1 }],
  ["a", { buffer: undefined }], ["a", ["b", 1]], ["a", ["b"], buffer], ["a", []], ["a", { b: 1, 2: null, c: [1], [Symbol("s")]: 1 }], [{}], [true, 1n, 1n],
  ["a", "b", "c", {}], [new String("s"), bytes.buffer, new DataView(bytes.buffer, 1)], [new Blob(["blob"]), new Blob([]), Buffer.from("b")],
  ["a", { buffer: null }], ["a", { buffer: [] }], ["a", NaN], ["a", 2 ** 31], ["a", new Proxy(["b", "c"], {})],
];
for (const name in prototype)
  if (typeof client[name] === "function" && !/subscribe|^(close|duplicate)$/.test(name))
    for (const [n, list] of LISTS.entries()) await log(`${name} ${n}`, () => client[name](...list));
const nested = Object.assign(new String("outer"), {
  toString: () => (log("inner", () => client.get("inner")), "made"),
});
await log("nested", () => client.mget("a", nested, "b"));

// prettier-ignore
const REPLIES = [
  "+é", "+\xff\xe2\x82", "-\xff\xe2\x82", "-", "!2\r\nno", ":-9007199254740993", ",inf", ",nan", ",-0.0", "#t", "#f", "_", "$-1", "*-1", "*0", "=6\r\ntxt:ab",
  "(-123456789012345678901234567890", "(1e3", "~2\r\n:1\r\n*2\r\n-ERR inner\r\n#t", "%3\r\n+__proto__\r\n%0\r\n:2\r\n_\r\n*1\r\n+a\r\n+b",
  "%1\r\n$1\r\n\xff\r\n$1\r\na", "%1\r\n%0\r\n:1", "|1\r\n+a\r\n+b\r\n:1", "$3\r\n\xef\xbb\xbf", "?", ":x", "$1\r\nab", "*1\r\n".repeat(200) + "_",
];
for (const reply of REPLIES)
  for (const options of [text, buffer]) {
    await client.connect();
    await log(JSON.stringify(reply.slice(0, 40)), () =>
      client.send("REPLY", [Buffer.from(reply + "\r\n", "latin1")], options),
    );
  }
await client.connect();
checkpoint();
for (const item of ["_\r\n", "#t\r\n", ":1\r\n", "+text\r\n"]) {
  const list = await client.send("REPLY", ["*150000\r\n" + item.repeat(150_000)]);
  console.log(list.length, new Set(list));
}
for (const long of ["long é", "long"].map(text => text.repeat(300_000))) {
  const [[, text], [, bytes]] = await Promise.all([client.echo(long), client.echo(long, buffer)]);
  console.log(text === long, bytes.equals(Buffer.from(long)), client.bufferedAmount);
}
const many = await Promise.all(Array.from({ length: 2000 }, (_, n) => (n % 500 ? client.get(n) : client.info(n))));
console.log(many.every(([, key], n) => key === `${n}`));

const subscriber = await client.duplicate();
const [first, second] = ["first", "second"].map(
  name =>
    (...values) =>
      console.log(name, shown(values)),
);
async function publish(channel) {
  for (const socket of sockets) socket.write(push("message", channel, bulk("text")));
  await subscriber.ping();
}
await log("unsubscribe", () => subscriber.unsubscribe());
for (const list of [["a"], [1, first], [[], first], [[bytes], first], [["a", 1], first], ["a", second], ["a", first]])
  await log("subscribe", () => subscriber.subscribe(...list));
await log("subscriber", () => subscriber.get("a"));
await log("pattern", () => subscriber.psubscribe("p*"));
await log("drop", () => subscriber.send("DROP", []));
await log("restored", () => subscriber.ping());
for (const list of [["a", 1], ["b", first], ["a", first], ["a", second], [[1]], []]) {
  await publish("a");
  await log("unsubscribe", () => subscriber.unsubscribe(...list));
}
await log("no subscriber", () => subscriber.get("a"));
subscriber.close();

await log("errors in a list", () => client.send("REPLY", ["*5\r\n-ERR a\r\n+b\r\n-ERR c\r\n-\r\n$1\r\n7\r\n"]));
const most = await Promise.all(
  Array.from({ length: 2 ** 14 + 9 }, (_, n) => (n === 2 ** 14 - 9 ? client.info("" + n) : client.get("" + n))),
);
console.log(
  "most",
  most.every((words, n) => +words[1] === n),
);

client.onconnect = (self, hello) => console.log("onconnect", self === client, shown(hello));
client.onclose = function (error) {
  console.log("onclose", this === client, shown(error));
};
await Promise.all([log("drop", () => client.send("DROP", [])), log("queued", () => client.info())]);
const pending = log("pending", () => client.get("a"));
client.close();
console.log("closed", client.connected);
await pending;
await log("closed", () => client.get("a"));
await log("offline", () => new RedisClient(place, { enableOfflineQueue: false, idleTimeout: 1 }).get("a"));
await log("password", () => new RedisClient(`redis://:wrong@${place}`).get("a"));
const idle = new RedisClient(place, { idleTimeout: 1 });
await log("idle", () => new Promise(resolve => ((idle.onclose = resolve), idle.connect())));
await once(server.close(), "close");
await log("refused", () => new RedisClient(place, { maxRetries: 1 }).get("a"));
await log("refused", () => new RedisClient(place, { autoReconnect: false }).connect());
await log("no file", () => new RedisClient("redis+unix:///nowhere/socket", { maxRetries: 0 }).connect());
