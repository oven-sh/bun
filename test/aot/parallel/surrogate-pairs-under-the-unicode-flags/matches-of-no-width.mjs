const hex = text => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16)).join(".");
const show = value =>
  typeof value === "string"
    ? hex(value)
    : JSON.stringify(value, (key, part) => (typeof part === "string" ? hex(part) : part));
const made = (...points) => String.fromCodePoint(...points.map(point => point + Number(process.argv.length > 9)));
const say = (name, value) => console.log("SAID", name, show(value));
const xfz = made(0x58, 0x1f600, 0x5a),
  ff = made(0x1f600, 0x1f601),
  xf = made(0x58, 0x1f600);
say("k1 replace", xfz.replace(/a?\B|q/gu, "|"));
say("k2 match", xfz.match(/a?\B|q/gu));
say(
  "k3 replaceAll fn",
  xfz.replaceAll(/a?\B|q/gu, () => "|"),
);
say("k4 split", xfz.split(/a?\B|q/u));
say(
  "k5 matchAll",
  [...xfz.matchAll(/a?\B|q/gu)].map(m => m.index),
);
say("k6 exec", /a?\B|q/u.exec(xfz)?.index ?? null);
say("k7 test", /a?\B|q/u.test(xfz));
say("k8 search", xfz.search(/a?\B|q/u));
say("l1 replace", xfz.replace(/\B/gu, "|"));
say("l2 match", xfz.match(/\B/gu));
say("l3 replace", xfz.replace(/(?:a|)\B/gu, "|"));
say("l4 replace v", xfz.replace(/a?\B|q/gv, "|"));
say("m1 replace", ff.replace(/(?<=\ud83d)/gu, "|"));
say("m2 replace", ff.replace(/(?=\ude00)/gu, "|"));
say("m3 replace", ff.replace(/(?=[\udc00-\udfff])/gu, "|"));
say("m4 match", ff.match(/(?=[\udc00-\udfff])/gu));
say("m5 replace", ff.replace(/(?<=[\ud800-\udbff])/gu, "|"));
say("m6 replace", ff.replace(/(?<![^\ud800-\udbff])(?!^)/gu, "|"));
say("n1 replace", xf.replace(/(?!\ud83d|X|$)/gu, "|"));
say("n2 replace", xf.replace(/a*(?=\ude00)/gu, "|"));
say("n3 replace", xf.replace(/a*?(?<=\ud83d)/gu, "|"));
say("control without u", xfz.replace(/a?\B|q/g, "|"));
