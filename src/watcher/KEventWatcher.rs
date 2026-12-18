use bun_core::output as Output;
use bun_sys::CloseOnDrop;

use crate::watcher_impl::{Op, WatchEvent, Watcher, WatcherThread};

pub(crate) type Platform = KEventWatcher;

pub struct KEventWatcher {
    pub(crate) fd: CloseOnDrop,
}

const CHANGELIST_COUNT: usize = 128;

impl KEventWatcher {
    pub(crate) fn new(_root: &[u8]) -> crate::Result<Self> {
        let fd = bun_sys::kqueue()?;
        if fd.native() == 0 {
            return Err(crate::Error::KQueueError);
        }
        Ok(Self {
            fd: CloseOnDrop::new(fd),
        })
    }
}

impl Watcher {
    pub(crate) fn wake(&self) {
        let mut add: libc::kevent = bun_core::ffi::zeroed();
        add.filter = libc::EVFILT_USER;
        let mut trigger = add;
        add.flags = libc::EV_ADD;
        trigger.fflags = libc::NOTE_TRIGGER;
        // SAFETY: only `watch_loop_cycle` waits on this kqueue, and it reads `udata` as an index.
        let _ = unsafe { bun_sys::kevent(self.platform.fd.fd(), &[add, trigger], &mut [], None) };
    }
}

fn watch_event_from_kevent(kevent: &libc::kevent) -> WatchEvent {
    let mut op = Op::empty();
    if (kevent.fflags & libc::NOTE_DELETE) > 0 {
        op |= Op::DELETE;
    }
    if (kevent.fflags & libc::NOTE_ATTRIB) > 0 {
        op |= Op::METADATA;
    }
    // `NOTE_LINK` also comes with `NOTE_WRITE`, when a folder was created in this one or removed from it.
    let is_unlinked = op.contains(Op::DELETE) && (kevent.fflags & libc::NOTE_LINK) > 0;
    if (kevent.fflags & libc::NOTE_RENAME) > 0 || is_unlinked {
        op |= Op::RENAME;
    }
    if (kevent.fflags & libc::NOTE_WRITE) > 0 {
        op |= Op::WRITE;
    }
    WatchEvent {
        op,
        // @truncate(kevent.udata)
        index: kevent.udata as _,
        ..Default::default()
    }
}

pub(crate) fn watch_loop_cycle(this: &Watcher, thread: &mut WatcherThread) -> bun_sys::Result<()> {
    let _flush = Output::flush_guard();
    let fd = this.platform.fd.fd();

    let mut changelist: [libc::kevent; CHANGELIST_COUNT] = bun_core::ffi::zeroed();

    let mut count = bun_sys::kevent_wait(fd, &mut changelist, None)?;

    // Give the events more time to coalesce
    if count < CHANGELIST_COUNT / 2 {
        let ts = libc::timespec {
            tv_sec: 0,
            tv_nsec: 100_000,
        }; // 0.0001 seconds
        count += bun_sys::kevent_wait(fd, &mut changelist[count..], Some(&ts))?;
    }

    let changes = &changelist[..count];
    let watchevents = &mut thread.watch_events[..count];
    let mut out_len: usize = 0;
    if let [first, rest @ ..] = changes {
        watchevents[0] = watch_event_from_kevent(first);
        out_len = 1;
        let mut prev_event = first;
        for event in rest {
            if prev_event.udata == event.udata {
                let new = watch_event_from_kevent(event);
                watchevents[out_len - 1].merge(new);
                continue;
            }

            watchevents[out_len] = watch_event_from_kevent(event);
            prev_event = event;
            out_len += 1;
        }
    }

    // The watch of a deleted file or folder has ended.
    let ended: Vec<_> = (thread.watch_events[..out_len].iter())
        .filter(|it| it.op.contains(Op::DELETE))
        .map(|it| it.index)
        .collect();
    this.dispatch_file_updates(thread, out_len, &[], &ended);
    Ok(())
}
