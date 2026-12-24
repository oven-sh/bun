// Behind a byte, the texts have to be encoded, and are then too many bytes.
const megabyte = "é".repeat(2 ** 20);
function start(controller) {
  for (let n = 0; n < 1100; n++) (controller.enqueue(new Uint8Array(1)), controller.enqueue(megabyte));
  controller.close();
}
console.log(await Bun.readableStreamToText(new ReadableStream({ start })).then(text => text.length, String));
