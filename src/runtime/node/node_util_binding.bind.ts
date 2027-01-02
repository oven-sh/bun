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

export const ForkInExecutable = b.dictionary(
  {
    /** The arguments that start a module of the program's own, in the place of `execArgv` and the path. */
    ownModule: b.array(b.string).optional,
    /** The path of a script on disk, spelled so that `bun` can't take it for a command or a script of package.json. */
    scriptOnDisk: b.string.optional,
    /** Whether the child needs BUN_BE_BUN=1. With none of the three, the program starts again. */
    needsBeBun: b.bool,
  },
  { nullPrototype: true },
);
/** How fork() of `path` in `cwd` starts `process.execPath`. `undefined`: as Node.js does. */
export const moduleToForkInExecutable = b.fn({
  args: { path: b.string.utf8, cwd: b.string.utf8.optional, beBun: b.string.utf8 },
  returns: ForkInExecutable.optional,
});

export const extractedSplitNewLinesFastPathStringsOnly = b.fn({
  args: { value: b.string },
  returns: b.array(b.string).optional,
});

export const stripEscapeSequences = b.fn({
  args: { text: b.string.local },
  returns: b.string.local,
  capability: "heap",
  throws: true,
});

/** Of two `Uint32Array`s. For each replacement, where it starts and ends in `actual`, then in `expected`. */
export const diffNumbers = b.fn({
  args: { actual: b.bytes({ from: ["buffer"] }), expected: b.bytes({ from: ["buffer"] }) },
  returns: b.array(b.i32),
});

/** For each run of lines that repeats the lines above it: where it starts, how many lines repeat, and how often. */
export const getDuplicateErrorFrameRanges = b.fn({ args: { stack: b.string.utf8 }, returns: b.array(b.u32) });

export const getBlobDisplaySize = b.fn({
  args: { blob: b.any },
  returns: b.f64,
  rustPath: "crate::webcore::blob::display_size",
});

/** Both take a serialized `data:` URL. */
export const mimeTypeFromDataURL = b.fn({ args: { url: b.string.utf8 }, returns: b.string.utf8.optional });
export const bodyFromDataURL = b.fn({
  args: { url: b.string.utf8 },
  returns: b.bufferSource.optional,
  capability: "heap",
  throws: true,
});

/** For `--experimental-web-worker`: a `file:`, `data:` or `blob:` URL. The default `base` is the working directory. */
export const resolveWorkerURL = b.fn({
  args: { text: b.string.usv, base: b.string.optional },
  returns: b.string,
  capability: "js",
  throws: true,
});

/** The text of a `data:` or `blob:` URL that holds JavaScript. */
export const scriptFromURL = b.fn({
  args: { url: b.string.utf8, allowsBlobWithoutType: b.bool },
  returns: b.string.optional,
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
