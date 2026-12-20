// Finds members without spelling their names.
const memory = new WebAssembly.Memory({ initial: 1, maximum: 3 });
const module = new WebAssembly.Module(Buffer.from("0061736d01000000020801016d016d020000", "hex"));
const instance = new WebAssembly.Instance(module, { m: { m: memory } });
for (const key in instance) console.log(key, Object.isFrozen(instance[key]));
for (const key in memory) {
  if (!key.endsWith("Buffer")) continue;
  const bytes = new Uint8Array(memory.buffer);
  console.log(key, memory[key]() === memory.buffer, bytes.length);
}
