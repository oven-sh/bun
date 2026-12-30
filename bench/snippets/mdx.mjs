import { createProcessor } from "@mdx-js/mdx";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMdxFrontmatter from "remark-mdx-frontmatter";
import { bench, run, summary } from "../runner.mjs";

const section = heading =>
  `## ${heading}\n\nText with **emphasis**, [a link](https://example.com), and {props.value}.\n\n` +
  "| Item | State |\n| :--- | ---: |\n| Review | Done |\n\n";
const document = (bytes, heading) => {
  const unit = section(heading);
  return "---\ntitle: Report\ntags: [a, b]\n---\n\n" + unit.repeat(Math.ceil(bytes / Buffer.byteLength(unit)));
};

const documents = {
  "1 KB": document(1024, "Project overview"),
  "10 KB": document(10 * 1024, "Project overview"),
  "100 KB": document(100 * 1024, "Project overview"),
  "10 KB, UTF-16": document(10 * 1024, "Project overview — 世界"),
};

// Both compile GFM and YAML front matter to an `export const frontmatter`.
const reference = jsx =>
  createProcessor({
    jsx,
    development: false,
    tableCellAlignToStyle: false,
    remarkPlugins: [remarkGfm, remarkFrontmatter, [remarkMdxFrontmatter, { name: "frontmatter" }]],
  });
const toJSX = reference(true);
const toJavaScript = reference(false);
const transpiler = typeof Bun !== "undefined" ? new Bun.Transpiler({ loader: "tsx", target: "browser" }) : undefined;

for (const [name, source] of Object.entries(documents)) {
  summary(() => {
    if (typeof Bun !== "undefined")
      bench(`Bun.mdx.compile ${name}`, () => Bun.mdx.compile(source, { autolinks: true }));
    bench(`@mdx-js/mdx, JSX ${name}`, () => String(toJSX.processSync(source)));
  });
  summary(() => {
    if (transpiler) {
      bench(`Bun.mdx.compile + Bun.Transpiler ${name}`, () =>
        transpiler.transformSync(Bun.mdx.compile(source, { autolinks: true })),
      );
    }
    bench(`@mdx-js/mdx, JavaScript ${name}`, () => String(toJavaScript.processSync(source)));
  });
}

await run();
