import type { Area } from "../../src/system";

export const compiles = ["node:diagnostics_channel"];

export const patches: Area["patches"] = {
  "node:diagnostics_channel": [
    [/^const setHook = .*/m, ""],
    [/^const finalizers = /m, "const finalizers = $prelude.hooks.registryOfChannels = "],
    [/^function isWithoutSubscribers\([^]*?^\}/m, ""],
    // The rest connects the channels to native code.
    [
      /^function linkHook\([^]*?(?=^module.exports = )/m,
      `const publish = (message, name) => require("./diagnostics").passOn(findChannel(name), message, name);
      $prelude.hooks.channelNamed = channel;
      function link(name) {
        linkBuiltinChannel(name);
        require("./diagnostics").hearEngine(name, findActiveChannel(name) && publish);
      }\n`,
    ],
  ],
};
