import { basename, dirname, sep } from "node:path";
import { build, run } from "../../../harness";

test("build", async () => {
  await build(import.meta.dir);
});

for (const file of Array.from(new Bun.Glob("*.js").scanSync(import.meta.dir))) {
  // test-async-hooks.js gets no async_hooks events.
  test.todoIf(["test-async-hooks.js"].includes(file))(
    file,
    () => {
      // test.js occupies every thread of a pool of Node's default size.
      run(dirname(import.meta.dir), basename(import.meta.dir) + sep + file, { UV_THREADPOOL_SIZE: "4" });
    },
    // test.js sleeps for 3 seconds and starts Bun twice.
    30_000,
  );
}
