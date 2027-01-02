// Bun.Cookie and Bun.CookieMap.
import { attempt, checkpoint, membersOf, show } from "./common.js";

const { Cookie, CookieMap } = Bun;
const both = make => show(attempt(() => [make(), `${make()}`, make().isExpired()]));
checkpoint();
for (const prototype of [Cookie.prototype, CookieMap.prototype, Object.getPrototypeOf(new CookieMap().keys())])
  show(membersOf(prototype));

// prettier-ignore
const texts = [
  "", "a", "ab", "=b", "a=", "a = b c ;", " a=b", 'a="b%20"', 'a="b', "a=é", "a=語", "a=b\n", "a b=c", "a=%E2%82%AC%ff%; b=%; a=2; c",
  "a=b; Domain=EXAMPLE.com; Path=/x; Secure; HTTPONLY; partitioned; SameSite=STRICT", "a=b; domain=a_b", "a=b; path=x; samesite=other",
  "a=b; Max-Age=-0", "a=b; max-age=+12x; max-age=y", "a=b; max-age=9223372036854775808", "a=b; Expires=Wed, 21-Oct-2015 07:28:00 GMT; expires=x",
];
for (const text of texts)
  (both(() => new Cookie(text)), both(() => Cookie.parse(text)), show([...new CookieMap(text)], new CookieMap(text)));
const values = [
  undefined,
  null,
  "",
  "none",
  "None",
  "/a;",
  "é\ud800",
  0,
  -1.5,
  1e14,
  NaN,
  Infinity,
  new Date(1e12),
  new Date(NaN),
];
for (const key of [
  "name",
  "value",
  "domain",
  "path",
  "expires",
  "maxAge",
  "secure",
  "httpOnly",
  "partitioned",
  "sameSite",
])
  for (const value of values) {
    both(() => new Cookie({ name: "a", value: "b", [key]: value }));
    both(() => Object.assign(Cookie.from("a", "b"), { [key]: value }));
  }
const lists = [
  [],
  [1],
  ["a"],
  ["__Host-a"],
  ["a", undefined],
  ["", "b"],
  ["a", "b", 1],
  ["a", { path: "/x" }],
  [{ name: "b", domain: "c" }],
  [{}],
];
for (const args of lists) {
  (both(() => new Cookie(...args)), both(() => Cookie.from(...args)));
  for (const name of ["get", "has", "set", "delete", "forEach"]) {
    const map = new CookieMap("a=1; b=; a=3");
    show(
      name,
      args,
      attempt(() => map[name](...args)),
      map.size,
      [...map],
      map.toSetCookieHeaders(),
    );
  }
}
for (const init of [null, 1, [["a", 1]], [["a"]], ["a"], { a: 1, 2: "b" }]) show(attempt(() => new CookieMap(init)));

const [map, cookie] = [new CookieMap({ a: "1", b: "2" }), new (class extends Cookie {})("c", "3", { expires: 1 })];
map.set(cookie);
cookie.value = "4";
map.forEach((value, name) => (show(name, value), map.delete("a")));
show([...map.keys()], [...map.values()], cookie.expires === cookie.expires, cookie instanceof Cookie);
show(attempt(() => new Bun.CookieMap().keys().next.call({})));
for (const method of ["set", "delete"]) {
  const noting = trap => (target, key) => (show(trap, key), Reflect[trap](target, key));
  new Bun.CookieMap()[method](new Proxy({ name: "a", path: "/b" }, { has: noting("has"), get: noting("get") }));
}
