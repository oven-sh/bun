// For runtime/system/compression.js. The codecs are those of node:zlib, in src/runtime/node/zlib/static_tier.rs.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include <sys/mman.h>
#include <wtf/ApproximateTime.h>

namespace Bun::StaticTier::Natives::Compression {

struct Lent {
    const void* data;
    size_t count;
};
struct Outcome {
    size_t outputLeft, inputLeft;
    const char *code, *message;
    size_t messageLength;
    int number;

    Value value() const { return code ? List { decode({ message, messageLength }), number, decode(code) } : List { outputLeft, inputLeft }; }
};
using Taker = void (*)(Value*, uint8_t*, size_t, size_t left, void* owner);
extern "C" {
void Bun__StaticCodec__freeOutput(void* owner);
void* Bun__StaticCodec__create(uint8_t mode, const Lent& parameters, double size, const Lent& dictionary);
void Bun__StaticCodec__destroy(void*);
Outcome Bun__StaticCodec__step(void*, uint32_t flush, const Lent& input, Lent&& output);
void Bun__StaticCodec__whole(void*, const Lent& input, size_t most, bool freesState, Value*, Taker);
void Bun__StaticCodec__oneShot(bool isGzip, const Lent& input, int level, Value*, Taker);
size_t Bun__StaticCodec__lengthOfGzip(void*, const Lent& input);
bool Bun__StaticCodec__gunzipExactly(const Lent& input, Lent&& output);
int Bun__StaticCodec__quickLength(void*);
double Bun__StaticCodec__lengthOfZstd(const Lent& input);
Outcome Bun__StaticCodec__reset(void*);
Outcome Bun__StaticCodec__change(void*, int level, int strategy);
uint32_t Bun__StaticCodec__crc32(const Lent&, uint32_t);
}
static Lent lend(Bytes bytes) { return { bytes.data(), bytes.size() }; }

// Any thread may use one. The entry is null meanwhile.
using Codec = std::unique_ptr<void, decltype([](void* codec) { Bun__StaticCodec__destroy(codec); })>;
static std::mutex tableLock;
static Value withCodec(uint64_t id, auto use)
{
    Codec codec;
    auto swap = [&] {
        std::lock_guard locker(tableLock);
        if (auto* entry = Handles<Codec>::get(id))
            entry->swap(codec);
    };
    if (swap(), !codec)
        return {};
    Value result = use(codec.get());
    return swap(), result;
}

// 0 on a failure. The parameters have 32 bits each.
static uint64_t codecOpen(uint8_t mode, Bytes parameters, double size, Bytes dictionary)
{
    std::vector<int> aligned(parameters.size() / 4);
    std::ranges::copy(parameters.first(4 * aligned.size()), reinterpret_cast<uint8_t*>(aligned.data()));
    Codec codec(Bun__StaticCodec__create(mode, { aligned.data(), aligned.size() }, size, lend(dictionary)));
    std::lock_guard locker(tableLock);
    return codec ? Handles<Codec>::add(std::make_unique<Codec>(std::move(codec))) : 0;
}
static void codecClose(uint64_t id)
{
    std::lock_guard locker(tableLock);
    Handles<Codec>::remove(id);
}

// These return the room and the input that are left, or a message, a number and a code. A bad id or range gives nothing.
static Value codecStep(uint64_t id, uint32_t flush, Bytes input, size_t from, size_t count, Bytes output, size_t at, size_t room)
{
    if (from > input.size() || count > input.size() - from || at > output.size() || room > output.size() - at)
        return {};
    Bytes source = input.subspan(from, count), target = output.subspan(at, room);
    Buffer copy;
    if (source.data() < target.data() + room && target.data() < source.data() + count)
        source = (copy = Buffer(source)).mutableSpan();
    return withCodec(id, [&](void* codec) { return Bun__StaticCodec__step(codec, flush, lend(source), lend(target)).value(); });
}
static Value codecQuickLength(uint64_t id)
{
    return withCodec(id, [](void* codec) -> Value { return Bun__StaticCodec__quickLength(codec); });
}
static double codecLengthOfZstd(Bytes input) { return Bun__StaticCodec__lengthOfZstd(lend(input)); }
static Value codecReset(uint64_t id)
{
    return withCodec(id, [](void* codec) { return Bun__StaticCodec__reset(codec).value(); });
}
static Value codecChange(uint64_t id, int level, int strategy)
{
    return withCodec(id, [&](void* codec) { return Bun__StaticCodec__change(codec, level, strategy).value(); });
}
extern "C" void mi_collect(bool) noexcept;
static void releaseMemory() { mi_collect(true); }
static bool isMemoryLimited() { return Memory::isLimited; }
static double roomUnderLimit() { return Memory::runtime->stillAllowed(); }
static void takeOutput(Value* to, uint8_t* bytes, size_t count, size_t, void* owner)
{
    // A short one may have far more room than it needs.
    if (count < 1 << 16)
        return *to = Buffer(std::span(bytes, count)), Bun__StaticCodec__freeOutput(owner);
    *to = Block { { bytes, [owner](uint8_t*) { Bun__StaticCodec__freeOutput(owner); } }, count };
}
// The end of a gzip stream can claim any length, and room for that may cost a full collection. After a false claim, so many bytes of real output have to pay for the next try.
static std::atomic<int64_t> untilTrusted;
// The output and the input that is left, or nothing if it takes steps. A text has to be in ASCII, or else the result is false.
// Any number of results may wait for a busy program. With "isForLater", their codecs take no memory meanwhile, and cannot be used again.
static Value codecWhole(uint64_t id, const Argument& given, size_t most, bool isForLater)
{
    if (given.text.length() && !(given.text.is8Bit() && given.text.containsOnlyASCII()))
        return false;
    Lent input = given.text.length() ? Lent { given.text.span8().data(), given.text.length() } : lend(given.bytes);
    return withCodec(id, [&](void* codec) {
        Value result;
        // A try that fails takes twice as much. Under a limit, the heap does not get the addresses that the output has had.
        bool isLongGzip = given.bytes.size() > 18 && given.bytes[0] == 0x1f && given.bytes.back() >= 0x40;
        most = std::min<size_t>(most, Memory::isLimited || isLongGzip ? 1 << 28 : 1 << 30);
        // No stream expands by more than that.
        if (size_t size = Bun__StaticCodec__lengthOfGzip(codec, input); size <= std::min(most, 1032 * given.bytes.size()) && untilTrusted <= 0) {
            auto room = Loop::roomForResult(size);
            if (room && Bun__StaticCodec__gunzipExactly(input, { room.get(), size })) {
                List pair { Value(), 0 };
                pair[0] = Block { std::move(room), size, Block::Room };
                return Value(std::move(pair));
            }
            if (room)
                untilTrusted += 16 * size;
        }
        auto start = ApproximateTime::now();
        Bun__StaticCodec__whole(codec, input, most, isForLater, &result, [](Value* to, uint8_t* bytes, size_t count, size_t left, void* owner) {
            if (untilTrusted > 0)
                untilTrusted -= count;
            List pair { Value(), left };
            takeOutput(&pair[0], bytes, count, left, owner);
            *to = std::move(pair);
        });
        // The steps do not use that memory again.
        if (!result.held.index() && ApproximateTime::now() - start > 50_ms)
            releaseMemory();
        return result;
    });
}
// The output of as many steps as the input takes, or nothing on an error.
static Value codecDrain(uint64_t id, Bytes input, uint32_t flush, size_t chunk, size_t most)
{
    return withCodec(id, [&](void* codec) -> Value {
        for (Buffer out; chunk && chunk < 1 << 28 && out.size() < 1 << 28;) {
            if (!out.tryGrow(out.size() + chunk))
                break;
            Outcome step = Bun__StaticCodec__step(codec, flush, lend(input), lend(out.mutableSpan().last(chunk)));
            if (step.code || out.size() - step.outputLeft > most)
                break;
            if (input = input.last(step.inputLeft); step.outputLeft)
                return out.shrink(out.size() - step.outputLeft), std::move(out);
        }
        return {};
    });
}
// Or else the loop would have to copy the results of all threads.
static void moveToRoom(Value& output)
{
    if (auto* block = std::get_if<Block>(&output.held); block && block->kind == Block::Room)
        return;
    auto bytes = *output.bytes();
    auto room = Loop::roomForResult(bytes.size());
    if (!room)
        return;
    // A huge one is not in memory twice.
    constexpr size_t piece = 2 << 20;
    for (size_t at = 0, count; at < bytes.size(); at += count) {
        count = std::min(bytes.size() - at, piece - reinterpret_cast<uintptr_t>(&bytes[at]) % piece);
        memcpy(room.get() + at, &bytes[at], count);
        if (count == piece && bytes.size() > 32 * piece)
            madvise(const_cast<uint8_t*>(&bytes[at]), piece, MADV_DONTNEED);
    }
    output = Block { std::move(room), bytes.size(), Block::Room };
}
// As "converted" in runtime/spelled/zlib.js. The list begins with the output, or is empty. A text has to be in ASCII.
static Value codecPlainJob(const Argument& input, uint8_t mode, int windowBits, int level, int memLevel, int strategy, size_t chunk, size_t most)
{
    constexpr uint8_t firstOfBrotli = 8;
    bool isZlib = mode < firstOfBrotli;
    int parameters[] = { windowBits, level, memLevel, strategy };
    uint64_t id = codecOpen(mode, { reinterpret_cast<uint8_t*>(parameters), isZlib ? sizeof parameters : 0 }, -1, {});
    Value result = codecWhole(id, input, most, false);
    if (!result.held.index()) {
        codecReset(id);
        Value output = codecDrain(id, input.text.length() ? spanConstCast<uint8_t>(asBytes(input.text.span8())) : input.bytes, isZlib ? 4 : 2, chunk, most);
        List reply;
        if (output.held.index())
            reply.push_back(std::move(output));
        result = std::move(reply);
    }
    codecClose(id);
    auto* reply = std::get_if<List>(&result.held);
    if (!reply || reply->empty())
        return List();
    return moveToRoom(reply->front()), std::move(result);
}
static Value codecOneShot(bool isGzip, Bytes input, int level)
{
    Value result;
    Bun__StaticCodec__oneShot(isGzip, lend(input), level, &result, takeOutput);
    return result;
}
static uint32_t codecChecksum(Bytes bytes, uint32_t start) { return Bun__StaticCodec__crc32(lend(bytes), start); }

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(codecOpen), STATIC_NATIVE(codecClose), STATIC_NATIVE(codecStep), STATIC_NATIVE(codecReset),
        STATIC_NATIVE(codecChange), STATIC_NATIVE(codecWhole), STATIC_NATIVE(releaseMemory), STATIC_NATIVE(codecDrain), STATIC_NATIVE(codecOneShot), STATIC_NATIVE(codecChecksum),
        STATIC_NATIVE(codecQuickLength), STATIC_NATIVE(codecLengthOfZstd), STATIC_NATIVE(codecPlainJob), STATIC_NATIVE(isMemoryLimited), STATIC_NATIVE(roomUnderLimit) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Compression

#endif
