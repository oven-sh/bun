import { jest, mock } from "bun:test";
try {
  mock.module("./tax", () => ({ ...jest.requireActual("./tax"), rate: "mock rate" }));
} catch (error: any) {
  console.log(error.message.slice(0, 22));
}
console.log("tax runs");
await 1;
export const rate = "real rate";
