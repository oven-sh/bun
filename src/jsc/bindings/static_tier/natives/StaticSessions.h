// The part of StaticNetwork.cpp that makes natives of the functions of a client in Rust.
#pragma once

template<auto destroy> struct RustSession {
    us_unique_ptr<void, destroy> state;

    // Most calls are for the same one as the last.
    static inline std::pair<uint64_t, RustSession*> latest;

    static RustSession* find(uint64_t id) { return (latest.first == id && latest.second ? latest : latest = { id, Handles<RustSession>::get(id) }).second; }
    static void remove(uint64_t id) { latest = {}, Handles<RustSession>::remove(id); }
    static uint64_t add(void* state) { return Handles<RustSession>::add(std::unique_ptr<RustSession>(new RustSession { us_unique_ptr<void, destroy>(state) })); }
    static Slice sliceOf(const std::string& text) { return { reinterpret_cast<const uint8_t*>(text.data()), text.size() }; }
};

// What the program gives for a parameter of a function in Rust, and what keeps that during the call.
template<typename T> struct ForRust {
    using Given = T;
    T given;
    bool fits() const { return true; }
    T get() const { return given; }
};
template<> struct ForRust<SSL*> {
    using Given = uint64_t;
    uint64_t id;
    bool fits() const { return true; }
    SSL* get() const { return sslOf(id); }
};
template<> struct ForRust<Slice> {
    using Given = Argument;
    ForRust(const Argument& given)
        : m_given(given)
        , m_utf8(given.text.isEmpty() ? std::nullopt : Bun::UTF8View::tryCreate(given.text))
    {
    }
    bool fits() const { return m_utf8 || m_given.text.isEmpty(); }
    Slice get() const
    {
        std::span<const uint8_t> bytes = m_utf8 ? m_utf8->bytes() : m_given.bytes;
        return { bytes.empty() ? reinterpret_cast<const uint8_t*>("") : bytes.data(), bytes.size() };
    }

private:
    const Argument& m_given;
    std::optional<Bun::UTF8View> m_utf8;
};

// The native gives nothing if the session is gone, or a text is too long.
template<typename, auto> struct OfSession;
template<typename Session, typename... T, int32_t (*call)(void*, RustResults, T...)> struct OfSession<Session, call> {
    static Value native(uint64_t id, typename ForRust<T>::Given... given) { return with(Session::find(id), ForRust<T> { given }...); }
    static Value with(Session* session, const ForRust<T>&... passed)
    {
        if (!session || !(passed.fits() && ...))
            return {};
        return RustResults::of([&](RustResults results) { return call(session->state.get(), results, passed.get()...); });
    }
};
