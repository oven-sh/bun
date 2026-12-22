export const third = Object.keys(import.meta.glob("./data/b*.ts"))
  .sort()
  .join();
