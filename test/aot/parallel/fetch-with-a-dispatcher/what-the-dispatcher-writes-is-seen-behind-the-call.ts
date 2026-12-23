// A dispatcher runs inside fetch(), fetch.preconnect() and abort(), and what it writes is read behind them.
let reads = 0;
let dispatched = 0;
let aborted = "no";
const dispatcher = {
  dispatch(_opts: unknown, handler: any) {
    dispatched++;
    handler.onRequestStart({ abort: (reason: string) => (aborted = reason) });
  },
};
Object.defineProperty(globalThis, Symbol.for("undici.globalDispatcher.1"), { get: () => (reads++, dispatcher) });

fetch.preconnect("http://127.0.0.1:1");
console.log(reads);
const controller = new AbortController();
const pending = fetch("http://127.0.0.1:1", { signal: controller.signal });
console.log(reads, dispatched, aborted);
controller.abort("yes");
console.log(aborted, await pending.catch(reason => reason));

/* Output:
1
2 1 no
yes yes
*/
