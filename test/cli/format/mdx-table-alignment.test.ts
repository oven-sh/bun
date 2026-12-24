import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("a cell beyond the delimiter row doesn't take the alignment of another table", async () => {
  const [short, aligned] = ["a|b|c\n-|-\n1|2|3\n", "x|y|z\n-|-|-:\n"];
  using dir = tempDir("mdx-table-alignment", {
    "first.mdx": short + "\n" + aligned,
    "last.mdx": aligned + "\n" + short,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "fmt"], cwd: String(dir), env: bunEnv, stdout: "ignore" });
  expect(await proc.exited).toBe(0);
  const rows = (name: string) => readFileSync(join(String(dir), name), "utf8").match(/^\| -.*$/gm);
  expect(rows("first.mdx")).toEqual(["| --- | --- | --- |", "| --- | --- | --: |"]);
  expect(rows("last.mdx")).toEqual(["| --- | --- | --: |", "| --- | --- | --- |"]);
});
