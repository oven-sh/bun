//! `MIMALLOC_PROFILE=<name>` writes `<name>.0001.heap`, `<name>.0002.heap` and so on, which `pprof` reads.

use core::ffi::CStr;
use core::fmt::Write;
use core::sync::atomic::Ordering::Relaxed;
use core::sync::atomic::{AtomicU8, AtomicU64, AtomicUsize};

use crate::cell::{Link, Plain};
use crate::lock::Lock;
use crate::meta::{self, Record};
use crate::options::Opt;
use crate::report::{self, Text};
use crate::{bits, os, sample};

const DEPTH: usize = 59;
const SITE_BITS: usize = 15;
const SITES: usize = 1 << SITE_BITS;

/// Of sampled blocks.
struct Counts {
    live: AtomicUsize,
    live_bytes: AtomicUsize,
    total: AtomicUsize,
    total_bytes: AtomicUsize,
}

struct Site {
    hash: AtomicU64,
    counts: Counts,
    frames: [AtomicUsize; DEPTH],
}

struct Profile {
    name: [AtomicU8; 256],
    files: AtomicUsize,
    /// Estimates for all blocks, and what they were at the last file.
    allocated_since_file: AtomicUsize,
    in_use: AtomicUsize,
    in_use_at_file: AtomicUsize,
    time_of_file: AtomicU64,
    counts: Counts,
    sites: [Site; SITES],
}

impl Record for Profile {}

pub(crate) static LOCK: Lock = Lock::new();
static PROFILE: Link<Profile> = Link::none();

pub(crate) fn is_on() -> bool {
    PROFILE.get().is_some()
}

pub(crate) fn start(name: &[u8]) {
    let name = name.strip_suffix(b".heap").unwrap_or(name);
    let is_allowed = (1..256).contains(&name.len()) && !os::is_elevated();
    let profile = is_allowed.then(meta::zeroed::<Profile>);
    let Some(profile) = profile.flatten() else {
        return report::warn(format_args!("cannot start the profiler"));
    };
    core::iter::zip(&profile.name, name).for_each(|(to, &byte)| to.set(byte));
    profile.time_of_file.set(os::now());
    PROFILE.set(Some(profile));
}

/// Returns what `did_free` takes.
pub(crate) fn did_allocate(size: usize) -> u64 {
    let Some(profile) = PROFILE.get() else {
        return 0;
    };
    let mut frames = [0; DEPTH];
    let depth = os::backtrace(&mut frames);
    let hash = (frames[..depth].iter()).fold(0, |hash, &it| bits::mix(hash ^ it as u64)) | 1;
    let _guard = LOCK.lock();
    let mut places = (0..64).map(|step| ((hash >> 32) as usize + step) % SITES);
    let is_usable = |&index: &usize| {
        profile.sites[index].hash.get() == 0 || profile.sites[index].hash.get() == hash
    };
    let Some(index) = places.find(is_usable) else {
        return 0;
    };
    let site = &profile.sites[index];
    site.hash.set(hash);
    core::iter::zip(&site.frames, frames).for_each(|(to, frame)| to.set(frame));
    for counts in [&site.counts, &profile.counts] {
        counts.live.fetch_add(1, Relaxed);
        counts.live_bytes.fetch_add(size, Relaxed);
        counts.total.fetch_add(1, Relaxed);
        counts.total_bytes.fetch_add(size, Relaxed);
    }
    let weight = size.max(sample::RATE.get());
    let allocated = profile.allocated_since_file.fetch_add(weight, Relaxed) + weight;
    let in_use = profile.in_use.fetch_add(weight, Relaxed) + weight;
    let has_reached = |interval: Opt, value: usize| (1..=value).contains(&interval.amount());
    if has_reached(Opt::ProfileAllocInterval, allocated)
        || has_reached(
            Opt::ProfileInuseInterval,
            in_use.saturating_sub(profile.in_use_at_file.get()),
        )
        || has_reached(
            Opt::ProfileTimeInterval,
            (os::now() - profile.time_of_file.get()) as usize / 1000,
        )
    {
        profile.allocated_since_file.set(0);
        profile.in_use_at_file.set(in_use);
        profile.time_of_file.set(os::now());
        if profile.write().is_none() {
            report::warn(format_args!("cannot write the heap profile"));
        }
    }
    ((size << SITE_BITS) | index) as u64
}

pub(crate) fn did_free(sample: u64) {
    let Some(profile) = PROFILE.get() else {
        return;
    };
    let size = sample as usize >> SITE_BITS;
    for counts in [
        &profile.sites[sample as usize % SITES].counts,
        &profile.counts,
    ] {
        counts.live.fetch_sub(1, Relaxed);
        counts.live_bytes.fetch_sub(size, Relaxed);
    }
    profile
        .in_use
        .fetch_sub(size.max(sample::RATE.get()), Relaxed);
}

impl core::fmt::Display for Counts {
    fn fmt(&self, to: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        write!(to, "{}: {} ", self.live.get(), self.live_bytes.get())?;
        write!(to, "[{}: {}] @", self.total.get(), self.total_bytes.get())
    }
}

impl Profile {
    fn write(&self) -> Option<()> {
        let mut buffer = [0; 1536];
        let mut path = Text::new(&mut buffer);
        let name = self
            .name
            .iter()
            .map(|it| it.get())
            .take_while(|&it| it != 0);
        name.for_each(|byte| path.push(&[byte]));
        _ = write!(path, ".{:04}.heap\0", self.files.fetch_add(1, Relaxed) + 1);
        let file = os::File::create(CStr::from_bytes_with_nul(path.finish()?).ok()?)?;

        let mut line = Text::new(&mut buffer);
        _ = writeln!(
            line,
            "heap profile: {} heap_v2/{}",
            self.counts,
            sample::RATE.get()
        );
        file.write(line.finish()?);
        for site in self.sites.iter().filter(|site| site.hash.get() != 0) {
            let mut line = Text::new(&mut buffer);
            _ = write!(line, "{}", site.counts);
            for frame in site
                .frames
                .iter()
                .map(|it| it.get())
                .take_while(|&it| it != 0)
            {
                _ = write!(line, " {frame:#x}");
            }
            line.push(b"\n");
            file.write(line.finish()?);
        }
        #[cfg(unix)]
        if let Some(maps) = os::File::open(c"/proc/self/maps") {
            file.write(b"\nMAPPED_LIBRARIES:\n");
            while let bytes @ [_, ..] = maps.read(&mut buffer) {
                file.write(bytes);
            }
        }
        #[cfg(windows)]
        {
            let mut maps = Text::new(&mut buffer);
            maps.push(b"\nMAPPED_LIBRARIES:\n");
            os::write_mapping(&mut maps).ok()?;
            file.write(maps.finish()?);
        }
        Some(())
    }
}
