// An error that native code makes in a job below process.nextTick lists the async functions that wait for it, not the function that ran the jobs.
async function inner() {
  return await WebAssembly.compileStreaming(
    new Response("not a module", { headers: { "Content-Type": "text/plain" } }),
  );
}
async function middle() {
  return (await inner()) instanceof WebAssembly.Module;
}
async function outer() {
  return (await middle()) ? 1 : 0;
}
const { promise, resolve } = Promise.withResolvers<Error>();
process.nextTick(() => outer().catch(resolve));
const error = await promise;
const frames = String(error.stack)
  .split("\n")
  .slice(1)
  .map(line => line.trim().split(" ").slice(1, -1).join(" "));
console.log(error.name, frames.join(" < "));
