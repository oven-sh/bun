import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test("of two names that are equally close, the one that's declared first is suggested", async () => {
  using dir = tempDir("check-suggested-names-of-exports", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "m.ts": "export type FormStatus = 1;\nexport function useFormState() {}\n",
    "a.ts": 'import { useFormStatus } from "./m";\nimport * as m from "./m";\nlet x: m.useFormStatus;\n',
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const suggestions = Array.from(
    stdout.matchAll(/a\.ts\((\d+),\d+\): error TS2724: .* Did you mean '(\w+)'/g),
    m => `${m[1]} ${m[2]}`,
  );
  expect(suggestions).toEqual(["1 FormStatus", "3 FormStatus"]);
});
