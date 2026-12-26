//! The part of the body of a request that the program has not taken yet. Clients could fill the tier's heap with it, so it is here.

use core::cell::{Cell, RefCell};
use core::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::collections::VecDeque;
use std::rc::Rc;

use super::calls::Call;
use super::{DONE, Id, Outcome, STATE};

/// Shorter chunks share a block.
const BLOCK_SIZE: usize = 256 * 1024;
/// From this size on, a body is not to be in memory twice while it moves.
const LARGE: usize = 8 << 20;
/// Nor is any while so many bytes wait, since all of them may end at once.
const MUCH: usize = 64 << 20;

/// The bytes of all uploads.
static WAITING: AtomicUsize = AtomicUsize::new(0);

#[derive(Default)]
pub(super) struct Upload {
    blocks: RefCell<VecDeque<Vec<u8>>>,
    size: Cell<usize>,
}

impl Drop for Upload {
    fn drop(&mut self) {
        WAITING.fetch_sub(self.size.get(), Relaxed);
    }
}

pub(super) fn size_of(id: Id) -> usize {
    STATE.uploads.get(id).map_or(0, |upload| upload.size.get())
}

pub(super) fn append(id: Id, chunk: &[u8]) {
    let upload = STATE.uploads.get(id).unwrap_or_else(|| {
        let upload = Rc::default();
        STATE.uploads.add(id, &upload);
        upload
    });
    upload.size.update(|size| size + chunk.len());
    WAITING.fetch_add(chunk.len(), Relaxed);
    let mut blocks = upload.blocks.borrow_mut();
    match blocks.back_mut() {
        Some(last) if last.len() + chunk.len() <= BLOCK_SIZE => last.extend_from_slice(chunk),
        _ => blocks.push_back(chunk.to_vec()),
    }
}

pub(super) fn size(call: &mut Call<'_>) -> Outcome {
    Some(size_of(Id(call.count())) as f64)
}

/// Moves as many of the first bytes as the array has room for.
pub(super) fn take(call: &mut Call<'_>) -> Outcome {
    let id = Id(call.count());
    let upload = STATE.uploads.get(id)?;
    let mut room = call.room();
    let is_large =
        room.len() >= LARGE || (room.len() >= BLOCK_SIZE && WAITING.load(Relaxed) >= MUCH);
    let mut blocks = upload.blocks.borrow_mut();
    while let Some(mut block) = blocks.pop_front() {
        let count = block.len().min(room.len());
        room.split_off_mut(..count)?
            .copy_from_slice(&block[..count]);
        upload.size.update(|size| size - count);
        WAITING.fetch_sub(count, Relaxed);
        if count < block.len() {
            blocks.push_front(block.split_off(count));
            return DONE;
        }
        if is_large {
            give_pages_back(block);
        }
    }
    STATE.uploads.remove(id);
    DONE
}

/// The allocator would keep them for a while.
fn give_pages_back(mut block: Vec<u8>) {
    let page = bun_alloc::page_size();
    let start = block.as_ptr().align_offset(page);
    if let Some(rest) = block.get_mut(start..) {
        // SAFETY: these whole pages are inside the block, which nothing reads any more.
        unsafe {
            libc::madvise(
                rest.as_mut_ptr().cast(),
                rest.len() / page * page,
                libc::MADV_DONTNEED,
            )
        };
    }
}

pub(super) fn free(call: &mut Call<'_>) -> Outcome {
    STATE.uploads.remove(Id(call.count()));
    DONE
}
