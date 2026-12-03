#!/usr/bin/env python3
"""Decodes files with `kernels/zstd_rfc.py` and libzstd. Those that are no frames are compressed first, and damaged."""

import sys
from collections import Counter
from compression import zstd
from pathlib import Path
from random import Random

from kernels import zstd_rfc as rfc

LEN_MAX, BLOCK_MAX, PADDING = 1 << 18, 1 << 17, 128
PREDEFINED = [
    (6, [4, 3, *[2] * 11, 1, 1, 1, *[2] * 9, 3, 2, *[1] * 5, *[-1] * 4]),
    (5, [*[1] * 6, 2, 2, 2, *[1] * 15, *[-1] * 5]),
    (6, [1, 4, 3, *[2] * 6, *[1] * 37, *[-1] * 7]),
]
seen, rng = Counter(), Random(0)


class Invalid(Exception):
    pass


class Misfit(Exception):
    """A stream of literals is too long or too short. libzstd does not always notice."""


def check(holds):
    if not holds:
        raise Invalid


class Bytes:
    def __init__(self, data):
        self.data = data

    def take(self, count):
        check(0 <= count <= len(self.data))
        taken, self.data = self.data[:count], self.data[count:]
        return taken

    def number(self, count):
        return int.from_bytes(self.take(count), "little")


