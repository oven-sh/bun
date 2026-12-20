// The input fits a static Buffer, but the result does not.
const [data, iv] = [Buffer.alloc(2 ** 29), Buffer.alloc(12)];
const key = await crypto.subtle.importKey("raw", Buffer.alloc(16), "AES-GCM", false, ["encrypt"]);
console.log(Buffer.from(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data), data.length).toString("hex"));
