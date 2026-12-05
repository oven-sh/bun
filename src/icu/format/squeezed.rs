//! Items that are read as a whole, and rarely: literal bytes, and copies of earlier ones.

use crate::words::{Slots, take_bytes, take_number};
use core::ops::Range;

pub const MAX_ITEMS: usize = 32;

/// The lowest first bytes of commands. The lower bits have the length less the minimum. Literal bytes start at 0.
pub mod command {
    /// Literal bytes, each of which a zero is to follow.
    pub const NARROW: u8 = 0x20;
    /// A copy. The distance less one follows as a number.
    pub const COPY: u8 = 0x40;
    /// A copy of which more of the length follows as a number, before the distance.
    pub const LONG_COPY: u8 = 0xff;
    pub const MIN_COPY: usize = 3;
}

/// The number of the item, below `MAX_ITEMS`, the length, the commands.
#[derive(Clone, Copy)]
pub struct Squeezed<'a> {
    pub number: usize,
    pub length: usize,
    commands: &'a [u8],
}

impl<'a> Squeezed<'a> {
    pub fn new(mut bytes: &'a [u8]) -> Self {
        Self {
            number: take_number(&mut bytes),
            length: take_number(&mut bytes),
            commands: bytes,
        }
    }

    /// `out` has the length of the item.
    pub fn expand(&self, out: &mut [u8]) {
        let (mut rest, mut at) = (self.commands, 0);
        while at < out.len()
            && let Some((&head, after)) = rest.split_first()
        {
            rest = after;
            if head >= command::COPY {
                let mut length = usize::from(head - command::COPY) + command::MIN_COPY;
                if head == command::LONG_COPY {
                    length += take_number(&mut rest);
                }
                let (distance, end) = (take_number(&mut rest) + 1, at + length);
                copy(out, at..end.min(out.len()), distance);
                at = end;
            } else {
                let is_narrow = head >= command::NARROW;
                for &byte in take_bytes(&mut rest, usize::from(head % command::NARROW) + 1) {
                    out.put(at, byte);
                    at += 1;
                    if is_narrow {
                        out.put(at, 0);
                        at += 1;
                    }
                }
            }
        }
    }
}

/// Overwrites some bytes after the copy.
#[inline(always)]
fn copy(out: &mut [u8], to: Range<usize>, mut distance: usize) {
    const STEP: usize = 16;
    let mut at = to.start;
    while at < to.end {
        let from = at.wrapping_sub(distance);
        if let Some(&source) = out.get(from..).and_then(<[_]>::first_chunk::<STEP>)
            && let Some(target) = out.get_mut(at..).and_then(<[_]>::first_chunk_mut)
        {
            *target = source;
            at += distance.min(STEP);
            // What repeats after so many bytes does so after twice as many.
            distance <<= u32::from(distance < STEP);
        } else {
            out.put(at, out.at(from));
            at += 1;
        }
    }
}
