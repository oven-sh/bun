//! What the text of a unit is made of. It is read where it is.

use crate::code::{Code, code_of};
use crate::words::{Words, take_bytes, take_number};

/// An entry below `FIRST_OPERATION` is a piece of text: the offset, whether it ends the string, the length less one.
pub mod entry {
    pub const OFFSET_SHIFT: u32 = 4;
    pub const ENDS: u16 = 1 << 3;
    pub const MAX_LENGTH: usize = 8;
    pub const FIRST_OPERATION: u16 = 0xff00;
}

/// The cell of a model has the fields in this order.
pub struct Model<'a> {
    /// A bit for each class of leaves that the unit does not have.
    pub(crate) lacks: u64,
    /// If not 0, it has been left out before each trail surrogate.
    pub(crate) lead: u16,
    /// For the entry that begins a string, and for the others.
    pub(crate) codes: [Code; 2],
    /// The entries, then the text. It extends beyond the cell.
    pub(crate) words: Words<'a>,
}

impl<'a> Model<'a> {
    pub fn new(mut cell: &'a [u8]) -> Self {
        let lacks = take_bytes(&mut cell, 8).first_chunk().copied();
        let lead = take_number(&mut cell) as u16;
        let first_values = [0, take_number(&mut cell)];
        let codes = first_values.map(|first_value| {
            let lengths = take_number(&mut cell);
            code_of(take_bytes(&mut cell, lengths), first_value)
        });
        Self {
            lacks: u64::from_le_bytes(lacks.unwrap_or_default()),
            lead,
            codes,
            words: Words::of(cell),
        }
    }
}
