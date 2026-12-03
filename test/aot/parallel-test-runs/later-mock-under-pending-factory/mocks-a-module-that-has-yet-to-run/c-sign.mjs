console.log("run sign");
globalThis.c_signs = (globalThis.c_signs ?? 0) + 1;
export const sign = () => "shop";
export const times = () => globalThis.c_signs;
