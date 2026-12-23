//! A stream as two halves, one for each side that sends (RFC 9113 section 5.1).

use super::{Event, State};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Half {
    Unopened,
    /// Opens with the HEADERS of a promised stream.
    Promised,
    Open,
    Closed,
}

pub(super) fn ours(state: State) -> Half {
    match state {
        State::Idle => Half::Unopened,
        State::ReservedLocal => Half::Promised,
        State::Open | State::HalfClosedRemote => Half::Open,
        State::ReservedRemote | State::HalfClosedLocal | State::Closed => Half::Closed,
    }
}

pub(super) fn theirs(state: State) -> Half {
    match state {
        State::Idle => Half::Unopened,
        State::ReservedRemote => Half::Promised,
        State::Open | State::HalfClosedLocal => Half::Open,
        State::ReservedLocal | State::HalfClosedRemote | State::Closed => Half::Closed,
    }
}

/// The sender's half and the other one after HEADERS.
fn headers(sender: Half, other: Half) -> Option<(Half, Half)> {
    match sender {
        Half::Unopened => Some((Half::Open, Half::Open)),
        Half::Promised | Half::Open => Some((Half::Open, other)),
        Half::Closed => None,
    }
}

fn end(sender: Half, other: Half) -> Option<(Half, Half)> {
    if sender == Half::Open {
        Some((Half::Closed, other))
    } else {
        None
    }
}

fn promise(sender: Half) -> Option<(Half, Half)> {
    if sender == Half::Unopened {
        Some((Half::Promised, Half::Closed))
    } else {
        None
    }
}

fn swapped(halves: Option<(Half, Half)>) -> Option<(Half, Half)> {
    match halves {
        Some((sender, other)) => Some((other, sender)),
        None => None,
    }
}

/// Our half and theirs after the event, if the stream allows it.
pub(super) fn halves_after(state: State, event: Event) -> Option<(Half, Half)> {
    let (ours, theirs) = (ours(state), theirs(state));
    match event {
        Event::SendHeaders => headers(ours, theirs),
        Event::RecvHeaders => swapped(headers(theirs, ours)),
        Event::SendEndStream => end(ours, theirs),
        Event::RecvEndStream => swapped(end(theirs, ours)),
        Event::SendPushPromise => promise(ours),
        Event::RecvPushPromise => swapped(promise(theirs)),
        Event::Reset if ours == Half::Unopened => None,
        Event::Reset => Some((Half::Closed, Half::Closed)),
    }
}

/// A half that never opens doesn't count while the stream is only promised.
pub(super) fn is_on_closed_half(state: State, event: Event) -> bool {
    let (sender, other) = match event {
        Event::SendHeaders | Event::SendEndStream => (ours(state), theirs(state)),
        Event::RecvHeaders | Event::RecvEndStream => (theirs(state), ours(state)),
        _ => return false,
    };
    sender == Half::Closed && !matches!(other, Half::Promised)
}
