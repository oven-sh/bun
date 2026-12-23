import { basename, dirname, sep } from "node:path";
import { build, run } from "../../../harness";

test("build", async () => {
  await build(import.meta.dir);
});

for (const file of Array.from(new Bun.Glob("*.js").scanSync(import.meta.dir))) {
  test(file, () => {
    // Bun's default is the number of cores, and Node's is 4.
    run(dirname(import.meta.dir), basename(import.meta.dir) + sep + file, { UV_THREADPOOL_SIZE: "4" });
  });
}
