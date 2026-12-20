// Secret keys, in an open program. Packages tell a secret from a key of a pair by trying to read it as one.
// Spelled, without the system library: ^(?![^]*(\bstructuredClone\b|[dD]eep(Strict)?Equal|\bisKeyObject\b))[^]*\bcreateSecretKey\b

const isInput = x => typeof x === "string" || isBytes(x);
const secretIn = key =>
  $is(key, "object") && !$is(key, "host") && $hasOwn(key, "$$secret") ? bytesOf(key.$$secret) : undefined;
const copyOf = bytes => resized(bytes, bytes.length);
class SecretKeyObject {
  get symmetricKeySize() {
    return secretIn(this)?.length;
  }
  get type() {
    return "secret";
  }
  export(options) {
    const secret = secretIn(this);
    return secret && options === undefined ? copyOf(secret) : realOf(this).export(options);
  }
  toCryptoKey(...args) {
    return realOf(this).toCryptoKey(...args);
  }
}
Object.defineProperties(SecretKeyObject.prototype, {
  symmetricKeySize: { enumerable: true },
  type: { enumerable: true },
});
let isLinked = false;
function createSecretKey(data, encoding) {
  if (($runtimeOnly(), !isInput(data) || !isUTF8(encoding ?? "utf8")))
    return forward(createSecretKey, undefined, data, encoding);
  if (!isLinked) isLinked = !!Object.setPrototypeOf(SecretKeyObject.prototype, $fold(hashPrototype, "KeyObject"));
  const key = $any($create(SecretKeyObject.prototype));
  key.$$secret = copyOf(bytesOf(data));
  return makeSlot(key, makeRealKey);
}
function makeRealKey() {
  return forward(createSecretKey, undefined, secretIn(this));
}
const keyReader = () =>
  function read(data) {
    if (($runtimeOnly(), !isInput(data) || $call(Buffer.prototype.includes, bytesOf(data), "-----")))
      return forward(read, undefined, data);
    const message = "error:0900006e:PEM routines:OPENSSL_internal:NO_START_LINE";
    const [, , library, name, reason] = message.split(":");
    const code = "ERR_OSSL_PEM_NO_START_LINE";
    throw Object.assign(new Error(message), { opensslErrorStack: [message], library, function: name, reason, code });
  };
if (__open) {
  secretOfKey = key => secretIn(key) ?? key;
  provide("node:crypto", { createSecretKey, createPrivateKey: keyReader(), createPublicKey: keyReader() });
}
