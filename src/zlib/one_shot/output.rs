//! Where results go.

use bun_deflate::{Error, Result, copy_prefix};

/// Above this, glibc's `memset` takes `rep stosb`, which is slower.
const FILL_LEN: usize = 2 * 1024;
/// No system has smaller pages.
const PAGE_LEN: usize = 4 * 1024;

pub enum Output<'a> {
    /// What follows the result may be overwritten too.
    Slice(&'a mut [u8]),
    /// Appends at most `limit` bytes, and none on failure. It only reallocates if they do not fit.
    Vec { vec: &'a mut Vec<u8>, limit: usize },
}

pub(super) struct Sink<'a> {
    output: Output<'a>,
    /// Where the result starts in a `Vec`.
    start: usize,
}

impl<'a> Sink<'a> {
    #[inline]
    pub(super) fn new(output: Output<'a>) -> Self {
        let start = match &output {
            Output::Slice(_) => 0,
            Output::Vec { vec, .. } => vec.len(),
        };
        Self { output, start }
    }

    pub(super) fn bytes(&mut self) -> &mut [u8] {
        match &mut self.output {
            Output::Slice(slice) => slice,
            Output::Vec { vec, .. } => vec.get_mut(self.start..).unwrap_or_default(),
        }
    }

    fn make_room(&mut self, len: usize) -> Result<()> {
        match &mut self.output {
            Output::Slice(slice) if len <= slice.len() => {}
            Output::Vec { vec, limit } if len <= *limit => {
                let (needed, most) = (self.start + len, self.start.saturating_add(*limit));
                if needed > vec.capacity() {
                    let capacity = vec.capacity().saturating_mul(2).min(most).max(needed);
                    vec.try_reserve_exact(capacity - vec.len())?;
                }
            }
            _ => return Err(Error::InsufficientSpace),
        }
        Ok(())
    }

    pub(super) fn bytes_up_to(&mut self, len: usize) -> Result<&mut [u8]> {
        self.make_room(len)?;
        if let Output::Vec { vec, .. } = &mut self.output {
            let end = self.start + len;
            // Some CPUs are slow to get new pages within `memset`.
            let added = end.saturating_sub(vec.len());
            let added = vec.spare_capacity_mut().iter_mut().take(added);
            added.step_by(PAGE_LEN).for_each(|byte| _ = byte.write(0));
            while vec.len() < end {
                vec.resize(end.min(vec.len() + FILL_LEN), 0);
            }
        }
        self.bytes().get_mut(..len).ok_or(Error::InsufficientSpace)
    }

    pub(super) fn write(&mut self, at: usize, bytes: &[u8]) -> Result<()> {
        debug_assert!(at <= self.bytes().len());
        self.make_room(at + bytes.len())?;
        let copied = copy_prefix(self.bytes().get_mut(at..).unwrap_or_default(), bytes);
        if let Output::Vec { vec, .. } = &mut self.output {
            vec.extend_from_slice(bytes.split_at(copied).1);
        }
        Ok(())
    }

    #[inline]
    pub(super) fn finish(self, written: usize) {
        if let Output::Vec { vec, .. } = self.output {
            vec.truncate(self.start + written);
        }
    }
}
