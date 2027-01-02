// Listeners that cause their own event overflow the stack, and there is room left to report that.
process.on("uncaughtException", error => console.log(error.name, JSON.stringify({ hasStack: !!error.stack })));

const target = new EventTarget();
const dispatch = () => target.dispatchEvent(new Event("again"));
target.addEventListener("again", dispatch);
function abort(signalOf) {
  const controller = new AbortController();
  signalOf(controller.signal).addEventListener("abort", () => abort(signalOf));
  controller.abort("again");
}
for (let round = 0; round < 2; round++) {
  console.log(dispatch());
  abort(signal => signal);
  abort(signal => AbortSignal.any([signal]));
  console.log((0, eval)(`/* bun:jsc */ ${round}`));
}
