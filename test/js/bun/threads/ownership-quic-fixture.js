// What a refused call of another Thread leaves of a QUIC object: its owner goes on using it.
import assert from "node:assert";
import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, listen } from "node:quic";

const read = name => readFileSync(new URL(`../../node/test/fixtures/keys/agent1-${name}.pem`, import.meta.url));
const identity = { keys: [createPrivateKey(read("key"))], certs: [read("cert")] };
const ignore = () => {};

function refuse(call) {
  new Thread(() => assert.throws(call, ConcurrentAccessError)).join();
}

async function textOf(stream) {
  let text = "";
  for await (const chunks of stream) for (const chunk of chunks) text += Buffer.from(chunk);
  return text;
}

async function echo(session) {
  session.closed.catch(ignore);
  session.onstream = async stream => {
    stream.closed.catch(ignore);
    stream.setBody(await textOf(stream));
  };
}

const server = await listen(echo, { sni: { "*": identity }, alpn: ["test"] });
const client = await connect(server.address, { alpn: "test", verifyPeer: "manual" });
await client.opened;

refuse(() => client.close());
refuse(() => client.destroy());
refuse(() => void (server.busy = true));
assert.strictEqual(server.busy, false);

const stream = await client.createBidirectionalStream();
refuse(() => stream.setBody("other"));
refuse(() => stream.destroy());
stream.setBody("text");
assert.strictEqual(await textOf(stream), "text");

const aborted = await client.createBidirectionalStream();
refuse(() => aborted.destroy());
aborted.destroy();
assert.ok(aborted.destroyed);

client.destroy();
assert.ok(client.destroyed);
await client.closed;

refuse(() => server.destroy());
refuse(() => server.close());
await server.close();
console.log("ok");
