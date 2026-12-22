import { jest, mock, test, vi } from "bun:test";
vi.mock("./settings.mjs", async original => ({ ...(await original()) }));
const word = it => String(typeof it === "function" ? it() : it);
const tried = async (label, load) => {
  let said;
  try {
    said = await load();
  } catch (error) {
    said =
      "threw " +
      error.name +
      " " +
      String(error.message)
        .replace(/\/\S*\//g, "")
        .slice(0, 60);
  }
  console.log(
    "SAID " +
      label +
      " " +
      said +
      " calls " +
      (globalThis.calls ?? 0) +
      " settings " +
      (globalThis.settingsRan ?? 0) +
      " store " +
      (globalThis.storeRan ?? 0),
  );
};
test("the kiln is cold", async () => {
  await tried("first", async () => word((await import("./app.mjs")).start));
});
test("behind the failure", async () => {
  console.log(
    "SAID laid" +
      " calls " +
      (globalThis.calls ?? 0) +
      " settings " +
      (globalThis.settingsRan ?? 0) +
      " store " +
      (globalThis.storeRan ?? 0),
  );
  await tried("asked", async () => {
    globalThis.isLit = true;
    const it = await import("./app.mjs");
    return word(it.start);
  });
  await tried("again", async () => {
    globalThis.isLit = true;
    const it = await import("./app.mjs");
    return word(it.start);
  });
});
