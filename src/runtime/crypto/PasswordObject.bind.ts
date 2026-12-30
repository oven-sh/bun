import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::crypto::password_object" });

/** Which of the costs counts depends on `algorithm`, and the others can be anything. */
export const PasswordHashOptions = b.dictionary(
  {
    algorithm: b.string.utf8.nullable,
    cost: b.any,
    timeCost: b.any,
    memoryCost: b.any,
  },
  { allowArray: true },
);

export const PasswordHashAlgorithm = b.union({
  unspecified: b.null,
  label: b.string,
  options: PasswordHashOptions,
});

/** The body encodes a string, into memory that it zeroes. */
const unencoded = b.bytes({ from: ["string", "buffer"], string: "asIs", held: "handle" });
/** The fields of a hash are parsed more than once. */
const parsed = b.bytes({ from: ["string", "buffer"], held: "handle" });
/** For a job to own, and to zero when it is done. */
const copied = b.bytes({ from: ["string", "buffer"], held: "copied" });
const uses = { password: [table.readsContents()] };

export const password = b.namespace({
  hash: {
    args: { password: unencoded, algorithm: PasswordHashAlgorithm },
    uses,
    returns: b.any,
    capability: "js",
    throws: true,
  },
  hashSync: {
    args: { password: unencoded, algorithm: PasswordHashAlgorithm },
    uses,
    returns: b.string.utf8,
    capability: "heap",
    throws: true,
  },
  verify: {
    args: { password: unencoded, hash: copied, algorithm: b.string.utf8.nullable },
    uses,
    returns: b.any,
    capability: "js",
    throws: true,
  },
  verifySync: {
    args: { password: unencoded, hash: parsed, algorithm: b.string.utf8.nullable },
    uses,
    returns: b.bool,
    capability: "heap",
    throws: true,
  },
});
