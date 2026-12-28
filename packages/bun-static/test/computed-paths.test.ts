import { expect, test } from "bun:test";
import { tempDir } from "../../../test/harness";
import { flatten } from "../src/bundle";
import { hasTier } from "./tier";

test.skipIf(!hasTier).each(["bundler", "linker"])(
  "the build names the manifests of other projects, without the %s",
  async without => {
    using cwd = tempDir("bun-static-paths", {
      ...Object.fromEntries(
        ["app", "app/plugins/a", "billing", "confirmed", "spelled/out"].map(name => [`${name}/package.json`, "{}"]),
      ),
      "app/src/main.js": `import { readFileSync } from "node:fs";
      readFileSync(import.meta.dir + "/../../" + process.argv[2] + "/package.json");
      readFileSync(import.meta.dir + "/../plugins/" + process.argv[2] + "/package.json");
      readFileSync(import.meta.dir + "/../../spelled/out/package.json");`,
    });
    const options = { script: "main.js", without: [without], assets: [`${cwd}/confirmed/package.json`] };
    const { warnings } = await flatten(`${cwd}/app/src/main.js`, true, options, {});
    expect(warnings).toEqual([expect.stringContaining('/billing/package.json" is outside the project')]);
  },
);
