-- Migration 0042: ports, sailings and bookings
-- migrate:up
-- +goose Up
/*!40101 SET NAMES utf8mb4 */;
/*!40014 SET FOREIGN_KEY_CHECKS=0 */;

PRAGMA foreign_keys=OFF;
PRAGMA main.user_version = 41;
BEGIN TRANSACTION;

-- CreateTable
CREATE TABLE IF NOT EXISTS "schema_migrations" ("version" varchar(255) NOT NULL PRIMARY KEY, "applied_at" datetime DEFAULT CURRENT_TIMESTAMP);

-- CreateTable
CREATE TABLE "ports" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" CHAR(2) NOT NULL COLLATE NOCASE,
    "name" CHARACTER VARYING(80) NOT NULL,
    "lat" DOUBLE PRECISION,
    "lon" DOUBLE PRECISION,
    "opened" DATE DEFAULT CURRENT_DATE,
    "meta" JSONB NOT NULL DEFAULT '{}',
    CONSTRAINT "ports_code_key" UNIQUE ("code") ON CONFLICT ABORT,
    CONSTRAINT "ports_position" CHECK (("lat" IS NULL) = ("lon" IS NULL))
);

create table main.vessels
( id          bigint        primary key
, name        nvarchar(60)  not null unique
, seats       smallint      not null check (seats between 1 and 2000)
, lane_metres numeric(6, 1) default 0.0
, built       int           null
, flag        blob          default x'00FF'
, active      boolean       not null default true
);

CREATE TABLE sailings (
	id         INTEGER PRIMARY KEY ASC,
	vessel_id  BIGINT REFERENCES vessels ON UPDATE CASCADE ON DELETE SET NULL,
	from_port  INTEGER NOT NULL REFERENCES ports (id) DEFERRABLE INITIALLY DEFERRED,
	to_port    INTEGER NOT NULL REFERENCES ports (id) MATCH FULL NOT DEFERRABLE,
	departs    TIMESTAMP WITH TIME ZONE NOT NULL,
	minutes    UNSIGNED BIG INT DEFAULT (45 + 0),
	arrives    TEXT GENERATED ALWAYS AS (datetime(departs, '+' || minutes || ' minutes')) STORED,
	weekday    INT AS (CAST(strftime('%w', departs) AS INT)) VIRTUAL,
	status     VARCHAR(12) NOT NULL DEFAULT 'scheduled'
	           CHECK (status IN ('scheduled', 'boarding', 'at sea', 'arrived', 'cancelled')),
	delay      REAL DEFAULT -1.5e0, -- unknown
	CHECK (from_port <> to_port)
);

CREATE TABLE fares (
  class  TEXT    NOT NULL,
  season TEXT    NOT NULL,
  cents  INTEGER NOT NULL,
  note   ANY,
  PRIMARY KEY (class, season DESC)
) WITHOUT ROWID, STRICT;

