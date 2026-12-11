import { rand, pick, vocabulary, start, done } from "../harness.mjs";
import { h } from "preact";
import { render } from "preact-render-to-string";
const words = vocabulary(2000);
const record = id => ({
  id,
  name: pick(words) + " " + pick(words),
  age: rand(90),
  score: rand(10000) / 100,
  tags: [pick(words), pick(words)],
  address: { city: words[rand(50)], zip: rand(99999) },
  active: rand(2) === 0,
});
const data = Array.from({ length: 200 }, (_, i) => record(i));
const Row = ({ r }) =>
  h(
    "tr",
    { class: r.active ? "on" : "off", style: { width: r.age } },
    h("td", null, r.name),
    h("td", null, r.score),
    r.tags.map(t => h("a", { href: "/t/" + t }, t)),
  );
start();
let n = 0;
for (let i = 0; i < 2500; i++)
  n += render(
    h(
      "table",
      null,
      data.map(r => h(Row, { r, key: r.id })),
    ),
  ).indexOf("</table>");
done(n);
