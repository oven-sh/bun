// Nothing here names the symbols under which fetch() looks for it.
import { getGlobalDispatcher } from "undici";

getGlobalDispatcher().dispatch = (_: unknown, handler: any) => (handler.onError(new Error("called")), true);
console.log(await fetch("http://127.0.0.1:1").catch(error => error.cause.message));

/* Output:
called
*/
