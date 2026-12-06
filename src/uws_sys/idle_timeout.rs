//! The idle timeout of an HTTP/1 or HTTP/2 connection.

use core::cell::Cell;

use crate::us_socket_t;

/// A client that uploads, or takes a blocked response, more slowly times out.
pub(crate) const MIN_BYTES_PER_SECOND: u32 = 16 * 1024;

/// How long a graceful stop waits for the request of a connection that has none in flight.
pub(crate) fn seconds_after_stop(idle_timeout: u8) -> u8 {
    match idle_timeout {
        1..10 => idle_timeout,
        _ => 10,
    }
}

/// Tells a peer that reads a blocked response slowly from one that has stopped reading.
pub(crate) struct IdleTimeout {
    /// When it was last armed with a write blocked. No count reaches `u64::MAX`.
    delivered: Cell<u64>,
}

impl Default for IdleTimeout {
    fn default() -> Self {
        Self {
            delivered: Cell::new(u64::MAX),
        }
    }
}

impl IdleTimeout {
    #[inline]
    pub(crate) fn arm(&self, socket: &us_socket_t, seconds: u8) {
        socket.set_timeout(seconds.into());
        if socket.has_blocked_write() {
            self.note_delivered(socket, seconds);
        }
    }

    #[cold]
    fn note_delivered(&self, socket: &us_socket_t, seconds: u8) {
        let delivered = (seconds != 0).then(|| socket.delivered_bytes()).flatten();
        self.delivered.set(delivered.unwrap_or(u64::MAX));
    }

    /// For the timeout event.
    pub(crate) fn rearm_if_peer_still_reads(&self, socket: &us_socket_t, seconds: u8) -> bool {
        let min_bytes = u64::from(MIN_BYTES_PER_SECOND) * u64::from(seconds);
        if socket.has_blocked_write()
            && let Some(delivered) = socket.delivered_since(self.delivered.get(), min_bytes)
        {
            self.delivered.set(delivered);
            socket.set_timeout(seconds.into());
            return true;
        }
        false
    }
}
