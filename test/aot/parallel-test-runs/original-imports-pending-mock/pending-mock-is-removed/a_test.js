import { test, vi } from "bun:test";
test("an original loaded while another factory of the same file is pending links the real module", async () => {
  const ran = (globalThis.ran = []);
  const hasRun = async name => {
    while (!ran.includes(name)) await new Promise(done => setImmediate(done));
  };
  let open;
  const gate = new Promise(done => (open = done));
  vi.doMock("./kettle.mjs", async () => {
    ran.push("early factory");
    await gate;
    return { name: "early" };
  });
  const held = import("./kettle.mjs");
  await hasRun("early factory");
  vi.doMock("./tray.mjs", async original => ({ ...(await original()), more: 1 }));
  const last = import("./tray.mjs");
  await hasRun("tray");
  vi.doUnmock("./kettle.mjs");
  open();
  console.log("held:", (await held).name);
  console.log("tray:", (await last).name);
  console.log("kettle again:", (await import("./kettle.mjs")).name);
  console.log("tray again:", (await import("./tray.mjs")).name);
  console.log("ran:", ran.join());
});
