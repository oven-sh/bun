// Libraries keep state in module variables. Each file that this writes to instances/ exports a function that evaluates one anew.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const modules = join(import.meta.dirname, "../../../node_modules");
const libraries = {
  react: {
    react: "react/cjs/react.production.min.js",
    server: "react-dom/cjs/react-dom-server-legacy.browser.production.min.js",
  },
  prettier: {
    prettier: "prettier/standalone.js",
    babel: "prettier/plugins/babel.js",
    estree: "prettier/plugins/estree.js",
  },
  typescript: { typescript: "typescript/lib/typescript.js" },
};

mkdirSync(join(import.meta.dirname, "instances"), { recursive: true });
for (const [library, files] of Object.entries(libraries)) {
  const parts = Object.entries(files).map(([name, file]) => {
    const text = readFileSync(join(modules, file), "utf8").replaceAll('require("react")', "instance.react");
    return `instance.${name} = ((module, exports = module.exports, require) => { (() => {\n${text}\n})(); return module.exports; })({ exports: {} });`;
  });
  writeFileSync(
    join(import.meta.dirname, "instances", `${library}.mjs`),
    `export default function () {\nconst instance = {};\n${parts.join("\n")}\nreturn instance;\n}\n`,
  );
}
