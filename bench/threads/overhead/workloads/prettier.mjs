import fs from "node:fs";
import * as babel from "prettier/plugins/babel";
import * as estree from "prettier/plugins/estree";
import { format } from "prettier/standalone";
export default async function () {
  console.log(
    (await format(fs.readFileSync("src/js/node/net.ts", "utf8"), { parser: "babel-ts", plugins: [babel, estree] }))
      .length,
  );
}
