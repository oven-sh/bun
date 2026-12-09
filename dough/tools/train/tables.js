// A shop's database: what programs usually ask of SQLite, in memory and in a file.
const { Database } = require("bun:sqlite");
const { DatabaseSync } = require("node:sqlite");
const { mkdtempSync, rmSync } = require("node:fs");

let seed = 7;
const upTo = n => ((seed = (Math.imul(seed, 48271) + 11) | 0) >>> 9) % n;
const WORDS = "red green oak steel lamp chair desk small large über naïve wool glass".split(" ");
const words = n => Array.from({ length: n }, () => WORDS[upTo(WORDS.length)]).join(" ");

function shop(db, size) {
  db.run(`pragma foreign_keys = on;
    create table customers (id integer primary key autoincrement, mail text unique not null, city text collate nocase, born text, boss int references customers);
    create table products (code text primary key, title text, price real check (price >= 0), facts text, picture blob) without rowid;
    create table orders (id integer primary key, customer int references customers on delete cascade, product text, amount int default 1, placed int, note text);
    create table log (what text, at int);
    create trigger noted after delete on orders begin insert into log values ('gone ' || old.id, old.placed); end;
    create view spent as select customer, sum(amount * price) total from orders join products on code = product group by customer;
    create virtual table titles using fts5 (title);
    create virtual table places using rtree (id, x0, x1, y0, y1);`);
  const customer = db.prepare("insert into customers (mail, city, born, boss) values ($mail, $city, date(?3, 'unixepoch'), ?4) returning id");
  const product = db.prepare("insert into products values (?, ?, ?, ?, ?) on conflict (code) do update set price = excluded.price");
  const order = db.prepare("insert into orders (customer, product, amount, placed, note) values (?, ?, ?, ?, ?)");
  db.transaction(() => {
    for (let i = 1; i <= size; i++) customer.get(`c${i}@example.com`, "City" + upTo(300), upTo(1e9), i > 1 ? 1 + upTo(i - 1) : null);
    for (let i = 0; i < size; i++) product.run("p" + upTo(size), words(4), upTo(90000) / 100, JSON.stringify({ kg: upTo(50), tags: [words(1), words(1)] }), new Uint8Array(upTo(9) ? 20 : 6000));
    for (let i = 0; i < size * 8; i++) order.run(1 + upTo(size), "p" + upTo(size), 1 + upTo(9), 1.6e9 + upTo(1e8), upTo(4) ? null : words(6));
  })();
  db.run(`create index by_customer on orders (customer, placed desc); create index by_product on orders (product); create index by_city on customers (city, born);
    create index noted_only on orders (note) where note is not null; insert into titles select title from products;
    insert into places select id, id % 97, id % 97 + 2, id % 89, id % 89 + 3 from customers; analyze`);

  const one = db.prepare("select * from orders where id = ?"), last = db.prepare("select * from orders where customer = ? order by placed desc limit 5");
  for (let i = 0; i < size * 4; i++) one.get(upTo(size * 8)), last.all(upTo(size));
  for (const text of [
    "select * from orders",
    "select city, count(*), min(born), group_concat(mail) from customers group by city having count(*) > 2 order by 2 desc",
    "select * from spent order by total desc limit 50",
    "select c.mail, p.title from orders o join customers c on c.id = o.customer left join products p on p.code = o.product where o.amount > 7",
    "select count(*) from orders a join orders b on a.placed % 5000 = b.id where b.amount <> a.amount",
    "select distinct product from orders where customer in (select id from customers where city like 'city1%') union select code from products where price < 5",
    "select id from customers c where not exists (select 1 from orders where customer = c.id) except select boss from customers",
    "with recursive under (id, depth) as (select 1, 0 union all select c.id, depth + 1 from customers c join under on c.boss = under.id) select depth, count(*) from under group by 1",
    "with recursive n (a, b, k) as (values (0, 1, 0) union all select b, (a + b) % 1000003, k + 1 from n where k < 300000) select max(a), avg(b), total(a * 0.5 - k / 3) from n",
    "select customer, placed, rank() over w, sum(amount) over w, lag(placed) over w from orders window w as (partition by customer order by placed)",
    "select note from orders order by note, amount desc, placed limit 10 offset 20000",
    "select title, price from products order by price desc, title",
    "select upper(title), length(title), substr(title, 3, 8), replace(title, ' ', '-'), instr(title, 'oak'), printf('%8.2f', price), round(price), abs(-price), hex(substr(picture, 1, 4)) from products",
    "select count(*) from orders where note glob '*oak*' or note like '%LAMP_s%' or coalesce(note, '') = ''",
    "select strftime('%Y-%m', placed, 'unixepoch') m, count(*), case when sum(amount) > 100 then 'many' else 'few' end from orders group by m",
    "select facts ->> 'kg', json_array_length(facts, '$.tags'), json_set(facts, '$.seen', 1) from products",
    "select t.value, count(*) from products, json_each(facts, '$.tags') t group by 1",
    "select json_group_array(json_object('id', id, 'n', amount, 'at', placed)) from orders group by customer % 64",
    "select rowid, highlight(titles, 0, '[', ']') from titles where titles match 'oak AND (lamp OR ste*)' order by rank",
    "select count(*) from places where x0 < 40 and x1 > 30 and y0 < 50 and y1 > 10",
    "select cast(price as int) / 10 b, count(*), amount << 2 | 1, amount * 1.5 from orders join products on code = product where price between 100 and 600 group by b",
  ]) {
    db.query(text).all();
    db.query(text).values();
    for (const row of db.query(text).iterate()) if (row === null) break;
  }
  db.run(`update orders set amount = amount * 2, note = coalesce(note, 'x') || '!' where placed % 3 = 0; update products set price = price * 1.1 where code in (select product from orders where amount > 15);
    savepoint s; delete from orders where id % 7 = 0; rollback to s; release s; update customers set boss = null; delete from customers where id % 11 = 0;
    insert or replace into products select code, title, 1, facts, null from products where price > 800; alter table orders add column paid int default 0; vacuum; pragma integrity_check`);
  for (let i = 0; i < 300; i++) db.run("insert into log values (?, ?)", ["alone", i]);
  db.close();
}

const directory = mkdtempSync(require("node:os").tmpdir() + "/tables-");
shop(new Database(":memory:"), 7000);
const onDisk = new Database(directory + "/shop.db");
onDisk.run("pragma journal_mode = wal; pragma synchronous = off");
shop(onDisk, 3000);
const other = new DatabaseSync(directory + "/shop.db");
for (let i = 0; i < 20000; i++) other.prepare("select * from orders where id = ?").get(i);
other.close();
rmSync(directory, { recursive: true });
