(globalThis.waits ??= []).push(
  import("node:os").then(names => "m7>" + Object.keys(names).sort().slice(0, 3).join("+")),
);
export const t7 = "m7";
