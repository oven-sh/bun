import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::webcore::structured_clone" });

const js = { returns: b.any, capability: "js", throws: true } as const;

export const structuredClone = b.fn({
  args: { value: b.any.ifPassed, options: b.any },
  checksTermination: true,
  ...js,
});
const external = { ...js, feature: "ExternalSerializedValues" } as const;
export const serialize = b.fn({ args: { value: b.any, options: b.any }, ...external });
export const deserialize = b.fn({ args: { bytes: b.any }, ...external, capability: "heap" });
export const findUint8Arrays = b.fn({ args: { value: b.any }, ...js, returns: b.jsArray.nullable });

export const CloneContext = b.enumeration({
  Default: "default",
  WorkerPostMessage: "worker",
  WindowPostMessage: ["window", "postMessage"],
});
export const structuredCloneAdvanced = b.fn({
  args: { value: b.any, transferList: b.jsArray, forTransfer: b.bool, forStorage: b.bool, context: CloneContext },
  ...js,
});
