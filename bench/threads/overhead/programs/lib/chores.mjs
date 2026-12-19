import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
const state = { checked: 0 };
new Thread(() => {
  console.log(
    createHash("md5")
      .update(fs.readFileSync(path.join(".", "LICENSE.md")))
      .digest("hex").length,
  );
  state.checked++;
}).asyncJoin();
