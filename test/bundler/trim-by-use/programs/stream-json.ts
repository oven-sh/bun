const stream = () =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"a":'));
      controller.enqueue(new TextEncoder().encode("[1,2]}"));
      controller.close();
    },
  });
console.log(await (stream() as any).json(), await Bun.readableStreamToJSON(stream()));
console.log(await new Response('{"b":1}').json(), await new Blob(["[3]"]).json());
