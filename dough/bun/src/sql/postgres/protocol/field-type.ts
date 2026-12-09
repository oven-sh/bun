"use on demand";

export type FieldType = u8;

/** Severity: the field contents are ERROR, FATAL, or PANIC (in an error message), or WARNING, NOTICE, DEBUG, INFO, or LOG (in a notice message), or a localized translation of one of these. Always present. */
export const FIELD_TYPE_SEVERITY: FieldType = 83;

/** Severity: the same as the S field, never localized. It follows the S field. Since PostgreSQL 9.6. */
export const FIELD_TYPE_SEVERITY_NOT_LOCALIZED: FieldType = 86;

/** Code: the SQLSTATE code for the error (see Appendix A). Not localizable. Always present. */
export const FIELD_TYPE_CODE: FieldType = 67;

/** Message: the primary human-readable error message. This should be accurate but terse (typically one line). Always present. */
export const FIELD_TYPE_MESSAGE: FieldType = 77;

/** Detail: an optional secondary error message carrying more detail about the problem. Might run to multiple lines. */
export const FIELD_TYPE_DETAIL: FieldType = 68;

/** Hint: an optional suggestion what to do about the problem. This is intended to differ from Detail in that it offers advice (potentially inappropriate) rather than hard facts. Might run to multiple lines. */
export const FIELD_TYPE_HINT: FieldType = 72;

/** Position: the field value is a decimal ASCII integer, indicating an error cursor position as an index into the original query string. The first character has index 1, and positions are measured in characters not bytes. */
export const FIELD_TYPE_POSITION: FieldType = 80;

/** Internal position: this is defined the same as the P field, but it is used when the cursor position refers to an internally generated command rather than the one submitted by the client. The q field will always appear when this field appears. */
export const FIELD_TYPE_INTERNAL_POSITION: FieldType = 112;

/** Internal query: the text of a failed internally-generated command. This could be, for example, an SQL query issued by a PL/pgSQL function. */
export const FIELD_TYPE_INTERNAL: FieldType = 113;

/** Where: an indication of the context in which the error occurred. Presently this includes a call stack traceback of active procedural language functions and internally-generated queries. The trace is one entry per line, most recent first. */
export const FIELD_TYPE_WHERE: FieldType = 87;

/** Schema name: if the error was associated with a specific database object, the name of the schema containing that object, if any. */
export const FIELD_TYPE_SCHEMA: FieldType = 115;

/** Table name: if the error was associated with a specific table, the name of the table. (Refer to the schema name field for the name of the table's schema.) */
export const FIELD_TYPE_TABLE: FieldType = 116;

/** Column name: if the error was associated with a specific table column, the name of the column. (Refer to the schema and table name fields to identify the table.) */
export const FIELD_TYPE_COLUMN: FieldType = 99;

/** Data type name: if the error was associated with a specific data type, the name of the data type. (Refer to the schema name field for the name of the data type's schema.) */
export const FIELD_TYPE_DATATYPE: FieldType = 100;

/** Constraint name: if the error was associated with a specific constraint, the name of the constraint. Refer to fields listed above for the associated table or domain. (For this purpose, indexes are treated as constraints, even if they weren't created with constraint syntax.) */
export const FIELD_TYPE_CONSTRAINT: FieldType = 110;

/** File: the file name of the source-code location where the error was reported. */
export const FIELD_TYPE_FILE: FieldType = 70;

/** Line: the line number of the source-code location where the error was reported. */
export const FIELD_TYPE_LINE: FieldType = 76;

/** Routine: the name of the source-code routine reporting the error. */
export const FIELD_TYPE_ROUTINE: FieldType = 82;

export function fieldTypeFrom(n: u8): FieldType {
  return n;
}
