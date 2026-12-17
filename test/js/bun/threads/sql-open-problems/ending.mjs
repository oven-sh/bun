import { SQL } from "bun";
const url = process.env.PG_URL, u = new URL(url);
let sql = new SQL(url, { max: 1 });
new Thread(async () => {
  if (process.env.OWN) sql = new SQL(url, { max: 1 });
  await sql`select 1`;
  const close = () => { console.log("issued"); sql.unsafe(`insert into ${process.env.TBL} values ('x')`).then(() => console.log("wrote"), e => console.log("rejected", e.code)); };
  (await Bun.connect({ hostname: u.hostname, port: +u.port, socket: { data() {}, close } })).unref();
});
