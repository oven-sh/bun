// From Bun's src/js/internal/sql/shared by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_VALUE, $getByIdDirect, $isArray, $isObject, $newArrayWithSize, $putByValDirect } = require("internal/node-natives");
var PublicArray = Array, {
  Query,
  SQLQueryFlags,
  symbols: { _strings, _values, _flags }
} = require("internal/bun/sql/query");

class SQLArrayParameter {
  serializedValues;
  arrayType;
  constructor(serializedValues, arrayType) {
    this.serializedValues = serializedValues, this.arrayType = arrayType;
  }
  toString() {
    return this.serializedValues;
  }
  toJSON() {
    return this.serializedValues;
  }
}

class SQLResultArray extends PublicArray {
  count = null;
  command = null;
  lastInsertRowid = null;
  affectedRows = null;
  #statement = null;
  #undescribed = -1;
  static [Symbol.toStringTag] = "SQLResults";
  constructor(values) {
    super();
    if (values !== void 0)
      for (let i = 0, length = values.length;i < length; i++)
        $putByValDirect(this, i, values[i]);
  }
  get statement() {
    let number = this.#undescribed;
    if (number !== -1)
      this.#statement = this.#statement.describeResult(number), this.#undescribed = -1;
    return this.#statement;
  }
  set statement(value) {
    this.#statement = value, this.#undescribed = -1;
  }
  get columns() {
    return this.statement?.columns ?? null;
  }
  static describe(result, handle, statement) {
    if (typeof statement === "number")
      result.#statement = handle, result.#undescribed = statement;
    else
      result.#statement = statement;
  }
  static isResult(array) {
    return #undescribed in array;
  }
  static get [Symbol.species]() {
    return Array;
  }
}

