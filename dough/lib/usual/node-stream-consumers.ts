import { Buffer, TextDecoder } from "./bytes.ts";
import { $Uint8Array, ArrayBuffer } from "./typed.ts";

export async function buffer<S>(stream: Own<S>): Promise<Buffer> {
  const all: $Uint8Array[] = [], it = $$asyncIterator(stream);
  for (let step = await it.next(); !step.done; step = await it.next()) all.push(typeof step.value === "string" ? Buffer.from(step.value) : (step.value as $Uint8Array));
  return Buffer.concat(all);
}

export async function bytes<S>(stream: Own<S>): Promise<$Uint8Array> {
  return $Uint8Array.$of((await buffer(stream)).$items.slice());
}

export async function arrayBuffer<S>(stream: Own<S>): Promise<ArrayBuffer> {
  return (await bytes(stream)).buffer;
}

export async function text<S>(stream: Own<S>): Promise<string> {
  const decoder = new TextDecoder(), it = $$asyncIterator(stream);
  let all = "";
  for (let step = await it.next(); !step.done; step = await it.next()) all += typeof step.value === "string" ? step.value : decoder.decode(step.value as $Uint8Array, { stream: true });
  return all + decoder.decode();
}

export async function json<S>(stream: Own<S>): Promise<unknown> {
  return JSON.parse<unknown>(await text(stream));
}

export async function blob<S>(stream: Own<S>) {
  return new Blob([await buffer(stream)]);
}
