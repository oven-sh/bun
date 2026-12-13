// Code outside the executable may ask for process.send(), which takes a net.Server to another process. That loads none of node:http.
// Flags: --external ./outside.node
// STATISTIC: FunctionsLowered <= 4600
export const load = () => (globalThis.addon ? require("./outside.node") : undefined);
console.log(load());
