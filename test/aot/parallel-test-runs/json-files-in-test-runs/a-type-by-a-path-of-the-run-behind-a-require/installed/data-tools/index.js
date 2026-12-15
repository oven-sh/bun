export const asJson = file => import(file, { with: { type: "json" } }).then(it => it.default);
export const untyped = file => import(file).then(it => it.default);
export const required = file => import.meta.require(file);
