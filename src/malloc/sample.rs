//! Picks about one block in every so many bytes, for a guard page or for the profiler. The fast path has no part in it.

use core::sync::atomic::AtomicUsize;
use core::sync::atomic::Ordering::Relaxed;

use crate::cell::Plain;
use crate::class::{self, SLABS};
use crate::options::Opt;
use crate::shard::{Block, Shard};
use crate::thread::Thread;
use crate::{bits, domain, huge, os, profile, stats};

/// The mean number of bytes between samples. 0 if nothing is sampled.
pub(crate) static RATE: AtomicUsize = AtomicUsize::new(0);

pub(crate) fn init() {
    RATE.set(match profile::is_on() {
        true => Opt::ProfileSampleRate.amount().max(1),
        false => Opt::GuardedSampleRate.amount(),
    });
}

/// Exponentially distributed, so that it can be drawn anew at any point.
fn bytes_until_sample(thread: &Thread) -> usize {
    let state = match thread.random.get() {
        0 => os::random(),
        state => state.wrapping_add(0x9e37_79b9_7f4a_7c15),
    };
    thread.random.set(state);
    let uniform = bits::mix(state) | 1;
    let zeros = uniform.leading_zeros();
    let fraction = ((uniform << zeros) << 1) as f64 / u64::MAX as f64;
    // log2(1 + x) is within 0.008 of x * (1.3466 - 0.3466 * x) from 0 to 1.
    let minus_log2 = f64::from(zeros + 1) - fraction * (1.3466 - 0.3466 * fraction);
    (minus_log2 * core::f64::consts::LN_2 * (RATE.get() - 1) as f64) as usize
}

#[cold]
pub(crate) fn allocate(
    thread: &Thread,
    shard: &'static Shard,
    size: usize,
    align: usize,
    zero: bool,
) -> Option<Block> {
    let class = class::of(size, align);
    // The next sample comes after these, whether or not the fast path hands them out.
    if class < SLABS.len() && shard.cursor(class).remaining() != 0 {
        return shard.allocate(size, align, zero);
    }
    let bit = 1 << class;
    let unsampled = match shard.sample_due.get() & bit {
        0 => bytes_until_sample(thread) / class::good_size(size),
        _ => 0,
    };
    shard.sample_due.set(shard.sample_due.get() & !bit);
    if unsampled == 0
        && let Some(block) = allocate_sampled(shard, size, align, zero)
    {
        return Some(block);
    }
    let block = shard.allocate(size, align, zero)?;
    if class < SLABS.len() && unsampled <= shard.cursor(class).remaining() {
        shard.cursor(class).limit(unsampled.saturating_sub(1));
        (shard.sample_due).set(shard.sample_due.get() | if unsampled > 0 { bit } else { 0 });
    }
    Some(block)
}

fn allocate_sampled(shard: &'static Shard, size: usize, align: usize, zero: bool) -> Option<Block> {
    // It would be a block of another size than those that its address is for.
    if shard.heap().typed.get().is_some() {
        return None;
    }
    if profile::is_on() {
        return huge::allocate(shard, size, align, zero, true);
    }
    // A guarded block is in no arena.
    if domain::ENABLED {
        return None;
    }
    let sizes = Opt::GuardedMin.amount()..=Opt::GuardedMax.amount();
    if !sizes.contains(&size) || align > os::page_size() || shard.heap().is_confined() {
        return None;
    }
    stats::GUARDED_BLOCKS.fetch_add(1, Relaxed);
    huge::allocate_guarded(shard, size, align)
}
