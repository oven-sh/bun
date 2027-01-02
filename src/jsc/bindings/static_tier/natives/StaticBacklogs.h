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
            // One byte more would put it into a class of blocks that are a quarter larger.
            size_t fitting = std::min(bytes.size(), leastShared - last.size());
            last.append(bytes.first(fitting));
            // It is complete, and needs no spare room.
            if (last.size() == leastShared)
                last = Buffer(last.span());
            if (fitting < bytes.size())
                add(bytes.subspan(fitting));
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
    void skip(size_t count)
    {
        for (skipped += count; !pieces.isEmpty() && skipped >= pieces.first()->bytes.size();)
            skipped -= pieces.takeFirst()->bytes.size();
        // The rest may wait for long.
        if (Bytes rest = front(); skipped > rest.size() && pieces.first().use_count() == 1) {
            auto piece = std::make_shared<Piece>();
            piece->bytes = Buffer(rest);
            pieces.first() = WTF::move(piece), skipped = 0;
        }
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
        iovec parts[16];
        msghdr message {};
        message.msg_iov = parts;
        size_t size = 0;
        for (size_t from = backlog->skipped; auto& piece : backlog->pieces) {
            auto bytes = piece->bytes.mutableSpan().subspan(std::exchange(from, 0));
            parts[message.msg_iovlen] = { bytes.data(), bytes.size() }, size += bytes.size();
            if (std::cmp_equal(++message.msg_iovlen, std::size(parts)))
                break;
        }
        int64_t count = checked([&] { return isSocket ? sendmsg(fd, &message, MSG_NOSIGNAL) : writev(fd, parts, message.msg_iovlen); });
        if (count < 0)
            return count == -EAGAIN && total ? total : count;
        backlog->skip(count), total += count;
        if (std::cmp_less(count, size) || backlog->pieces.isEmpty())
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
