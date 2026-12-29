// Only a Worker imports the source, and it sends the module back.
const worker = new Worker(new URL("./job.mjs", import.meta.url));
const { data } = await new Promise((resolve, reject) => {
  worker.onmessage = resolve;
  worker.onerror = reject;
});
console.log(data[0], new WebAssembly.Instance(data[1]).exports.add(5, 6));
