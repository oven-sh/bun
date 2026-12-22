const hex = text => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16)).join(".");
const show = value =>
  typeof value === "string"
    ? hex(value)
    : JSON.stringify(value, (key, part) => (typeof part === "string" ? hex(part) : part));
const made = (...points) => String.fromCodePoint(...points.map(point => point + Number(process.argv.length > 9)));
const face = made(0x1f600),
  hands = made(0x1f64f, 0x1f64f),
  script = made(0x61, 0x1d49c),
  deseret = made(0x10428),
  between = made(0x78, 0x1f600, 0x79);
const say = (name, value) => console.log("SAID", name, show(value));
say(
  "a1",
  [...face.matchAll(/(?<=[\S])/gu)].map(m => m.index),
);
say("a2", face.match(/(?<=[\S])/gu)?.length ?? null);
say("a3", face.replace(/(?<=[\S])/gu, "|"));
say(
  "a4",
  face.replaceAll(/(?<=[\S])/gu, () => "|"),
);
say("a5", face.split(/(?<=[\S])/u));
say("b1", hands.replace(/(?<=.)/gsu, "|"));
say(
  "b2",
  [...hands.matchAll(/(?<=.)/gsu)].map(m => m.index),
);
say("b3", hands.match(/(?<=.)/gsu)?.length ?? null);
say("c1", face.replace(/(?<=[\ud83d])/gu, "|"));
say("c2", face.replace(/(?<=\uD83D)/gu, "|"));
say("c3", face.match(/(?<=\uD83D)/gu));
say("c4", deseret.replace(/(?<=\p{Script=Zzzz})/gu, "|"));
say(
  "d1",
  [...script.matchAll(/(?<![0-￿])/gu)].map(m => m.index),
);
say("d2", script.replace(/(?<![0-￿])/gu, "|"));
say(
  "e1",
  [...between.matchAll(/\B|\u{1F600}/gu)].map(m => [m.index, m[0]]),
);
say("e2", between.replace(/\B|\u{1F600}/gu, "|"));
say("f1", made(0x61, 0x1f600, 0x62).replace(/(?:)/gu, "-"));
say("f2", made(0x1f600, 0x1f600).split(/(?:)/u));
say("g1", face.replace(/\ude00/gu, "|"));
say("g2", face.match(/[\ude00]/gu));
say("g3", face.replace(/(?=\ude00)/gu, "|"));
say("g4", face.replace(/(?!\ud83d)/gu, "|"));
say("h1", face.replace(/(?<=[\S])/gv, "|"));
say("h2", hands.replace(/(?<=.)/gsv, "|"));
say("i1", deseret.replace(/(?<=(.?))(?<!\1)/gsu, "|"));
say("j1", face.replace(/$/gmu, "|"));
say("j2", face.replace(/\b|\B/gu, "|"));
say("j3", face.replace(/(?<!x)/gu, "|"));
say("j4", face.replace(/(?<=^|.)/gsu, "|"));
say("control without u", face.replace(/(?<=[\S])/g, "|"));
