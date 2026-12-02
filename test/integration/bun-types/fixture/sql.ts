import { sql } from "bun";
import { expectAssignable, expectType } from "./utilities";

{
  const postgres = new Bun.SQL();
  const id = 1;
  await postgres`select * from users where id = ${id}`;
}

{
  const postgres = new Bun.SQL("postgres://localhost:5432/mydb");
  const id = 1;
  await postgres`select * from users where id = ${id}`;
}

{
  const postgres = new Bun.SQL({ url: "postgres://localhost:5432/mydb" });
  const id = 1;
  await postgres`select * from users where id = ${id}`;
}

{
  const postgres = new Bun.SQL();
  postgres("ok");
}

const sql1 = new Bun.SQL();
const sql2 = new Bun.SQL("postgres://localhost:5432/mydb");
const sql3 = new Bun.SQL(new URL("postgres://localhost:5432/mydb"));
const sql4 = new Bun.SQL({ url: "postgres://localhost:5432/mydb", idleTimeout: 1000 });

const query1 = sql1<string>`SELECT * FROM users WHERE id = ${1}`;
const query2 = sql2({ foo: "bar" });

query1.cancel().simple().execute().raw().values();

expectType(query1).extends<Promise<any>>();
expectType(query1).extends<Promise<string>>();

sql1.connect();
sql1.close();
sql1.end();
sql1.flush();

const reservedPromise: Promise<Bun.ReservedSQL> = sql1.reserve();

sql1.begin(async txn => {
  txn`SELECT 1`;
  await txn.savepoint("sp", async sp => {
    sp`SELECT 2`;
  });
});

expectType(
  sql1.transaction(async txn => {
    txn`SELECT 3`;
  }),
).is<Promise<void>>();

expectType(
  sql1.begin("read write", async txn => {
    txn`SELECT 4`;
  }),
).is<Promise<void>>();

expectType(
  sql1.transaction("read write", async txn => {
    txn`SELECT 5`;
  }),
).is<Promise<void>>();

expectType(
  sql1.beginDistributed("foo", async txn => {
    txn`SELECT 6`;
  }),
).is<Promise<void>>();

expectType(
  sql1.distributed("bar", async txn => {
    txn`SELECT 7`;
  }),
).is<Promise<void>>();

expectType(
  sql1.beginDistributed("foo", async txn => {
    txn`SELECT 8`;
  }),
).is<Promise<void>>();

{
  const tx = await sql1.transaction(async txn => {
    return [await txn<[9]>`SELECT 9`, await txn<[10]>`SELECT 10`];
  });

  expectType(tx).is<readonly [[9] & Bun.SQL.ResultMetadata, [10] & Bun.SQL.ResultMetadata]>();
}

{
  const tx = await sql1.begin(async txn => {
    return [await txn<[9]>`SELECT 9`, await txn<[10]>`SELECT 10`];
  });

  expectType(tx).is<readonly [[9] & Bun.SQL.ResultMetadata, [10] & Bun.SQL.ResultMetadata]>();
}

{
  const tx = await sql1.distributed("name", async txn => {
    return [await txn<[9]>`SELECT 9`, await txn<[10]>`SELECT 10`];
  });

  expectType(tx).is<readonly [[9] & Bun.SQL.ResultMetadata, [10] & Bun.SQL.ResultMetadata]>();
}

expectType(sql1.unsafe("SELECT * FROM users")).is<Bun.SQL.Query<any[]>>();
expectType(sql1.unsafe<{ id: string }[]>("SELECT * FROM users")).is<Bun.SQL.Query<{ id: string }[]>>();
expectType(sql1.file("query.sql", [1, 2, 3])).is<Bun.SQL.Query<any[]>>();

sql1.reserve().then(reserved => {
  expectType(reserved.release()).is<Promise<void>>();

  expectType(reserved<[8]>`SELECT 8`).is<Bun.SQL.Query<[8]>>();
});

sql1.begin(async txn => {
  txn.savepoint("sp", async sp => {
    sp`SELECT 9`;
  });
});

sql1.begin(async txn => {
  txn.savepoint(async sp => {
    sp`SELECT 10`;
  });
});

sql1.begin(async txn => {
  await txn.savepoint(async sp => {
    expectType(sp).is<Bun.SavepointSQL>();
    expectType(sp.savepoint("nested", async () => 11 as const)).is<Promise<11>>();
  });
});

