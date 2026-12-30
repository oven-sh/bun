use core::sync::atomic::{AtomicBool, AtomicU8, Ordering};

#[derive(Default, Clone, Copy)]
pub enum Signals<'a> {
    #[default]
    None,
    Flags(&'a Store),
    /// The flags, and the store's `BodyReceiveMode`.
    WithBackpressure(&'a Store),
}

/// Receive backpressure high-water mark: bytes no consumer has taken, on either side of the
/// HTTP→JS hop. A body shorter than this completes unread, which frees its connection.
pub const BODY_HIGH_WATER_MARK: usize = 256 * 1024;

/// Receive backpressure for a body handed to JS. Whichever side holds bytes no consumer has
/// taken moves `Flowing -> Paused` once they reach the high-water mark; whoever takes them
/// moves `Paused -> Flowing` and schedules a resume. The transport applies `Paused` after the
/// next read. Two terminal states: `BufferAll` (a consumer wants the whole body) and
/// `Abandoned` (nothing will read it; the transport is being shut down, drop what arrives).
/// `Unclaimed`: `Flowing` before a consumer attaches. See `Signals::hold_for_consumer`.
#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum BodyReceiveMode {
    Flowing = 0,
    Paused = 1,
    BufferAll = 2,
    Abandoned = 3,
    Unclaimed = 4,
}

impl BodyReceiveMode {
    #[inline]
    pub(crate) fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Paused,
            2 => Self::BufferAll,
            3 => Self::Abandoned,
            4 => Self::Unclaimed,
            _ => Self::Flowing,
        }
    }
}

/// With threads: whether script is handling an update, during which the HTTP thread goes on.
#[repr(u8)]
enum Delivery {
    Idle,
    Running,
    /// Running, and its end has to resume the transport.
    Awaited,
}

impl<'a> Signals<'a> {
    #[inline]
    pub(crate) fn get(self, field: Field) -> bool {
        let (Self::Flags(store) | Self::WithBackpressure(store)) = self else {
            return false;
        };
        let flag = match field {
            Field::HeaderProgress => &store.header_progress,
            Field::Aborted => &store.aborted,
            Field::CertErrors => &store.cert_errors,
            Field::BodyUnread => &store.body_unread,
        };
        flag.load(Ordering::Relaxed)
    }

    #[inline]
    fn body_receive_mode(self) -> Option<&'a AtomicU8> {
        match self {
            Self::WithBackpressure(store) => Some(&store.body_receive_mode),
            Self::None | Self::Flags(_) => None,
        }
    }

    #[inline]
    pub(crate) fn can_abort(self) -> bool {
        !matches!(self, Self::None)
    }

    #[inline]
    pub(crate) fn has_backpressure(self) -> bool {
        matches!(self, Self::WithBackpressure(_))
    }

    #[inline]
    pub(crate) fn is_receive_paused(self) -> bool {
        self.body_receive_mode()
            .is_some_and(|a| a.load(Ordering::Acquire) == BodyReceiveMode::Paused as u8)
    }

    /// `BufferAll`, or a consumer without backpressure.
    #[inline]
    pub(crate) fn wants_whole_body(self) -> bool {
        self.body_receive_mode()
            .is_none_or(|a| a.load(Ordering::Acquire) == BodyReceiveMode::BufferAll as u8)
    }

    /// `Abandoned`: nobody will read the body.
    #[inline]
    pub(crate) fn is_body_abandoned(self) -> bool {
        self.body_receive_mode()
            .is_some_and(|a| a.load(Ordering::Acquire) == BodyReceiveMode::Abandoned as u8)
    }

    /// `Unclaimed -> Paused`: a whole body waits for the consumer, which resumes the transport.
    #[inline]
    pub(crate) fn hold_for_consumer(self) -> bool {
        self.body_receive_mode().is_some_and(|a| {
            a.compare_exchange(
                BodyReceiveMode::Unclaimed as u8,
                BodyReceiveMode::Paused as u8,
                Ordering::AcqRel,
                Ordering::Relaxed,
            )
            .is_ok()
        })
    }

    /// Whether a delivery is running. If so, its end resumes the transport.
    pub(crate) fn hold_for_delivery(self) -> bool {
        let Self::WithBackpressure(store) = self else {
            return false;
        };
        let hold = |it| (it != Delivery::Idle as u8).then_some(Delivery::Awaited as u8);
        (store.delivery)
            .try_update(Ordering::SeqCst, Ordering::SeqCst, hold)
            .is_ok()
    }
}

