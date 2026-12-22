// A program that runs for a while: URLs, search parameters and an expression over them.
let mixed = 0;
const bases = [
  "http://user:pw@host.example:8080/a/b/../c?x=1&y=%20z#frag",
  "https://EXAMPLE.org",
  "file:///tmp/x y",
  "http://[::1]:3000/p",
  "data:text/plain,hi",
  "http://ünï.example/ü?ü#ü",
];
for (let i = 0; i < 8000; i++) {
  const u = new URL(
    (i % 3 ? "./rel/" + i : "?q=" + i) + (i % 5 ? "" : "#h" + i),
    bases[i % 4 === 2 ? 0 : i % 6 === 4 ? 1 : i % 6],
  );
  u.searchParams.append("k" + (i % 4), "v " + i);
  u.searchParams.sort();
  u.hash = i % 2 ? "" : "z";
  mixed = (mixed * 31 + u.href.length + u.pathname.length + u.search.length) >>> 0;
}
console.log(mixed);
for (const b of bases) {
  const u = new URL(b);
  console.log(u.href, u.origin, u.host, [...u.searchParams].join(";"));
}
for (const bad of ["", "x", "http://", "http://a:99999"])
  console.log(
    bad,
    URL.canParse(bad),
    (() => {
      try {
        new URL(bad);
      } catch (e) {
        return e.code + e.name;
      }
    })(),
  );
const p = new URLSearchParams("a=1&b=2&a=3&c=%zz&d=+x");
p.delete("b");
p.set("a", "9");
console.log(String(p), p.getAll("a").join(), p.has("c", "%zz"), p.size);
const { pathToFileURL, fileURLToPath } = require("node:url");
console.log(pathToFileURL("/a b/ü#?.js").href, fileURLToPath("file:///x%20y"));
const pattern = /^(?<scheme>[a-z]+):\/\/(?<host>[^\/:?#]+)(?::(?<port>\d+))?(?<path>\/[^?#]*)?/;
let hits = 0;
for (let i = 0; i < 30000; i++) {
  const m = pattern.exec(`http://h${i % 100}.example${i % 3 ? ":" + i : ""}/p${i}`);
  if (m) hits += (m.groups.port ? +m.groups.port : 0) + m.groups.path.length;
}
console.log(hits);
