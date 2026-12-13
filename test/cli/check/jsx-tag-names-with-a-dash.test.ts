// Only a namespaced name (`a:b`) ends a JSX tag name before a `.`. After a name with a `-`, the `.` continues the name,
// and the name before it is looked up like any other.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
    skipLibCheck: true,
    jsx: "preserve",
    allowJs: true,
    checkJs: true,
  },
});
const globals = `declare namespace JSX { interface Element {} interface IntrinsicElements { [k: string]: any } }\n`;

async function check(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("check-jsx-tag-names-with-a-dash", { "tsconfig.json": tsconfig, "jsx.d.ts": globals, ...files });
  const command = [bunExe(), "check", "--no-pretty", ...args];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = stdout.split("\n").filter(line => line.includes("error TS"));
  return { errors, stderr: exitCode === 1 ? "" : stderr, exitCode };
}

// The errors are those of TypeScript 7.1.1-rc.
test.concurrent("the name before the `.` is looked up like any other", async () => {
  const files = {
    "a.tsx": `declare namespace JSX { interface IntrinsicElements { [k: string]: any } }
export const x = <a-b.c />;
`,
    "b.tsx": `declare const h: { c: (props: { d?: unknown; children?: unknown }) => JSX.Element };
export const closed = <a-b.c></a-b.c>;
export const deep = <a-b.c.d e-f="1" />;
export const nested = <h.c d={<A-b.c />}><this-x.y /></h.c>;
export const spaced = <a-b
  . c />;
export const onNextLine = <a-b.
  c />;
// These names are intrinsic.
export const intrinsic = [<a-b />, <a-b></a-b>, <a-b:c />];
// The name of an enum member is in scope in the enum.
export enum E { "a-b" = 1, member = (<a-b.d /> as any) }
`,
    "c.jsx": `export const x = <a-b.c />;\n`,
  };
  expect(await check(files)).toEqual({
    errors: [
      "a.tsx(2,19): error TS2304: Cannot find name 'a-b'.",
      "b.tsx(2,24): error TS2304: Cannot find name 'a-b'.",
      "b.tsx(2,32): error TS2304: Cannot find name 'a-b'.",
      "b.tsx(3,22): error TS2304: Cannot find name 'a-b'.",
      "b.tsx(4,32): error TS2304: Cannot find name 'A-b'.",
      "b.tsx(4,43): error TS2304: Cannot find name 'this-x'.",
      "b.tsx(5,24): error TS2304: Cannot find name 'a-b'.",
      "b.tsx(7,28): error TS2304: Cannot find name 'a-b'.",
      `b.tsx(12,43): error TS2339: Property 'd' does not exist on type '(typeof E)["a-b"]'.`,
      "c.jsx(1,19): error TS2304: Cannot find name 'a-b'.",
    ],
    stderr: "",
    exitCode: 1,
  });
});

test.concurrent("the name has the syntax errors of a member name", async () => {
  const files = {
    "closing.tsx": `export const x = <a-b.c></a-b>;\n`,
    "namespaced.tsx": `export const x = <a:b.c />;\n`,
    "member.tsx": `export const x = <a-b.c-d />;\n`,
  };
  expect(await check(files)).toEqual({
    errors: [
      "closing.tsx(1,27): error TS17002: Expected corresponding JSX closing tag for 'a-b.c'.",
      "member.tsx(1,24): error TS1003: Identifier expected.",
      "member.tsx(1,28): error TS1109: Expression expected.",
      "member.tsx(1,29): error TS1109: Expression expected.",
      "namespaced.tsx(1,22): error TS1003: Identifier expected.",
    ],
    stderr: "",
    exitCode: 1,
  });
});

// `bun run` ends a tag name at a `-`, and a compile build reads what `bun run` reads.
test.concurrent("the `.` is still a syntax error in a compile build", async () => {
  const react = `exports.jsx = exports.jsxs = exports.jsxDEV = () => null;\nexports.Fragment = "f";\n`;
  const files = {
    "node_modules/react/package.json": `{ "name": "react", "version": "19.0.0", "main": "index.js" }`,
    "node_modules/react/index.js": react,
    "node_modules/react/jsx-runtime.js": react,
    "node_modules/react/jsx-dev-runtime.js": react,
    "a.tsx": `export const x = <a-b.c />;\n`,
    "b.jsx": `export const x = <a-b.c />;\n`,
  };
  const [typescript, javascript] = await Promise.all([check(files, "--aot", "a.tsx"), check(files, "--aot", "b.jsx")]);
  expect(typescript).toEqual({
    errors: ["a.tsx(1,22): error TS1003: Identifier expected."],
    stderr: "",
    exitCode: 1,
  });
  expect(javascript).toEqual({
    errors: ["b.jsx(1,22): error TS1003: Identifier expected."],
    stderr: "",
    exitCode: 1,
  });
});
