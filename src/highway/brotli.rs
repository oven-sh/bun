//! The kernels of `bun_brotli`, from src/jsc/bindings/highway_brotli.cpp.

unsafe extern "C" {
    fn highway_brotli_find_switches(
        symbols: *const u16,
        steps: usize,
        stride: usize,
        costs: *const [u16; 16],
        alphabet_size: usize,
        groups: usize,
        switch_cost: u16,
        bits: *mut [u16; 2],
    );

    fn highway_brotli_sort_leaves(leaves: *const u64, count: usize, sorted: *mut u64) -> bool;

    fn highway_brotli_short_codes(
        bytes: *const u8,
        last_start: u32,
        ring_mask: u32,
        position: u32,
        pair: u16,
        distances: &[i32; 4],
    ) -> u32;

    fn highway_brotli_find_matches(
        ring: *const u8,
        size: usize,
        chunk: &Chunk,
        rungs: *mut Rung,
        rung_count: usize,
        tables: *mut u64,
        scratch: &mut [u64; MATCH_SCRATCH],
        starts: &mut [Matches; MATCH_RING],
    );

    fn highway_brotli_differences(a: *const u8, b: *const u8) -> u32;

    /// A bit for each byte. Lowercase letters of `word` have the bits of `changes` flipped.
    #[link_name = "highway_brotli_differences_in_case"]
    pub safe fn differences_in_case(word: &[u8; 32], changes: &[u8; 32], bytes: &[u8; 32]) -> u32;

    /// A bit for each of `all` that has one of `tags` above its two low bits.
    #[link_name = "highway_brotli_tagged"]
    pub safe fn tagged(all: &[u16; 16], tags: &[u16; 5]) -> u32;

    /// Lowers `costs` to `base` plus `added` plus the last of `first`.
    #[link_name = "highway_brotli_lower"]
    pub safe fn lower(
        costs: &mut [i32; 16],
        added: &[i32; 16],
        // `i32::MAX` or 0.
        barred: &[i32; 16],
        first: &[i32; 4],
        base: i32,
        // With -1 instead of 0, the first three of `costs` have their own in `first`.
        is_first: i32,
    );

    #[link_name = "highway_brotli_all_above"]
    pub safe fn all_above(costs: &[i32; 8], limit: i32) -> bool;

    /// With its index in place of the three low bits. See [`lower`].
    #[link_name = "highway_brotli_least_sum"]
    pub safe fn least_sum(a: &[i32; 8], b: &[i32; 8], barred: &[i32; 8]) -> i32;

    /// Returns a bit for each position from `first` on where no match is long `enough`.
    #[link_name = "highway_brotli_spread_matches"]
    pub safe fn spread_matches(
        // Get cleared.
        starts: &mut [Matches; 64],
        // Get the largest so far, going on from their last.
        matches: &mut [Matches; 64],
        first: i32,
        enough: i32,
        // The longest length, above every other of 8 bits for a match that is longer than those before.
        summaries: &mut [u32; 64],
    ) -> u64;

    /// What becomes of counts with `added` more, or less where `signs` has all bits.
    #[link_name = "highway_brotli_tally"]
    pub safe fn tally(
        // The counts, and about `16 * count * log2(count)` if that is below 2^29.
        old: &[[u32; 8]; 2],
        added: u32,
        signs: &[u32; 8],
        // No count has other bits. `0x7FFF` saves time.
        mask: u32,
        products: &mut [u32; 8],
        sums: &mut Sums,
    );

    /// For the next counts of one histogram, each of which goes to another lane.
    #[link_name = "highway_brotli_sum_up"]
    pub safe fn sum_up(counts: &[u32; 8], mask: u32, sums: &mut Sums);

    /// Replaces `costs`, which are in sixteenths of a bit. See [`tally`].
    #[link_name = "highway_brotli_reprice"]
    pub safe fn reprice(
        sums: &mut Sums,
        // For the total.
        more: u32,
        more_eights: u32,
        description: &Description,
        signs: &[u32; 8],
        mask: u32,
        costs: &mut [i32; 8],
        added: &mut [i32; 8],
    );

    /// From 1 to 24 bits, with 5 after the point, but at least `absent` for a count of zero.
    #[link_name = "highway_brotli_block_costs"]
    pub safe fn block_costs(
        counts: &[u32; 8],
        priors: &[u32; 8],
        // To the left for the counts, and to the right for the priors.
        shifts: &[u32; 2],
        log2_total: i32,
        absent: i32,
        costs: &mut [i32; 8],
    );

    #[link_name = "highway_brotli_fill"]
    pub safe fn fill(costs: &mut [i32; 64], cost: i32);

    /// A bit for each of `""`, `" "`, `"."`, `"e "`, `"s "`, `", "`, `" the "` and `".com/"`, if `starts` has it after that.
    #[link_name = "highway_brotli_mark_prefixes"]
    pub safe fn mark_prefixes(bytes: &[u8; 68], starts: &[u8; 69], prefixes: &mut [u8; 64]);

    /// Returns two bits for each that stays the same.
    #[link_name = "highway_brotli_replace_matches"]
    pub safe fn replace_matches(known: &mut Matches, matches: &Matches) -> u32;

    /// The first one, or 32.
    #[link_name = "highway_brotli_short_code_for"]
    pub safe fn short_code_for(distance: i32, last_distances: &[i32; 4]) -> u32;

    /// Copies `values`, after `first` if it `is_new`.
    #[link_name = "highway_brotli_push_front"]
    pub safe fn push_front(values: &[i32; 4], first: i32, is_new: bool, to: &mut [i32; 4]);
}

