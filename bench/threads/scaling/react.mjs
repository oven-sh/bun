// Renders a table to HTML. React keeps the current component in module variables, so threads cannot share components with hooks.
import { createElement as h } from "react";
import { renderToString } from "react-dom/server.browser";
import { count, measure, parallel, scale } from "./harness.mjs";

const Row = ({ i }) =>
  h(
    "tr",
    { className: i & 1 ? "odd" : "even", style: { top: i } },
    h("td", null, "row ", i),
    h("td", null, h("a", { href: "/x?" + i }, "a<b")),
  );
const table = id =>
  h(
    "table",
    { id },
    Array.from({ length: 200 }, (_, i) => h(Row, { key: i, i })),
  );

measure(() =>
  parallel(index => {
    let sum = 0;
    for (let job = index; job < 800 * scale; job += count) sum += Bun.hash.crc32(renderToString(table(job)));
    return sum;
  }),
);
