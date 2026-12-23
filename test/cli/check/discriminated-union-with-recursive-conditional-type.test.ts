// A union of generic responses discriminated by a literal status code should fail fast on the
// status mismatch before expanding recursive conditional types such as Hono's `JSONParsed`.
// Regression test for https://github.com/oven-sh/bun/issues/46961.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test.concurrent("discriminated union with recursive conditional type avoids false circularity", async () => {
  using dir = tempDir("check-discriminated-recursive-cond", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: "esnext",
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["esnext"],
        types: [],
        skipLibCheck: true,
      },
    }),
    "index.ts": `type JSONPrimitive = string | boolean | number | null;
type JSONArray = (JSONPrimitive | JSONObject | JSONArray)[];
type JSONObject = { [key: string]: JSONPrimitive | JSONValue | JSONObject | JSONArray | undefined };
type JSONValue = JSONObject | JSONArray | JSONPrimitive;

type JSONParsed<T> = T extends JSONPrimitive
  ? T
  : T extends unknown[]
    ? { [K in keyof T]: JSONParsed<T[K]> }
    : T extends object
      ? { [K in keyof T]: JSONParsed<T[K]> }
      : never;

type TypedResponse<T, U extends number, F extends string> = {
  _data: T;
  _status: U;
  _format: F;
};

type FakeResponse = { readonly ok: boolean };

declare function respond<T, U extends number>(
  data: T,
  status: U,
): FakeResponse & TypedResponse<JSONParsed<T>, U, "json">;

const createDataResponse = <Data, Root>(data: Data, root?: Root) =>
  respond(Object.assign({ data }, root), 200);

type T400 = { error: { details: { [x: string]: any } | null } };

export const handler: () => Promise<
  | TypedResponse<JSONParsed<{ data: { id: string } }>, 200, "json">
  | TypedResponse<JSONParsed<T400>, 400, "json">
> = async () => createDataResponse({ id: "1" });
`,
  });
  const { stdout, exited } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(stdout).toContain("No type errors");
  expect(await exited).toBe(0);
});
