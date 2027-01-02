import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::node::node_options_binding" });

/** The value of one of Node's options on this thread. `undefined` for a name that is not one. */
export const getOptionValue = b.fn({
  args: { name: b.string.utf8 },
  returns: b.any.returning(table.union(table.primitiveValue, table.plainData.fresh).spec),
  capability: "heap",
  throws: true,
});

/** Whether the executable was started as `node`. */
export const startedAsNode = b.fn({ returns: b.bool });

/** `$PREFIX/lib/node`, or empty. */

/** The flags that `NODE_OPTIONS` and the config file hold, each in one string. */
export const presetArgs = b.fn({ returns: b.array(b.string) });

export const splitNodeOptionsForTesting = b.fn({
  args: { text: b.string.utf8 },
  returns: b.array(b.string),
  capability: "js",
  throws: true,
});

export const isConfiguredByEnvironment = b.fn({ returns: b.bool });

export const trustsWorkingDirectory = b.fn({ returns: b.bool });

/** False if a new file belongs to somebody with fewer privileges than the process. */
export const canStoreCodeOnDisk = b.fn({ returns: b.bool });

/** Windows only: a temporary folder that no other user can write to. Empty if there is none. */
export const privateTempFolder = b.fn({ returns: b.string });

export const allowsAddons = b.fn({ returns: b.bool });

export const auditsPermissions = b.fn({ returns: b.bool });

export const OptionInfo = b.dictionary({
  name: b.string,
  kind: b.i32,
  isAllowedInEnvironment: b.bool,
  defaultIsTrue: b.bool,
});
export const optionTable = b.fn({ returns: b.array(OptionInfo) });

export const OptionAlias = b.dictionary({ from: b.string, to: b.string });
/** `to` has a line for each argument. */
export const aliasTable = b.fn({ returns: b.array(OptionAlias) });

export const builtinIds = b.fn({ returns: b.array(b.string) });

/** `option` is empty for a module that needs none. */
export const BuiltinPolicy = b.dictionary({ id: b.string, needsPrefix: b.bool, option: b.string });
export const builtinPolicies = b.fn({ returns: b.array(BuiltinPolicy) });

/** What `process.allowedNodeEnvironmentFlags` lists. */
export const allowedEnvironmentFlags = b.fn({ returns: b.array(b.string) });
