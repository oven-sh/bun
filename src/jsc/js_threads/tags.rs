//! Tells the `Thread`s that descend from one stretch of the main thread's work, such as a test, from all others.

use core::num::NonZeroU16;

use bun_collections::HashMap;
use bun_threading::Guarded;

use crate::JSGlobalObject;

pub type Tag = NonZeroU16;

unsafe extern "C" {
    safe fn Bun__JSThreads__takeTagForNewThreads(global: &JSGlobalObject) -> Tag;
    safe fn Bun__JSThreads__tagOfCurrentThread(global: &JSGlobalObject) -> Option<Tag>;
    safe fn Bun__JSThreads__setTagOfCurrentThread(global: &JSGlobalObject, tag: Tag);
}

/// The newest tag, and the owners whose heirs get it.
static NEWEST: Guarded<Option<(Tag, HashMap<u64, ()>)>> = Guarded::new(None);

/// For the `Thread`s that the main thread starts from now on, and all that those start.
pub fn take_for_new_threads(global: &JSGlobalObject) -> Option<Tag> {
    if !super::enabled() {
        return None;
    }
    let tag = Bun__JSThreads__takeTagForNewThreads(global);
    *NEWEST.lock() = Some((tag, HashMap::default()));
    Some(tag)
}

/// `None` on the main thread.
#[inline]
pub fn of_current_thread(global: &JSGlobalObject) -> Option<Tag> {
    if !super::enabled() {
        return None;
    }
    Bun__JSThreads__tagOfCurrentThread(global)
}

pub(super) fn leave_to_heirs(global: &JSGlobalObject, owner: u64) {
    if let Some(tag) = of_current_thread(global)
        && let Some((newest, owners)) = &mut *NEWEST.lock()
        && *newest == tag
    {
        owners.insert(owner, ());
    }
}

pub(super) fn inherit(global: &JSGlobalObject, owner: u64) {
    if let Some((tag, owners)) = &*NEWEST.lock()
        && owners.contains_key(&owner)
    {
        Bun__JSThreads__setTagOfCurrentThread(global, *tag);
    }
}
