import { SQL } from "bun";
import { URLS, settings } from "../../test/storage/sql-servers.mjs";

settings.isQuiet = true;
const VALUES = [1, "text", 2, "more", 1.5, true, null];
for (const url of [...URLS, ":memory:"]) {
  await using sql = new SQL(url, { max: 4 });
  const select = n => sql`select ${VALUES[n % VALUES.length]} as a`;
  for (let n = 0; n < 1000; n++) await select(n);
  for (let n = 0; n < 30; n++) await Promise.all(Array.from({ length: 30 }, (_, n) => select(n)));
  for (let n = 0; n < 200; n++) {
    await sql`select 1 as ${sql("a")} ${sql`where 1 in ${sql([n])}`}`;
    await sql.unsafe("select ?", [n]).values();
    await sql.unsafe("select 1");
    await sql.begin(sql => sql`select ${n} as a`);
  }
}
