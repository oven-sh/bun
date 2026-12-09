// From Bun's src/js/node/stream.consumers by tools/port-node.ts
"use strict";
const { $inheritsReadableStream } = require("internal/node-natives");
var JSONParse = JSON.parse;
async function blob(stream) {
  if ($inheritsReadableStream(stream))
    return Bun.readableStreamToBlob(stream);
  let chunks = [];
  for await (let chunk of stream)
    chunks.push(chunk);
  return new Blob(chunks);
}
async function arrayBuffer(stream) {
  if ($inheritsReadableStream(stream))
    return Bun.readableStreamToArrayBuffer(stream);
  return (await blob(stream)).arrayBuffer();
}
async function bytes(stream) {
  if ($inheritsReadableStream(stream))
    return Bun.readableStreamToBytes(stream);
  return (await blob(stream)).bytes();
}
async function buffer(stream) {
  return Buffer.from(await arrayBuffer(stream));
}
async function text(stream) {
  if ($inheritsReadableStream(stream))
    return Bun.readableStreamToText(stream);
  let dec = /* @__PURE__ */ new TextDecoder, str = "";
  for await (let chunk of stream)
    if (typeof chunk === "string")
      str += chunk;
    else
      str += dec.decode(chunk, { stream: !0 });
  return str += dec.decode(void 0, { stream: !1 }), str;
}
async function json(stream) {
  if ($inheritsReadableStream(stream))
    return Bun.readableStreamToJSON(stream);
  let str = await text(stream);
  return JSONParse(str);
}
var in_default = {
  arrayBuffer,
  bytes,
  text,
  json,
  buffer,
  blob
};
module.exports = in_default;
