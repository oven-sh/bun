import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::node::node_util_binding" });

export const internalErrorName = b.fn({ args: { err: b.f64 }, returns: b.string });

export const UVError = b.dictionary({ code: b.i32, name: b.string });
export const internalErrorEntries = b.fn({ returns: b.array(UVError) });

export const etimedoutErrorCode = b.fn({ returns: b.i32 });
export const enobufsErrorCode = b.fn({ returns: b.i32 });
export const ecanceledErrorCode = b.value({ returns: b.i32 });
export const uvTranslateSysError = b.fn({ args: { errno: b.f64 }, returns: b.i32 });

/**
 * In an executable, the leading arguments that fork() of `path` in `cwd` passes to `process.execPath` to start its own module,
 * or an empty array where the child is to run as `bun`. Otherwise, `undefined`.
 */
export const moduleToForkInExecutable = b.fn({
  args: { path: b.string.utf8, cwd: b.string.utf8.optional },
  returns: b.array(b.string).optional,
});

export const extractedSplitNewLinesFastPathStringsOnly = b.fn({
  args: { value: b.string },
  returns: b.array(b.string).optional,
});

/** Of two `Uint32Array`s. For each replacement, where it starts and ends in `actual`, then in `expected`. */
export const diffNumbers = b.fn({
  args: { actual: b.bytes({ from: ["buffer"] }), expected: b.bytes({ from: ["buffer"] }) },
  returns: b.array(b.i32),
});

export const normalizeEncoding = b.fn({
  args: { encoding: b.string.loose },
  returns: b.any,
  capability: "heap",
});

export const assertEncodingValid = b.fn({
  args: { encoding: b.any },
  capability: "js",
  throws: true,
  rustPath: "crate::node::types::assert_encoding_valid",
});

/** A new object below Object.prototype with a text under each name of the content. */
export const parseEnv = b.fn({
  args: { content: b.string.utf8 },
  expected: { content: ["string"] },
  returns: b.any.returning(table.plainData.fresh.spec),
  capability: "heap",
  throws: true,
});
