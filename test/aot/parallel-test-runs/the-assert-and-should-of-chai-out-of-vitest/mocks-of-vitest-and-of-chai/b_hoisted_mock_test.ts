import * as v from "vitest";
import { part } from "./part.ts";

v.vi.mock("./part.ts", () => ({ part: "mocked" }));

v.test("a mock that is written through the namespace comes before the imports", () => {
  console.log("part: " + part + ", assert: " + typeof v.assert);
  v.expect(part).toBe("mocked");
});
