const sleep = parseFloat(process.argv.at(-1));
console.log("Sleeping for", sleep, "ms");
const start = performance.now();
await Bun.sleep(sleep);
console.log("Slept for", String(performance.now() - start), "ms");
