import pg from "pg";

export function connect(onError) {
  const pool = new pg.Pool({ connectionString: "postgres://pk:pk@127.0.0.1:25432/postgres", max: 2 }).on("error", onError);
  return {
    echo: async (text, n) => (await pool.query("select $1::text as text, $2::int as n", [text, n])).rows,
    close: () => pool.end(),
  };
}
