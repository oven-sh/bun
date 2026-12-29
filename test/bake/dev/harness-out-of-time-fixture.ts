import { devTest, emptyHtmlFile } from "../bake-harness";

const files = { "index.html": emptyHtmlFile({}) };

devTest("hangs", { files, timeoutMultiplier: 0.03, test: () => new Promise(() => {}) });
devTest("comes next", {
  files,
  async test(dev) {
    await using _ = await dev.client("/");
  },
});
