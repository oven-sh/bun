// How the values of SQLite get between StaticDatabases.cpp and rows.h, which knows the static heap.
#pragma once

#include "Natives.h"

#ifdef HAS_STATIC_TIER

namespace Bun::StaticTier::Natives::Databases {

// In place of a statement. Its row has the arguments of the function that SQLite is calling, and its parameter is the result.
constexpr int64_t currentCall = -1;

// It is valid until its statement is next used.
struct Column {
    // These are SQLite's numbers.
    enum class Type { Integer = 1,
        Float,
        Text,
        Blob,
        Null } type;
    uint32_t size { 0 };
    union {
        int64_t integer;
        double real;
        const uint8_t* bytes;
    };
};
struct Row {
    Vector<Column, 3> columns;
    // What rows.h has found for these names, or 0.
    uint32_t shape { 0 };
};
// Null unless the statement is on one.
Row* rowOf(int64_t statement);
String nameOfColumn(int64_t statement, int index);

// After a failure, sqliteFailure has the reason. Only the first step of a run can find other names than before.
enum class Step { Failure = -1,
    End,
    Row,
    RowWithOtherNames };
Step takeStep(int64_t statement);
bool reset(int64_t statement);

using Parameter = std::variant<std::nullptr_t, int64_t, double, StringView, std::span<const uint8_t>>;
// Returns how many the statement has.
uint32_t clearParameters(int64_t statement);
// Empty if there is no room for a text as UTF-8.
std::optional<bool> setParameter(int64_t statement, int index, const Parameter&);

} // namespace Bun::StaticTier::Natives::Databases

#endif
