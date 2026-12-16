// The global object does not take it, and native code asks the module.
import { getGlobalDispatcher, setGlobalDispatcher } from "undici";

Object.freeze(globalThis);
const mine: any = { dispatch: (_: unknown, handler: any) => handler.onResponseError(null, new Error("called")) };
setGlobalDispatcher(mine);
console.log(getGlobalDispatcher() === mine, await fetch("http://127.0.0.1:1").catch(error => error.cause.message));

/* Output:
true called
*/
