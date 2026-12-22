import { test, vi } from "bun:test";
let open;
globalThis.gate = new Promise(done => {
  open = done;
});
const begun = new Promise(tell => {
  globalThis.tellThatBodyHasBegun = tell;
});
test("the body behind its await imports an importer of the mock", async () => {
  const first = import("./a.mjs").then(
    held => held.get(),
    error => error.message,
  );
  await begun;
  vi.doMock("./a.mjs", async () => {
    const real = await vi.importActual("./a.mjs");
    return { get: () => "mocked over " + real.state };
  });
  const other = import("./b.mjs").then(held => held.read());
  open();
  console.log("| " + (await other));
  console.log(`| SAID ${await first} | ${globalThis.bodies}`);
}, 3000);
