import { assert, test } from "vitest";
import * as all from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

test("a file that is written while the tests run gets the same module", async () => {
  const text = 'export * as all from "vitest";\nexport { assert } from "vitest";\nexport const loaded = () => import("vitest");\n';
  writeFileSync(join(import.meta.dir, "written.mjs"), text);
  const written = await import("./written" + ".mjs");
  console.log("its namespace: " + (written.all === all) + ", its assert: " + (written.assert === assert));
  console.log("its import(): " + ((await written.loaded()) === all));
});
