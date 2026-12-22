import { jest, mock, test, vi } from "bun:test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const get = load => {
  try {
    return load();
  } catch (error) {
    return String(error.message).slice(0, 22);
  }
};
test("a", async () => {
  vi.doMock("./other.mjs", async () => {
    await 0;
    return { x: 1 };
  });
  await import("./other.mjs");
  let turns = 0,
    counts = true;
  (async () => {
    while (counts && turns < 200) {
      turns++;
      await 0;
    }
  })();
  console.log("SAID", (await import("./user.mjs")).seen(), turns);
  counts = false;
});
