// arrayBuffer() of a stream whose only chunk is a string settles with an ArrayBuffer.
const one = chunk =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(chunk);
      controller.close();
    },
  });
const show = buffer => {
  const view = new DataView(buffer);
  console.log(buffer instanceof ArrayBuffer, buffer instanceof Uint8Array, buffer.byteLength, view.getUint8(0));
  console.log(buffer.slice(1).byteLength, new Uint8Array(buffer).join());
};
show(await new Response(one("héllo")).arrayBuffer());
show(await new Request("http://example.com", { method: "POST", body: one("abc") }).arrayBuffer());
show(await Bun.readableStreamToArrayBuffer(one("你好")));
show(await Bun.readableStreamToArrayBuffer(one(new Uint8Array([1, 2, 3]))));
