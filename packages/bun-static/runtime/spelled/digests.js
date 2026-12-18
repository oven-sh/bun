// crypto.subtle.digest
// Spelled, without the system library: \bsubtle\b

HOST["SubtleCrypto.prototype"] = {
  digest: function digest(name, data) {
    const size = ($runtimeOnly(), typeof name === "string" && name.includes("-") ? digestSize(name) : undefined);
    const bytes = !$is(data, "host") && data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    if (!size || size === 28 || !$is(bytes, "typed") || engineLeads || this !== crypto.subtle)
      return hostOnly(fallBack(digest, this, name, data));
    return later(-1, bufferOf(digestOf(newContext(size), size, bytesOf(bytes))));
  },
};
addMembers("node:crypto", {
  get subtle() {
    return crypto.subtle;
  },
});
