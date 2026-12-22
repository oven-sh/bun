import { test, vi } from "bun:test";
const ask = async (at, path, name) => {
  try {
    console.log("SAID", at, (await import(path))[name]());
  } catch (e) {
    console.log("SAID", at, "threw", String(e.message).slice(0, 40));
  }
};
const dep = async at => {
  try {
    console.log("SAID", at, (await import("./dep.js")).who);
  } catch (e) {
    console.log("SAID", at, "threw", String(e.message).slice(0, 40));
  }
};
test("u", async () => {
  await ask("in the next file", "./user.js", "viaUser");
  await ask("fresh in the next file", "./fresh.js", "viaFresh");
  await dep("dep in the next file");
});
