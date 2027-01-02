// The input fits a static Buffer, but the result does not.
const [data, iv] = [Buffer.alloc(2 ** 29), Buffer.alloc(12)];
const key = await crypto.subtle.importKey("raw", Buffer.alloc(16), "AES-GCM", false, ["encrypt"]);
console.log(Buffer.from(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data), data.length).toString("hex"));

// Nor does a key together with what it allows.
const hmac = { name: "HMAC", hash: "SHA-1" };
const longKey = await crypto.subtle.importKey("raw", data, hmac, false, ["sign"]);
console.log(Buffer.from(await crypto.subtle.sign(hmac, longKey, iv)).toString("hex"));

// No static Buffer can have the bytes of this array.
try {
  require("node:crypto").createSecretKey(new Float64Array(2 ** 26 + 1));
} catch (error) {
  if (!(error instanceof RangeError)) throw error;
}
