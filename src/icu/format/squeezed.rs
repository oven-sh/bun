//! What is read as a whole: literal bytes, and copies of earlier ones.

use crate::package::PADDING;
use crate::words::{Slots, take_bytes, take_number};
use core::ops::Range;

pub const MAX_ITEMS: usize = 32;
/// The number of bytes that are read at once. So many follow the commands.
const STEP: usize = command::NARROW as usize;
const _: () = assert!(STEP <= PADDING);

/// The lowest first bytes of commands. The lower bits have the length less the minimum. Literal bytes start at 0.
pub mod command {
    /// Literal bytes, each of which a zero is to follow.
    pub const NARROW: u8 = 0x10;
    /// Literal bytes, each of which the usual high byte is to follow.
    pub const USUAL: u8 = 0x20;
    /// A copy. The distance less one follows as a number.
    pub const COPY: u8 = 0x30;
    /// A copy of which more of the length follows as a number, before the distance.
    pub const LONG_COPY: u8 = 0xff;
    pub const MIN_COPY: usize = 3;
}

/// The length, the usual high byte, the commands.
#[derive(Clone, Copy)]
pub struct Squeezed<'a> {
    pub length: usize,
    high: u8,
    commands: &'a [u8],
}

impl<'a> Squeezed<'a> {
    /// What `expand` can overwrite after the end.
    pub const SLACK: usize = 2 * STEP;

    pub fn new(mut bytes: &'a [u8]) -> Self {
        Self {
            length: take_number(&mut bytes),
            high: take_bytes(&mut bytes, 1).at(0),
            commands: bytes,
        }
    }

    /// An item begins with a number below `MAX_ITEMS`.
    pub fn numbered(mut item: &'a [u8]) -> (usize, Self) {
        (take_number(&mut item), Self::new(item))
    }

    /// `out` is longer by `SLACK`.
    pub fn expand(&self, out: &mut [u8]) {
        let (mut rest, mut at) = (self.commands, 0);
        while at < self.length
            && let Some((&head, after)) = rest.split_first()
        {
            rest = after;
            if head >= command::COPY {
                let mut length = usize::from(head - command::COPY) + command::MIN_COPY;
                if head == command::LONG_COPY {
                    length += take_number(&mut rest);
                }
                let (distance, end) = (take_number(&mut rest) + 1, at + length);
                copy(out, at..end, distance);
                at = end;
            } else if let Some(&bytes) = rest.first_chunk::<STEP>()
                && let Some(target) = out.get_mut(at..).and_then(<[_]>::first_chunk_mut)
            {
                let (is_narrow, count) = (head >= command::NARROW, usize::from(head) % STEP + 1);
                let high = if head >= command::USUAL { self.high } else { 0 };
                let wide: [_; STEP] = bytes.map(|it| [it, high]);
                let target: &mut [_; 2 * STEP] = target;
                if is_narrow {
                    target.copy_from_slice(wide.as_flattened());
                } else {
                    target[..STEP].copy_from_slice(&bytes);
                }
                take_bytes(&mut rest, count);
                at += count << u32::from(is_narrow);
            } else {
                return;
            }
        }
    }
}

/// Overwrites some bytes after the copy.
#[inline(always)]
fn copy(out: &mut [u8], to: Range<usize>, mut distance: usize) {
    let mut at = to.start;
    while at < to.end
        && let Some(source) = out.get(at.wrapping_sub(distance)..)
        && let Some(&source) = source.first_chunk::<STEP>()
        && let Some(target) = out.get_mut(at..).and_then(<[_]>::first_chunk_mut)
    {
        *target = source;
        at += distance.min(STEP);
        // What repeats after so many bytes does so after twice as many.
        distance <<= u32::from(distance < STEP);
    }
}
