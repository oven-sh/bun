export const ofWarp = async () => {
  await globalThis.state.gate;
  return { name: "mocked warp" };
};
