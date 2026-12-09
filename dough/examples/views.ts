"use dough";

function main(): void {
  const rows = [{ hits: 0 }, { hits: 0 }];
  const one = rows[0];
  const same = rows[0];
  one.hits++;
  same.hits++;
  console.log(rows[0].hits);
}

main();
