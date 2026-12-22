export const first = Object.keys(import.meta.glob("./data/*.ts"))
  .sort()
  .join();
