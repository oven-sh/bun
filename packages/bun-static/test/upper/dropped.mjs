// The list of what waits to be unused is short here, and the word behind its data makes that look like a whole address too.
const held = Array.from({ length: +process.argv[2] }, (_, n) => [n, `${n}`]);
const pause = () => new Promise(resolve => setTimeout(resolve, 5));
const start = async () => void (await fetch(process.argv[3]));
await pause().then(start);
for (let n = 0; n < 20; n++) (await pause(), Bun.gc(true));
console.log(await (await fetch(`${process.argv[3]}aborted`)).text(), held.length);
process.exit();
