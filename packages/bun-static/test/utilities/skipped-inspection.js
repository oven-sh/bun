// Also with inference.
import { checkpoint, log } from "../system/common.js";

const CUSTOM = Symbol.for("nodejs.util.inspect.custom");
checkpoint();
// Only the engine prints this.
const foreign = new Function("/* bun:jsc */ return {}")();
const redacting = Object.defineProperty({ shown: 1 }, CUSTOM, { value: () => "redacted".toUpperCase() });
const isRedacted = value => Bun.inspect(Object.assign(new Error(), { foreign, value })).includes(redacting[CUSTOM]());

// The properties of an error don't inspect themselves, unlike the target of a proxy and the result of "toJSON".
log(isRedacted(redacting), isRedacted([redacting]));
log(isRedacted(new Proxy(redacting, {})));
log(isRedacted(new Proxy({ [CUSTOM]: () => redacting }, {})));
log(isRedacted(Object.assign(new Bun.Cookie("a", "b"), { toJSON: () => redacting })));
log(isRedacted({ $$typeof: Symbol.for("react.element"), type: "a", props: { children: redacting } }));

function itself() {
  return this;
}
log(Bun.inspect([foreign, Object.defineProperty({ shown: 2 }, CUSTOM, { get: () => itself })]));
