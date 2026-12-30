// serialize() finds a Buffer in an object literal and in an instance of a class.
import { deserialize, serialize } from "node:v8";

class Packet {
  constructor(public bytes: Buffer) {}
}

const copy = deserialize(serialize({ inner: { bytes: Buffer.from("a") }, packet: new Packet(Buffer.from("b")) }));
console.log(Buffer.isBuffer(copy.inner.bytes), Buffer.isBuffer(copy.packet.bytes));
