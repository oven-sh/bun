import { createElement as h } from "react";
import { renderToString } from "react-dom/server.browser";
export default function () {
  const Row = ({ i }) =>
    h(
      "tr",
      { className: i & 1 ? "odd" : "even", style: { top: i } },
      h("td", null, "row ", i),
      h("td", null, h("a", { href: "/x?" + i }, "a<b")),
    );
  let n = 0;
  for (let k = 0; k < 400; k++)
    n += renderToString(
      h(
        "table",
        null,
        Array.from({ length: 200 }, (_, i) => h(Row, { key: i, i })),
      ),
    ).length;
  console.log(n);
}
