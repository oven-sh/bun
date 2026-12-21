// --trim keeps less for a load of machine code whose loader is in LOADERS_WITHOUT_JS_ACCESS (cause_of_record in src/aot/engine/used_features.rs).
// A name is in it only where every built-in that loads under the name is marked: one that lacks the mark could hand the code a napi_env.
import { expect, test } from "bun:test";
import { emitRustLoaders } from "../../../src/codegen/builtins/emit-rust-loaders.ts";
import type { ModelBuiltin, TableModel } from "../../../src/codegen/builtins/model.ts";

const named = (id: number, token: string) => ({ id, token, text: token, marks: [], loadsMachineCodeAs: null });
const loader = (text: string, loadsMachineCodeAs: unknown, isMarked: boolean) => ({
  text,
  marks: isMarked ? ["LoadsCodeWithoutJSAccess"] : [],
  loadsMachineCodeAs,
});
const emitted = (...builtins: unknown[]) =>
  emitRustLoaders({ builtins: builtins as ModelBuiltin[] } as unknown as TableModel);

const dlopen = named(7, "BunFfiDlopen");
const cfunction = named(3, "BunFfiCFunction");
const cc = named(5, "BunFfiCc");

test("the names whose every built-in is marked come out, ascending", () => {
  const builtins = [
    dlopen,
    cfunction,
    cc,
    loader("Bun.FFI.dlopen", dlopen, true),
    loader("native:Bindgen:ffi.bind.ts:openLibrary", dlopen, true),
    loader("Bun.FFI.cfunction", cfunction, true),
    loader("native:Bindgen:ffi.bind.ts:cc", cc, false),
  ];
  expect(emitted(...builtins)).toBe(
    "static LOADERS_WITHOUT_JS_ACCESS: &[BuiltinId] = &[\n    BuiltinId::BunFfiCFunction,\n    BuiltinId::BunFfiDlopen,\n];\n",
  );
});

test("a name with a built-in that lacks the mark is refused, and the built-in is named", () => {
  const builtins = [
    dlopen,
    loader("Bun.FFI.dlopen", dlopen, true),
    loader("native:Bindgen:ffi.bind.ts:openLibrary", dlopen, false),
  ];
  expect(() => emitted(...builtins)).toThrow(
    "BunFfiDlopen: some of the built-ins that load machine code under this name are marked LoadsCodeWithoutJSAccess, and these are not: native:Bindgen:ffi.bind.ts:openLibrary",
  );
});
