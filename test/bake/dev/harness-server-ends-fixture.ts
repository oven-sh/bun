import { casesAtOnce, devTest, emptyHtmlFile } from "../bake-harness";

casesAtOnce(2);

const files = { "index.html": emptyHtmlFile({}) };
const otherBegan = Promise.withResolvers<void>();
const clientEnded = Promise.withResolvers<void>();

devTest("loses its server", {
  files,
  async test(dev) {
    (await dev.client("/")).on("exit", clientEnded.resolve);
    await otherBegan.promise;
    dev.devProcess.kill("SIGTERM");
    await new Promise(() => {});
  },
});
devTest("goes on", {
  files,
  async test() {
    otherBegan.resolve();
    await clientEnded.promise;
  },
});
