export const step = async (label: string, run: () => Promise<string>) => {
  try {
    console.log(label, await run());
  } catch (e: any) {
    console.log(label, e?.name, e?.message);
  }
};
