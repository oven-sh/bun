// The part of StaticNetwork.cpp for runtime/system/backlogs.js: queues of bytes, which share their equal pieces.
#pragma once

struct Backlog {
    // The largest piece is BLOCK of copies.js.
    static constexpr size_t leastShared = 16 << 10, largestPiece = 128 << 10;

    struct Piece {
        Buffer bytes;
        // One that has it may be shared, and never changes.
        std::optional<uint64_t> hash;

        static auto& byHash()
        {
            static NeverDestroyed<std::map<uint64_t, std::weak_ptr<Piece>>> table;
            return table.get();
        }
        ~Piece()
        {
            if (hash)
                byHash().erase(*hash);
        }
    };
    Deque<std::shared_ptr<Piece>> pieces;
    // Of the first piece.
    size_t skipped { 0 };

    void add(Bytes bytes)
    {
        if (bytes.size() < leastShared) {
            if (pieces.isEmpty() || pieces.last()->bytes.size() >= leastShared)
                pieces.append(std::make_shared<Piece>());
            Buffer& last = pieces.last()->bytes;
            last.append(bytes);
            // It is complete, and needs no spare room.
            if (last.size() >= leastShared)
                last = Buffer(last.span());
            return;
        }
        static const uint64_t seed = cryptographicallyRandomNumber<uint64_t>();
        constexpr uint32_t wyhash = 0;
        uint64_t hash = Utilities::quickHash(wyhash, { 0, {}, bytes }, seed);
        auto& known = Piece::byHash()[hash];
        auto other = known.lock();
        if (other && equalSpans(other->bytes.span(), bytes))
            return pieces.append(WTF::move(other));
        auto piece = std::make_shared<Piece>();
        piece->bytes = Buffer(bytes);
        if (!other)
            piece->hash = hash, known = piece;
        pieces.append(WTF::move(piece));
    }
    Bytes front() { return pieces.isEmpty() ? Bytes() : pieces.first()->bytes.mutableSpan().subspan(skipped); }
    // Of the front.
    void skip(size_t count)
    {
        if ((skipped += count) == pieces.first()->bytes.size())
            pieces.removeFirst(), skipped = 0;
    }
};

static uint64_t backlogOpen() { return Handles<Backlog>::add(std::make_unique<Backlog>()); }
static void backlogFree(uint64_t id) { Handles<Backlog>::remove(id); }
// The pieces are counted back from so many bytes behind these.
static void backlogAdd(uint64_t id, Bytes bytes, size_t from, size_t behind)
{
    for (auto* backlog = Handles<Backlog>::get(id); backlog && from < bytes.size();) {
        size_t left = bytes.size() - from, size = std::min(left, (left + behind - 1) % Backlog::largestPiece + 1);
        backlog->add(bytes.subspan(from, size));
        from += size;
    }
}
// These two remove what has been taken, and return its size or an errno.
static int64_t backlogWrite(uint64_t id, int fd, bool isSocket)
{
    auto* backlog = Handles<Backlog>::get(id);
    if (!backlog || backlog->pieces.isEmpty())
        return -EINVAL;
    Loop::awaitOutbox(fd);
    for (int64_t total = 0;;) {
        Bytes bytes = backlog->front();
        int64_t count = checked([&] { return isSocket ? send(fd, bytes.data(), bytes.size(), MSG_NOSIGNAL) : write(fd, bytes.data(), bytes.size()); });
        if (count < 0)
            return count == -EAGAIN && total ? total : count;
        backlog->skip(count), total += count;
        if (std::cmp_less(count, bytes.size()) || backlog->pieces.isEmpty())
            return total;
    }
}
static int backlogEncrypt(uint64_t id, uint64_t tls)
{
    auto* backlog = Handles<Backlog>::get(id);
    int count = backlog ? tlsWrite(tls, backlog->front(), 0) : -EINVAL;
    if (count > 0)
        backlog->skip(count);
    return count;
}
static Buffer backlogTake(uint64_t id, uint32_t count)
{
    Buffer taken;
    for (auto* backlog = Handles<Backlog>::get(id); taken.size() < count;) {
        RELEASE_ASSERT(backlog && !backlog->pieces.isEmpty());
        size_t size = std::min(backlog->front().size(), count - taken.size());
        taken.append(backlog->front().first(size));
        backlog->skip(size);
    }
    return taken;
}
