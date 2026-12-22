// An untyped package and a program of it (queries): tables queried by text: a lexer, a parser, joins, groups, orders, indexes and transactions
const lib = require("./index.js");
function say() {
  console.log(Array.prototype.join.call(arguments, " "));
}
var db = new lib();
db.run("CREATE TABLE users (id INT NOT NULL UNIQUE, name TEXT NOT NULL, age REAL, city TEXT)");
db.run("create table orders (user INT, item TEXT, price REAL, n INT)");
var cities = ["Rome", "Oslo", null, "Lima"];
for (var i = 1; i < 9; i++)
  db.run("INSERT INTO users VALUES (?, ?, ?, ?)", [i, "n'" + i, i % 3 ? 20 + i * 1.5 : null, cities[i % 4]]);
for (i = 0; i < 20; i++)
  db.run(
    "insert into orders (user, item, price, n) values (" +
      ((i * 7) % 10) +
      ", 'it" +
      (i % 4) +
      "', " +
      (i / 4 + 1) +
      ", " +
      (i % 3) +
      ")",
  );
[
  "SELECT * FROM users WHERE id < 4",
  "SELECT name, age*2 AS dbl FROM users WHERE city = 'Rome' OR age > 27 ORDER BY dbl DESC, name",
  "SELECT city, COUNT(*) AS n, AVG(age) AS a, MAX(name) FROM users GROUP BY city ORDER BY n DESC, city",
  "SELECT u.name, o.item, o.price*o.n AS total FROM users AS u JOIN orders AS o ON u.id = o.user WHERE o.n > 0 ORDER BY total DESC, u.name LIMIT 5 OFFSET 2",
  "SELECT u.id, COUNT(o.item) AS c, SUM(o.price) AS s FROM users AS u LEFT JOIN orders AS o ON o.user = u.id GROUP BY u.id HAVING COUNT(o.item) < 3 ORDER BY u.id",
  "SELECT DISTINCT item FROM orders ORDER BY item DESC",
  "SELECT COUNT(*), SUM(price), MIN(n), ROUND(AVG(price), 2) FROM orders WHERE item IN ('it1', 'it2') AND price BETWEEN 1.5 AND 4",
  "SELECT UPPER(name), LENGTH(city), COALESCE(city, 'none') FROM users WHERE name LIKE 'n_%' AND NOT id = 3 AND city IS NOT NULL",
  "SELECT 1 + 2 * 3, -4, CONCAT(1, NULL, 2), 5 / 0",
  "SELECT nope FROM users",
  "SELECT * FROM nowhere",
  "SELEC 1",
  "SELECT * FROM users WHERE",
  "SELECT 'it''s'",
  "SELECT * FROM users LIMIT 1 garbage",
  "SELECT NOFN(1)",
  "SELECT SUM(price) FROM orders WHERE n > 99",
].forEach(function (q, i) {
  for (var k = 0; k < 2; k++)
    try {
      var r = db.run(q);
      say(i, k, r.length, JSON.stringify(r));
    } catch (e) {
      say(i, k, e.name, e.message);
    }
});
say(db.reads);
