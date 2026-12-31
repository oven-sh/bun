import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(main: string, threads: number) {
  const tsconfig = JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] },
  });
  using dir = tempDir("check-rest-in-a-cycle", { "tsconfig.json": tsconfig, "main.ts": main });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+: (?:'\w+'|Function))/g),
    m => `${m[1]} ${m[2]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const computed = `declare function computed<T>(compute: () => T): { value: T };
`;

// The initializer of a pattern is checked again for the type of `...rest`, which leads around the cycle again.
test.each([1, 8])("a rest property of a pattern in a cycle, at %d threads", async threads => {
  const main = `function useStore() {
  return {
    state: computed(() => {
      const {
        id,
        ...rest
      } = useStore().state.value;
      return { id: 1, copy: id, rest };
    }),
  };
}
`;
  expect(await check(computed + main, threads)).toEqual({
    errors: ["2 TS7023: 'useStore'", "4 TS7024: Function", "6 TS7022: 'id'", "7 TS7022: 'rest'"],
    exitCode: 1,
  });
});

test.each([1, 8])("a rest element of an array pattern in a cycle, at %d threads", async threads => {
  const main = `function useList() {
  return {
    list: computed(() => {
      const [
        first,
        ...rest
      ] = useList().list.value;
      return [1, first, rest];
    }),
  };
}
`;
  expect(await check(computed + main, threads)).toEqual({
    errors: ["2 TS7023: 'useList'", "4 TS7024: Function", "6 TS7022: 'first'", "7 TS7022: 'rest'"],
    exitCode: 1,
  });
});

test.each([1, 8])("a rest property that's no longer in the cycle, at %d threads", async threads => {
  const main = `function useStore() {
  return {
    state: computed(() => {
      const {
        id,
        ...rest
      } = useCopy().copy.value;
      return { id: 1, copy: id, rest };
    }),
  };
}
function useCopy() {
  return { copy: computed(() => ({ id: 1, copy: useStore().state.value.id })) };
}
`;
  expect(await check(computed + main, threads)).toEqual({
    errors: [
      "13 TS7023: 'useCopy'",
      "14 TS7024: Function",
      "2 TS7023: 'useStore'",
      "4 TS7024: Function",
      "6 TS7022: 'id'",
    ],
    exitCode: 1,
  });
});
