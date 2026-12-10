//! What JavaScript sets for its whole realm, and each thread's `VirtualMachine` has a copy of.

use core::sync::atomic::{AtomicU32, Ordering};

use bun_threading::Guarded;

use crate::rare_data::ProxyEnvSnapshot;
use crate::virtual_machine::VirtualMachine;

pub(crate) struct SharedSettings {
    version: AtomicU32,
    current: Guarded<Settings>,
}

struct Settings {
    main: Option<bun_ptr::RawSlice<u8>>,
    proxy_env: ProxyEnvSnapshot,
    tls_reject_unauthorized: Option<bool>,
    verbose_fetch: Option<u8>,
    tls_ca: Option<Box<[Box<[u8]>]>>,
    tls_ciphers: Option<Box<[u8]>>,
}

impl SharedSettings {
    pub(super) fn of(root: &VirtualMachine) -> Self {
        root.realm_settings_version.set(1);
        Self {
            version: AtomicU32::new(1),
            current: Guarded::new(Settings::of(root)),
        }
    }
}

impl Settings {
    fn of(vm: &VirtualMachine) -> Self {
        Self {
            main: vm.main().map(bun_ptr::RawSlice::new),
            proxy_env: ProxyEnvSnapshot::capture(&vm.env_loader().map),
            tls_reject_unauthorized: vm.default_tls_reject_unauthorized.get(),
            verbose_fetch: vm.default_verbose_fetch.get(),
            tls_ca: vm.tls_default_ca().map(Box::from),
            tls_ciphers: vm.tls_default_ciphers().map(Box::from),
        }
    }

    fn copy_flags_to(&self, vm: &VirtualMachine) {
        (vm.default_tls_reject_unauthorized).set(self.tls_reject_unauthorized);
        vm.default_verbose_fetch.set(self.verbose_fetch);
    }

    fn copy_to(&self, vm: &VirtualMachine) {
        self.copy_flags_to(vm);
        vm.set_main_of_this_thread(self.main.as_ref().map(|main| main.slice()));
        (vm.proxy_env_storage.lock())
            .restore(&mut vm.transpiler.get().env_mut().map, &self.proxy_env);
        if vm.tls_default_ca() != self.tls_ca.as_deref()
            || vm.tls_default_ciphers() != self.tls_ciphers.as_deref()
        {
            let rare = vm.rare_data();
            rare.tls_default_ca.set(self.tls_ca.clone());
            rare.tls_default_ciphers.set(self.tls_ciphers.clone());
            rare.drop_client_tls_defaults();
        }
    }
}

impl VirtualMachine {
    #[inline]
    fn newer_realm_settings(&self) -> Option<&SharedSettings> {
        let shared = &self.js_thread_group()?.settings;
        (shared.version.load(Ordering::Acquire) != self.realm_settings_version.get())
            .then_some(shared)
    }

    /// Picks up what other threads have set: the proxy variables, the TLS defaults and the entry
    /// point. It replaces them as a setter does, so nothing of them may be borrowed. The event loop
    /// calls it at each turn.
    #[inline]
    pub fn take_realm_settings(&self) {
        if let Some(shared) = self.newer_realm_settings() {
            let current = shared.current.lock();
            current.copy_to(self);
            (self.realm_settings_version).set(shared.version.load(Ordering::Relaxed));
        }
    }

    /// The part of [`take_realm_settings`](Self::take_realm_settings) that can be done anywhere.
    #[inline]
    pub(crate) fn take_realm_flags(&self) {
        if let Some(shared) = self.newer_realm_settings() {
            shared.current.lock().copy_flags_to(self);
        }
    }

    /// `change` sets this VM's copy. It must not use the JavaScript heap.
    pub fn change_realm_settings(&self, change: impl FnOnce()) {
        let Some(group) = self.js_thread_group() else {
            return change();
        };
        let mut current = group.settings.current.lock();
        if self.newer_realm_settings().is_some() {
            current.copy_to(self);
        }
        change();
        *current = Settings::of(self);
        let version = group.settings.version.fetch_add(1, Ordering::Release);
        self.realm_settings_version.set(version.wrapping_add(1));
    }
}
