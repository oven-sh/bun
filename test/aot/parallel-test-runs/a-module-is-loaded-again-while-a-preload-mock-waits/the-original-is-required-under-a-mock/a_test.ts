import { jest, mock, test, vi } from "bun:test";
async function say(name: string, get: () => unknown) {
  try {
    console.log(name, await get());
  } catch (error) {
    console.log(name, (error as Error).name);
  }
}
test("imports the mock", async () => {
  await say("mock", async () => (await import("node:util")).format("text"));
});
test("loads the original behind a reset", async () => {
  jest.resetModules();
  await say("mocked", async () => {
    await mock.module("./middle", () => ({ middle: (text: string) => `mocked ${text}` }));
    return 1;
  });
  await say("imported", async () => (await import("./middle")).middle("text"));
  await say("original", () => jest.requireActual("./middle").middle("text"));
  await say("middle", async () => (await import("./middle")).middle("text"));
  await say("leaf", async () => (await import("./leaf")).leaf("text"));
});
