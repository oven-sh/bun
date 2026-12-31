//! Unix-epoch nanosecond timestamps derived from the monotonic clock plus an
//! `epoch - monotonic` offset. The offset is re-measured when a new trace
//! starts in this process (at most once a second), so a clock step, NTP
//! `makestep` or a suspend — after which CLOCK_MONOTONIC and CLOCK_REALTIME
//! have drifted apart — is picked up by the next trace instead of skewing
//! every later span for the life of the process. The offset is process-wide,
//! so a span open *across* such a step sees the old offset at start and the
//! new one at end: its exported duration is off by the step (the encoder
//! clamps end >= start), the same exposure `@opentelemetry/sdk-trace-base`
//! has by deriving its offset from `Date.now()` per span. Everything else —
//! export deadlines, retry backoff — is a duration and uses [`MonoInstant`].

use core::sync::atomic::{AtomicU64, Ordering};
use core::time::Duration;

/// `epoch_ns - mono_ns` (wrapping); 0 = not yet measured.
static OFFSET: AtomicU64 = AtomicU64::new(0);
/// Monotonic time of the last re-measure.
static ANCHORED_AT: AtomicU64 = AtomicU64::new(0);
const REANCHOR_INTERVAL_NS: u64 = 1_000_000_000;

#[inline]
fn mono_ns() -> u64 {
    bun_core::Timespec::now(bun_core::TimespecMockMode::ForceRealTime).ns()
}

/// A CLOCK_MONOTONIC reading; only comparable with other `MonoInstant`s.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct MonoInstant(u64);

impl MonoInstant {
    #[cfg(test)]
    pub(crate) const FAR_FUTURE: MonoInstant = MonoInstant(u64::MAX);

    #[inline]
    pub fn now() -> MonoInstant {
        MonoInstant(mono_ns())
    }

    /// Saturating `self - earlier`.
    #[inline]
    pub fn since(self, earlier: MonoInstant) -> Duration {
        Duration::from_nanos(self.0.saturating_sub(earlier.0))
    }

    /// Time left until `self` from now (zero if passed).
    #[inline]
    pub fn remaining(self) -> Duration {
        self.since(MonoInstant::now())
    }
}

impl core::ops::Add<Duration> for MonoInstant {
    type Output = MonoInstant;
    #[inline]
    fn add(self, d: Duration) -> MonoInstant {
        MonoInstant(
            self.0
                .saturating_add(u64::try_from(d.as_nanos()).unwrap_or(u64::MAX)),
        )
    }
}

#[cold]
fn measure(mono: u64) -> u64 {
    let epoch_ns = bun_core::time::nano_timestamp() as u64;
    let off = epoch_ns.wrapping_sub(mono).max(1);
    OFFSET.store(off, Ordering::Relaxed);
    ANCHORED_AT.store(mono.max(1), Ordering::Relaxed);
    off
}

/// Nanoseconds since the Unix epoch.
#[inline]
pub fn now_unix_nanos() -> u64 {
    let mono = mono_ns();
    let mut off = OFFSET.load(Ordering::Relaxed);
    if off == 0 {
        off = measure(mono);
    }
    mono.wrapping_add(off).max(1)
}

/// [`now_unix_nanos`] for a trace that starts in this process: re-measures the
/// epoch offset first (rate-limited), so one trace is internally consistent
/// while a long-running process still tracks the wall clock.
#[inline]
pub fn now_for_new_trace() -> u64 {
    let mono = mono_ns();
    let mut off = OFFSET.load(Ordering::Relaxed);
    // Saturating: another thread may have measured since `mono` was read.
    let age = mono.saturating_sub(ANCHORED_AT.load(Ordering::Relaxed));
    if off == 0 || age >= REANCHOR_INTERVAL_NS {
        off = measure(mono);
    }
    mono.wrapping_add(off).max(1)
}

/// `ns`, or now when it is 0 (the ABI's "unspecified" timestamp).
#[inline]
pub fn or_now(ns: u64) -> u64 {
    if ns == 0 { now_unix_nanos() } else { ns }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::span::IdRng;
    use crate::{RootSampler, Sampler, ScopeId, SpanKind, SpanStub};

    #[test]
    fn a_new_trace_starts_behind_a_step_of_the_wall_clock() {
        const HOUR: u64 = 3600 * 1_000_000_000;
        let before = now_unix_nanos();
        for given in [0, 5] {
            OFFSET.fetch_sub(HOUR, Ordering::Relaxed);
            ANCHORED_AT.store(1, Ordering::Relaxed);
            let stub = SpanStub::start(
                &mut IdRng::new([1, 2, 3, 4]),
                None,
                &Sampler::ParentBased(RootSampler::AlwaysOn),
                ScopeId::USER,
                SpanKind::Internal,
                given,
            );
            match given {
                0 => assert!(stub.start_ns.abs_diff(before) < HOUR / 2),
                _ => assert_eq!(stub.start_ns, given),
            }
            assert!(now_unix_nanos().abs_diff(before) < HOUR / 2);
        }
    }
}
