import { jest, mock, test, vi } from "bun:test";
const show = it => {
  if (it === null || typeof it !== "object") return typeof it + " " + String(it).trim();
  let d;
  try {
    d = JSON.stringify(it.default);
  } catch (e) {
    d = e.name;
  }
  return Object.keys(it).sort().join() + " " + [it.v, it.n].join() + " " + d;
};
const say = (at, deed) => {
  let it;
  try {
    it = deed();
  } catch (e) {
    it = "threw " + e.name;
  }
  if (it?.then)
    return it.then(
      x => console.log("SAID", at, show(x)),
      e => console.log("SAID", at, "rejected " + e.name),
    );
  console.log("SAID", at, show(it));
};
test("t", async () => {
  vi.doMock("./m.cjs", () => {
    console.log("SAID factory");
    return { ...jest.requireActual("./m.cjs"), v: 9 };
  });
  say("req", () => require("./m.cjs"));
  await say("sale", async () => (await import("./sale.mjs")).sold());
});