{
  const rows = await sql1<{ id: number }[]>`SELECT id FROM users`;
  expectType(rows[0]!.id).is<number>();
  expectType(rows.count).is<number>();
  expectType(rows.affectedRows).is<number>();
  expectType(rows.lastInsertRowid).is<number | bigint | string | null>();
  expectType(rows.command).is<string | null>();
  expectType(rows.columns).is<Bun.SQL.ResultColumn[] | null>();
  expectType(rows.statement).is<Bun.SQL.ResultStatement | null>();
  expectType(rows.columns![0]!.table).is<number | string>();
  expectType(rows.statement!.types).is<number[]>();
  const plain: { id: number }[] = rows;
}

expectType(sql1`COPY users TO STDOUT`.readable()).is<ReadableStream<Uint8Array<ArrayBuffer>>>();
expectType(sql1`COPY users TO STDOUT`.readable().pipeTo(sql2`COPY users FROM STDIN`.writable())).is<Promise<void>>();
sql1`COPY users FROM STDIN`.writable().getWriter().write("1\tAlice\n");

expectType(sql1.json({ a: 1 })).is<Bun.SQLJSONParameter | string | undefined>();
expectType(sql1.array([1, 2, 3])).is<Bun.SQLArrayParameter>();
expectType(sql1.array(["a"], "TEXT").arrayType).is<Bun.ArrayType | undefined>();
expectType(sql1.array(new Int32Array(2), "UUID")).is<Bun.SQLArrayParameter>();
expectType(sql1.file("query.sql").values()).is<Bun.SQL.Query<any[]>>();
expectType(sql1 instanceof Bun.SQL).is<boolean>();

new Bun.SQL({ filename: "./dev.db" });
new Bun.SQL({ adapter: "sqlite", url: "file:dev.db", bigint: true });
new Bun.SQL({ adapter: "mariadb", socket: "/run/mysqld/mysqld.sock", foundRows: false });
new Bun.SQL("postgres://localhost", { onconnect: err => expectType(err).is<Error | null>() });

new Bun.SQL({ channelBinding: "require", transform: Bun.SQL.camel });
new Bun.SQL({ filename: ":memory:", transform: Bun.SQL.toCamel });
new Bun.SQL({ transform: { undefined: null, column: { from: name => name.toLowerCase(), to: Bun.SQL.fromKebab } } });
new Bun.SQL({ transform: { column: name => name.toUpperCase() } });
expectType(Bun.SQL.toPascal("user_id")).is<string>();
new Bun.SQL({
  tls: {
    serverName: "db.example.com",
    checkServerIdentity(hostname, cert) {
      expectType(hostname).is<string>();
      return cert.fingerprint256 === "AA" ? undefined : new Error("certificate pin mismatch");
    },
  },
});

// @ts-expect-error - a plain function is not a transform: the runtime throws
new Bun.SQL({ transform: (name: string) => name });

// @ts-expect-error
new Bun.SQL({ channelBinding: "always" });

// @ts-expect-error - the callbacks get the error only, not the connection
new Bun.SQL({ onclose: (client: unknown, err: Error | null) => {} });

// @ts-expect-error
sql1.commitDistributed();

// @ts-expect-error
sql1.rollbackDistributed();

// @ts-expect-error
sql1.file(123);

// @ts-expect-error
sql1.unsafe(123);

// @ts-expect-error
sql1.begin("read write", 123);

// @ts-expect-error
sql1.transaction("read write", 123);

const sqlQueryAny: Bun.SQL.Query<any> = {} as any;
const sqlQueryNumber: Bun.SQL.Query<number> = {} as any;
const sqlQueryString: Bun.SQL.Query<string> = {} as any;

expectAssignable<Promise<any>>(sqlQueryAny);
expectAssignable<Promise<number>>(sqlQueryNumber);
expectAssignable<Promise<string>>(sqlQueryString);

expectType(sqlQueryNumber).is<Bun.SQL.Query<number>>();
expectType(sqlQueryString).is<Bun.SQL.Query<string>>();
expectType(sqlQueryNumber).is<Bun.SQL.Query<number>>();

const queryA = sql`SELECT 1`;
expectType(queryA).is<Bun.SQL.Query<any[]>>();
expectType(await queryA).is<any[] & Bun.SQL.ResultMetadata>();

