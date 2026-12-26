// "bun --static-tier --optimize": takes the repeated checks, loads and conversions out of the lines of a function that has fast paths.
//
// Each slow path comes back to its fast one, and there all that the checks have shown is lost. So this runs through the function twice.
// The first run leaves the cold ways out, and notes which blocks lie between a fact and its use. The second gives the cold ways their
// own copies of those. It only uses what holds on every way to a copy, so the first run cannot make it wrong.

#if defined(__linux__) && !defined(__ANDROID__)

#include <algorithm>
#include <array>
#include <bit>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <optional>
#include <ranges>
#include <string>
#include <tuple>
#include <unistd.h>
#include <utility>
#include <vector>

namespace Bun::StaticOptimizer {

#include "static_tier/optimizer/support.h"
#include "static_tier/optimizer/values.h"
#include "static_tier/optimizer/graph.h"
#include "static_tier/optimizer/versions.h"

// By these a test sees that the rechecks are alive.
constexpr int UNTESTED_HUNCH = 1, DROPPED_SETS = 2;

// What holds for all functions.
struct Setup {
    int planted;
    Range links;
    // Those that change the tag or the shape of no object, in ascending order.
    std::vector<int> callees {};

    bool keeps_layouts(int callee) const { return std::ranges::binary_search(callees, callee); }
};

class Optimizer : Graph {
    // In steps of a search for each line. Every way out of a lane looks at all that has changed there, so a long one does without its hints.
    static constexpr i64 MAX_WORK = 400;
    // After so many in all, a function stays as it is. Real ones take a few million, but a switch of 10,000 cases takes billions.
    static constexpr i64 MAX_TOTAL_WORK = 1 << 26;

    const Setup& setup;
    string_view text;
    int budget;
    bool has_hints;
    // For rechecks, the start of a call.
    Line* comparer = nullptr;

    Ways versions;
    Version* current = nullptr;
    // The dominators of the current version, by depth.
    Ways path;
    bool is_survey = true;
    // As in a Known, for the value at hand.
    Version* since = nullptr;
    int clock = 0, next_variable = 6;
    i64 work = 0;
    // Pairs of checks of which the second implies the first.
    List<std::pair<Version*, Version*>> implied;
    // The ways from the current block to the head of its loop or out of that, if it has hunches. Each with that head and its target.
    List<std::tuple<Version*, Block*, Block*>> leaving;
    // While the first lane of a loop is made that may get a steady one: the ways that go on there.
    optional<Ways> to_steady;
    // The time of the oldest load from a typed array that has stood for another, since the latest steady lane began.
    int oldest_bytes = 0;
    // Only for "split".
    Ways between;

    bool is_too_long() const { return work > MAX_WORK * lines.size(); }

    // clang-format off
#include "static_tier/optimizer/knowledge.h"
#include "static_tier/optimizer/numbers.h"
#include "static_tier/optimizer/blocks.h"
#include "static_tier/optimizer/output.h"
    // clang-format on

public:
    Optimizer(const Setup& setup, string_view text, int budget, string_view call, const char* hints)
        : Graph(text.data(), hints, setup.links)
        , setup(setup)
        , text(text)
        , budget(budget)
        , has_hints(hints)
    {
        if (!call.empty())
            (comparer = new Line(Invoke))->head = call;
    }

    // With hints, it may give up.
    optional<string_view> run()
    {
        for (bool is_first : { true, false }) {
            is_survey = is_first, current = new Version(nullptr, {});
            versions = { current }, path = { current }, blocks[0]->arrivals = { current };
            for (Block* b : blocks) {
                visit(b);
                leave_all();
                if (has_hints && is_too_long())
                    return {};
                if (work > MAX_TOTAL_WORK)
                    return text;
            }
        }
        for (auto [first, second] : implied | std::views::reverse)
            hoist(first, second);
        drop_dead_sets();
        return write();
    }
};

// See optimize.ts for the input, which is trusted like the rest of the compiler. Prints the functions, then the length of each in 32 bits.
void optimize(std::string_view input)
{
    if (!input.ends_with("\n\n"))
        fail("error:", "--optimize needs functions");
    Reader in { input.data() };
    Setup setup { in.number(), { double(in.number()), double(in.number()) } };
    while (in.has_more())
        setup.callees.push_back(in.number());
    std::ranges::sort(setup.callees);
    in.rest();
    std::string texts;
    std::vector<uint32_t> sizes;
    texts.reserve(input.size());
    for (const char* end = input.data() + input.size(); in.at < end; arena.clear()) {
        int budget = in.number();
        string_view comparer = in.rest(), hints = in.rest();
        string_view text { in.at, (const char*)memmem(in.at, end - in.at, "\n\n", 2) + 2 };
        in.at += text.size();
        auto result = hints.empty() ? std::nullopt : Optimizer(setup, text, budget, comparer, hints.data()).run();
        if (!result)
            arena.clear(), result = Optimizer(setup, text, budget, comparer, nullptr).run();
        texts += *result;
        sizes.push_back(result->size());
    }
    texts.append((const char*)sizes.data(), sizes.size() * sizeof(uint32_t));
    fwrite(texts.data(), 1, texts.size(), stdout);
}

} // namespace Bun::StaticOptimizer

#endif
