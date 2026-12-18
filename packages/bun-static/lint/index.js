// A plugin for `bun lint`.

import noChangedBuiltins from "./no-changed-builtins.js";

export default {
  meta: { name: "static" },
  rules: { "no-changed-builtins": noChangedBuiltins },
};
