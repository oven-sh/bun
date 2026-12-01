//! Parts of the decoder that can be called by themselves, against the C library.
#![no_main]

use bun_zstd_decoder::{XxHash64, read_huffman_weights, read_normalized_counts};
use fuzz_compression::allocator::{fill_new_memory, place_new_memory, unguarded};
use fuzz_compression::zstd::model::Table;
use fuzz_compression::zstd::{Noise, frames, reference};
use fuzz_compression::{Choices, exact, fuzz};

fuzz!(run);

fn run(mut choices: Choices<'_>) {
    let (kind, seed) = (choices.byte(), choices.below(1 << 15));
    place_new_memory(seed as u64 % 2 * seed as u64);
    fill_new_memory(seed as u8, 1 << 16);
    let noise = &mut Noise::new(seed);
    match kind {
        ..64 => hash_in_pieces(&mut choices, noise),
        _ => descriptions(&mut choices, noise),
    }
}

fn hash_in_pieces(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (mut hash, mut all) = (XxHash64::new(), Vec::new());
    while !choices.is_empty() {
        let start = all.len();
        unguarded(|| noise.append(&mut all, choices.len(12) - 1));
        hash.update(&exact(&all[start..]));
    }
    assert_eq!(
        [hash.digest(), XxHash64::hash(&all)],
        [reference::hash(&all); 2]
    );
}

fn descriptions(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (mut src, last) = (
        unguarded(|| frames::any_weights(choices, noise).unwrap_or(vec![0])),
        choices.byte(),
    );
    while !choices.is_empty() {
        let (at, byte) = (choices.below(src.len() + 9), choices.byte());
        src.get_mut(at)
            .map(|it| *it ^= byte)
            .unwrap_or_else(|| src.push(byte));
    }
    // The C library reads some of those that are cut off.
    let is_whole = |mut src| Table::read(&mut src, 15, |_| 256).is_ok();
    let (src, mut counts) = (exact(&src), vec![9; usize::from(last) + 1]);
    let ours = read_huffman_weights(&src)
        .map(|it| (it.weights[..it.symbol_count].to_vec(), it.table_log, it.len));
    let theirs = reference::huffman_weights(&src)
        .ok()
        .filter(|it| src[0] >= 128 || is_whole(&src[1..it.2]));
    assert_eq!(ours.ok(), theirs);
    let ours = read_normalized_counts(&src[1..], &mut counts);
    let theirs = reference::normalized_counts(&src[1..], last)
        .ok()
        .filter(|_| is_whole(&src[1..]));
    assert_eq!(
        ours.ok()
            .map(|it| (counts[..=it.max_symbol].to_vec(), it.table_log, it.len)),
        theirs
    );
}
