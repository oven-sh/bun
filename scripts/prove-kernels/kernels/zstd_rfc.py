"""Parts of RFC 8878, on numbers as well as on terms of 64 bits. `zstd_reference.py` tests them."""

from prover.numbers import And, If, at, field, starts

# Section 3.1.1.3.2.1.1
LITERAL_LENGTH_BITS = [0] * 16 + [1, 1, 1, 1, 2, 2, 3, 3, 4, *range(6, 17)]
MATCH_LENGTH_BITS = [0] * 32 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, *range(7, 17)]
LITERAL_LENGTHS, MATCH_LENGTHS = starts(0, LITERAL_LENGTH_BITS), starts(3, MATCH_LENGTH_BITS)


class Backwards:
    """The bits of the number `stream` below `position`."""

    def __init__(self, stream, position):
        self.stream, self.position = stream, position

    def read(self, count):
        self.position = self.position - count
        return field(self.stream, self.position, count)


# Section 3.1.1.3.2.1.2
def numbers(bits, literal_length_code, offset_code, match_length_code):
    offset_value = (1 << offset_code) + bits.read(offset_code)
    match_length = at(MATCH_LENGTHS, match_length_code) + bits.read(at(MATCH_LENGTH_BITS, match_length_code))
    literal_length = at(LITERAL_LENGTHS, literal_length_code) + bits.read(at(LITERAL_LENGTH_BITS, literal_length_code))
    return literal_length, offset_value, match_length


def next_states(bits, literal_length, offset, match_length):
    """From the baseline and the number of bits for each."""
    a, c, b = (baseline + bits.read(count) for baseline, count in (literal_length, match_length, offset))
    return a, b, c


# Section 3.1.1.5
def repeats_after(offset_value, literal_length, repeats):
    """The first is the offset of the sequence. 0 is not valid."""
    first, second, third = repeats
    which = If(offset_value > 3, 0, offset_value + If(literal_length == 0, 1, 0))
    offset = at([offset_value - 3, first, second, third, If(first == 0, 0, first - 1)], which)
    return offset, If(which == 1, second, first), If(And(which >= 1, which <= 2), third, second)


# Section 3.1.1.4
def is_valid(offset, history_length):
    """With what is in front of the match."""
    return And(offset >= 1, offset <= history_length)


def origin(literal_length, offset, index):
    """Whether a byte is a literal, and where it is from. All is counted from the start of the sequence."""
    return index < literal_length, If(index < literal_length, index, index - offset)


# Section 4.1.1
def transition(rank, log):
    """The baseline and the number of bits. The states of a symbol count up from how many it has."""
    count = sum(If(rank < 1 << log >> it, 1, 0) for it in range(10))
    return (rank << count) - (1 << log), count


# Section 4.2.2
def huffman_index(stream, position, log):
    """Into a table of symbols and the lengths of their codes."""
    return field(stream, position - log, log)


# XXH64
PRIMES = 0x9E3779B185EBCA87, 0xC2B2AE3D27D4EB4F, 0x165667B19E3779F9, 0x85EBCA77C2B2AE63, 0x27D4EB2F165667C5


def rotated(value, by):
    return field(value, 0, 64 - by) << by | field(value, 64 - by, by)


def checksum_round(lane, product, first_prime=PRIMES[0]):
    """With the product of a word and the second prime."""
    return field(rotated(lane + product, 31) * first_prime, 0, 64)
