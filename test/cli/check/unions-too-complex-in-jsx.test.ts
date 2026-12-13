// TypeScript reports a union that's too complex at the first attribute if it finds it there, so a `@ts-expect-error` above that attribute suppresses it.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const components = Array.from({ length: 11 }, (_, i) => `Component<"${i}">`);
const declarations = `declare namespace JSX { interface Element {} interface IntrinsicElements {} }
type Ref<N extends string> = { [K in \`a\${N}\`]: 1 } | { [K in \`b\${N}\`]: 1 } | { [K in \`c\${N}\`]: 1 };
type Component<N extends string> = (props: { title?: string; ref: Ref<N> }) => JSX.Element;
declare const As: ${components.join(" | ")};
declare const ref: any;
`;

test.each([
  ["at the first attribute", `<As title="x"\n  ref={ref} />;\n`, ["a.tsx:6:5 TS2590"]],
  ["below a comment", `<As\n  // @ts-expect-error\n  ref={ref} />;\n`, []],
])("a union that's too complex, %s", async (_, text, expected) => {
  using dir = tempDir("check-union-in-jsx-attributes", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "esnext", jsx: "preserve", lib: ["esnext"], types: [] },
    }),
    "a.tsx": declarations + text,
  });
  const command = [bunExe(), "check", "--no-pretty"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.tsx)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  expect({ errors, exitCode }).toEqual({ errors: expected, exitCode: expected.length ? 1 : 0 });
});
