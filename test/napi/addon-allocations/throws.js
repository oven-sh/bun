// The runtime lets go of the last reference to a string, and its finalizer throws.
const addon = require(process.env.ADDON);
const { MIMEType } = require("util");

const object = {};
let count = 0;
const unique = (before = "once-") => Buffer.from(before + count++).toString();
async function collect() {
  void object[unique()];
  await new Promise(resolve => setImmediate(resolve));
  Bun.gc(true);
  await new Promise(resolve => setImmediate(resolve));
}

let isArmed = false;
const lend = before =>
  addon.createExternalStringThatCalls(unique(before), () => {
    if (isArmed) throw new Error("from the finalizer");
  });

const withEntry = (list, add = "append") => (list[add]("a", lend()), list);
function changed(href) {
  const url = new URL(href);
  url.href = lend(href);
  url.searchParams.append("a", "1");
  return url;
}
// Strings that only the conversion has by the time it ends.
const many = create => Array.from({ length: 50 }, (_, i) => create(i));
const lent = before => ({ toString: () => lend(before) });
const collects = {
  toString() {
    isArmed = false;
    void object[unique()];
    Bun.gc(true);
    isArmed = true;
    return "1";
  },
};
const trimmed = () => [...many(i => ["a" + i, lent(" ")]), ["b", collects]];
// Keys that only the conversion has by the time it ends. A key that is a string is a name, which is a string of the
// engine's own. A symbol keeps the string that describes it.
function hidden() {
  let keys;
  const b = { toString: () => (keys.fill(""), collects.toString()) };
  return new Proxy({ b }, { ownKeys: () => (keys = many(i => (i < 49 ? Symbol(lend()) : "b"))) });
}
const sameNames = () => ({ ...Object.fromEntries(many(i => [String.fromCharCode(0xd800 + i), lent()])), b: collects });
function renamed() {
  const [form, file] = [new FormData(), new File([""], lend())];
  form.append("a", file, "new");
  file.name = "other";
  return form;
}

// What is released, how, and what holds afterwards.
const ways = {
  "headers.append": [() => withEntry(new Headers()), it => it.append("a", "1")],
  "headers.set": [() => withEntry(new Headers()), it => it.set("a", "1")],
  "headers.delete": [() => withEntry(new Headers()), it => it.delete("a")],
  "params.set": [() => withEntry(new URLSearchParams()), it => it.set("a", "1")],
  "params.delete": [() => withEntry(new URLSearchParams()), it => it.delete("a")],
  "form.set": [() => withEntry(new FormData()), it => it.set("a", "1")],
  "form.delete": [() => withEntry(new FormData()), it => it.delete("a")],
  "cookies.set": [() => withEntry(new Bun.CookieMap(), "set"), it => it.set("a", "1")],
  "cookies.delete": [() => withEntry(new Bun.CookieMap(), "set"), it => it.delete("a")],
  "cookie.value": [() => new Bun.Cookie("a", lend()), it => (it.value = "1")],
  "cookie.path": [() => new Bun.Cookie("a", "1", { path: lend("/") }), it => (it.path = "/")],
  "cookie.domain": [() => new Bun.Cookie("a", "1", { domain: lend() }), it => (it.domain = "a")],
  "cookie.domain = undefined": [
    () => new Bun.Cookie("a", "1", { domain: lend() }),
    it => (it.domain = undefined),
    it => it.domain === null,
  ],
  "cookie.domain = null": [
    () => new Bun.Cookie("a", "1", { domain: lend() }),
    it => (it.domain = null),
    it => it.domain === null,
  ],
  "mime.type": [() => Object.assign(new MIMEType("a/b"), { type: lend() }), it => (it.type = "a")],
  "url.href =": [() => changed("http://a/"), it => (it.href = "http://b/")],
  "url.hash =": [() => changed("http://a/"), it => (it.hash = "a"), it => it.href.endsWith("?a=1#a")],
  "url.pathname": [() => changed("http://a/"), it => it.pathname],
  "inspect": [() => changed("http://a/"), it => require("util").inspect(it)],
  "fileURLToPath": [() => changed("file:///"), it => Bun.fileURLToPath(it)],
  "statSync": [() => changed("file:///"), it => require("fs").statSync(it, { throwIfNoEntry: false })],
  "base": [() => void new URL("a", lend("http://a/")), () => new URL("a", "http://b/")],
  "form.get, form.delete": [renamed, it => (it.get("a"), it.delete("a")), it => !it.has("a")],
  "new Headers(sequence)": [trimmed, it => new Headers(it)],
  "new Headers(record)": [hidden, it => new Headers(it)],
  "new URLSearchParams(record)": [hidden, it => new URLSearchParams(it)],
  "new URLSearchParams(same names)": [sameNames, it => new URLSearchParams(it)],
  "new Request": [trimmed, headers => new Request("http://a/", { headers })],
  "new Response": [trimmed, headers => new Response("", { headers })],
};

const missed = [];
for (const [name, [create, release, holds = () => true]] of Object.entries(ways)) {
  let caught = false;
  for (let round = 0; !caught && round < 100; round++) {
    const it = create();
    await collect();
    isArmed = true;
    try {
      release(it);
    } catch (error) {
      caught = error.message === "from the finalizer";
      if (caught && !holds(it)) missed.push(name + " (not done)");
    }
    isArmed = false;
  }
  if (!caught) missed.push(name);
}

const sent = [];
const server = Bun.serve({ port: 0, fetch: request => new Response(void sent.push(new URL(request.url).pathname)) });
for (const headers of [trimmed, hidden]) {
  let refused;
  for (let round = 0; !refused && round < 100; round++) {
    const path = `/${headers.name}/${round}`;
    isArmed = true;
    const response = fetch(new URL(path, server.url), { headers: headers() });
    isArmed = false;
    if ((await response.catch(error => error)).message === "from the finalizer") refused = path;
  }
  // They are queued behind what may have been sent.
  for (let i = 0; i < 3; i++) await fetch(server.url);
  if (!refused || sent.includes(refused)) missed.push(`fetch(${headers.name})`);
}
server.stop(true);
console.log(missed.join() || "none missed");
