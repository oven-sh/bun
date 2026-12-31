// The program names the member, and never calls the function that holds it.
let reads = 0;
Object.defineProperty(globalThis, Symbol.for("undici.globalDispatcher.1"), { get: () => (reads++, {}) });
Bun.fetch.preconnect("http://127.0.0.1:1");
console.log(reads);

/* Output:
1
*/
