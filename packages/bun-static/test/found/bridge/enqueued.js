// A stream of bytes takes the buffer of a chunk.

const fromBuild = new Uint8Array([1, 2, 3, 4]);
const scratch = new Uint8Array([5, 6, 7, 8]);
const attempt = f => {
  try {
    return String(f());
  } catch (error) {
    return error.name;
  }
};
async function main(size) {
  let controller;
  const reader = new ReadableStream({ type: "bytes", start: given => void (controller = given) }).getReader();
  async function show(name, ...seen) {
    const { value } = await reader.read();
    console.log(name, seen.join(), value.length, value.byteOffset, value[0], value[value.length - 1]);
  }
  const make = () => new Uint8Array(size).fill(7);

  const view = make();
  controller.enqueue(view);
  view[0] = 1;
  await show("view", view.length, view.byteLength, view[0], view.buffer.byteLength);
  console.log(
    attempt(() => view.fill(1)),
    attempt(() => view.slice()),
    attempt(() => view.subarray()),
    attempt(() => new Uint8Array(view.buffer)),
    attempt(() => controller.enqueue(view)),
  );

  const whole = make();
  const [part, words, data] = [whole.subarray(4, 8), new Uint32Array(whole.buffer), new DataView(whole.buffer)];
  controller.enqueue(part);
  whole[4] = words[1] = 1;
  await show(
    "others",
    whole.length,
    words.length,
    part.byteOffset,
    attempt(() => data.setUint8(4, 1)),
  );

  const checked = make();
  for (let i = 0, n = checked.length; i < n; i++) {
    if (!i) controller.enqueue(checked);
    checked[i] = 1;
  }
  await show("checked before");

  const walked = make();
  walked.map((_, i) => (i || controller.enqueue(walked), 0));
  await show("in a callback");
  let calls = 0;
  make().forEach((_, i, all) => calls++ || controller.enqueue(all));
  await show("counted", calls);
  const source = Buffer.alloc(size, 7);
  await show("a source", Uint8Array.from(source, (x, i) => (i || controller.enqueue(source), x)).length);

  controller.enqueue(fromBuild);
  fromBuild[0] = 9;
  await show("from the build", fromBuild.length);
  controller.enqueue(scratch.subarray(1));
  scratch[1] = 9;
  await show("a part of one", scratch.length);

  let reused = make();
  for (let n = 0; n < 3; n++) {
    if (!reused.byteLength) reused = make();
    reused[0] = n;
    controller.enqueue(reused.subarray(0, 2));
  }
  for (let n = 0; n < 3; n++) await show("reused");
}
main(4 * process.argv.length + 400);
