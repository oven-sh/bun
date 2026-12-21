// For values.ts.

#include "../../../../../src/jsc/bindings/BunStaticOptimizer.cpp"

using namespace Bun::StaticOptimizer;

extern "C" {
Values* start() { return arena.clear(), new (arena.take(sizeof(Values))) Values({}); }
Value* create(const char* op, char kind, Value* a) { return new Value(op_named(op), kind, a); }
Value* constant(Values* all, char kind, const char* text) { return all->constant(kind, text); }
Value* make(Values* all, const char* op, Value* a, Value* b) { return all->make(op_named(op), a, b); }
const char* describe(Value* v, double* numbers, u64* words)
{
    std::ranges::copy(std::array { v->min, v->max, v->low, v->high }, numbers);
    std::ranges::copy(std::array { u64(v->kind), v->bits, u64(v->a), u64(v->b), u64(v->integer) }, words);
    return NAMES[v->op].data();
}
// Replaces the first range.
bool infer(Value* v, Range* ranges, int count)
{
    auto found = count == 2 ? forward(*v, ranges[0], ranges[1]) : backward(*v, ranges[0], ranges[1], ranges[2]);
    return found && (*ranges = *found, true);
}
}
