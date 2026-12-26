// How the rows of Postgres and MySQL get from StaticSQL.h to rows.h, which knows the static heap.
#pragma once

#include "SQLDataCell.h"

namespace Bun::StaticTier::Natives::Network {

// As in sql_jsc/static_tier.rs.
struct RowSink {
    void* context;
    // Returns whether it wants more.
    bool (*add)(void* context, const DataCell*, size_t count);
    bool isRaw, hasBigInts;
};
void readRows(uint64_t session, const RowSink&);

} // namespace Bun::StaticTier::Natives::Network
