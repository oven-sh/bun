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

const other = new Error("The error of a refused call");
const isRefusedLater = call =>
  new Thread(() => call().then(ignore, error => error instanceof ConcurrentAccessError)).asyncJoin();

async function textOf(stream) {
  let text = "";
  for await (const chunks of stream) for (const chunk of chunks) text += Buffer.from(chunk);
  return text;
}

let peer;
async function echo(session) {
  peer = session;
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
refuse(() => client.destroy(other));
refuse(() => void (server.busy = true));
assert.strictEqual(server.busy, false);

const stream = await client.createBidirectionalStream();
refuse(() => stream.setBody("other"));
refuse(() => stream.destroy(other));
assert.ok(await isRefusedLater(() => stream[Symbol.asyncIterator]().next()));
stream.setBody("text");
assert.strictEqual(await textOf(stream), "text");

const written = await client.createBidirectionalStream();
refuse(() => written.writer);
const { writer } = written;
refuse(() => writer.fail());
assert.ok(await isRefusedLater(() => writer.end()));
writer.writeSync("text");
writer.endSync();
await written.closed;
assert.ok(await isRefusedLater(() => textOf(written)));
assert.strictEqual(await new Thread(() => writer.end()).asyncJoin(), 4);
assert.strictEqual(await textOf(written), "text");

const aborted = await client.createBidirectionalStream();
refuse(() => aborted.destroy(other));
aborted.destroy();
assert.ok(aborted.destroyed);

client.destroy();
assert.ok(client.destroyed);
await client.closed;

refuse(() => server.destroy(other));
refuse(() => server.close());
// Otherwise close() waits for its idle timeout.
peer.destroy();
await server.close();
const onAnotherThread = call => new Thread(call).join();
for (const it of [client, server]) onAnotherThread(() => void it.close());
for (const it of [client, server, aborted]) onAnotherThread(() => void it.destroy());
console.log("ok");