CREATE TABLE "order" (
  "id"       UUID PRIMARY KEY NOT NULL,
  "group"    TEXT,
  "user id"  INTEGER,
  "say ""hi""" TEXT,
  sailing_id INTEGER NOT NULL,
  seats      TINYINT NOT NULL ON CONFLICT REPLACE DEFAULT 1,
  total      DECIMAL(10,2),
  email      TEXT CONSTRAINT email_shape CHECK (email LIKE '%_@_%._%' AND email NOT GLOB '* *'),
  /* filled in by a trigger */
  updated_at TIMESTAMP,
  FOREIGN KEY (sailing_id) REFERENCES sailings (id) ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE TABLE audit (n INTEGER PRIMARY KEY, what, at DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
CREATE TEMPORARY TABLE staging AS SELECT 1 AS n, 'NH' AS code WHERE 0;

-- CreateIndex
CREATE INDEX "sailings_departs_idx" ON "sailings"("departs" DESC, "from_port");
CREATE UNIQUE INDEX IF NOT EXISTS main.sailings_slot ON sailings (vessel_id, departs) WHERE status != 'cancelled';
CREATE INDEX order_email_lower ON "order" (lower(email), total * 100);
CREATE INDEX ports_name ON ports (name COLLATE NOCASE ASC);

CREATE VIEW IF NOT EXISTS timetable (sailing, route, departs, vessel) AS
  SELECT s.id, a.code || ' → ' || b.code, s.departs, v.name
    FROM sailings s
    JOIN ports a ON a.id = s.from_port
    JOIN ports b ON b.id = s.to_port
    LEFT JOIN vessels v ON v.id = s.vessel_id;

-- +goose StatementBegin
CREATE TRIGGER order_touch AFTER UPDATE OF seats, total ON "order"
FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN
  UPDATE "order" SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
  INSERT INTO audit (what) VALUES ('order ' || NEW.id || ': ' || OLD.seats || ' -> ' || NEW.seats);
END;
-- +goose StatementEnd

CREATE TRIGGER IF NOT EXISTS order_capacity BEFORE INSERT ON "order"
BEGIN
  SELECT CASE
    WHEN NEW.seats < 1 THEN RAISE(ABORT, 'at least one seat')
    WHEN (SELECT status FROM sailings WHERE id = NEW.sailing_id) = 'cancelled' THEN RAISE(IGNORE)
  END;
END;

CREATE TRIGGER timetable_delete INSTEAD OF DELETE ON timetable
BEGIN UPDATE sailings SET status = 'cancelled' WHERE id = OLD.sailing; END;

--
-- Dumping data
--

INSERT INTO "ports" VALUES(1,'NH','Nordhavn',59.9133,10.7389,'1958-05-17','{"ramps":2,"tags":["main","fuel"]}');
INSERT INTO "ports" VALUES(2,'IB','Île Basse',59.7804,10.652,NULL,'{"ramps":1,"tags":[]}');
INSERT INTO "ports" VALUES(3,'AK','Åkerholm',NULL,NULL,'2001-06-01','{"ramps":null}');
INSERT INTO ports (code, name) VALUES ('SK', 'St. Kilda''s Quay'), ('港', '港口 🚢'), ('XX', 'line one
line two; -- not a comment /* nor this */');
INSERT INTO vessels VALUES (1,'Kittiwake',40,62.5,1958,X'CAFE',1),(2,'Tern',90,0,2004,x'',TRUE),(3,'Skua',12,-0.0,NULL,NULL,FALSE),(9223372036854775807,'Largest',1,1e2,+1999,NULL,0x0);
INSERT INTO sailings (id, vessel_id, from_port, to_port, departs, minutes, delay) VALUES
  (8,  1, 1, 2, '2025-03-03 06:40:00', 45, 0),
  (9,  2, 2, 3, '2025-03-03 09:30:00', 30, .5),
  (10, 2, 3, 1, '2025-03-03 12:20:00', 70, 15.),
  (11, 1, 1, 2, '2025-03-03 15:10:00', 45, NULL),
  (12, NULL, 2, 1, '2025-03-04 06:40:00', 45, 2.5E+1);
INSERT INTO audit DEFAULT VALUES;
INSERT OR IGNORE INTO ports (id, code, name) VALUES (1, 'NH', 'duplicate');
REPLACE INTO fares (class, season, cents) VALUES ('seat', 'low', 1100), ('seat', 'high', 1450), ('car', 'low', 2650);
INSERT INTO fares AS f (class, season, cents, note)
VALUES ('seat', 'high', 1500, 1.5), ('cabin', 'high', 4800, 'new')
ON CONFLICT (class, season) DO UPDATE SET cents = max(f.cents, excluded.cents), note = excluded.note WHERE excluded.cents > 0
RETURNING class, cents AS new_cents;
INSERT INTO fares VALUES ('car', 'low', 0, NULL) ON CONFLICT DO NOTHING;

WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i + 1 FROM n WHERE i < 12)
INSERT INTO "order" (id, "group", "user id", sailing_id, seats, total, email)
SELECT printf('00000000-0000-4000-8000-%012d', i),
       CASE i / 5 WHEN 0 THEN 'web' WHEN 1 THEN 'kiosk' ELSE NULL END,
       100 + i / 2,
       8 + (i - i / 4 * 4),
       1 + abs(3 - i / 3),
       round(11.0 * (1 + abs(3 - i / 3)), 2),
       'user' || i || '@example.com'
FROM n;

-- AlterTable
ALTER TABLE vessels ADD COLUMN call_sign TEXT DEFAULT NULL;
ALTER TABLE vessels ADD imo INTEGER NOT NULL DEFAULT 0 CHECK (imo >= 0);
ALTER TABLE vessels RENAME COLUMN built TO year_built;
ALTER TABLE vessels DROP COLUMN imo;
ALTER TABLE audit RENAME TO audit_log;

-- RedefineTables
SAVEPOINT rebuild;
CREATE TABLE "new_fares" ("class" TEXT NOT NULL, "season" TEXT NOT NULL, "cents" INTEGER NOT NULL, "currency" CHAR(3) NOT NULL DEFAULT 'EUR', PRIMARY KEY ("class", "season"));
INSERT INTO "new_fares" ("cents", "class", "season") SELECT "cents", "class", "season" FROM "fares";
DROP TABLE "fares";
ALTER TABLE "new_fares" RENAME TO "fares";
RELEASE SAVEPOINT rebuild;

SAVEPOINT trial;
DELETE FROM "order";
ROLLBACK TO trial;
RELEASE trial;

-- Backfill
UPDATE OR FAIL vessels SET call_sign = upper(substr(name, 1, 3)) || '-' || id, lane_metres = coalesce(nullif(lane_metres, 0), seats / 10.0) WHERE id < 100;
UPDATE sailings SET (status, delay) = ('arrived', 0) WHERE (from_port, to_port) IN (VALUES (1, 2), (2, 3)) AND departs < '2025-03-03 10:00';
UPDATE "order" AS o
   SET total = o.seats * f.cents / 100.0
  FROM fares AS f, sailings AS s
 WHERE s.id = o.sailing_id
   AND f.class = 'seat'
   AND f.season = iif(time(s.departs) < '09:30', 'high', 'low');
Update ports Set meta = json_set(meta, '$.checked', json('true')) Where json_extract(meta, '$.ramps') IsNull;
DELETE FROM timetable WHERE vessel IS NULL;
DELETE FROM ports WHERE NOT EXISTS (SELECT 1 FROM sailings WHERE ports.id IN (from_port, to_port)) AND code NOT IN ('SK') RETURNING *;

INSERT INTO schema_migrations (version) VALUES ('0042');
COMMIT TRANSACTION;
PRAGMA foreign_keys = ON;;
PRAGMA foreign_key_check;
ANALYZE sailings;
REINDEX ports_name;

-- Checks that the reviewer runs afterwards

SELECT t.route
     , count(*) AS orders
     , count(*) FILTER (WHERE o.seats > 2) AS "large"
     , total(o.total) revenue
     , group_concat(DISTINCT o."group") AS channels
  FROM timetable t
  LEFT JOIN "order" o ON (o.sailing_id = t.sailing)
 GROUP BY 1
HAVING revenue >= 0
 ORDER BY revenue DESC NULLS LAST, t.route COLLATE BINARY;

SELECT id, seats,
       sum(seats) OVER w AS running,
       avg(seats) OVER (w ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING) AS smooth,
       max(total) OVER (ORDER BY seats RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW EXCLUDE TIES),
       count(*) OVER (ORDER BY seats GROUPS 1 PRECEDING) AS near,
       lag(seats, 1, 0) OVER w, lead(seats) OVER w, ntile(3) OVER (), dense_rank() OVER (PARTITION BY "group" ORDER BY total DESC),
       first_value(email) OVER w
FROM "order"
WINDOW w AS (PARTITION BY sailing_id ORDER BY id)
ORDER BY sailing_id, id
LIMIT 2, 5;

WITH busy AS MATERIALIZED (SELECT sailing_id AS id, sum(seats) AS taken FROM "order" GROUP BY sailing_id),
     lean AS NOT MATERIALIZED (SELECT id, seats FROM vessels WHERE active)
SELECT s.id, ((l.seats - ifnull(b.taken, 0))) AS free
FROM (sailings s INNER JOIN lean l ON l.id = s.vessel_id)
LEFT JOIN busy b USING (id)
WHERE s.delay NOTNULL OR s.status IS NOT 'arrived';

SELECT p.code, j.key, j.value, p.meta -> '$.tags' AS tags, p.meta ->> 'ramps' AS ramps
FROM ports p, json_each(p.meta, '$.tags') AS j;

SELECT v.name, s.id FROM sailings s RIGHT JOIN vessels v ON v.id = s.vessel_id WHERE s.id IS NULL;
SELECT a.code, b.class FROM ports a FULL OUTER JOIN fares b ON a.id = b.cents ORDER BY 1, 2;
SELECT * FROM ports NATURAL LEFT JOIN temp.staging;
SELECT ALL id FROM sailings INDEXED BY sailings_departs_idx WHERE departs > date('2025-03-03', 'start of month', '+2 days');
SELECT from_port FROM sailings INTERSECT SELECT to_port FROM sailings EXCEPT SELECT 3 UNION SELECT NULL ORDER BY 1 LIMIT -1 OFFSET 1;
VALUES (1, 'one'), (2, 'two');

SELECT 1 + 2 * -3 AS a, 7 / 2.0 b, 1 << 4 c, 256 >> 2 d, 1 == 1 e, 1 != 2 f, NOT 0 g, - - 5 h,
       'a' < 'B' COLLATE NOCASE i, 5 NOT BETWEEN 1 AND 3 j, NULL IS NOT DISTINCT FROM NULL k,
       '50!%' LIKE '50!!!%' ESCAPE '!' l, (1, 2) < (1, 3) m, CAST('12abc' AS INTEGER) n,
       typeof(1e400) o, hex(zeroblob(2)) p, quote('it''s') q, replace('a-b', '-', char(8212)) r,
       EXISTS (SELECT 1) s, (SELECT max(x) FROM (SELECT 1 x UNION ALL SELECT 2)) t,
       julianday('2025-03-03') - julianday('2025-01-01') u, trim('  x ', ' ') v, '' w;

select/* tight */count(*)from"order"where"user id">=103 and(total>20 or-seats<-3);

SELECT o.id -- the order
FROM "order" o /* with */ JOIN sailings s
  -- its sailing
  ON s.id = o.sailing_id
WHERE o.total > (SELECT avg(total) FROM "order" x WHERE x."group" IS o."group")
  AND CASE WHEN s.weekday IN (0, 6) THEN 0 ELSE CASE s.status WHEN 'arrived' THEN 1 ELSE o.seats > 1 END END
  AND o.email NOT LIKE 'user1_@%';

-- Written by a query builder
SELECT "t1"."id" AS "t1_id", "t1"."departs" AS "t1_departs", "t2"."name" AS "t2_name", COUNT("t3"."id") AS "orders" FROM "sailings" "t1" LEFT OUTER JOIN "vessels" "t2" ON ("t1"."vessel_id" = "t2"."id") LEFT OUTER JOIN "order" "t3" ON ("t3"."sailing_id" = "t1"."id" AND ("t3"."group" = 'web' OR "t3"."group" IS NULL)) WHERE ("t1"."status" IN ('scheduled', 'arrived') AND NOT ("t1"."delay" > 20 AND "t1"."delay" IS NOT NULL)) GROUP BY "t1"."id", "t1"."departs", "t2"."name" HAVING COUNT("t3"."id") > 0 ORDER BY "t1"."departs" ASC, "t1"."id" DESC LIMIT 21;

-- Every hop that starts at the main port, without going in circles
WITH RECURSIVE
  hop (port, path, legs) AS (
    SELECT id, code, 0 FROM ports WHERE code = 'nh'
    UNION
    SELECT s.to_port, hop.path || '>' || p.code, hop.legs + 1
    FROM hop
    JOIN sailings AS s ON s.from_port = hop.port
    JOIN ports AS p ON p.id = s.to_port
    WHERE instr(hop.path, p.code) = 0
    ORDER BY 3
    LIMIT 10
  )
SELECT path, legs FROM hop WHERE legs > 0;

SELECT strftime('%Y-%W', departs) AS week,
       SUM(CASE WHEN from_port = 1 THEN 1 ELSE 0 END) AS from_nh,
       SUM(CASE WHEN from_port = 2 THEN 1 END)        AS from_ib,
       ROUND(100.0 * SUM(status = 'cancelled') / COUNT(*), 1) || ' pct' AS cancelled,
       json_group_array(json_object('id', id, 'late', delay > 10)) AS details
FROM   sailings
GROUP  BY week;

EXPLAIN QUERY PLAN SELECT * FROM "order" WHERE lower(email) = 'user3@example.com';

ATTACH DATABASE ':memory:' AS archive;
CREATE TABLE archive.old_orders AS SELECT o.*, a.at FROM main."order" o CROSS JOIN audit_log a LIMIT 3;
SELECT count(*) FROM archive.old_orders;
DETACH archive;

-- migrate:down
-- +goose Down
BEGIN IMMEDIATE;
DROP TRIGGER IF EXISTS order_touch;
DROP TRIGGER order_capacity;
DROP VIEW IF EXISTS timetable;
DROP INDEX IF EXISTS main.sailings_slot;
DROP TABLE "order"; DROP TABLE fares; DROP TABLE sailings;
DROP TABLE IF EXISTS vessels;
DROP TABLE ports;
DELETE FROM schema_migrations WHERE version = '0042';
END;

SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite!_%' ESCAPE '!' ORDER BY name
