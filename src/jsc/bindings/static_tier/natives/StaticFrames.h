// The part of StaticNetwork.cpp for the frames of a WebSocket, over static_frames.rs.
#pragma once

struct Slice {
    const uint8_t* data;
    size_t size;
    std::span<const uint8_t> span() const { return { data, size }; }
};
// Of bytes, or of the UTF-8 of a string. False if that would be too long.
static bool withSlice(const Argument& given, auto use)
{
    if (given.text.isEmpty())
        return use(Slice { given.bytes.empty() ? reinterpret_cast<const uint8_t*>("") : given.bytes.data(), given.bytes.size() }), true;
    auto utf8 = Bun::UTF8View::tryCreate(given.text);
    return utf8 && (use(Slice { utf8->bytes().data(), utf8->bytes().size() }), true);
}

struct Frames;
extern "C" void* Bun__StaticFrames__new(bool isServer, bool isServed, bool validatesText, uint32_t maxLength, const uint8_t deflate[4]);
extern "C" void Bun__StaticFrames__free(void*);
using OnMessage = void(List*, int32_t kind, uint16_t closeCode, Slice);
extern "C" size_t Bun__StaticFrames__read(void*, uint8_t*, size_t, List*, OnMessage*);
extern "C" void Bun__StaticFrames__refuse(void*, List*, OnMessage*);
extern "C" void Bun__StaticFrames__write(void*, Slice, uint8_t opcode, bool isFinal, bool compresses, Frames*, void (*)(Frames*, Slice head, Slice payload));
extern "C" void Bun__StaticFrames__acceptValue(Slice key, char out[28]);
// If a short message does not fit, nothing else would either. It may collect.
static bool fitsInHeap(size_t size) { return size <= 128 << 10 || Memory::runtime->hasRoomForBytes(size); }

struct Frames {
    us_unique_ptr<void, Bun__StaticFrames__free> state;
    bool isServer;
    // Both are empty while the connection is idle.
    Buffer input {}, output {};
    size_t unread { 0 };
};

static uint64_t framesOpen(bool isServer, bool isServed, bool validatesText, uint32_t maxLength, uint8_t ourBits, uint8_t theirBits, bool weForget, bool theyForget)
{
    const uint8_t deflate[] = { ourBits, theirBits, weForget, theyForget };
    return Handles<Frames>::add(std::unique_ptr<Frames>(new Frames { decltype(Frames::state)(Bun__StaticFrames__new(isServer, isServed, validatesText, maxLength, deflate)), isServer }));
}
static void framesFree(uint64_t id) { Handles<Frames>::remove(id); }
// Takes more input, if any. Gives the next message: its kind, its payload, a close code, and whether input is left.
static Value framesRead(uint64_t id, Bytes more)
{
    auto* frames = Handles<Frames>::get(id);
    if (!frames || !(frames->unread += more.size()))
        return {};
    frames->input.append(more);
    List out;
    OnMessage* add = [](List* out, int32_t kind, uint16_t closeCode, Slice payload) {
        Buffer copy;
        out->reserve(4);
        out->push_back(kind), out->push_back(copy.tryAppend(payload.span()) ? Value(std::move(copy)) : Value()), out->push_back(closeCode);
    };
    frames->unread = Bun__StaticFrames__read(frames->state.get(), frames->input.end() - frames->unread, frames->unread, &out, add);
    if (!out.empty() && !(out[1].bytes() && fitsInHeap(out[1].bytes()->size()))) [[unlikely]]
        out.clear(), frames->unread = 0, Bun__StaticFrames__refuse(frames->state.get(), &out, add);
    if (!frames->unread)
        frames->input.clear();
    if (out.empty())
        return {};
    out.push_back(!!frames->unread);
    return out;
}
// Adds a frame to the output. Returns the size of that, or 0 if the frame does not fit.
static size_t framesWrite(uint64_t id, Argument data, uint8_t opcode, bool isFinal, bool compresses)
{
    auto* frames = Handles<Frames>::get(id);
    if (!frames)
        return 1;
    auto add = [](Frames* frames, Slice head, Slice payload) {
        auto& output = frames->output;
        size_t start = output.size(), maskSize = frames->isServer ? 0 : 4;
        if (!output.tryGrow(start + head.size + maskSize + payload.size))
            return;
        uint8_t* to = std::ranges::copy(head.span(), output.begin() + start).out;
        if (!maskSize)
            return void(std::ranges::copy(payload.span(), to));
        uint8_t mask[4];
        RAND_bytes(mask, sizeof mask);
        output[start + 1] |= 0x80;
        to = std::ranges::copy(mask, to).out;
        size_t n = 0;
        for (uint32_t word = WTF::unalignedLoad<uint32_t>(mask); n + 4 <= payload.size; n += 4)
            WTF::unalignedStore<uint32_t>(to + n, WTF::unalignedLoad<uint32_t>(payload.data + n) ^ word);
        for (; n < payload.size; n++)
            to[n] = payload.data[n] ^ mask[n % 4];
    };
    size_t before = frames->output.size();
    withSlice(data, [&](Slice payload) { Bun__StaticFrames__write(frames->state.get(), payload, opcode, isFinal, compresses, frames, add); });
    return frames->output.size() > before ? frames->output.size() : 0;
}
// Sends the output to the descriptor, if there is one, and gives what that has not taken, or false if there is no memory for it.
static Value framesOutput(uint64_t id, int fd)
{
    auto* frames = Handles<Frames>::get(id);
    if (!frames || frames->output.isEmpty())
        return {};
    Buffer output = std::exchange(frames->output, {});
    if (ssize_t sent = fd < 0 ? 0 : send(fd, output.begin(), output.size(), MSG_NOSIGNAL | MSG_DONTWAIT); sent > 0)
        output.removeAt(0, sent);
    if (output.isEmpty())
        return {};
    return fitsInHeap(output.size()) ? Value(std::move(output)) : Value(false);
}
static String framesAcceptValue(Argument key)
{
    char out[28] {};
    withSlice(key, [&](Slice bytes) { Bun__StaticFrames__acceptValue(bytes, out); });
    return decode({ out, sizeof out });
}
