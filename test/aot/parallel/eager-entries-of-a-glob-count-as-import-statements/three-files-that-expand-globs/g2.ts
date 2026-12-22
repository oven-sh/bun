export const second = Object.keys(import.meta.glob("./data/a*.ts"))
  .sort()
  .join();
