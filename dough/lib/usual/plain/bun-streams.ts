"use dough";
import "./body-streams.ts";

const whole = stream => new Response(stream);

export async function readableStreamToArray(stream) {
  return Array.fromAsync(stream);
}

export const readableStreamToText = stream => whole(stream).text(), readableStreamToJSON = stream => whole(stream).json(), readableStreamToBytes = stream => whole(stream).bytes();
export const readableStreamToArrayBuffer = stream => whole(stream).arrayBuffer(), readableStreamToBlob = stream => whole(stream).blob();
