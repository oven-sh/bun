// A row of values() is an array that holds any value from its first one on: what it reads as must not hang on the kinds of its columns.
import { SQL } from "bun";
import { expect, test } from "bun:test";
import { describeWithContainer } from "harness";

describeWithContainer("postgres", { image: "postgres_plain", concurrent: true }, container => {
  async function session() {
    await container.ready;
    return new SQL({ url: `postgres://bun_sql_test@${container.host}:${container.port}/bun_sql_test`, max: 1 });
  }

  test.each([
    ["integers only", "select 1::int4, 2::int4, 3::int4", [1, 2, 3]],
    ["doubles only", "select 1.5::float8, 2.5::float8", [1.5, 2.5]],
    ["an integer, then a double", "select 1::int4, 2.5::float8", [1, 2.5]],
    ["mixed kinds", "select 1::int4, 'x'::text, 2.5::float8, null::int4, true", [1, "x", 2.5, null, true]],
    ["nulls only", "select null::int4, null::text", [null, null]],
  ])("values() of a row of %s", async (_, text, row) => {
    await using sql = await session();
    expect(await sql.unsafe(text).values()).toEqual([row]);
    expect(await sql.unsafe(text).raw()).toHaveLength(1);
  });

  test("values() of a row with no column", async () => {
    await using sql = await session();
    expect(await sql.unsafe("select").values()).toEqual([[]]);
  });

  test("values() of a row of 1,500 columns", async () => {
    await using sql = await session();
    const columns = Array.from({ length: 1500 }, (_, i) => (i % 3 === 0 ? `${i}::int4` : i % 3 === 1 ? `'${i}'` : "null"));
    const expected = Array.from({ length: 1500 }, (_, i) => (i % 3 === 0 ? i : i % 3 === 1 ? String(i) : null));
    expect(await sql.unsafe(`select ${columns.join(", ")}`).values()).toEqual([expected]);
  });

  test("a row of values() is a plain array that takes any value", async () => {
    await using sql = await session();
    const [row] = await sql.unsafe("select 1::int4, 2::int4").values();
    expect(Array.isArray(row)).toBe(true);
    expect(Object.keys(row)).toEqual(["0", "1"]);
    row[0] = "text";
    row.push({ more: true });
    expect(row).toEqual(["text", 2, { more: true }]);
  });
});
