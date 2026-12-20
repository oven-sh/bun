// The part of StaticNetwork.cpp for resolvers.js, over static_dns.rs.
#pragma once

extern "C" void* Bun__StaticDNS__new(int32_t timeout, int32_t tries, uint32_t maxTimeout);
extern "C" void Bun__StaticDNS__free(void*);
extern "C" int32_t Bun__StaticDNS__run(void*, uint8_t operation, uint32_t request, int32_t, const Slice&, const RustResults&);
extern "C" int32_t Bun__StaticDNS__family(const Slice&);
extern "C" int32_t Bun__StaticDNS__nameInfo(const Slice&, uint16_t port, const RustResults&);
using Resolver = us_unique_ptr<void, Bun__StaticDNS__free>;

static Slice sliceOf(const std::string& text) { return { byteCast<uint8_t>(text.c_str()), text.size() }; }

static uint64_t dnsOpen(int timeout, int tries, uint32_t maxTimeout) { return Handles<Resolver>::add(std::make_unique<Resolver>(Bun__StaticDNS__new(timeout, tries, maxTimeout))); }
static void dnsFree(uint64_t id) { Handles<Resolver>::remove(id); }
static Value dnsRun(uint64_t id, uint8_t operation, uint32_t request, int number, std::string text)
{
    auto* resolver = Handles<Resolver>::get(id);
    if (!resolver)
        return {};
    return RustResults::of([&](const auto& results) { return Bun__StaticDNS__run(resolver->get(), operation, request, number, sliceOf(text), results); });
}
static int dnsFamily(std::string address) { return Bun__StaticDNS__family(sliceOf(address)); }
// For a thread.
static Value lookUpName(std::string address, uint16_t port)
{
    return RustResults::of([&](const auto& results) { return Bun__StaticDNS__nameInfo(sliceOf(address), port, results); });
}
