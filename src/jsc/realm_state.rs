//! Native state that script sees as one per realm, so the `Thread`s of a realm share it although each has a `VirtualMachine`.

use core::cell::Cell;
use core::net::IpAddr;
use core::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;

use bun_core::js_threads;
use bun_threading::Guarded;

use crate::console_object::ConsoleState;
use crate::virtual_machine::VirtualMachine;

#[derive(Default)]
pub struct RealmState {
    pub(crate) console: ConsoleState,
    default_csrf_secret: OnceLock<[u8; 16]>,
    pub(crate) tls_ciphers: Setting<Box<[u8]>>,
    pub(crate) tls_ca: Setting<Box<[Box<[u8]>]>>,
    pub(crate) tls_reject_unauthorized: Setting<bool>,
    pub(crate) verbose_fetch: Setting<u8>,
    pub dns_servers: Setting<Vec<(IpAddr, u16)>>,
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

/// The version of each [`Setting`] that one thread has applied.
#[derive(Default)]
pub struct AppliedSettings {
    pub(crate) tls_ciphers: Cell<u64>,
    pub(crate) tls_ca: Cell<u64>,
    pub(crate) tls_reject_unauthorized: Cell<u64>,
    pub(crate) verbose_fetch: Cell<u64>,
    pub dns_servers: Cell<u64>,
}

/// The last value that any thread gave to something of which each thread keeps a copy. Unused without threads.
#[derive(Default)]
pub struct Setting<T> {
    version: AtomicU64,
    value: Guarded<Option<T>>,
}

impl<T: Clone> Setting<T> {
    /// For the thread that has changed its own copy. `None` is the default.
    #[inline]
    pub fn publish(&self, applied: &Cell<u64>, value: impl FnOnce() -> Option<T>) {
        if js_threads::enabled() {
            let mut slot = self.value.lock();
            *slot = value();
            applied.set(self.version.fetch_add(1, Ordering::Relaxed) + 1);
        }
    }

    /// For a thread that is about to use its copy. Calls `apply` if another thread has published since.
    #[inline]
    pub fn catch_up(&self, applied: &Cell<u64>, apply: impl FnOnce(Option<T>)) {
        if js_threads::enabled() && self.version.load(Ordering::Relaxed) != applied.get() {
            let slot = self.value.lock();
            applied.set(self.version.load(Ordering::Relaxed));
            let value = slot.clone();
            drop(slot);
            apply(value);
        }
    }
}

impl VirtualMachine {
    #[inline]
    pub fn realm_state(&self) -> &RealmState {
        &self.own_realm_state
    }

    pub(crate) fn set_tls_reject_unauthorized(&self, value: Option<bool>) {
        self.default_tls_reject_unauthorized.set(value);
        let setting = &self.realm_state().tls_reject_unauthorized;
        setting.publish(&self.applied_settings.tls_reject_unauthorized, || value);
    }

    pub(crate) fn set_verbose_fetch(&self, value: Option<u8>) {
        self.default_verbose_fetch.set(value);
        let setting = &self.realm_state().verbose_fetch;
        setting.publish(&self.applied_settings.verbose_fetch, || value);
    }

    pub(crate) fn set_tls_default_ciphers(&self, ciphers: Option<Box<[u8]>>) {
        let setting = &self.realm_state().tls_ciphers;
        setting.publish(&self.applied_settings.tls_ciphers, || ciphers.clone());
        self.rare_data().set_tls_default_ciphers(ciphers);
    }

    pub(crate) fn set_tls_default_ca(&self, certs: Option<Box<[Box<[u8]>]>>) {
        let setting = &self.realm_state().tls_ca;
        setting.publish(&self.applied_settings.tls_ca, || certs.clone());
        self.rare_data().set_tls_default_ca(certs);
    }

    /// Frees what `tls_default_ciphers()` and `tls_default_ca()` have returned, so it comes before them.
    pub fn catch_up_on_tls_defaults(&self) {
        let (realm, applied) = (self.realm_state(), &self.applied_settings);
        realm.tls_ciphers.catch_up(&applied.tls_ciphers, |ciphers| {
            self.rare_data().set_tls_default_ciphers(ciphers)
        });
        realm.tls_ca.catch_up(&applied.tls_ca, |certs| {
            self.rare_data().set_tls_default_ca(certs)
        });
    }
}
