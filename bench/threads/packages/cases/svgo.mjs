import { finish, together } from "../lib.mjs";
import golden from "../golden/svgo.json" with { type: "json" };
import { optimize } from "svgo";

function work(id) {
  together();
  return Array.from({ length: 25 }, (_, i) => {
    const shapes = Array.from({ length: 10 }, (_, n) =>
      `<path class="c${n % 2}" style="opacity:0.${n + 1}" transform="translate(${id * 10} ${i}) scale(${n + 1} 2)" d="M0 0L${n + 1} ${id}L5 9z"/>`);
    return optimize(`<svg><style>.c0{fill:#${id}0${id}}.c1{fill:red}</style>${shapes.join("")}</svg>`).data;
  });
}

await finish(id => new Thread(work, id), golden);
