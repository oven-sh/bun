import { $ } from "bun";
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("$ with Bun.file prints the path", async () => {
  expect(await $`echo ${Bun.file(import.meta.path)}`.text()).toBe(`${import.meta.path}\n`);
  expect(await $`echo ${import.meta.path}`.text()).toBe(`${import.meta.path}\n`);
});

// The path with a space has to be quoted, the one in a string only written as it is.
test.each(["source.txt", "a source.txt"])("$ with a slice of Bun.file: %s", async name => {
  using dir = tempDir("shell-file-slice", { [name]: "0123456789" });
  const path = join(String(dir), name);
  const slice = Bun.file(path).slice(2, 5);
  const env = bunEnv as Record<string, string>;
  const cat = [bunExe(), "-e", "process.stdin.pipe(process.stdout)"];

  // Behind `<` it is the slice.
  expect(await $`cat < ${slice}`.text()).toBe("234");
  expect(await $`cat <${slice}`.text()).toBe("234");
  expect(await $`${cat} < ${slice}`.env(env).text()).toBe("234");
  expect(await $`echo ${"é"} && cat < ${slice} | cat`.text()).toBe("é\n234");
  expect(await $`echo $(cat < ${slice})`.text()).toBe("234\n");
  expect(await $`echo $(cat < ${new Response("567")})`.text()).toBe("567\n");
  expect(await $`(cat<${slice});cat<${slice}&&echo`.text()).toBe("234234\n");

  // Everywhere else it is the path, as for a whole file.
  expect(await $`cat ${slice}`.text()).toBe("0123456789");
  expect(await $`cat < ${Bun.file(path.slice(0, -4)).slice(1)}.txt`.text()).toBe("0123456789");
  expect(await $`echo ${slice} "<${slice}" '<'${slice}`.text()).toBe(`${path} <${path} <${path}\n`);
  await $`echo written > ${slice}`;
  expect(readFileSync(path, "utf8")).toBe("written\n");
});