#[cfg(any(miri, feature = "test_support"))]
mod plain;
#[cfg(any(miri, feature = "test_support"))]
pub use plain::*;

// Costs have 15 bits after the point, the low 11 of which are zero.
#[cfg(not(any(miri, feature = "test_support")))]
unsafe extern "C" {
    /// From 1 to 13 bits for `counts + priors * factors`, plus `extra`, in two rows.
    #[link_name = "highway_brotli_symbol_costs"]
    pub safe fn symbol_costs(
        counts: &[f32; 8],
        priors: &[f32; 8],
        factors: &[f32; 2],
        log2_totals: &[i32; 4],
        extra: &[i32; 2],
        costs: &mut [i32; 8],
    );

    /// With the extra bits, from what the symbols for the 24 copy codes cost.
    #[link_name = "highway_brotli_copy_costs"]
    pub safe fn copy_costs(
        low: &[i32; 8],
        middle: &[i32; 8],
        high: &[i32; 8],
        // For all, and for `high`.
        extra: &[i32; 2],
        by_code: &mut [i32; 24],
        // From 2 on.
        by_length: &mut [i32; 128],
    );

    #[link_name = "highway_brotli_sum_of_counts"]
    pub safe fn sum_of_counts(counts: &[u16; 256]) -> u32;

    /// Scales `2 * (counts + ahead) + floor`. `counts` lose a quarter if `faded` has all bits.
    #[link_name = "highway_brotli_literal_priors"]
    pub safe fn literal_priors(
        counts: &mut [u16; 256],
        ahead: &[u32; 256],
        floor: u32,
        shift: u32,
        scale: u16,
        faded: u16,
        priors: &mut [u16; 256],
    );

    /// In sixteenths, in the top 8 bits.
    #[link_name = "highway_brotli_log2_totals"]
    pub safe fn log2_totals(totals: &[u32; 64], more: u32, bias: i32, logs: &mut [u32; 64]);

    /// From 1 to 12 bits, in place of one of [`log2_totals`] plus a count with 9 bits after the point.
    #[link_name = "highway_brotli_literal_costs"]
    pub safe fn literal_costs(costs: &mut [i32; 8], sums: &mut [i32; 8]);

    /// Of the sequences in UTF-8 that start in the first 48 bytes, but for control characters. Surrogates count.
    #[link_name = "highway_brotli_text_length"]
    pub safe fn text_length(bytes: &[u8; 51]) -> u32;
}

/// What the costs of histograms depend on.
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Sums {
    pub total: [u32; 8],
    pub products: [u32; 8],
    pub used: [u32; 8],
    pub largest: [u32; 8],
    /// A bit for each eight literals, if there ever was one of them.
    pub eights: [u32; 8],
}

/// What the description of a prefix code costs, with 12 bits after the point.
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Description {
    pub fixed: u32,
    pub per_symbol: u32,
    /// Also per symbol, times the logarithms of the share of the alphabet and of the average count.
    pub sparse: u32,
    pub uneven: u32,
    /// Plus 127, with 8 bits after the point.
    pub log2_size: u32,
    /// The alphabet counts as so much more than the eights that are in use.
    pub nearby: u32,
}

/// Adds up what `symbols` cost in each histogram. After each `stride`, one can take over the sum of the cheapest for `switch_cost`.
#[inline(always)]
pub fn find_switches(
    symbols: &[u16],
    stride: usize,
    // For each symbol of the alphabet, and for each of the `groups` of histograms.
    costs: &[[u16; 16]],
    groups: usize,
    switch_cost: u16,
    // For each stride and group, the histograms that take over, and the cheapest ones.
    bits: &mut [[u16; 2]],
) {
    let steps = symbols.len() / stride;
    assert!((1..=4).contains(&groups) && groups <= costs.len() && steps <= bits.len() / groups);
    // SAFETY: the kernel limits the symbols to the alphabet, and writes `groups` pairs for each step (asserted above).
    unsafe {
        highway_brotli_find_switches(
            symbols.as_ptr(),
            steps,
            stride,
            costs.as_ptr(),
            costs.len() / groups,
            groups,
            switch_cost,
            bits.as_mut_ptr(),
        );
    }
}

