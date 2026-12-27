export let state = "waiting";
export const before = () => "before " + state;
await Promise.resolve();
state = "done";
export const after = () => "after " + state;
