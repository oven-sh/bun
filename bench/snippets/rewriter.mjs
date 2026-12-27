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

// Whole documents. The parser keeps more state for SVG and MathML content than for HTML, and a
// record for each HTML element inside <foreignObject>, <desc>, <title> and the MathML text elements.
const documents = {
  "plain HTML": `<div class=c><p>hello <a href=x>y</a> <b>z</b></p><ul><li>1</li></ul></div>\n`.repeat(1000),
  "SVG icons":
    `<li><a href=x><svg viewBox="0 0 24 24" width=24 height=24><path d="M0 0h24v24H0z"/><circle cx=1 cy=1 r=1 /></svg>y</a></li>\n`.repeat(
      1000,
    ),
  "MathML formulas":
    `<p>f: <math><mrow><mi>x</mi><mo>=</mo><mfrac><mrow><mo>-</mo><mi>b</mi><mo>+</mo><msqrt><mi>d</mi></msqrt></mrow><mrow><mn>2</mn><mi>a</mi></mrow></mfrac></mrow></math></p>\n`.repeat(
      1000,
    ),
  "HTML in a foreignObject": `<svg><foreignObject>${`<div class=c><p>hello <a href=x>y</a> <b>z</b></p></div>\n`.repeat(1000)}</foreignObject></svg>`,
};

for (const [name, html] of Object.entries(documents)) {
  bench(`${name} (${(html.length / 1024).toFixed(0)} KB), a[href]`, () => {
    new HTMLRewriter()
      .on("a[href]", {
        element(element) {
          element.getAttribute("href");
        },
      })
      .transform(html);
  });
}

await run();
