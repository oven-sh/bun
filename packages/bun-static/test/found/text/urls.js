import { below, opaque, rounds, seeFlat, textOf } from "./common.js";

const starts =
  "http:// https:// ws: wss:// ftp:// ftps:// file: file:// blob: blob:http:// a: a:/ a:// javascript: data:".split(
    " ",
  );
const pieces = [
  ..."/ / // . .. /. ? # @ : :80 :0 :81 [::1] [ ] \\ a b.c u:p@ C| %2e \xe9 \u65e5 0x7f.1".split(" "),
  " ",
  "\t",
];
const some = () => textOf(pieces, below(6));
function show(u) {
  // The parts used to come from the URL that was parsed last.
  URL.parse("http://other/");
  console.log(
    [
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
    ].join("\t"),
  );
}
show(new URL(opaque("file:./C|")));
for (let n = 0; n < 3000 * rounds(); n++) {
  const text = textOf(starts, 1) + some() + some();
  const base = below(2) ? undefined : text;
  const given = base ? some() : text;
  if (!URL.canParse(given, base)) continue;
  show(URL.parse(given, base));
  const url = new URL(given, base);
  const which = below(12);
  if (which === 0) url.protocol = textOf(starts, 1);
  if (which === 1) url.username = some();
  if (which === 2) url.password = some();
  if (which === 3) url.host = some();
  if (which === 4) url.hostname = some();
  if (which === 5) url.port = some().slice(1);
  if (which === 6) url.pathname = some();
  if (which === 7) url.search = some();
  if (which === 8) url.hash = some();
  show(url);
}
seeFlat(
  size => new URL("https://a.b:1/" + "c".repeat(size)),
  url => url.protocol + url.host + url.port + url.origin,
);
