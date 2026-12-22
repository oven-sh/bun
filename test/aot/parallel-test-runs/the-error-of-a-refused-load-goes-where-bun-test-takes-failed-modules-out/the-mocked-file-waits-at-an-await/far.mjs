export const far = 1;
await new Promise(release => {
  globalThis.release = release;
});
