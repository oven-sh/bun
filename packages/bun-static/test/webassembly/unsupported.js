// The module imports a memory, and has a tag, which takes the engine.
const module = new WebAssembly.Module(Buffer.from("0061736d01000000010401600000020801016d016d0200000d03010000", "hex"));
const memory = new WebAssembly.Memory({ initial: 4096 });
new WebAssembly.Instance(module, { m: { m: memory } });
const [bytes, before] = [new Uint8Array(memory.buffer), process.memoryUsage.rss()];
for (let at = 0; at < bytes.length; at += 4096) if (bytes[at]) throw new Error("not blank");
console.log(process.memoryUsage.rss() - before);
