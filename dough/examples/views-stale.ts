"use dough";
"use owners";

function main(): void {
  const rows = [{ hits: 0 }];
  const first = rows[0];
  rows.push({ hits: 1 });
  first.hits++;
}

main();
