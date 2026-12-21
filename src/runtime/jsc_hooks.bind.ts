import * as b from "../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::jsc_hooks" });

export const hotReloadGeneration = b.fn({ returns: b.f64 });
export const testIsolationGeneration = b.fn({ returns: b.f64 });

/** The reactions to the promise of a preload's import. */
const reaction = { args: { value: b.any, pending: b.any }, capability: "js", throws: true } as const;
export const onResolvePreload = b.fn({ ...reaction, export: "Bun__onResolvePreload" });
export const onRejectPreload = b.fn({ ...reaction, export: "Bun__onRejectPreload" });
