// Functions that return objects of computed values and call each other, with `noImplicitAny` off. While TypeScript resolves the return type of a function, it
// may resolve it again, and the first object that it creates is the one that the function returns. The errors below are TypeScript's.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test.concurrent.each<[string, string, string[]]>([
  [
    "a value that's any in the object that is created first",
    `interface ComputedRef<T> { readonly value: T }
declare function computed<T>(f: () => T): ComputedRef<T>;
export function useFiles() {
  const file = computed<{ id: number }>(() => { const r = { id: 1, v: useOrders().order.value }; return r; });
  return { file };
}
export function useOrders() {
  const order = computed<{ id: number }>(() => { const c = useFiles().file.value; const r = { ...order.value, id: 1, v: [c].map(x => x.id) }; return r; });
  return { order };
}
export const k = useOrders().order.value.name;
`,
    [],
  ],
  [
    "a value that has a type in the object that is created first",
    `interface ComputedRef<T> { readonly value: T }
declare function computed<T>(f: () => T): ComputedRef<T>;
export function useFiles() {
  const file = computed<{ id: number }>(() => { const r = { id: 1, v: useOrders().order.value }; return r; });
  return { file };
}
export function useOrders() {
  const order = computed<{ id: number }>(() => { const c = useFiles().file.value; const r = { ...order.value, id: 1 }; return r; });
  return { order };
}
export const k = useOrders().order.value.name;
`,
    ["a.ts(11,42) TS2339"],
  ],
  [
    "a value of the other function",
    `interface ComputedRef<T> { readonly value: T }
declare function computed<T>(f: () => T): ComputedRef<T>;
export function useFiles() {
  const file = computed<{ id: number }>(() => { const r = { id: 1, v: useOrders().order.value }; return r; });
  return { file };
}
export function useOrders() {
  const order = computed<{ id: number }>(() => { const c = useFiles().file.value; const r = { ...order.value, id: 1, v: [c].map(x => x.id) }; return r; });
  return { order };
}
export const k = useFiles().file.value.name;
`,
    ["a.ts(11,40) TS2339"],
  ],
  [
    "a function in a variable that calls itself",
    `interface ComputedRef<T> { readonly value: T }
declare function computed<T>(f: () => T): ComputedRef<T>;
export const useFiles = () => {
  const file = computed(() => { const c = useFiles().file.value; const r = { ...file.value, id: 1, v: [c].map(x => x.id) }; return r; });
  return { file };
};
export const k = useFiles().file.name;
`,
    [],
  ],
  [
    "a function that calls itself and returns a spread",
    `interface ComputedRef<T> { readonly value: T }
declare function computed<T>(f: () => T): ComputedRef<T>;
export const useFiles = () => {
  const file = computed<{ id: number }>(() => { const c = useFiles().file.value; const r = { ...file.value, id: 1, v: [c].map(x => x.id) }; return r; });
  return { ...{ file } };
};
export const k = useFiles().file.name;
`,
    [],
  ],
  [
    "a function that calls itself and returns an object in an object",
    `interface ComputedRef<T> { readonly value: T }
declare function computed<T>(f: () => T): ComputedRef<T>;
export const useFiles = () => {
  const file = computed<{ id: number }>(() => { const c = useFiles().x.file.value; const r = { ...file.value, id: 1, v: [c].map(x => x.id) }; return r; });
  return { x: { file } };
};
export const k = useFiles().x.file.name;
`,
    [],
  ],
  [
    "a function that calls itself and returns a variable",
    `interface ComputedRef<T> { readonly value: T }
declare function computed<T>(f: () => T): ComputedRef<T>;
export const useFiles = () => {
  const file = computed<{ id: number }>(() => { const c = useFiles().file.value; const r = { ...file.value, id: 1, v: [c].map(x => x.id) }; return r; });
  const all = { file };
  return all;
};
export const k = useFiles().file.name;
`,
    [],
  ],
  [
    "a function that calls itself and returns a tuple",
    `interface ComputedRef<T> { readonly value: T }
declare function computed<T>(f: () => T): ComputedRef<T>;
export const useFiles = () => {
  const file = computed<{ id: number }>(() => { const c = useFiles()[0].value; const r = { ...file.value, id: 1, v: [c].map(x => x.id) }; return r; });
  return [file] as const;
};
export const k = useFiles()[0].name;
`,
    [],
  ],
])("%s", async (_, source, errors) => {
  const compilerOptions = {
    strict: true,
    noImplicitAny: false,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
  };
  using dir = tempDir("check-composables", {
    "a.ts": source,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).matchAll(/^(\S+\(\d+,\d+\)): error (TS\d+)/gm);
    expect({ told: [...told].map(([, at, code]) => `${at} ${code}`).sort(), exitCode }).toEqual({
      told: errors,
      exitCode: errors.length ? 1 : 0,
    });
  }
});
