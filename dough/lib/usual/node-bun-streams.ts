import { Blob, Response } from "./bodies.ts";
import { $Uint8Array, ArrayBuffer } from "./typed.ts";
import { ReadableStream } from "./web-reading.ts";

export async function readableStreamToArray(stream: ReadableStream): Promise<$Shared<unknown[]>> {
  const all: $Shared<unknown[]> = [], it = stream.values();
  for (let step = await it.next(); !step.done; step = await it.next()) all.push(step.value);
  return all;
}

export function readableStreamToText(stream: ReadableStream): Promise<string> {
  return new Response(stream).text();
}

export function readableStreamToJSON(stream: ReadableStream): Promise<unknown> {
  return new Response(stream).json();
}

export function readableStreamToBytes(stream: ReadableStream): Promise<$Uint8Array> {
  return new Response(stream).bytes();
}

export function readableStreamToArrayBuffer(stream: ReadableStream): Promise<ArrayBuffer> {
  return new Response(stream).arrayBuffer();
}

export function readableStreamToBlob(stream: ReadableStream): Promise<Blob> {
  return new Response(stream).blob();
}
