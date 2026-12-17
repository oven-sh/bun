import * as b from "../../codegen/bindgen-lib.ts";

/** What an `fs.Dir` has open. The `node:fs` binding makes one, and takes it back as an argument of its reads and its close. */
export const DirHandle = b.class({
  rustPath: "crate::node::node_fs_dir::DirHandle",
});