// #49898: a query without a type argument resolves to rows of `any` with typed metadata
{
  const rows = await sql`SELECT * FROM users`;
  const [first] = rows;
  expectType(first).is<any>();
  expectType(rows[0]).is<any>();
  expectType(rows.map(row => row.id)).is<any[]>();
  expectType(rows.length).is<number>();
  for (const row of rows) expectType(row).is<any>();
  expectType(rows.count).is<number>();
  expectType(rows.command).is<string | null>();
  expectType(rows.statement?.string).is<string | undefined>();
  // @ts-expect-error
  rows.cuont;
  // @ts-expect-error - `statement` is null on SQLite
  rows.statement.string;

  expectType(await sql.unsafe("SELECT 1")).is<any[] & Bun.SQL.ResultMetadata>();
  expectType(await sql.file("query.sql")).is<any[] & Bun.SQL.ResultMetadata>();
  expectType(await sql`SELECT 1`.values()).is<any[] & Bun.SQL.ResultMetadata>();
  sql`SELECT 1`.then(result => expectType(result.count).is<number>());

  // A query with several statements resolves to a plain array of results. The metadata is on each inner array.
  const results = await sql`SELECT 1; SELECT 2`.simple();
  expectType(results[0]).is<any>();

  // `any` as the type argument gives the untyped result
  expectType(await sql<any>`SELECT 1`).is<any>();

  const deprecatedQuery: Bun.SQLQuery = sql`SELECT 1`;
  expectType(await deprecatedQuery).is<any[] & Bun.SQL.ResultMetadata>();

  // A transaction that returns a result resolves to the result, not to an array of awaited rows
  expectType(await sql.begin(tx => tx`SELECT 1`)).is<any[] & Bun.SQL.ResultMetadata>();
  expectType(await sql.begin(async tx => await tx`SELECT 1`)).is<any[] & Bun.SQL.ResultMetadata>();
  expectType(await sql.begin("read write", async tx => await tx`SELECT 1`)).is<any[] & Bun.SQL.ResultMetadata>();
  expectType(await sql.transaction(async tx => await tx`SELECT 1`)).is<any[] & Bun.SQL.ResultMetadata>();
  expectType(await sql.beginDistributed("name", async tx => await tx`SELECT 1`)).is<any[] & Bun.SQL.ResultMetadata>();
  expectType(await sql.distributed("name", async tx => await tx`SELECT 1`)).is<any[] & Bun.SQL.ResultMetadata>();
  await sql.begin(async tx => {
    expectType(await tx.savepoint(async sp => await sp`SELECT 1`)).is<any[] & Bun.SQL.ResultMetadata>();
    expectType(await tx.savepoint("name", async sp => await sp`SELECT 1`)).is<any[] & Bun.SQL.ResultMetadata>();
  });
  expectType(await sql.begin(async tx => await tx<{ id: number }[]>`SELECT 1`)).is<
    { id: number }[] & Bun.SQL.ResultMetadata
  >();

  // A transaction that returns queries resolves to their results
  const [inserted, updated] = await sql.begin(async tx => [tx`INSERT`, tx<{ id: number }[]>`UPDATE`]);
  expectType(inserted).is<any[] & Bun.SQL.ResultMetadata>();
  expectType(updated).is<{ id: number }[] & Bun.SQL.ResultMetadata>();
  expectType(await sql.transaction("read write", tx => [tx`SELECT 1`])).is<readonly [any[] & Bun.SQL.ResultMetadata]>();
}

const queryB = sql({ foo: "bar" });
expectType(queryB).is<Bun.SQL.Helper<{ foo: string }>>();

expectType(sql).is<Bun.SQL>();

const opts2 = { url: "postgres://localhost" } satisfies Bun.SQL.Options;
expectType(opts2).extends<Bun.SQL.Options>();

const txCb = (async sql => [sql<[1]>`SELECT 1`]) satisfies Bun.SQL.TransactionContextCallback<unknown>;
const spCb = (async sql => [sql<[2]>`SELECT 2`]) satisfies Bun.SQL.SavepointContextCallback<unknown>;

expectType(await sql.begin(txCb)).is<([1] & Bun.SQL.ResultMetadata)[]>();
expectType(await sql.begin(spCb)).is<([2] & Bun.SQL.ResultMetadata)[]>();

