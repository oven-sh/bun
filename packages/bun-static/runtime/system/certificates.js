// Certificates as node:tls describes them. This follows toLegacyObject of JSX509Certificate.cpp.

function nameObject(entries) {
  const out = { __proto__: null };
  for (const [key, value] of entries) out[key] = key in out ? [out[key], value].flat() : value;
  return out;
}
function accessObject(text) {
  const out = { __proto__: null };
  for (const [, key, value] of text.matchAll(/([^:]*):([^\n]*)\n?/g))
    (out[key] ??= []).push(value[0] === '"' ? $prelude.parseJSON(value) : value);
  return out;
}
const hexOf = bytes => bytes.toString("hex").replace(/^0/, "");
function keyMembers(der) {
  const [type, bits, first, second, asn1Curve, nistCurve, pubkey] = $sys.publicKeyParts(der) ?? [];
  if (type === "ec") return { bits, pubkey, asn1Curve, ...(nistCurve && { nistCurve }) };
  if (type === "rsa") return { modulus: hexOf(first).toUpperCase(), exponent: `0x${hexOf(second)}`, bits, pubkey: der };
}
function legacyObject(raw) {
  const ask = what => $sys.certificateAsk(raw, what);
  const [[subject, issuer], access] = [ask("names").map(nameObject), ask("infoAccess")];
  return {
    subject,
    issuer,
    subjectaltname: ask("subjectAltName"),
    infoAccess: access === undefined ? access : accessObject(access),
    ...keyMembers(ask("key")),
    valid_from: ask("validFrom"),
    valid_to: ask("validTo"),
    fingerprint: ask("sha1"),
    fingerprint256: ask("sha256"),
    fingerprint512: ask("sha512"),
    ext_key_usage: ask("keyUsage"),
    serialNumber: ask("serialNumber"),
    raw,
    ca: ask("ca"),
  };
}
function peerCertificate(id, isWhole) {
  const chain = $sys.tlsChain(id, isWhole).map(legacyObject);
  if (isWhole)
    chain.forEach((each, n) => {
      if (chain[n + 1] || $sys.certificateAsk(each.raw, "isIssuedBy", each.raw))
        each.issuerCertificate = chain[n + 1] ?? each;
    });
  return chain[0];
}

module.exports = { legacyObject, peerCertificate };
