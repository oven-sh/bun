// kEnhanceStackBeforeInspector of https://github.com/nodejs/node/blob/v26.12.1/lib/events.js
let lastError: WeakRef<Error> | undefined;
let lastEmitter: WeakRef<object> | undefined;
let lastStack = "";

function record(error: Error, emitter: object) {
  lastStack = `${new Error().stack}`.split("\n").slice(4).join("\n");
  lastError = new WeakRef(error);
  lastEmitter = $isObject(emitter) ? new WeakRef(emitter) : undefined;
}

/** What follows the stack of `error` if it was thrown for lack of a listener. */
function describeEmission(error: unknown) {
  if (lastError?.deref() !== error) return "";
  let constructorInfo = "";
  try {
    const { name } = lastEmitter!.deref()!.constructor;
    if (name !== "EventEmitter") constructorInfo = ` on ${name} instance`;
  } catch {}
  return `\nEmitted 'error' event${constructorInfo} at:\n${lastStack}`;
}

export default { describeEmission, record };
