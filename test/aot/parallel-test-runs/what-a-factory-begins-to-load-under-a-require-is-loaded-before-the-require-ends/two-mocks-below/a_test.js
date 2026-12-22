import { test, vi, afterAll } from "bun:test";
const note = word => {
  globalThis.runs = (globalThis.runs ?? "") + word + " ";
};
const asked = name => {
  try {
    const got = require(name);
    return String(got.seen ?? got.width);
  } catch (error) {
    return "threw " + String(error?.message).slice(0, 22);
  }
};
const begun = [];
test("a", async () => {
  vi.doMock("./wick.mjs", original => {
    note("f<");
    begun.push(original());
    note("f-");
    return { width: "mock" };
  });
  vi.doMock("./oil.mjs", original => {
    note("g<");
    begun.push(original());
    note("g-");
    return { depth: "mock" };
  });
  console.log(asked("./lamp.mjs"), "|", globalThis.runs);
  await Promise.allSettled(begun);
  console.log("later", globalThis.runs);
});
