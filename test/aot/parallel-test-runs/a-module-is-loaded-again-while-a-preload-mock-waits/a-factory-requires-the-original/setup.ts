import { vi } from "bun:test";
vi.mock("node:util", async () => {
  console.log("the factory");
  await 0;
  return { format: () => "mocked", default: {} };
});
