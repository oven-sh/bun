// Reads a list of sources for each worker.
import { observe } from "./evaluate";

declare const self: Worker;

const nextMessage = (worker: Worker) =>
  new Promise<string[]>((resolve, reject) => {
    worker.onmessage = event => resolve(event.data);
    worker.onerror = event => reject(new Error(event.message));
  });

if (Bun.isMainThread) {
  const lists: string[][] = await Bun.stdin.json();
  const workers = lists.map(() => new Worker(import.meta.path));
  await Promise.all(workers.map(nextMessage));
  const results = workers.map(nextMessage);
  workers.forEach((worker, i) => worker.postMessage(lists[i]));
  console.log(JSON.stringify(await Promise.all(results)));
  workers.forEach(worker => worker.terminate());
} else {
  self.onmessage = event => postMessage(event.data.map(observe));
  postMessage("ready");
}
