// The part of StaticNetwork.cpp for the sessions of node:http2, over static_h2.rs.
#pragma once

extern "C" void* Bun__StaticH2__new(bool isServer);
extern "C" void Bun__StaticH2__free(void*);
extern "C" int32_t Bun__StaticH2__run(void*, uint8_t operation, uint32_t stream, uint32_t, uint32_t, const Slice&, const RustResults&);
extern "C" void Bun__StaticH2__output(void*, void* result, void (*)(void* result, Slice));
using H2Session = us_unique_ptr<void, Bun__StaticH2__free>;

static uint64_t h2Open(bool isServer) { return Handles<H2Session>::add(std::make_unique<H2Session>(Bun__StaticH2__new(isServer))); }
static void h2Free(uint64_t id) { Handles<H2Session>::remove(id); }
// Gives a list if the operation has made one, and else a number.
static Value h2Run(uint64_t id, uint8_t operation, uint32_t stream, uint32_t a, uint32_t b, Bytes bytes)
{
    auto* session = Handles<H2Session>::get(id);
    if (!session)
        return {};
    return RustResults::of([&](const auto& results) { return Bun__StaticH2__run(session->get(), operation, stream, a, b, { bytes.data(), bytes.size() }, results); });
}
// As framesOutput.
static Value h2Output(uint64_t id, int fd)
{
    std::pair<int, Value> result { fd, Value() };
    auto take = [](void* given, Slice bytes) {
        auto& [fd, rest] = *static_cast<std::pair<int, Value>*>(given);
        size_t sent = fd < 0 || !bytes.size ? 0 : std::max<ssize_t>(send(fd, bytes.data, bytes.size, MSG_NOSIGNAL | MSG_DONTWAIT), 0);
        if (sent < bytes.size)
            rest = Buffer(bytes.span().subspan(sent));
    };
    if (auto* session = Handles<H2Session>::get(id))
        Bun__StaticH2__output(session->get(), &result, take);
    return std::move(result.second);
}
