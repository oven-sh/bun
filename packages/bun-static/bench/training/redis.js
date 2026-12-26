import { RedisClient } from "bun";
import { bulk, place, push, server, sockets } from "../../test/storage/redis-server.mjs";

const client = new RedisClient(place);
const REPLIES = [bulk("text"), "+OK\r\n", ":1\r\n", "_\r\n", `%1\r\n${bulk("a")}${bulk("b")}`];
for (let n = 0; n < 300; n++) {
  await client.set(`key ${n}`, "text", "EX", n);
  await client.get(`key ${n}`);
  await Promise.all([client.incr("a"), client.expire("a", n), client.hset("b", { n }), client.hgetall("b")]);
  await Promise.all([client.mget("a", "b"), client.lpush("a", n), client.sadd("a", n), client.del("a")]);
  for (const reply of REPLIES) await client.send("REPLY", [reply]);
}
await client.subscribe("channel", () => {});
for (let n = 0; n < 100; n++) {
  for (const socket of sockets) socket.write(push("message", "channel", bulk("text")).repeat(5));
  await client.ping();
}
client.close();
server.close();
