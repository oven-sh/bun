#!/usr/bin/env python3
"""Changes to the Brotli decoder with which stale bytes of the window matter. The proofs have to notice each."""

import sys

from kernels.brotli_window import World, module
from prove import report
from prove_ir import Proof
from prover.ir.engine import lines_of

# The file, the function whose proof fails, and what to replace.
LEAKS = """
ring_buffer whole | output.truncate(self.origin + self.position) | output.truncate(self.origin + self.position + 1)
ring_buffer appending | let kept = total.min(self.window_size); | let kept = total.min(self.window_size - 32);
ring_buffer appending | flushed: kept as isize, | flushed: kept as isize - 1,
ring_buffer appending | self.full_at += kept - total % kept; | self.full_at += 2 * kept;
ring_buffer run_on | self.size + SPOILT | self.size + SLACK
ring_buffer decode_commands | if self.wrapped { self.lap() } | if self.has_final_size() { self.lap() }
ring_buffer run_on | self.bytes.truncate(self.position); | self.bytes.truncate(self.position.saturating_sub(1));
ring_buffer run_on | self.position -= unreachable; | self.position -= unreachable / 2;
ring_buffer make_room | self.bytes.get(..len).ok_or | self.bytes.get(..lent.start).ok_or
ring_buffer run_on | self.flushed -= lap as isize; | self.flushed -= 2 * lap as isize - SLACK as isize;
ring_buffer run_on | self.position.checked_sub(self.lap()) | self.position.checked_sub(self.size)
ring_buffer run_on | self.position += bytes.len(); | self.position += room;
ring_buffer run_on | length.min(distance - target) | length.min(distance)
ring_buffer run_on | get(start..self.position.min(self.full_at)) | get(start..self.limit())
ring_buffer run_on | self.full_at += self.size; | self.full_at += 2 * self.size;
ring_buffer run_on | self.is_full() && self.has_final_size() | self.is_full()
ring_buffer buffer_rs_copy | distance < CHUNK || length | distance < CHUNK - 1 || length
ring_buffer buffer_rs_copy | length <= 2 * CHUNK { | length <= 2 * CHUNK + 1 {
ring_buffer commands_rs_copy | if length <= CHUNK => | if length <= CHUNK + 1 =>
ring_buffer repeat | (1 << (8 * period)) - 1 | (2 << (8 * period)) - 1
ring_buffer repeat | let part = whole_periods.min( | let part = (whole_periods + 1).min(
ring_buffer repeat | CHUNK - CHUNK % period | CHUNK + 1 - CHUNK % period
mod run_on | self.ring.is_full() || self.ring.is_lent() | self.ring.is_lent()
mod run_on | if !self.ring.has_final_size() => {} | => {}
mod run_on | max_backward_distance(window_bits); | max_backward_distance(window_bits + 1);
mod swap | State::Done) && !self.has_more_output() | State::Done)
mod swap | State::StreamHeader | State::Done) | State::StreamHeader | State::MetaBlockHeader)
mod rs_decompress | self.state = State::Failed(error); |
mod appending | self.whole_window).is_err() { | self.whole_window).is_err() && len == 0 {
commands carefully | back.wrapping_sub(1) < position.min( | back.wrapping_sub(2) < position.min(
commands carefully | position + length < copy_limit | position + length < copy_limit + SOME
commands carefully | end.min(tables.ring_limit) | end.min(tables.ring_limit + SOME)
commands commands_rs_copy | .min(self.position + tables.last_lap) | .max(self.position + tables.last_lap)
commands commands_rs_copy | (0, length - before_wrap) | (1, length - before_wrap)
commands commands_rs_copy | self.position += written | self.position += length.max(written)
commands few | (before(1), before(2)) | (before(1), before(0))
commands fast | tables.last_lap, tables.meta_block_end]; | ring.len() - 64, tables.meta_block_end];
commands select | max_backward_distance: tables.max_backward_distance, | max_backward_distance: tables.last_lap,
commands many | progress.position = start; | progress.position = start + 1;
commands/lanes lanes | (*position + rest.len(), end) | (*position + count, end)
commands/lanes lanes | bytes.get(..at)? | bytes.get(..at + 1)?
commands/portable rs_run_ | length <= WIDE_CHUNK && length <= back | length <= WIDE_CHUNK
commands/portable rs_run_ | return end - 1 - rest.len() | return end - rest.len()
commands/portable rs_run_ | position.wrapping_sub(2) | position.wrapping_sub(1)
../transform word | if length > first.len() { | if length > first.len() + 1 {
../transform word | if at >= length { | if at > length {
"""


def objection(file, function, old, new):
    lines_of.cache_clear()
    w = World(module("x64", f"decoder/{file}.rs".replace("decoder/../", ""), (old, new.replace("SOME", "600"))))
    return next((it for name in w.specs if function in name for it in Proof(w.kernel(name)).failures()), None)


def unnoticed():
    for line in LEAKS.strip().split("\n"):
        place, *change = (line + " ").split(" | ")
        found = objection(
            *place.split(), " | ".join(change[: len(change) // 2]), " | ".join(change[len(change) // 2 :])
        )
        print(f"{line}: {found}", flush=True)
        if not found:
            yield line


sys.exit(not report("all leaks are noticed", unnoticed()))
