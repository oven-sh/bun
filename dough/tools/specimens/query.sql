-- The stock of a seed library: tables, a few rows and the usual reports.

DROP TABLE IF EXISTS loans;
DROP TABLE IF EXISTS seeds;
DROP TABLE IF EXISTS members;

CREATE TABLE members (
  id         INTEGER PRIMARY KEY,
  email      VARCHAR(120) NOT NULL UNIQUE,
  joined     DATE NOT NULL,
  newsletter BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS seeds (
  id        INTEGER NOT NULL,
  name      VARCHAR(80) NOT NULL,
  family    VARCHAR(20) DEFAULT 'unknown',
  price     DECIMAL(6, 2) CHECK (price >= 0),
  stock     SMALLINT NOT NULL DEFAULT 0,
  parent_id INTEGER,
  notes     TEXT,
  PRIMARY KEY (id),
  CONSTRAINT seeds_parent FOREIGN KEY (parent_id) REFERENCES seeds (id) ON DELETE SET NULL
);

CREATE TABLE loans (
  seed_id   INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  lent      DATE NOT NULL,
  grams     DECIMAL(8, 2) NOT NULL,
  returned  DATE,
  created   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT loans_key PRIMARY KEY (seed_id, member_id, lent),
  FOREIGN KEY (seed_id) REFERENCES seeds (id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members (id)
);

CREATE INDEX seeds_family ON seeds (family, name);
CREATE UNIQUE INDEX seeds_name ON seeds (name);
ALTER TABLE members ADD COLUMN plot_size DECIMAL(5, 1);

INSERT INTO members (id, email, joined, newsletter) VALUES
  (7, 'member7@example.com', '2021-03-06', TRUE),
  (12, 'member12@example.com', '2022-04-09', FALSE),
  (31, 'member31@example.com', '2023-09-16', TRUE);

INSERT INTO seeds (id, name, family, price, stock, parent_id, notes) VALUES
  (1, 'Runner bean', 'legume', 2.80, 12, NULL, 'Needs poles; it''s a climber'),
  (2, 'Beetroot', 'amaranth', 1.95, 3, NULL, NULL),
  (3, 'Kale', 'brassica', 2.10, 25, NULL, 'Sweeter after frost'),
  (4, 'Tall kale', 'brassica', 2.10, 7, 3, 'Größe: 1 m'),
  (5, 'Giant kale', 'brassica', 2.45, 0, 4, '100% worth the wait');

INSERT INTO loans (seed_id, member_id, lent, grams, returned)
SELECT s.id, m.id, '2024-04-06', s.id * 2.5, NULL
FROM seeds s CROSS JOIN members m
WHERE s.stock > 0 AND (m.id + s.id) % 2 = 0;

UPDATE loans SET returned = '2024-10-12' WHERE member_id IN (7, 12) AND grams <= 5;
UPDATE seeds
SET stock = stock - 1, price = ROUND(price * 1.05, 2)
WHERE id IN (SELECT seed_id FROM loans WHERE returned IS NULL);

/* What is on the shelves,
   cheapest first. */
SELECT id, UPPER(name) AS label, COALESCE(notes, '-') AS notes
FROM seeds
WHERE price BETWEEN 1.5 AND 3 AND name LIKE '%kale%' AND NOT family = 'legume'
ORDER BY price ASC, name DESC
LIMIT 10 OFFSET 0;

select distinct family from seeds where notes is not null order by 1;

SELECT s.family,
       COUNT(*) AS varieties,
       COUNT(DISTINCT l.member_id) AS borrowers,
       SUM(l.grams) AS "Grams lent",
       CASE
         WHEN MIN(s.stock) = 0 THEN 'reorder'
         WHEN AVG(s.stock) < 10 THEN 'low'
         ELSE 'fine'
       END AS state
FROM seeds AS s
LEFT OUTER JOIN loans AS l ON l.seed_id = s.id
GROUP BY s.family
HAVING COUNT(*) >= 1 OR MAX(s.price) <> 0
ORDER BY varieties DESC, s.family;

SELECT m.email, t.open_loans
FROM members m
INNER JOIN (
  SELECT member_id, COUNT(*) AS open_loans FROM loans WHERE returned IS NULL GROUP BY member_id
) t ON t.member_id = m.id
WHERE EXISTS (SELECT 1 FROM loans l WHERE l.member_id = m.id AND l.grams > 2)
  AND m.id NOT IN (0, -1);

WITH RECURSIVE lineage (id, name, depth) AS (
  SELECT id, name, 0 FROM seeds WHERE parent_id IS NULL
  UNION ALL
  SELECT child.id, child.name, lineage.depth + 1
  FROM seeds child JOIN lineage ON child.parent_id = lineage.id
)
SELECT * FROM lineage ORDER BY depth, name;

WITH totals AS (SELECT member_id, SUM(grams) AS grams FROM loans GROUP BY member_id),
     most AS (SELECT MAX(grams) AS grams FROM totals)
SELECT totals.* FROM totals, most WHERE totals.grams = most.grams;

SELECT name, family,
       ROW_NUMBER() OVER (PARTITION BY family ORDER BY price DESC, id) AS position_in_family,
       SUM(stock) OVER (ORDER BY id) AS running,
       CAST(price / NULLIF(stock, 0) AS DECIMAL(8, 3)) AS ratio,
       (SELECT AVG(price) FROM seeds) - price AS below_average
FROM seeds;

SELECT email AS contact FROM members WHERE newsletter = TRUE
UNION
SELECT SUBSTR(LOWER(TRIM(name)), 1, 8) FROM seeds WHERE LENGTH(name) > 8
ORDER BY contact;

CREATE VIEW overdue AS
SELECT l.seed_id, l.member_id, l.lent FROM loans l WHERE l.returned IS NULL AND l.lent < '2024-12-31';

BEGIN;
DELETE FROM loans WHERE seed_id IN (SELECT id FROM seeds WHERE stock < 3);
DELETE FROM seeds WHERE stock = 0 AND parent_id IS NOT NULL;
COMMIT;

SELECT COUNT(*) FROM overdue;
DROP VIEW overdue;
