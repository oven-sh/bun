import { peak } from "./peak.mjs";

const text = "a=b" + ";".repeat(process.argv[2]) + "Path=/x";
console.log(Bun.Cookie.parse(text).path, new Bun.CookieMap(text).size, peak() < 80);
