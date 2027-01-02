new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1])));
const views = [];
for (let n = 0; n < 20 * process.argv.length; n++)
  views.push(new Uint8Array(new WebAssembly.Memory({ initial: 8 }).buffer).fill(n));
console.log(views.every((view, n) => view.at(-1) === n));
