"use on demand";
import { u64 } from "dough";

export class MySQLQueryResult implements Value {
  constructor(
    readonly resultCount: u64,
    readonly hasColumns: boolean,
    readonly lastInsertId: u64,
    readonly affectedRows: u64,
    readonly isLastResult: boolean,
  ) {}
}
