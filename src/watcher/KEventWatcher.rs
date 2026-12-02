use bun_core::output as Output;
use bun_sys::CloseOnDrop;

use crate::watcher_impl::{
    Op, WatchEvent, WatchItemColumns, WatchItemKind, WatchList, Watcher, WatcherThread,
};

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
    if (kevent.fflags & (libc::NOTE_RENAME | libc::NOTE_LINK)) > 0 {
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

/// `ftruncate` is reported as `chmod` is. Turns the former into a write, and leaves out the latter.
pub(crate) fn keep_changes<'a>(
    watchlist: &mut WatchList,
    events: &'a mut [WatchEvent],
) -> &'a [WatchEvent] {
    let mut kept = 0;
    for i in 0..events.len() {
        let mut event = events[i];
        let index = event.index as usize;
        if watchlist.items_kind().get(index) == Some(&WatchItemKind::File)
            && let Some(file) = &watchlist.items_file()[index]
            && let Ok(size) = file.get_end_pos()
        {
            let before =
                core::mem::replace(&mut watchlist.items_mut::<"size", usize>()[index], size);
            // Most saves start with `O_TRUNC`, and their write follows.
            if size != before && size != 0 {
                event.op |= Op::WRITE;
            }
        }
        if event.op != Op::METADATA {
            events[kept] = event;
            kept += 1;
        }
    }
    &events[..kept]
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

    this.dispatch_file_updates(thread, out_len, &[]);
    Ok(())
}
