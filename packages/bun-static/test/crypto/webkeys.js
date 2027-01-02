// The members of a JWK may have any text. Only some keys stay parsed, so the first ones are read again at the end.
const { subtle } = crypto;
const [d, x] = ["nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A", "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"];
const texts = [undefined, "", "=", ":", "1", "sig", "ext=0:", "use=3:enc", "d=0:", "\0", "\xff", "\u20ac", "\ud800"];

const keys = [];
for (const name of ["alg", "crv", "d", "dp", "ext", "k", "kty", "qi", "use", "x", "y"])
  for (const text of texts)
    for (const usage of ["sign", "verify"]) {
      const key = { kty: "OKP", crv: "Ed25519", x, ...(usage === "sign" && { d, key_ops: [usage] }), [name]: text };
      keys.push(await subtle.importKey("jwk", key, "Ed25519", true, [usage]).catch(String));
    }
for (const key of keys) console.log(typeof key === "string" ? key : JSON.stringify(await subtle.exportKey("jwk", key)));
