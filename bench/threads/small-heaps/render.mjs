// Builds a tree of elements and renders it. Arrays, closures and long ropes.
import { Random, hashOf, run } from "./common.mjs";

const tags = ["div", "span", "li", "section"];
function make(random, depth) {
  const children = [];
  for (let n = depth ? 2 + random.below(4) : 0; n > 0; n--) children.push(make(random, depth - 1));
  return { tag: tags[random.below(4)], text: "a < " + random.below(10000), children };
}
const render = e => `<${e.tag}>${e.text.replaceAll("<", "&lt;")}${e.children.map(render).join("")}</${e.tag}>`;
run(18000, job => hashOf(render(make(new Random(job), 4))));
