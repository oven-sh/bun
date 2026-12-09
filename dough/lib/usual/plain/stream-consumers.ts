"use dough";
export async function buffer(stream) {
  const all = [];
  for await (const chunk of stream) all.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  return Buffer.concat(all);
}

export async function bytes(stream) {
  return new Uint8Array(await buffer(stream));
}

export async function arrayBuffer(stream) {
  return (await bytes(stream)).buffer;
}

export async function blob(stream) {
  return new Blob([await buffer(stream)]);
}

export async function text(stream) {
  const decoder = new TextDecoder();
  let all = "";
  for await (const chunk of stream) all += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
  return all + decoder.decode();
}

export async function json(stream) {
  return JSON.parse(await text(stream));
}
