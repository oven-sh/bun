// The build has no text to find the key by.
const key = Symbol.for(["undici", "globalDispatcher", 1].join("."));
globalThis[key] = { dispatch: () => console.log("called") };
console.log(await fetch("http://127.0.0.1:1").catch(error => error.message));
globalThis[key] = null;
console.log(await fetch("http://127.0.0.1:1").catch(error => error.code));

/* Output:
fetch() cannot call the global dispatcher: the code for it isn't in this executable. Write Symbol.for("undici.globalDispatcher.1") somewhere in your program to keep it. (bun compile differs from bun run here: https://bun.com/docs/compiler/compatibility)
ECONNREFUSED
*/
