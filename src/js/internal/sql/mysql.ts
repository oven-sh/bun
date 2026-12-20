import type { NativeCreateConnection, NativeCreateQuery } from "./pool";
import type { Query } from "./query";
import type { SQLStatementDescription, TransactionCommands } from "./shared";

type SQLResultArray<T> = import("./shared").SQLResultArray<T>;
type Cursor = import("./query").Cursor;

const { SQLResultArray } = require("internal/sql/shared");
// The cast: the checker reports a class that extends a member of the generic `require` as its own base (TS2506).
const { BaseSQLAdapter, addResult, onRejectQuery, onRejectCursor } =
  require("internal/sql/pool") as typeof import("./pool").default;
const {
  symbols: { _results, _handle, _stream },
} = require("internal/sql/query");
const { MySQLError } = require("internal/sql/errors");

const {
  createConnection: createMySQLConnection,
  createQuery: createMySQLQuery,
  init: initMySQL,
} = $bindgen("mysql.bind.ts", "binding") as MySQLDotZig;

initMySQL(
  function onResolveMySQLQuery(query, result, count, is_last, last_insert_rowid, affected_rows, statement) {
    $assert(result instanceof SQLResultArray, "Invalid result array");

    result.count = count || affected_rows || 0;
    result.lastInsertRowid = last_insert_rowid;
    result.affectedRows = affected_rows || 0;
    SQLResultArray.describe(result, query[_handle], statement);
    addResult(query, result);

    // until the server clears SERVER_MORE_RESULTS_EXISTS
    if (!is_last) {
      // The native side swaps the pending value out for js_undefined before
      // invoking this callback; re-prime so the follow-up result set lands in
      // a fresh array.
      query[_handle].setPendingValue(new SQLResultArray());
      return;
    }

    query.resolve(query[_results]);
  },
  onRejectQuery,
  onMySQLCursor,
  onRejectCursor,
);

/// For a query with a cursor. `result`: the batch that its consumer asked for, with only `query` before it. With
/// the arguments of onResolveMySQLQuery(): the rows that a result ends with. null: the consumer left, and the
/// reply is read to its end.
function onMySQLCursor(
  query: Query<any, any>,
  result: SQLResultArray<unknown> | null,
  _count?: number,
  is_last?: boolean,
  last_insert_rowid?: number | string | bigint,
  affected_rows?: number,
  statement?: SQLStatementDescription | number | null,
) {
  const cursor = query[_stream] as unknown as Cursor;
  if (result === null) {
    return cursor.end(null);
  }
  if (is_last !== true) {
    // As in onResolveMySQLQuery(): for the rows that follow.
    query[_handle].setPendingValue(new SQLResultArray());
  }
  if (result.length > 0) {
    cursor.batch(result);
  }
  if (is_last === true) {
    const summary = new SQLResultArray();
    if (affected_rows) {
      summary.count = affected_rows;
    }
    summary.lastInsertRowid = last_insert_rowid!;
    summary.affectedRows = affected_rows || 0;
    SQLResultArray.describe(summary, query[_handle], statement!);
    cursor.end(summary);
  }
}

interface MySQLDotZig {
  init: (
    onResolveQuery: (
      query: Query<any, any>,
      result: SQLResultArray<unknown>,
      count: number,
      is_last: boolean,
      last_insert_rowid: number | string | bigint,
      affected_rows: number,
      statement: SQLStatementDescription | number | null,
    ) => void,
    onRejectQuery: (query: Query<any, any>, err: Error) => void,
    onCursor: typeof onMySQLCursor,
    onRejectCursor: (query: Query<any, any>, err: Error) => void,
  ) => void;
  createConnection: NativeCreateConnection<$Bindgen.MySQLConnection>;
  createQuery: NativeCreateQuery<$Bindgen.MySQLQuery>;
}

class MySQLAdapter extends BaseSQLAdapter<$Bindgen.MySQLConnection, $Bindgen.MySQLQuery> {
  readonly createNativeConnection = createMySQLConnection;
  protected readonly createNativeQuery = createMySQLQuery;
  readonly ErrorClass = MySQLError;
  readonly codePrefix = "ERR_MYSQL_";
  readonly quote = "`";
  readonly begin = "START TRANSACTION";
  protected readonly commitPrepared = "XA COMMIT";
  protected readonly rollbackPrepared = "XA ROLLBACK";

  array(): never {
    throw new Error("MySQL doesn't support arrays");
  }

  getDistributedTransactionCommands(name: string): TransactionCommands | null {
    this.checkDistributedName(name);
    return {
      BEGIN: `XA START '${name}'`,
      BEFORE_COMMIT_OR_ROLLBACK: `XA END '${name}'`,
      COMMIT: `XA PREPARE '${name}'`,
      ROLLBACK: `XA ROLLBACK '${name}'`,
    };
  }
}

export default {
  MySQLAdapter,
};
