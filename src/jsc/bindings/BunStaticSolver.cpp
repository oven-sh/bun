// "bun --static-tier --solve": finds what each value of a sealed program may be. See "Proofs" in packages/bun-static/DESIGN.md.

#if defined(__linux__) && !defined(__ANDROID__)

#include <algorithm>
#include <array>
#include <atomic>
#include <bit>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <deque>
#include <fcntl.h>
#include <mutex>
#include <poll.h>
#include <ranges>
#include <span>
#include <string>
#include <sys/mman.h>
#include <sys/resource.h>
#include <thread>
#include <unistd.h>
#include <unordered_map>
#include <utility>
#include <vector>

#pragma clang diagnostic ignored "-Wmissing-field-initializers"
#pragma clang diagnostic ignored "-Wmissing-designated-field-initializers"

namespace Bun::StaticSolver {

#include "static_tier/first_keys.h"
#include "static_tier/solver/input.h"
#include "static_tier/solver/bodies.h"

struct Solver {
    Program& program;
    Names& names = program.names;
    span<Body> bodies = program.bodies;
    // clang-format off
    const Key LENGTH = names.key("length"), NAME = names.key("name"), PROTOTYPE = names.key("prototype"), CONSTRUCTOR = names.key("constructor"), LAST_INDEX = names.key("lastIndex"),
        TO_STRING = names.key("toString"), VALUE_OF = names.key("valueOf"), TO_JSON = names.key("toJSON"), STACK = names.key("stack"), THEN = names.key("then"), NEXT = names.key("next"),
        RETURN = names.key("return"), VALUE = names.key("value"), DONE = names.key("done"), TO_PRIMITIVE = names.of("@toPrimitive"), TO_STRING_TAG = names.of("@toStringTag"),
        MATCH = names.of("@match"), IS_SPREADABLE = names.of("@isConcatSpreadable"), ITERATOR_KEY = names.of("@iterator"), ASYNC_ITERATOR = names.of("@asyncIterator"),
        HAS_INSTANCE = names.of("@hasInstance"), SPECIES = names.of("@species"), ODD_KEYS[4] = { names.key("undefined"), names.key("null"), names.key("false"), names.key("true") };
#include "static_tier/solver/graph.h"
#include "static_tier/solver/objects.h"
#include "static_tier/solver/calls.h"
#include "static_tier/solver/contexts.h"
#include "static_tier/solver/builtins.h"
#include "static_tier/solver/facts.h"
#include "static_tier/solver/explain.h"
    // clang-format on

    explicit Solver(Program& program)
        : program(program)
    {
        nodes.take(NOWHERE);
        for (u16 bits = 0; bits < OUTSIDE; bits++)
            nodes[bits] = { .bits = bits, .sent_bits = bits, .is_fixed = true };
    }
};

static std::atomic<u64> sizeOfInput;
static string_view mapFile(const string& path)
{
    int file = open(path.c_str(), O_RDONLY);
    size_t size = lseek(file, 0, SEEK_END);
    void* bytes = mmap(0, size, PROT_READ, MAP_PRIVATE, file, 0);
    if (close(file); bytes == MAP_FAILED)
        fail("cannot read " + path);
    sizeOfInput += size;
    return { (const char*)bytes, size };
}

// Ends the process once nobody waits for its answer, or it takes too much memory. A limit of the kernel would count what the pools only reserve.
static void watch()
{
    const char* given = getenv("BUN_STATIC_SOLVER_MB");
    char* end = nullptr;
    u64 fixed = given && *given ? strtoull(given, &end, 10) : 0;
    if (given && *given && (*end || *given < '1' || *given > '9'))
        fail("needs a number of megabytes in BUN_STATIC_SOLVER_MB");
    // The peak that "getrusage" tells of starts at that of the parent.
    int sizes = open("/proc/self/statm", O_RDONLY);
    std::thread([=] {
        for (pollfd output { 1 }; !(output.revents & POLLNVAL); poll(&output, 1, 10)) {
            if (output.revents)
                _exit(1);
            char text[128] {};
            u64 resident, mapped, limit = fixed ?: 2048 + (32 * sizeOfInput >> 20);
            if (pread(sizes, text, sizeof text - 1, 0) > 0 && sscanf(text, "%*u %lu %lu", &resident, &mapped) == 2 && (resident - mapped) * getpagesize() >> 20 >= limit)
                fail("needs more than " + std::to_string(limit) + " MB. BUN_STATIC_SOLVER_MB sets that limit");
        }
    }).detach();
}

// The directory has "world", and each part once its number comes on the standard input. When it has "facts", "solved" is printed.
void solve(const char* path)
{
    string directory = string(path) + "/";
    auto progress = [start = std::chrono::steady_clock::now()](const string& what) {
        if (!getenv("BUN_STATIC_STATS"))
            return;
        char head[64];
        snprintf(head, sizeof head, "solver, %.2f s: ", std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count());
        // fprintf may write a long line in pieces, and other processes of the build would get in between.
        fputs((head + what + "\n").c_str(), stderr);
    };
    // Protocols such as that of JSON recurse through nested objects.
    if (rlimit stack; !getrlimit(RLIMIT_STACK, &stack))
        stack.rlim_cur = stack.rlim_max, setrlimit(RLIMIT_STACK, &stack);
    watch();
    Program& program = *new Program;
    string_view world = mapFile(directory + "world");
    program.wants_all = world.starts_with("all\n");
    program.end_of_imports = atol(world.data() + world.find("imports\t") + 8);
    program.has_profile = !world.contains("\nunprofiled\n");
    program.is_wary = world.contains("\nwary\n");
    std::mutex lock;
    in_parallel(16, [&](u32) {
        for (char line[16]; fgets(line, sizeof line, stdin);) {
            Part part { (const u32*)mapFile(directory + std::to_string(atol(line))).data() };
            Reducer reducer(program, part);
            part.bodies.reserve(part.ids().size());
            for (u32 n = 0; n < part.ids().size(); n++)
                reducer.run(part.head(n));
            if (std::lock_guard locked(lock); part.bodies.size())
                program.parts.push_back(std::move(part));
        }
    });
    progress("reduced the parts");
    program.link();
    Solver& solver = *new Solver(program);
    FILE* explanation = getenv("BUN_STATIC_EXPLAIN") ? fopen(getenv("BUN_STATIC_EXPLAIN"), "w") : nullptr;
    solver.explains = explanation;
    solver.read_world(world), solver.judge_all();
    progress("linked " + std::to_string(program.bodies.size()) + " functions");
    solver.solve();
    string sizes;
    for (auto [size, name] : std::initializer_list<std::pair<u64, const char*>> { { solver.steps, "steps" }, { solver.sites, "operations" }, { solver.instances.size, "instances" },
             { solver.nodes.size, "nodes" }, { solver.objects.size, "objects" }, { solver.fields.size, "fields" }, { solver.copied_keys, "copied keys" }, { solver.uses.size, "words of uses" } })
        sizes += " " + std::to_string(size) + " " + name;
    progress("solved in" + sizes);
    FILE* out = fopen((directory + "facts").c_str(), "w");
    if (!out || (solver.write_facts(out), ferror(out)) || fclose(out))
        fail("cannot write its facts");
    progress("wrote the facts");
    if (explanation)
        solver.explain(explanation);
    // Giving back the memory takes a while.
    puts("solved"), fclose(stdout);
}

} // namespace Bun::StaticSolver

#endif
