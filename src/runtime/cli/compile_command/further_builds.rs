//! `BUN_AOT_FURTHER_BUILDS`, for test/aot/run-parallel.ts: builds of one program that differ in words of the engine alone share all that
//! comes before the engine. Each goes on in a fork of this process, one behind the other, and then this process goes on with its own.
//!
//! The executable of the first line is `<outfile>.1`. On stderr a build stands between the line that begins it and the line that says how it
//! ended. Where the builds can't be made so, neither is said, and whoever asked makes them apart.

use core::time::Duration;
use std::sync::Arc;

use bun_aot::options::WORD_OF_FRONT_END;
use bun_core::{Global, Output, ZBox, env_var, strings};
use bun_options_types::aot_options::{AotOptions, BeforeEngine};
use bun_sys::linux::{PrctlOp, prctl};
use bun_sys::{Fd, File};

use crate::cli::compile_options::apply_developer_word;
use crate::cli::run_compiled::writes_program_alone;

type Words = Vec<Box<[u8]>>;

pub(super) fn ask_for(options: &mut AotOptions, root_dir: Fd, outfile: &[u8]) {
    let Some(lines) = env_var::BUN_AOT_FURTHER_BUILDS.get_not_empty() else {
        return;
    };
    // A fork has only the thread that forked.
    if !writes_program_alone() || options.thread_count.is_none_or(|count| count.get() != 1) {
        return;
    }
    let builds = strings::split(lines, b"\n").map(|line| words_added_by(line, options));
    let Some(builds) = builds.collect::<Option<Vec<Words>>>() else {
        return;
    };
    let name = ZBox::from_bytes(bun_paths::basename(outfile));
    options.before_engine = Some(BeforeEngine(Arc::new(move |files_checked| {
        fork_for_each(&builds, files_checked, root_dir, &name)
    })));
}

/// `None`: the flags are refused, or are not for the engine alone.
fn words_added_by(flags: &[u8], options: &AotOptions) -> Option<Words> {
    let mut changed = options.clone();
    for flag in strings::tokenize(flags, b" ") {
        let flag = flag.strip_prefix(b"--aot-")?;
        let (key, value) = ["check", "harden", "testing"].into_iter().find_map(|key| {
            let value = flag.strip_prefix(key.as_bytes())?.strip_prefix(b"=")?;
            Some((key, value))
        })?;
        apply_developer_word(key, Some(value), &mut changed).ok()?;
    }
    let words = changed.option_words.split_off(options.option_words.len());
    // Reports alone read these two.
    changed.hardening_names.clone_from(&options.hardening_names);
    changed.hardening_words.clone_from(&options.hardening_words);
    let is_for_engine_alone = words.iter().all(|word| &**word != WORD_OF_FRONT_END)
        && format!("{changed:?}") == format!("{options:?}");
    is_for_engine_alone.then_some(words)
}

/// Returns once in each process.
fn fork_for_each(builds: &[Words], files_checked: u64, root_dir: Fd, name: &ZBox) -> Words {
    if !other_threads_can_be_spared() || !hand_all_memory_on() {
        return Words::new();
    }
    let parent = std::process::id();
    for (number, words) in (1..).zip(builds) {
        bun_core::print_errorln!("[aot] further build {}", number);
        bun_core::print_errorln!("SourceFilesChecked {}", files_checked);
        Output::flush();
        // SAFETY: the thread of the pool was seen asleep, and only this one gives it tasks. It and the scavenger wake up for the
        // allocator alone, which has handlers for the locks that they take.
        let child = unsafe { libc::fork() };
        if child == 0 {
            // It says what it is still compiling, as any build that is asked to end.
            if prctl(PrctlOp::SET_PDEATHSIG, libc::SIGTERM as _) != 0 {
                bun_core::print_errorln!("PR_SET_PDEATHSIG: errno {}", bun_sys::last_errno());
                Output::flush();
                Global::_exit(1);
            }
            if std::os::unix::process::parent_id() != parent {
                Global::_exit(1);
            }
            bun_sema_driver::run_regions_inline_on_this_thread();
            return words.clone();
        }
        let mut status = 0;
        let has_ended = child > 0
            && loop {
                match bun_spawn::ffi::waitpid(child, Some(&mut status), 0) {
                    -1 if bun_sys::last_errno() == libc::EINTR => {}
                    ended => break ended == child,
                }
            };
        let end = if !has_ended {
            format!("errno {}", bun_sys::last_errno())
        } else if libc::WIFSIGNALED(status) {
            format!("signal {}", libc::WTERMSIG(status))
        } else if libc::WEXITSTATUS(status) != 0 {
            format!("exit code {}", libc::WEXITSTATUS(status))
        } else {
            let kept =
                ZBox::from_bytes([name.as_bytes(), format!(".{number}").as_bytes()].concat());
            match bun_sys::renameat(root_dir, name, root_dir, &kept) {
                Ok(()) => "exit code 0".into(),
                Err(error) => format!("errno {}", error.errno),
            }
        };
        bun_core::print_errorln!("[aot] further build {} ended by {}", number, end);
    }
    Output::flush();
    Words::new()
}

/// JavaScriptCore keeps what it reserves from a fork (`MADV_DONTFORK`).
fn hand_all_memory_on() -> bool {
    let Ok(maps) = File::read_from(Fd::cwd(), b"/proc/self/maps") else {
        return false;
    };
    // The kernel refuses the advice for [vvar], [vsyscall] and the like.
    let is_of_kernel = |line: &[u8]| line.ends_with(b"]") && !strings::contains(line, b"[anon:");
    let mut lines = strings::tokenize(&maps, b"\n").filter(|line| !is_of_kernel(line));
    lines.all(|line| {
        let mut ends =
            strings::split_any(line, b"- ").map(|it| strings::parse_int::<usize>(it, 16));
        let (Some(Ok(start)), Some(Ok(end))) = (ends.next(), ends.next()) else {
            return false;
        };
        // SAFETY: changes no byte and no protection.
        let advised = unsafe { libc::madvise(start as *mut _, end - start, libc::MADV_DOFORK) };
        // ENOMEM: a part was given back since the list was read, and the rest took the advice.
        advised == 0 || bun_sys::last_errno() == libc::ENOMEM
    })
}

/// Whoever started any other thread (a VM for a macro, a pool that reads files) counts on it. One that is joined, or has ended its last
/// task, takes a moment to be gone or asleep.
fn other_threads_can_be_spared() -> bool {
    (0..50).any(|turn| {
        if turn > 0 {
            std::thread::sleep(Duration::from_millis(1));
        }
        every_other_thread(|stat| {
            strings::contains(stat, b" (mi-scavenger) ")
                || strings::contains(stat, b" (Bun Compile ") && strings::contains(stat, b") S ")
        })
    })
}

/// Asks with what /proc says of each: `<id> (<name>) <state> ..`.
fn every_other_thread(holds: impl Fn(&[u8]) -> bool) -> bool {
    let Ok(tasks) = bun_sys::Dir::cwd().open_dir(b"/proc/self/task", Default::default()) else {
        return false;
    };
    let this_thread = std::process::id().to_string();
    let mut entries = bun_sys::dir_iterator::iterate(tasks.fd());
    loop {
        let entry = match entries.next() {
            Ok(Some(entry)) => entry,
            Ok(None) => return true,
            Err(_) => return false,
        };
        let id = entry.name.slice_u8();
        if id != this_thread.as_bytes()
            && !File::read_from(tasks.fd(), &[id, b"/stat"].concat()).is_ok_and(|it| holds(&it))
        {
            return false;
        }
    }
}
