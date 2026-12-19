use bun_core::ZStr;

/// Arg-iterator surface. Implemented by `OsIterator` and `SliceIterator`.
pub trait ArgIter<'a> {
    fn next(&mut self) -> Option<&'a [u8]>;
    /// Remaining unconsumed args.
    fn remain(&self) -> impl ExactSizeIterator<Item = &'a [u8]>;
    /// Returns true if the arg that `next` returned last came from `BUN_OPTIONS`.
    fn last_is_from_bun_options(&self) -> bool {
        false
    }
}

/// An argument iterator which iterates over a slice of arguments.
/// This implementation does not allocate.
pub struct SliceIterator<'a> {
    pub(crate) remain: &'a [&'a [u8]],
}

impl<'a> SliceIterator<'a> {
    pub fn new(words: &'a [&'a [u8]]) -> SliceIterator<'a> {
        SliceIterator { remain: words }
    }

    pub(crate) fn next(&mut self) -> Option<&'a [u8]> {
        self.remain.split_off_first().copied()
    }
}

impl<'a> ArgIter<'a> for SliceIterator<'a> {
    #[inline]
    fn next(&mut self) -> Option<&'a [u8]> {
        SliceIterator::next(self)
    }
    #[inline]
    fn remain(&self) -> impl ExactSizeIterator<Item = &'a [u8]> {
        self.remain.iter().copied()
    }
}

/// An argument iterator which wraps the ArgIterator in ::std.
/// On windows, this iterator allocates.
pub struct OsIterator {
    // `remain` borrows the process-global argv, so nothing is allocated per-call.
    pub(crate) remain: &'static [&'static ZStr],
    preset: &'static [&'static [u8]],
}

impl OsIterator {
    pub(crate) fn init(preset: &'static [&'static [u8]]) -> OsIterator {
        let mut remain = bun_core::argv().as_slice();
        // Consume argv[0] (the executable path).
        let _ = remain.split_off_first();
        OsIterator { remain, preset }
    }

    pub(crate) fn next(&mut self) -> Option<&'static [u8]> {
        (self.preset.split_off_first().copied())
            .or_else(|| Some(self.remain.split_off_first()?.as_bytes()))
    }
}

impl ArgIter<'static> for OsIterator {
    #[inline]
    fn next(&mut self) -> Option<&'static [u8]> {
        OsIterator::next(self)
    }
    #[inline]
    fn remain(&self) -> impl ExactSizeIterator<Item = &'static [u8]> {
        self.remain.iter().map(|arg| arg.as_bytes())
    }
    fn last_is_from_bun_options(&self) -> bool {
        // The order is argv[0], then the `BUN_OPTIONS` tokens, then what the user typed.
        bun_core::argv().len() - self.remain.len() <= 1 + bun_core::bun_options_argc()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slice_iterator() {
        let args: &[&[u8]] = &[b"A", b"BB", b"CCC"];
        let mut iter = SliceIterator { remain: args };

        for a in args {
            let b = SliceIterator::next(&mut iter);
            debug_assert!(*a == b.unwrap());
        }
    }
}
