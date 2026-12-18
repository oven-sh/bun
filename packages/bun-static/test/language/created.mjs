import { createRequire } from "node:module";
import { isStrict, marked } from "./files/bundled.mjs";
import { require as shared } from "./files/shares-require.mjs";

const t = createRequire(import.meta.url);
const translate = t => t("not a module");
console.log(
  translate(text => text.length),
  t("node:path").sep,
  shared("node:os").EOL,
  isStrict(),
  marked,
);
