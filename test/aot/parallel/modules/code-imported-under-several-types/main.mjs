const first = await import("./ledger.cjs", { with: { type: "unknown" } });
const pending = import("./ledger.cjs", { with: { type: "file" } });
const again = await import("./ledger.cjs", { with: { type: "unknown" } });
const required = import.meta.require("./ledger.cjs", { type: "unknown" });
console.log(Object.keys(first).join(), Object.keys(again).join(), first === again, required.red);
await pending;
