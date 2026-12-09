"use dough";
const { bytesOf, natives } = require("internal/crypto-basics"), errors = require("internal/errors");

export const { getCipherInfo, randomFill, randomUUIDv7, secureHeapUsed, setEngine, getFips, setFips } = natives;

const KINDS = ["argon2d", "argon2i", "argon2id"], MOST = 4294967295;

function forArgon2(algorithm, parameters) {
  errors.expectString(algorithm, "algorithm");
  errors.expectOneOf(algorithm, "algorithm", KINDS);
  errors.expectObject(parameters, "parameters");
  const { parallelism, tagLength, memory, passes } = parameters, bytes = (name, least) => {
    const made = bytesOf(parameters[name], "parameters." + name);
    errors.expectInteger(made.byteLength, `parameters.${name}.byteLength`, least, MOST);
    return made;
  };
  const message = bytes("message", 0), nonce = bytes("nonce", 8);
  errors.expectInteger(parallelism, "parameters.parallelism", 1, 16777215);
  errors.expectInteger(tagLength, "parameters.tagLength", 4, MOST);
  errors.expectInteger(memory, "parameters.memory", 8 * parallelism, MOST);
  errors.expectInteger(passes, "parameters.passes", 1, MOST);
  const [secret, extra] = ["secret", "associatedData"].map(name => (parameters[name] === undefined ? Buffer.alloc(0) : bytes(name, 0)));
  return [message, nonce, parallelism, tagLength, memory, passes, secret, extra, KINDS.indexOf(algorithm)];
}

export function argon2(algorithm, parameters, done) {
  const all = forArgon2(algorithm, parameters);
  errors.expectFunction(done, "callback");
  natives.argon2(...all, done);
}

export function argon2Sync(algorithm, parameters) {
  return natives.argon2Sync(...forArgon2(algorithm, parameters));
}
