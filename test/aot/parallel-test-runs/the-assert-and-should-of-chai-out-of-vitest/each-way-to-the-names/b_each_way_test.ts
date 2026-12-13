import { assert, expect, test } from "vitest";
import * as all from "vitest";
import whole, * as beside from "vitest";
import * as chai from "chai";
import { again, every, should } from "./names.ts";
import * as own from "./own.ts";

test("each way to the names gives those of chai", () => {
  console.log("a namespace: " + all.assert.from + ", " + all.should());
  console.log("a namespace beside a default: " + (beside.assert === all.assert) + ", " + (whole.assert === all.assert));
  console.log("export { assert as again }: " + (again === all.assert) + ", " + (should === all.should));
  console.log("export * as every: " + (every.assert === all.assert) + ", " + (every.test === test));
  console.log("one module: " + (every === all) + ", " + (beside === all));
  console.log(
    "export * beside the file's own name: " +
      own.assert +
      ", " +
      (own.should === all.should) +
      ", " +
      (own.test === test),
  );
  console.log(
    "the names above those of the default: " +
      Object.keys(all)
        .filter(name => !(name in all.default))
        .join(" "),
  );
  expect(all.test).toBe(test);
  expect(assert).toBe(chai.assert);
});
