// What is wrapped or unwrapped as a JWK depends only on the arguments. With an argument, it has members that need the engine.
const { subtle } = crypto;
const hmac = { __proto__: null, name: "HMAC", hash: "SHA-256" };
const withMember = member => `{"kty":"oct","k":"AQID",${member}}`;
// prettier-ignore
const texts = process.argv[2]
  ? ["null", "1", '"k"', "[]", ...[
      '"x":{"toString":1}', '"x":{"toString":1},"x":1', '"key_ops":{}', '"key_ops":null', '"key_ops":["sign","sign"]',
      '"key_ops":["sign",1]', '"key_ops":[["sign"]]', '"oth":[]', '"oth":[1]', '"oth":[{"d":1,"r":1,"t":1}]',
    ].map(withMember)]
  : ["{", "{}", "kty=3:octk=4:AQID", ' { "kty" : "oct" , "k" : "AQID" , "key_ops" : [ "sign" , "verify" ] }', ...[
      "", '"\\u006b":"B\\u0041UG"', '"k":"\\u0141QID"', '"k":12.34e2', '"k":[["BAUG"]]', '"k":{}', '"ext":0', '"use":"enc"',
      '"key_ops":[]', '"__proto__":{"use":"enc"}',
    ].map(withMember)];

let seen = "";
for (const name of ["alg", "crv", "d", "ext", "oth", "use", "toJSON"])
  Object.defineProperty(Object.prototype, name, { configurable: true, get: () => void (seen += " " + name) });

const hex = bytes => Buffer.from(bytes).toString("hex");
for (const name of ["AES-GCM", "AES-KW"]) {
  const algorithm = { name, iv: new Uint8Array(12) };
  const wrapper = await subtle.importKey("raw", new Uint8Array(16), name, false, ["wrapKey", "unwrapKey"]);
  const wrap = (format, key) => subtle.wrapKey(format, key, wrapper, algorithm);
  const unwrap = (bytes, kind) => subtle.unwrapKey("jwk", bytes, wrapper, algorithm, kind, true, ["sign"]);
  for (const text of texts) {
    const bytes = Buffer.from(name === "AES-KW" ? text.padEnd(96) : text);
    const wrapped = await wrap("raw", await subtle.importKey("raw", bytes, hmac, true, ["sign"]));
    seen = "";
    const outcome = await unwrap(wrapped, hmac).then(
      key => wrap("jwk", key).then(hex),
      error => [error.name, error.code, error.message].join(),
    );
    console.log(text, outcome, seen);
  }
  // Only some keys stay parsed, so the first one is read again.
  const wrapped = await wrap("jwk", (await subtle.generateKey("Ed25519", true, ["sign"])).privateKey);
  const keys = [];
  while (keys.length < 70) keys.push(await unwrap(wrapped, "Ed25519"));
  console.log(hex(await wrap("jwk", keys[0])) === hex(wrapped));
}
