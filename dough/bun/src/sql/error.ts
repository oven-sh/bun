"use on demand";

export const enum ErrorKind {
  UnknownFieldType,
  Postgres,
}
export type SqlErrorError = { readonly kind: ErrorKind.UnknownFieldType } | { readonly kind: ErrorKind.Postgres };

export class ThrownSqlErrorError {
  constructor(readonly error: SqlErrorError) {}
}
