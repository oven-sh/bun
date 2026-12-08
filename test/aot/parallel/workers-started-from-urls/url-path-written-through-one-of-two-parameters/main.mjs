// Build prints: 1 x warn: TS100082: The build can't tell which file this Worker starts from. If that file isn't an entry point, the Worker fails to load
// Two functions name their parameter alike, and one of them stores the path of its URL.
function listen(worker) {
  return new Promise(resolve => {
    worker.onmessage = event => resolve("says " + event.data);
    worker.onerror = event => (event.preventDefault(), resolve("fails"));
  }).finally(() => worker.terminate());
}
function start(url) {
  return new Worker(url);
}
function startMoved(url) {
  url.pathname = url.pathname.replace("job.mjs", "absent.mjs");
  return new Worker(url);
}
console.log(await listen(start(new URL("./job.mjs", import.meta.url))));
console.log(await listen(startMoved(new URL("./job.mjs", import.meta.url))));
