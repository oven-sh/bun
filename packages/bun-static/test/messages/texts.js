// The worker has ended, so that only this thread collects.
const worker = new Worker(new URL("./echo.js", import.meta.url));
await new Promise(resolve => (worker.addEventListener("close", resolve), worker.terminate()));
const texts = Array.from({ length: 8 }, () => Buffer.alloc(8 << 20, "a").toString());
(worker.postMessage({ text: "" }), Bun.gc(true));
console.error("<posting>");
for (const text of texts) worker.postMessage({ text });
console.error("<posting>");
