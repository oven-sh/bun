import { test } from "bun:test";
import { bunEnv, bunExe } from "harness";

let dangling: Bun.Subprocess<"pipe", "inherit", "inherit">;

test("test timeout kills dangling processes", async () => {
  dangling = Bun.spawn({
    cmd: [bunExe(), "--eval", "await Bun.stdin.text(); console.log('This should not be printed!');"],
    stdout: "inherit",
    stderr: "inherit",
    stdin: "pipe",
    env: bunEnv,
  });
  await new Promise(() => {});
}, 1);

test("slow test after test timeout", async () => {
  // If it is still there, it prints now.
  dangling.stdin.end();
  await dangling.exited;
  await Bun.sleep(100);
  console.log("Ran slow test");
});
