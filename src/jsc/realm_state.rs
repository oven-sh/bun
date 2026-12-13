//! Native state that script sees as one per realm, so the `Thread`s of a realm share it although each has a `VirtualMachine`.

use core::any::Any;
use core::net::IpAddr;
use core::sync::atomic::AtomicBool;
use std::sync::{Arc, OnceLock};

use bun_threading::Guarded;

use crate::console_object::ConsoleState;
use crate::virtual_machine::VirtualMachine;

pub type DnsServers = Arc<[(IpAddr, u16)]>;

#[derive(Default)]
pub struct RealmState {
    pub(crate) console: ConsoleState,
    default_csrf_secret: OnceLock<[u8; 16]>,
    /// The last `dns.setServers()`, for the default resolvers of the other threads.
    pub dns_servers: Guarded<Option<DnsServers>>,
    /// Set if the realm has a channel to the parent process.
    pub ipc_mode: OnceLock<crate::virtual_machine::IpcMode>,
    /// Kept only with threads.
    pub ipc_is_disconnected: AtomicBool,
    /// `bun_sourcemap_jsc`'s table of the files that coverage counts.
    pub coverage: OnceLock<Box<dyn Any + Send + Sync>>,
}

const _: () = {
    const fn is_sync<T: Sync>() {}
    is_sync::<RealmState>();
};

impl RealmState {
    pub fn default_csrf_secret(&self) -> &[u8] {
        self.default_csrf_secret.get_or_init(|| {
            let mut secret = [0u8; 16];
            bun_boringssl::rand_bytes(&mut secret);
            secret
        })
    }
}

impl VirtualMachine {
    #[inline]
    pub fn realm_state(&self) -> &RealmState {
        // SAFETY: it is `Sync`.
        &unsafe { self.root_vm() }.own_realm_state
    }
}
