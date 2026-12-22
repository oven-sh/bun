import { test, mock, vi } from "bun:test";
let calls = 0,
  others = 0;
const show = all =>
  all
    .map(r =>
      r.status === "rejected"
        ? r.reason.message
        : "loaded " + (r.value.flag ?? r.value.seen?.() ?? r.value.default?.flag),
    )
    .join();
mock.module("./dep.js", async () => {
  calls++;
  await 0;
  if (calls === 1) throw new Error("tardy " + calls);
  return { flag: "mock " + calls };
});
test("a", async () => {
  console.log("a", show(await Promise.allSettled([import("./user.js"), import("./dep.js")])), calls, others);
  console.log("b", show(await Promise.allSettled([import("./user.js"), import("./dep.js")])), calls, others);
});
