export const show = (rates: any) => `${rates.rate()} ${rates.tag}`;
export const step = async (label: string, run: () => unknown) => {
  try {
    console.log(label, await run());
  } catch (error: any) {
    console.log(label, error?.name);
  }
};
