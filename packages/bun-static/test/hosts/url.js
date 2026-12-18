import { below, pick, report, text } from "./random.js";
const piece = () =>
  text(6, "a", "b", "=", "&", "+", " ", "%41", "%c3", "%", "é", "?", "#", "/", ".", ":", "@", "80", "\ud800", "~");
const some = () => pick("http://", "https://u:p@h.c:81/", "file:///", "x:", "", "ws://é.com/") + piece();
for (let round = 0; round < 600; round++) {
  const [input, base, a, b] = [some(), pick(undefined, some()), pick("a", "b", piece()), piece()];
  const change = q =>
    pick(
      () => q.append(a, b),
      () => q.set(a, b),
      () => q.delete(a),
      () => q.delete(a, ""),
      () => q.sort(),
      () => {},
    )();
  const read = q =>
    [`${q}`, q.size, q.get(a), q.has(a, b), q.getAll(a).join(), [...q].join(";"), [...q.keys()].join()].join(" ");
  report([input, base], () => [URL.canParse(input, base), URL.parse(input, base)?.href]);
  report([input, base, a, b], () => {
    const u = new URL(input, base);
    if (below(2)) change(u.searchParams);
    // prettier-ignore
    pick(() => (u.protocol = a), () => (u.username = a), () => (u.password = a), () => (u.host = a), () => (u.hostname = a), () => (u.port = a),
      () => (u.pathname = a), () => (u.search = b), () => (u.hash = a), () => (u.href = some()), () => {})();
    return [
      u.href,
      u.origin,
      u.protocol,
      u.username,
      u.password,
      u.host,
      u.hostname,
      u.port,
      u.pathname,
      u.search,
      u.hash,
      read(u.searchParams),
    ];
  });
  report([a, b], () => {
    const q = pick(
      () => new URLSearchParams(piece() + piece()),
      () => new URLSearchParams({ a, b }),
      () =>
        new URLSearchParams([
          [b, a],
          [a, b],
        ]),
    )();
    return (change(q), change(q), read(q));
  });
}
