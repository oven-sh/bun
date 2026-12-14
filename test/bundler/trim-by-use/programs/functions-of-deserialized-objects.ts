// The bytes hold a Map, a Set and typed arrays. Nothing here makes one.
import { deserialize } from "node:v8";
const serialized =
  "DgAAAAIDAACAbWFwHhABAACAYQcf/////wMAAIBzZXQdBQIAAAAg/////wUAAIBieXRlcxYCAAAAAAAAAAADAAAAAAAAABUDAAAAAAAAAAECAwYAAIBmbG9hdHMWCQAAAAAAAAAAEAAAAAAAAAAVEAAAAAAAAAAAAAAAAAD4PwAAAAAAAABA/////w==";
const value: any = deserialize(Buffer.from(serialized, "base64"));
console.log(
  value.map.get("a"),
  value.set.has(2),
  value.bytes.subarray(1).join("-"),
  value.floats.map((x: number) => x * 2).join(),
);
