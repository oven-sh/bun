// The mocks call the functions that they replace.
import { expect, jest, test, vi } from "bun:test";
import { fee } from "./fee";
import { rate } from "./tax";
vi.mock("./tax", async () => {
  const real = await vi.importActual<typeof import("./tax")>("./tax");
  return { rate: () => ["mock", real.rate()].join(" ") };
});
jest.mock("./fee", () => {
  const real = jest.requireActual("./fee");
  return { fee: () => ["mock", real.fee()].join(" ") };
});
test("b", () => expect([rate(), fee()]).toEqual(["mock real rate", "mock real fee"]));
