// Any code that writes a field has to restore the invariant.

#[mordant::invariant(self.at <= self.end)]
pub struct Cursor {
    at: u8,
    end: u8,
}

mod child {
    pub fn rewind(cursor: &mut super::Cursor) { //~ the invariant of `invariant_broken_by_writer::Cursor` may not hold //~ counterexample
        cursor.end = 0;
    }
}
pub use child::rewind;
