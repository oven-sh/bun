// Renders a table to HTML. React keeps the current component in module variables, so each thread has an instance of its own.
import { count, measureAsync, parallelAsync, scale } from "./harness.mjs";
import newInstance from "./instances/react.mjs";

await measureAsync(() =>
  parallelAsync(index => {
    const { react, server } = newInstance();
    const h = react.createElement;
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

    let sum = 0;
    for (let job = index; job < 800 * scale; job += count) sum += Bun.hash.crc32(server.renderToString(table(job)));
    return sum;
  }),
);
