//! The part of the body of a request that the program has not taken yet. Clients could fill the tier's heap with it, so it is here.

use core::cell::{Cell, RefCell};
use core::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::collections::VecDeque;
use std::rc::Rc;

use super::calls::Call;
use super::{DONE, Id, Outcome, STATE};

/// Shorter chunks share a block.
const BLOCK_SIZE: usize = 256 * 1024;

unsafe extern "C" {
    fn Bun__StaticServer__handOver(to: *mut u8, from: *mut u8, count: usize, all: usize);
}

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
    // All of them may end at once.
    let all = WAITING.load(Relaxed);
    let mut blocks = upload.blocks.borrow_mut();
    while let Some(mut block) = blocks.pop_front() {
        let count = block.len().min(room.len());
        let to = room.split_off_mut(..count)?;
        // SAFETY: both have so many bytes.
        unsafe { Bun__StaticServer__handOver(to.as_mut_ptr(), block.as_mut_ptr(), count, all) };
        upload.size.update(|size| size - count);
        WAITING.fetch_sub(count, Relaxed);
        if count < block.len() {
            blocks.push_front(block.split_off(count));
            return DONE;
        }
    }
    STATE.uploads.remove(id);
    DONE
}

pub(super) fn free(call: &mut Call<'_>) -> Outcome {
    STATE.uploads.remove(Id(call.count()));
    DONE
}