/// `kMaxSymbols` in highway_brotli.cpp.
const MAX_SYMBOLS: usize = 704;

/// How many elements after the leaves the kernel may copy to the same index: `kLeafGroup` in highway_brotli.cpp.
pub const LEAF_SLACK: usize = 16;

/// Stably sorts the first `count` of `leaves` by their high halves, unless one is above 32766 or a slice is too short.
#[inline(always)]
pub fn sort_leaves(leaves: &[u64], count: usize, sorted: &mut [u64]) -> bool {
    count <= MAX_SYMBOLS
        && count + LEAF_SLACK <= leaves.len().min(sorted.len())
        // SAFETY: the kernel has room for `count` leaves, and limits its indices to `count + LEAF_SLACK - 1`.
        && unsafe {
            highway_brotli_sort_leaves(leaves.as_ptr(), count, sorted.as_mut_ptr())
        }
}

/// A bit for each of the 16 short distance codes that may lead from `position` to `pair`.
#[inline(always)]
pub fn short_codes(
    ring: &[u8],
    ring_mask: u32,
    position: u32,
    pair: [u8; 2],
    last_distances: &[i32; 4],
) -> u32 {
    let Some(last_start) = ring.len().checked_sub(8) else {
        return 0xFFFF;
    };
    // SAFETY: the kernel reads 8 bytes from `last_start` at most.
    unsafe {
        highway_brotli_short_codes(
            ring.as_ptr(),
            last_start as u32,
            ring_mask,
            position,
            u16::from_le_bytes(pair),
            last_distances,
        )
    }
}

/// A bit for each of the 32 bytes from `a` and from `b` on. All of them if there are not so many.
#[inline(always)]
pub fn differences(bytes: &[u8], a: u32, b: u32) -> u32 {
    if a.max(b) as usize + 32 > bytes.len() {
        core::hint::cold_path();
        return u32::MAX;
    }
    let at = |index: u32| bytes.as_ptr().wrapping_add(index as usize);
    // SAFETY: the kernel reads 32 bytes from both.
    unsafe { highway_brotli_differences(at(a), at(b)) }
}

/// `kRungs`, `kChunk`, `kRing` and the size of `Work` in highway_brotli.cpp.
pub const MAX_RUNGS: usize = 7;
pub const MATCH_CHUNK: usize = 512;
pub const MATCH_RING: usize = 1024;
pub const MATCH_SCRATCH: usize = 11270;

/// For each class of distances, `(end << 39) - (distance << 9) + length`.
pub type Matches = [i64; 4];

/// A table of the last two positions for each hash.
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Rung {
    /// Of what is hashed.
    pub length: u32,
    /// From 0 to 4 for all positions, a third, a fifth, a ninth, and half of that.
    pub level: u32,
    /// Among the tables, the first number of which is for none.
    pub start: u32,
    pub size_bits: u32,
    /// The positions before it are in the table, or never will be.
    pub next: u32,
}

#[repr(C)]
pub struct Chunk {
    pub ring_mask: u32,
    pub from: u32,
    pub to: u32,
    /// Matches are between these two.
    pub floor: u32,
    pub end: u32,
    /// What the ends of [`Matches`] are counted from.
    pub origin: u32,
    /// With 0, the positions are only noted.
    pub max_distance: u32,
    /// What is left of 32 bits tells hashes apart.
    pub position_bits: u32,
    /// The largest distance of each but the last.
    pub classes: [i32; 3],
}

/// Raises `starts`, which are by position, to the matches that go through the chunk. They start up to 32 bytes before, and are cut after 352 more.
#[inline(always)]
pub fn find_matches(
    ring: &[u8],
    chunk: &Chunk,
    rungs: &mut [Rung],
    tables: &mut [u64],
    scratch: &mut [u64; MATCH_SCRATCH],
    starts: &mut [Matches; MATCH_RING],
) {
    assert!(ring.len() >= 64);
    assert!(chunk.to.wrapping_sub(chunk.from) as usize <= MATCH_CHUNK && chunk.position_bits < 32);
    assert!((1..=MAX_RUNGS).contains(&rungs.len()) && rungs.is_sorted_by_key(|rung| rung.length));
    assert!(rungs.iter().all(|rung| {
        (3..=128).contains(&rung.length)
            && rung.level <= 4
            && (1..32).contains(&rung.size_bits)
            && rung.start as usize + (1 << rung.size_bits) <= tables.len().min(1 << 32)
    }));
    // SAFETY: the kernel limits its indices into `ring` and `starts`. The others are within what is asserted above.
    unsafe {
        highway_brotli_find_matches(
            ring.as_ptr(),
            ring.len(),
            chunk,
            rungs.as_mut_ptr(),
            rungs.len(),
            tables.as_mut_ptr(),
            scratch,
            starts,
        );
    }
}
