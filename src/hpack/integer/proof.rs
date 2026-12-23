//! RFC 7541 §5.1, with at most five octets after the prefix.

use mordant_ghost::*;

fn all_ones(prefix_bits: u32) -> u8 {
    u8::MAX >> (8 - prefix_bits)
}

fn continues(octets: Seq<u8>, count: Int) -> bool {
    count <= octets.len() && forall(0, count, |at| octets[at] >= 128)
}

/// Seven bits of each of the first `count` octets, least significant first.
fn sum(octets: Seq<u8>, count: Int) -> Int {
    let group = |at: Int| {
        if at < count && at < octets.len() {
            int(octets[at] % 128)
        } else {
            int(0)
        }
    };
    let high = group(int(3)) + 128 * group(int(4));
    group(int(0)) + 128 * (group(int(1)) + 128 * (group(int(2)) + 128 * high))
}

pub(super) fn decodes(
    first: u8,
    prefix_bits: u32,
    octets: Seq<u8>,
    found: Option<usize>,
    rest: Seq<u8>,
) -> bool {
    let (full, used) = (all_ones(prefix_bits), octets.len() - rest.len());
    let prefix = first & full;
    0 <= used
        && rest.same(&octets.skip(used))
        && match found {
            Some(value) if prefix < full => value == usize::from(prefix) && used == 0,
            Some(value) => {
                (1 <= used && used <= 5 && continues(octets, used - 1) && octets[used - 1] < 128)
                    && int(value) == int(full) + sum(octets, used)
            }
            None => prefix == full && continues(octets, used) && (used == 5 || rest.len() == 0),
        }
}