expectType(queryA.cancel()).is<Bun.SQL.Query<any[]>>();
expectType(queryA.simple()).is<Bun.SQL.Query<any[]>>();
expectType(queryA.execute()).is<Bun.SQL.Query<any[]>>();
expectType(queryA.raw()).is<Bun.SQL.Query<any[]>>();
expectType(queryA.values()).is<Bun.SQL.Query<any[]>>();

declare const queryNum: Bun.SQL.Query<number>;
expectType(queryNum.cancel()).is<Bun.SQL.Query<number>>();
expectType(queryNum.simple()).is<Bun.SQL.Query<number>>();
expectType(queryNum.execute()).is<Bun.SQL.Query<number>>();
expectType(queryNum.raw()).is<Bun.SQL.Query<number>>();
expectType(queryNum.values()).is<Bun.SQL.Query<number>>();

expectType(await queryNum.cancel()).is<number & Bun.SQL.ResultMetadata>();
expectType(await queryNum.simple()).is<number & Bun.SQL.ResultMetadata>();
expectType(await queryNum.execute()).is<number & Bun.SQL.ResultMetadata>();
expectType(await queryNum.raw()).is<number & Bun.SQL.ResultMetadata>();
expectType(await queryNum.values()).is<number & Bun.SQL.ResultMetadata>();

expectType<Bun.SQL.Options>({
  password: () => "hey",
  pass: async () => "hey",
});

expectType<Bun.SQL.Options>({
  password: "hey",
});

expectType(sql({ name: "Alice", email: "alice@example.com" })).is<
  Bun.SQL.Helper<{
    name: string;
    email: string;
  }>
>();

expectType(
  sql([
    { name: "Alice", email: "alice@example.com" },
    { name: "Bob", email: "bob@example.com" },
  ]),
).is<
  Bun.SQL.Helper<{
    name: string;
    email: string;
  }>
>();

const userWithAge = { name: "Alice", email: "alice@example.com", age: 25 };

expectType(sql(userWithAge, "name", "email")).is<
  Bun.SQL.Helper<{
    name: string;
    email: string;
  }>
>();

const users = [
  { id: 1, name: "Alice" },
  { id: 2, name: "Bob" },
];
expectType(sql(users, "id")).is<Bun.SQL.Helper<{ id: number }>>();

expectType(sql([1, 2, 3])).is<Bun.SQL.Helper<number[]>>();
expectType(sql([1, 2, 3] as const)).is<Bun.SQL.Helper<readonly [1, 2, 3]>>();

expectType(sql("users")).is<Bun.SQL.Query<any>>();
expectType(sql<1>("users")).is<Bun.SQL.Query<1>>();

declare const user: { name: "Alice"; email: "alice@example.com" };

// @ts-expect-error - missing key in object
sql(user, "notAKey");

// @ts-expect-error - wrong type for key argument
sql(user, 123);

// @ts-expect-error - array of objects, missing key
sql(users, "notAKey");

// @ts-expect-error - array of numbers, extra key argument
sql([1, 2, 3], "notAKey");

// Degenerate helper inputs that throw at runtime are rejected at the type
// level too. See https://github.com/oven-sh/bun/issues/32155.

// @ts-expect-error - bare null is not a valid helper value
sql(null);

// @ts-expect-error - bare undefined is not a valid helper value
sql(undefined);

// @ts-expect-error - null item in a keyed WHERE IN helper
sql([null], "id");

// @ts-expect-error - null single object in an UPDATE helper with a column
sql(null, "name");

// @ts-expect-error - undefined item in an UPDATE/keyed helper
sql([undefined], "name");

// Still allowed: a null/primitive array binds NULL for WHERE IN.
sql([null]);
sql([1, null, 2]);

// check the deprecated stuff still exists
expectType<Bun.SQLQuery<"hey">>();
expectType<Bun.SQLTransactionContextCallback<"hey">>();
expectType<Bun.SQLSavepointContextCallback<"hey">>();

// check some types exist
expectType<Bun.SQL.AwaitPromisesArray<[]>>;
expectType<Bun.SQL.SQLiteOptions>;
expectType<Bun.SQL.PostgresOrMySQLOptions>;
expectType<Bun.SQL.ContextCallbackResult<unknown>>;

declare const aSqlInstance: Bun.SQL;
expectType(aSqlInstance.options.host).is<string | undefined>(); // property exists in postgres/mysql/mariadb options
expectType(aSqlInstance.options.safeIntegers).is<boolean | undefined>(); // property exits in sqlite options