class SQLHelper {
  value;
  columns;
  constructor(value, keys) {
    if (keys.length === 0 && $isObject(value[0]))
      keys = Object.keys(value[0]);
    else
      for (let i = 0;i < keys.length; i++) {
        let key = keys[i];
        if (typeof key !== "string" && typeof key !== "number")
          throw Error(`Keys must be strings or numbers: ${String(key)}`);
      }
    this.value = value, this.columns = keys;
  }
}
var transactionStart = /^\s*(?:(?:--[^\n]*\n|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/)\s*)*(?:begin|start\s+transaction)\b/i;
function isUnsafeTransactionStart(sql) {
  return transactionStart.test(sql);
}
var leadingKeyword = /^[\s(;]*(?:(?:--[^\n]*\n|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/)[\s(;]*)*([a-z]+)/i;
function firstKeyword(sql) {
  let match = leadingKeyword.exec(sql);
  return match === null ? "" : match[1].toUpperCase();
}
function isWordChar(c) {
  return c >= 97 && c <= 122 || c >= 65 && c <= 90 || c >= 48 && c <= 57 || c === 95 || c === 36 || c >= 128;
}
function lineCommentStart(text, start, end) {
  for (let i = start;i < end; i++) {
    let c = text.charCodeAt(i);
    if (c === 39 || c === 34 || c === 96) {
      if (i = text.indexOf(text[i], i + 1), i === -1 || i >= end)
        break;
    } else if (c === 45 && text.charCodeAt(i + 1) === 45)
      return i;
  }
  return end;
}
function lastWordStart(text, end) {
  let i = end - 1;
  for (;i >= 0; i--) {
    let c = text.charCodeAt(i);
    if (c === 39 || c === 34 || c === 96)
      i = text.lastIndexOf(text[i], i - 1);
    else if (c === 47 && text.charCodeAt(i - 1) === 42)
      i = text.lastIndexOf("/*", i - 2);
    else if (c === 10) {
      let lineStart = text.lastIndexOf(`
`, i - 1) + 1, dashes = text.indexOf("--", lineStart);
      if (dashes !== -1 && dashes < i)
        i = lineCommentStart(text, lineStart, i);
    } else if (isWordChar(c))
      break;
  }
  if (i < 0)
    return -1;
  while (i > 0 && isWordChar(text.charCodeAt(i - 1)))
    i--;
  return i;
}
var longestKeyword = 9;
function wordAt(text, start) {
  let end = start + 1;
  while (end - start <= longestKeyword && isWordChar(text.charCodeAt(end)))
    end++;
  return end - start > longestKeyword ? "" : text.slice(start, end).toLowerCase();
}
function helperCommand(text) {
  for (let at = lastWordStart(text, text.length);at !== -1; at = lastWordStart(text, at))
    switch (wordAt(text, at)) {
      case "insert":
        return 0 /* insert */;
      case "set":
        return 2 /* updateSet */;
      case "where":
        return 3 /* where */;
      case "in":
        return 4 /* in */;
      case "update": {
        let word = lastWordStart(text, at);
        if (word === -1 || wordAt(text, word) !== "key")
          return 1 /* update */;
        return word = lastWordStart(text, word), word !== -1 && wordAt(text, word) === "duplicate" ? 2 /* updateSet */ : 1 /* update */;
      }
    }
  return -1 /* none */;
}
function upperCaseAfterUnderscores(name, first) {
  for (let i = 1;i < name.length; i++) {
    let char = name[i];
    first += char === "_" && i + 1 < name.length ? name[++i].toUpperCase() : char;
  }
  return first;
}
function toCamel(name) {
  return upperCaseAfterUnderscores(name, name.slice(0, 1));
}
function toPascal(name) {
  return upperCaseAfterUnderscores(name, name.slice(0, 1).toUpperCase());
}
function toKebab(name) {
  return name.replaceAll("_", "-");
}
function fromCamel(name) {
  return name.replace(/[A-Z]/g, "_$&").toLowerCase();
}
function fromPascal(name) {
  return (name.slice(0, 1) + name.slice(1).replace(/[A-Z]/g, "_$&")).toLowerCase();
}
function fromKebab(name) {
  return name.replaceAll("-", "_");
}
toCamel.column = { from: toCamel };
toPascal.column = { from: toPascal };
toKebab.column = { from: toKebab };
fromCamel.column = { to: fromCamel };
fromPascal.column = { to: fromPascal };
fromKebab.column = { to: fromKebab };

class SQLDialect {
  quote = '"';
  begin = "BEGIN";
  emptyList = "(NULL)";
  namedParameters = !1;
  connectionClosedError() {
    return this.error("CONNECTION_CLOSED", "Connection closed");
  }
  notTaggedCallError() {
    return this.error("NOT_TAGGED_CALL", "Query not called as a tagged template literal");
  }
  queryCancelledError() {
    return this.error("QUERY_CANCELLED", "Query cancelled");
  }
  invalidTransactionStateError(message) {
    return this.error("INVALID_TRANSACTION_STATE", message);
  }
  placeholder(_index) {
    return "?";
  }
  normalizeQuery(strings, values) {
    return normalizeQuery(this, strings, values);
  }
  getTransactionCommands(options) {
    if (options && !/^[A-Za-z ,]*$/.test(options))
      throw Error("Transaction options can only contain letters, spaces, and commas.");
    return { BEGIN: options ? `${this.begin} ${options}` : this.begin, COMMIT: "COMMIT", ROLLBACK: "ROLLBACK" };
  }
}

class QueryBuilder {
  text = "";
  values = [];
  adapter;
  constructor(adapter) {
    this.adapter = adapter;
  }
  template(strings, values) {
    for (let i = 0;i < strings.length; i++) {
      let string = strings[i];
      if (typeof string !== "string")
        throw SyntaxError("Invalid query: SQL Fragment cannot be executed or was misused");
      if (this.text += string, i < values.length)
        this.value(values[i], " ");
    }
  }
  value(value, after) {
    if (value === void 0)
      value = this.undefinedValue() ?? null;
    if ($isObject(value)) {
      if (value instanceof Query)
        return this.fragment(value);
      if (value instanceof SQLHelper) {
        this.helper(value), this.text += after;
        return;
      }
      if (value instanceof SQLArrayParameter) {
        let { arrayType } = value;
        if (arrayType !== void 0)
          after = "::" + arrayType + "[]" + after;
        value = value.serializedValues;
      } else if ($isArray(value) && value[0] instanceof Query) {
        for (let i = 0;i < value.length; i++)
          this.text += " ", this.value(value[i], "");
        this.text += after;
        return;
      }
    }
    this.text += this.adapter.placeholder(this.values.push(value)) + after;
  }
  undefinedValue() {
    return $getByIdDirect(this.adapter.connectionInfo, "transform")?.undefined;
  }
  identifier(name) {
    let { quote, connectionInfo } = this.adapter, to = $getByIdDirect(connectionInfo, "transform")?.column.to;
    if (name = String(to === void 0 ? name : to(String(name))), name.includes("\x00"))
      throw $ERR_INVALID_ARG_VALUE("name", name, "must not contain null bytes");
    return quote + name.replaceAll(quote, quote + quote).replaceAll(".", quote + "." + quote) + quote;
  }
  fragment(query) {
    let strings = query[_strings], values = query[_values];
    if (typeof strings !== "string") {
      if (!$isArray(strings))
        throw SyntaxError("Invalid query: SQL Fragment cannot be executed or was misused");
      return this.template(strings, values);
    }
    let flags = query[_flags];
    if (flags & SQLQueryFlags.notTagged) {
      this.text += this.identifier(strings);
      return;
    }
    if (flags & SQLQueryFlags.deferredText)
      throw SyntaxError("sql.file() cannot be used as a fragment of another query");
    if (this.text += strings, values == null)
      return;
    let count = values.length;
    if (count === void 0 && this.adapter.namedParameters && Object.keys(values).length > 0)
      throw SyntaxError("Nested sql.unsafe() cannot have named parameters: the query around it binds by position");
    if (!(count > 0))
      return;
    if (this.values.length > 0 && this.adapter.placeholder(1) !== "?")
      throw SyntaxError("Nested sql.unsafe() cannot have values when it follows other parameters: its $1 is the first parameter of the whole query. Use a sql`` fragment for the values");
    for (let i = 0;i < count; i++)
      this.values.push(values[i]);
  }
  helper(helper) {
    let command = helperCommand(this.text);
    switch (command) {
      case 0 /* insert */:
        return this.insert(helper.value, helper.columns);
      case 4 /* in */:
        return this.list(helper.value, helper.columns);
      case 1 /* update */:
      case 2 /* updateSet */:
        if (command === 1 /* update */)
          this.text += " SET ";
        return this.assignments(helper.value, helper.columns);
      default:
        throw SyntaxError("Helpers are only allowed for INSERT, UPDATE and IN commands");
    }
  }
  insert(rows, columns) {
    let rowCount = rows.length, columnCount = columns.length;
    if (columnCount === 0)
      throw SyntaxError("Cannot INSERT with no columns");
    let cells = $newArrayWithSize(rowCount * columnCount), defined = $newArrayWithSize(columnCount), plain = this.values.length === 0;
    for (let r = 0, at = 0;r < rowCount; r++) {
      let row = rows[r];
      if (row == null)
        throw SyntaxError("Cannot use null or undefined as an item in INSERT helper");
      for (let c = 0;c < columnCount; c++, at++) {
        let cell = row[columns[c]];
        if (cell === void 0)
          cell = this.undefinedValue();
        if ($putByValDirect(cells, at, cell), cell === void 0) {
          plain = !1;
          continue;
        }
        if ($putByValDirect(defined, c, !0), $isObject(cell) && (cell instanceof Query || cell instanceof SQLHelper || cell instanceof SQLArrayParameter || $isArray(cell)))
          plain = !1;
      }
    }
    let separator = "(";
    for (let c = 0;c < columnCount; c++) {
      if (!defined[c])
        continue;
      this.text += separator + this.identifier(columns[c]), separator = ", ";
    }
    if (separator === "(")
      throw SyntaxError("Insert needs to have at least one column with a defined value");
    if (this.text += ") VALUES", plain) {
      if (this.values = cells, this.adapter.placeholder(1) === "?") {
        let row = "(?" + ", ?".repeat(columnCount - 1) + ")";
        this.text += row + ("," + row).repeat(rowCount - 1);
        return;
      }
      let numbers = $newArrayWithSize(columnCount), text = this.text;
      for (let r = 0, number = 0;r < rowCount; r++) {
        for (let c = 0;c < columnCount; c++)
          $putByValDirect(numbers, c, ++number);
        text = `${text}${r === 0 ? "($" : ",($"}${numbers.join(", $")})`;
      }
      this.text = text;
      return;
    }
    for (let r = 0, at = 0;r < rowCount; r++) {
      separator = r === 0 ? "(" : ",(";
      for (let c = 0;c < columnCount; c++, at++) {
        if (!defined[c])
          continue;
        this.text += separator, this.value(cells[at], ""), separator = ", ";
      }
      this.text += ")";
    }
  }
  list(items, columns) {
    if (columns.length > 1)
      throw SyntaxError("Cannot use WHERE IN helper with multiple columns");
    if (items.length === 0) {
      this.text += this.adapter.emptyList;
      return;
    }
    for (let i = 0;i < items.length; i++) {
      this.text += i === 0 ? "(" : ", ";
      let item = items[i];
      if (columns.length === 1 && item !== void 0) {
        if (item === null)
          throw SyntaxError("Cannot use null as an item in WHERE IN helper with a column");
        item = item[columns[0]];
      }
      this.value(item, "");
    }
    this.text += ")";
  }
  assignments(rows, columns) {
    if (rows.length > 1)
      throw SyntaxError("Cannot use array of objects for UPDATE");
    let row = rows[0];
    if (row == null)
      throw SyntaxError("Cannot use null or undefined as an item in UPDATE helper");
    let separator = "";
    for (let c = 0;c < columns.length; c++) {
      let cell = row[columns[c]];
      if (cell === void 0)
        cell = this.undefinedValue();
      if (cell === void 0)
        continue;
      this.text += separator + this.identifier(columns[c]) + " = ", this.value(cell, ""), separator = ", ";
    }
    if (separator === "")
      throw SyntaxError("Update needs to have at least one column");
  }
}
function normalizeQuery(adapter, strings, values) {
  if (typeof strings === "string")
    return [strings, values ?? []];
  if (!$isArray(strings))
    throw SyntaxError("Invalid query: SQL Fragment cannot be executed or was misused");
  let builder = new QueryBuilder(adapter);
  return builder.template(strings, values), [builder.text, builder.values];
}
var in_default = {
  SQLHelper,
  SQLResultArray,
  SQLArrayParameter,
  SQLDialect,
  isUnsafeTransactionStart,
  firstKeyword,
  transforms: {
    camel: { column: { from: toCamel, to: fromCamel } },
    pascal: { column: { from: toPascal, to: fromPascal } },
    kebab: { column: { from: toKebab, to: fromKebab } },
    toCamel,
    toPascal,
    toKebab,
    fromCamel,
    fromPascal,
    fromKebab
  }
};
module.exports = in_default;
