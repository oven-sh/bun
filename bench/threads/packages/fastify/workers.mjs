import { report } from "./report.mjs";
import { url } from "./worker.mjs";
const urls = [url];
for (let i = 1; i < +process.argv[2]; i++)
  urls.push(
    await new Promise((done, fail) => {
      const worker = new Worker(new URL("./worker.mjs", import.meta.url));
      worker.onerror = e => fail(new Error(e.message));
      worker.onmessage = e => done(e.data);
    }),
  );
await report(urls);
