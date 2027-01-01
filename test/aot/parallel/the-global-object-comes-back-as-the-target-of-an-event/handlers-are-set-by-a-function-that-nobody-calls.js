// A handler that is never set hands the global object to nobody, so the library stays out of the image.
// STATISTIC: ImageFunctionsEmitted <= 420
function listen() {
  self.onmessage = event => postMessage(typeof event.target.process.finalization);
  onerror = event => postMessage(typeof event.target.Bun.sql);
}
console.log("done");
