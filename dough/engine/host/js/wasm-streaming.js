"use strict";
const { ERR_INVALID_ARG_TYPE } = require("internal/errors");
const { isAnyArrayBuffer } = require("internal/types");

const refused = message => binding.coded(new TypeError(message), "ERR_WEBASSEMBLY_RESPONSE");

async function bytesOf(source) {
  const response = await source;
  if (!(response instanceof Response)) throw ERR_INVALID_ARG_TYPE("source", "an instance of Response or an Promise resolving to Response", response);
  const type = response.headers.get("content-type") || null;
  if (`${type}`.toLowerCase() !== "application/wasm") throw refused(`WebAssembly response has unsupported MIME type '${type}'`);
  if (!response.ok) throw refused(`WebAssembly response has status code ${response.status}`);
  if (response.bodyUsed) throw refused("WebAssembly response body has already been used");
  const chunks = [];
  for await (const chunk of response.body ?? []) {
    if (!ArrayBuffer.isView(chunk) && !isAnyArrayBuffer(chunk)) throw new TypeError("chunk must be an ArrayBufferView or an ArrayBuffer");
    if (binding.option(ArrayBuffer.isView(chunk) ? chunk.buffer : chunk, "detached")) throw new TypeError("Underlying ArrayBuffer has been detached from the view or out-of-bounds");
    chunks.push(chunk);
  }
  return Bun.concatArrayBuffers(chunks);
}

exports.compileStreaming = async (wasm, source, options) => wasm.compile(await bytesOf(source), options);
exports.instantiateStreaming = async (wasm, source, imports, options) => wasm.instantiate(await bytesOf(source), imports, options);
