#pragma once

#include "root.h"

namespace Bun {

typedef struct DataCellArray {
    struct DataCell* cells;
    uint32_t length;
    uint32_t cap;
} DataCellArray;

// Numbers and nulls. No GC cell.
typedef struct DataCellNumbers {
    JSC::JSValue* values;
    uint32_t length;
    uint32_t cap;
} DataCellNumbers;

typedef struct DataCellBytes {
    uint8_t* bytes;
    uint32_t length;
    uint32_t cap;
} DataCellBytes;

typedef struct DataCellRaw {
    void* ptr;
    uint64_t length;
} DataCellRaw;

typedef union DataCellValue {
    uint8_t null_value;
    WTF::StringImpl* string;
    double number;
    int32_t integer;
    int64_t bigint;
    uint64_t unsigned_bigint;
    uint8_t boolean;
    double date;
    DataCellBytes bytea;
    WTF::StringImpl* json;
    DataCellArray array;
    DataCellNumbers numbers;
    DataCellRaw raw;
    uint32_t unsigned_integer;
} DataCellValue;

enum class DataCellTag : uint8_t {
    Null = 0,
    String = 1,
    Double = 2,
    Integer = 3,
    Bigint = 4,
    Boolean = 5,
    Date = 6,
    Bytea = 7,
    Json = 8,
    Array = 9,
    Raw = 10,
    UnsignedInteger = 11,
    UnsignedBigint = 12,
    Numbers = 13,
    Int32Array = 14,
    Float32Array = 15,
};

typedef struct DataCell {
    DataCellTag tag;
    DataCellValue value;
    uint8_t _indexedColumnFlag;
    uint32_t index;

    bool isIndexedColumn() const { return _indexedColumnFlag == 1; }
    bool isNamedColumn() const { return _indexedColumnFlag == 0; }
    bool isDuplicateColumn() const { return _indexedColumnFlag == 2; }
} DataCell;

static_assert(sizeof(DataCell) == 32 && offsetof(DataCell, _indexedColumnFlag) == 24 && offsetof(DataCell, index) == 28, "DataCell must match SQLDataCell in src/sql_jsc/shared/SQLDataCell.rs");

} // namespace Bun
