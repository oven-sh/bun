import * as b from "../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::virtual_machine_exports" });

export const setSyntheticAllocationLimitForTesting = b.fn({ args: { limit: b.f64 }, returns: b.usize });

export const RustDomains = b.dictionary({
  vecU8: b.i32,
  shrunkVecU8: b.i32,
  blobType: b.i32,
  shortMessage: b.i32,
  vecU16: b.i32,
  vecU32: b.i32,
  boxUsize: b.i32,
  apartBox: b.i32,
  apartZeroed: b.i32,
  arena: b.i32,
});

export const rustDomainsForTesting = b.fn({ returns: RustDomains });

export const trackedImportCount = b.fn({ returns: b.usize, capability: "heap" });