pub struct Store {
    pub header_progress: AtomicBool,
    pub aborted: AtomicBool,
    pub cert_errors: AtomicBool,
    /// The program has the response and isn't reading its body. Whoever changes it schedules a resume.
    pub body_unread: AtomicBool,
    pub(crate) body_receive_mode: AtomicU8,
    delivery: AtomicU8,
}

impl Default for Store {
    fn default() -> Self {
        Self {
            header_progress: AtomicBool::new(false),
            aborted: AtomicBool::new(false),
            cert_errors: AtomicBool::new(false),
            body_unread: AtomicBool::new(false),
            body_receive_mode: AtomicU8::new(BodyReceiveMode::Flowing as u8),
            delivery: AtomicU8::new(Delivery::Idle as u8),
        }
    }
}

impl Store {
    /// For a body whose consumer attaches after the response head arrives: `Unclaimed`.
    pub fn unclaimed() -> Self {
        Self {
            body_receive_mode: AtomicU8::new(BodyReceiveMode::Unclaimed as u8),
            ..Self::default()
        }
    }

    pub fn to(&self) -> Signals<'_> {
        Signals::Flags(self)
    }

    pub fn to_with_backpressure(&self) -> Signals<'_> {
        Signals::WithBackpressure(self)
    }

    #[inline]
    pub fn body_receive_mode(&self) -> BodyReceiveMode {
        BodyReceiveMode::from_u8(self.body_receive_mode.load(Ordering::Acquire))
    }

    #[inline]
    fn try_transition_receive_mode(&self, from: BodyReceiveMode, to: BodyReceiveMode) -> bool {
        self.body_receive_mode
            .compare_exchange(from as u8, to as u8, Ordering::AcqRel, Ordering::Relaxed)
            .is_ok()
    }

    /// `Flowing` or `Unclaimed -> Paused`. No-op in the other states.
    #[inline]
    pub fn pause_receive(&self) {
        let _ = self
            .body_receive_mode
            .try_update(Ordering::AcqRel, Ordering::Acquire, |mode| {
                matches!(
                    BodyReceiveMode::from_u8(mode),
                    BodyReceiveMode::Flowing | BodyReceiveMode::Unclaimed
                )
                .then_some(BodyReceiveMode::Paused as u8)
            });
    }

    /// A streaming consumer attached: `Unclaimed` or `Paused -> Flowing`. The caller resumes.
    #[inline]
    pub fn receive_on_demand(&self) {
        let _ = self
            .body_receive_mode
            .try_update(Ordering::AcqRel, Ordering::Acquire, |mode| {
                matches!(
                    BodyReceiveMode::from_u8(mode),
                    BodyReceiveMode::Unclaimed | BodyReceiveMode::Paused
                )
                .then_some(BodyReceiveMode::Flowing as u8)
            });
    }

    /// `Paused -> Flowing`. Returns whether it was paused, i.e. whether the caller has to
    /// schedule the transport's resume.
    #[inline]
    pub fn unpause_receive(&self) -> bool {
        self.try_transition_receive_mode(BodyReceiveMode::Paused, BodyReceiveMode::Flowing)
    }

    /// Terminal: never pause again. Returns whether it was paused.
    #[inline]
    pub fn receive_all(&self) -> bool {
        self.body_receive_mode
            .swap(BodyReceiveMode::BufferAll as u8, Ordering::AcqRel)
            == BodyReceiveMode::Paused as u8
    }

    #[inline]
    pub fn begin_delivery(&self) {
        (self.delivery).store(Delivery::Running as u8, Ordering::SeqCst);
    }

    /// Returns whether the caller has to schedule the transport's resume.
    #[inline]
    pub fn end_delivery(&self) -> bool {
        self.delivery.swap(Delivery::Idle as u8, Ordering::SeqCst) == Delivery::Awaited as u8
    }

    /// Terminal.
    #[inline]
    pub fn abandon(&self) {
        self.body_receive_mode
            .store(BodyReceiveMode::Abandoned as u8, Ordering::Release);
    }
}

/// Selects one of the atomic flag fields of `Store`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Field {
    HeaderProgress,
    Aborted,
    CertErrors,
    BodyUnread,
}