class Stream:
    """With zeros in front."""

    def __init__(self, data):
        check(data and data[-1])
        self.data, self.position = bytes(PADDING // 8) + data, PADDING + 8 * len(data) + data[-1].bit_length() - 9

    def next(self, function, *arguments):
        """With the part that matters."""
        start = self.position // 8 - 8
        bits = rfc.Backwards(int.from_bytes(self.data[start : start + 9], "little"), self.position - 8 * start)
        result, self.position = function(bits, *arguments), 8 * start + bits.position
        return result

    def read(self, count):
        return self.next(rfc.Backwards.read, count)


def fse_table(log, counts):
    size, rare = 1 << log, [symbol for symbol, count in enumerate(counts) if count < 0]
    symbols, state = [None] * (size - len(rare)) + rare[::-1], 0
    for symbol, count in enumerate(counts):
        for _ in range(count):
            symbols[state] = symbol
            while (state := (state + (size >> 1) + (size >> 3) + 3) % size) >= size - len(rare):
                pass
    ranks, table = list(map(abs, counts)), []
    for symbol in symbols:
        table.append((symbol, rfc.transition(ranks[symbol], log)))
        ranks[symbol] += 1
    return table


def read_fse_table(src, log_max, symbols):
    bits, counts = int.from_bytes(src.data[:512], "little"), []
    log, at = 5 + (bits & 15), 4
    check(log <= log_max)
    left = 1 << log
    while left > 0:
        width = (left + 1).bit_length()
        value, short = rfc.field(bits, at, width), (1 << width) - 2 - left
        if (low := value & (1 << width - 1) - 1) < short:
            value, width = low, width - 1
        elif value != low:
            value -= short
        at, left = at + width, left - abs(value - 1)
        counts.append(value - 1)
        while value == 1 and len(counts) <= symbols:
            zeros, at = rfc.field(bits, at, 2), at + 2
            counts += [0] * zeros
            value = zeros == 3
        check(len(counts) <= symbols)
    src.take(-(-at // 8))
    return fse_table(log, counts)


def read_huffman_table(src):
    if (header := src.number(1)) >= 128:
        weights = [it for byte in src.take((header - 126) // 2) for it in divmod(byte, 16)][: header - 127]
    else:
        table = read_fse_table(part := Bytes(src.take(header)), 6, 256)
        stream, weights = Stream(part.data), []
        states = [stream.read(len(table).bit_length() - 1) for _ in range(2)]
        while stream.position >= PADDING:
            weight, (baseline, count) = table[states.pop(0)]
            states.append(baseline + stream.read(count))
            weights.append(weight)
            check(len(weights) < 255)
        weights.append(table[states[0]][0])
    total = sum(1 << it >> 1 for it in weights)
    log = total.bit_length()
    check(0 < log <= 12 and ((1 << log) - total).bit_count() == 1)
    weights.append(((1 << log) - total).bit_length())
    check(weights.count(1) >= 2)
    return [(symbol, log + 1 - it) for it, symbol in sorted(zip(weights, range(256))) for _ in range(1 << it >> 1)]


def huffman_decoded(table, data, count):
    def symbol(bits):
        it, length = table[rfc.huffman_index(bits.stream, bits.position, len(table).bit_length() - 1)]
        bits.read(length)
        return it

    stream, symbols = Stream(data), bytearray()
    while len(symbols) < count and stream.position >= PADDING:
        symbols.append(stream.next(symbol))
    if len(symbols) != count or stream.position != PADDING:
        raise Misfit
    seen["coded literals"] += count
    return symbols


def checksum(data):
    p1, p2, p3, p4, p5 = rfc.PRIMES
    words = [int.from_bytes(data[at : at + 8], "little") for at in range(0, len(data) - 7, 8)]
    lanes, whole, sum_ = [p1 + p2, p2, 0, -p1], len(words) & -4, p5
    for at in range(whole):
        lanes[at % 4] = rfc.checksum_round(lanes[at % 4], words[at] * p2)
    if whole:
        sum_ = sum(map(rfc.rotated, lanes, [1, 7, 12, 18]))
        for it in lanes:
            sum_ = (sum_ ^ rfc.checksum_round(0, it * p2)) * p1 + p4
    sum_, rest = sum_ + len(data), data[len(data) & -8 :]
    for it in words[whole:]:
        sum_ = rfc.rotated(sum_ ^ rfc.checksum_round(0, it * p2), 27) * p1 + p4
    if len(rest) >= 4:
        sum_, rest = rfc.rotated(sum_ ^ int.from_bytes(rest[:4], "little") * p1, 23) * p2 + p3, rest[4:]
    for it in rest:
        sum_ = rfc.rotated(sum_ ^ it * p5, 11) * p1
    for by, factor in [(33, p2), (29, p3), (32, 1)]:
        sum_ = (sum_ ^ rfc.field(sum_, by, 64 - by)) * factor
    return rfc.field(sum_, 0, 32)


class Frame:
    def __init__(self, history):
        self.out, self.repeats, self.huffman_table, self.fse_tables = bytearray(history), (1, 4, 8), None, [None] * 3

    def literals(self, src):
        kind, format_ = src.data[0] & 3, src.data[0] >> 2 & 3
        if kind < 2:
            count = src.number([1, 2, 1, 3][format_]) >> 3 + format_ % 2
            return src.take(1) * count if kind else src.take(count)
        size, count = divmod(src.number([3, 3, 4, 5][format_]) >> 4, 1 << [10, 10, 14, 18][format_])
        src = Bytes(src.take(size))
        self.huffman_table = read_huffman_table(src) if kind == 2 else self.huffman_table
        check(self.huffman_table)
        if not format_:
            return huffman_decoded(self.huffman_table, src.data, count)
        check(count >= 6)
        streams, share = [src.take(it) for it in [src.number(2) for _ in range(3)]] + [src.data], (count + 3) // 4
        return b"".join(map(huffman_decoded, [self.huffman_table] * 4, streams, [share] * 3 + [count - 3 * share]))

    def sequences(self, src):
        count = src.number(1)
        count = src.number(2) + 0x7F00 if count == 255 else count if count < 128 else count - 128 << 8 | src.number(1)
        if not count:
            return check(not src.data)
        modes = src.number(1)
        check(modes & 3 == 0)
        for kind, (log_max, symbols) in enumerate([(9, 36), (8, 32), (9, 53)]):
            match modes >> 6 - 2 * kind & 3:
                case 0:
                    self.fse_tables[kind] = fse_table(*PREDEFINED[kind])
                case 1:
                    self.fse_tables[kind] = [(src.number(1), (0, 0))]
                case 2:
                    self.fse_tables[kind] = read_fse_table(src, log_max, symbols)
            check(self.fse_tables[kind] and self.fse_tables[kind][0][0] < symbols)
        stream = Stream(src.data)
        states = [stream.read(len(it).bit_length() - 1) for it in self.fse_tables]
        for left in reversed(range(count)):
            codes, transitions = zip(*(table[state] for table, state in zip(self.fse_tables, states)))
            check(stream.position >= PADDING)
            yield stream.next(rfc.numbers, *codes)
            states = stream.next(rfc.next_states, *transitions) if left else None
        check(stream.position == PADDING)

    def block(self, src, len_max):
        check(len(src.data) >= 2)
        literals, out, limit = Bytes(self.literals(src)), self.out, len(self.out) + len_max
        for literal_length, offset_value, match_length in self.sequences(src):
            self.repeats = rfc.repeats_after(offset_value, literal_length, self.repeats)
            start, offset, some = len(out), self.repeats[0], literals.take(literal_length)
            check(rfc.is_valid(offset, start + literal_length) and start + literal_length + match_length <= limit)
            for index in range(literal_length + match_length):
                is_literal, at = rfc.origin(literal_length, offset, index)
                out.append(some[at] if is_literal else out[start + at])
            seen.update(
                ["sequences", f"offset value {min(offset_value, 4)}, {min(literal_length, 1)} literals or more"]
            )
            seen["overlaps"] += offset < match_length
        out += literals.data
        check(len(out) <= limit)


def decoded(data, history):
    src, frame = Bytes(data), Frame(history)
    check(src.number(4) == 0xFD2FB528)
    flags = src.number(1)
    window = None if flags & 32 else src.number(1)
    check(not flags & 8 and (window or 0) <= 21 << 3 and not src.number([0, 1, 2, 4][flags & 3]))
    size_size = [flags >> 5 & 1, 2, 4, 8][flags >> 6]
    size = src.number(size_size) + 256 * (size_size == 2)
    len_max, header = min(BLOCK_MAX, size if window is None else 8 + window % 8 << 7 + window // 8), 0
    while not header & 1:
        header = src.number(3)
        check(header & 6 != 6 and header >> 3 <= len_max and len(frame.out) <= len(history) + LEN_MAX)
        if header & 4:
            frame.block(Bytes(src.take(header >> 3)), len_max)
        else:
            frame.out += src.take(1) * (header >> 3) if header & 2 else src.take(header >> 3)
    out = frame.out[len(history) :]
    check(not size_size or len(out) == size)
    check(not flags & 4 or src.number(4) == checksum(out))
    seen["checksums"] += flags >> 2 & 1
    return out


def frames(data):
    """With what is in front of the output."""
    if (start := data.find(b"\x28\xb5\x2f\xfd")) >= 0:
        yield data[start:], b""
        return
    history, data = data[:4096].ljust(8), data[: LEN_MAX // 8]
    for level in (-3, 1, 5, 19):
        options = {zstd.CompressionParameter.compression_level: level, zstd.CompressionParameter.checksum_flag: 1}
        yield zstd.compress(data, options=options), b""
        yield zstd.compress(data, options=options, zstd_dict=zstd.ZstdDict(history, is_raw=True).as_prefix), history
        for _ in range(8):
            damaged = bytearray(zstd.compress(data[: rng.randrange(4096)], level))
            damaged[rng.randrange(len(damaged))] ^= 1 << rng.randrange(8)
            yield bytes(damaged), b""


def main():
    for path in (it for name in sys.argv[1:] for it in [Path(name), *Path(name).rglob("*")] if it.is_file()):
        for frame, history in frames(path.read_bytes()):
            prefix = zstd.ZstdDict(history, is_raw=True).as_prefix if history else None
            library = zstd.ZstdDecompressor(prefix, {zstd.DecompressionParameter.window_log_max: 31})
            try:
                expected = library.decompress(frame, LEN_MAX + 1)
            except zstd.ZstdError:
                expected = b""
            try:
                result = decoded(frame, history)
            except Invalid:
                result = None
            except Misfit:
                seen["misfits"] += 1
                continue
            if len(expected) <= LEN_MAX:
                is_same = result == (expected if library.eof else None)
                seen["different" if not is_same else "valid" if library.eof else "invalid"] += 1
                print(end="" if is_same else f"{path}: {frame.hex()}\n")
    print(*(f"{name}: {count}" for name, count in sorted(seen.items())), sep="\n")
    sys.exit(seen["different"] != 0)


if __name__ == "__main__":
    main()
