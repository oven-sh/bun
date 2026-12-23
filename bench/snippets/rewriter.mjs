import { bench, run } from "../runner.mjs";

const blob = new Blob(["<p id='foo'>Hello</p>"]);
bench("prepend", async () => {
  await new HTMLRewriter()
    .on("p", {
      element(element) {
        element.prepend("Hello");
      },
    })
    .transform(new Response(blob))
    .text();
});

bench("append", async () => {
  await new HTMLRewriter()
    .on("p", {
      element(element) {
        element.append("Hello");
      },
    })
    .transform(new Response(blob))
    .text();
});

bench("getAttribute", async () => {
  await new HTMLRewriter()
    .on("p", {
      element(element) {
        element.getAttribute("id");
      },
    })
    .transform(new Response(blob))
    .text();
});

// An open element with an end-tag handler holds it until its end tag. DEPTH is how many are open at once:
// run with DEPTH=n and DEPTH=2n to see how the time grows.
const DEPTH = Number(process.env.DEPTH ?? 10_000);
const nested = Buffer.alloc(DEPTH * 3, "<a>").toString() + Buffer.alloc(DEPTH * 4, "</a>").toString();
const list = "<ul>" + Buffer.alloc(DEPTH * 12, "<li><a>x</a>").toString() + "</ul>";
const flat = Buffer.alloc(DEPTH * 7, "<a></a>").toString();
const noop = () => {};

bench(`onEndTag, ${DEPTH} flat`, () => {
  new HTMLRewriter()
    .on("a", {
      element(element) {
        element.onEndTag(noop);
      },
    })
    .transform(flat);
});

bench("onDocument end", () => {
  new HTMLRewriter().onDocument({ end: noop }).transform("<p>x</p>");
});

bench(`onEndTag, ${DEPTH} nested`, () => {
  new HTMLRewriter()
    .on("a", {
      element(element) {
        element.onEndTag(noop);
      },
    })
    .transform(nested);
});

bench(`append, ${DEPTH} nested`, () => {
  new HTMLRewriter()
    .on("a", {
      element(element) {
        element.append("");
      },
    })
    .transform(nested);
});

bench(`onEndTag, ${DEPTH} <li> without end tags`, () => {
  new HTMLRewriter()
    .on("li, a", {
      element(element) {
        element.onEndTag(noop);
      },
    })
    .transform(list);
});

await run();
