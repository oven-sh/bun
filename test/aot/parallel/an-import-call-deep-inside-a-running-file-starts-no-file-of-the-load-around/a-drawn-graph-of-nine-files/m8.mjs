(globalThis.waits ??= []).push(
  import("node:os").then(names => "m8>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
export const t8 = "m8";
