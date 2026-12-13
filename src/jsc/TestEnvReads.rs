//! What a test file's own code read from the environment, as part of its input record.
//!
//! While a VM records, `process.env` (which `Bun.env` and `import.meta.env` read too) is behind a
//! proxy that reports each variable looked up by name, each one written, and each listing of the
//! variables (`recordedEnv` in `ProcessObjectInternals.ts`). A variable the file reads is an input
//! with the value the run was started with, or as not set. One the file wrote before it read it is
//! not: what it reads then is its own. A file that lists the variables depends on all of them,
//! except those a shell or terminal sets anew for each session ([`VOLATILE`]).
//!
//! Values are those of [`Environment`], taken once when recording starts, before any test file
//! runs: a test file's write to `process.env` never reaches it, and validation after files ran
//! compares against the same values as validation before. What the runner sets for its own
//! purposes afterwards, such as the worker ids of `--parallel`, is not in it and is no input.
//!
//! On Windows a variable has one value whatever the case of its name: `process.env` looks it up by
//! the name in upper case, and the env loader compares ASCII letters without their case. So every
//! name is taken in ASCII upper case ([`key`]), and a read of a name with other than ASCII in it,
//! where the two do not fold alike, counts as a listing.
//!
//! What Bun reads natively without the object (the proxies of `fetch`, the credentials of
//! `Bun.s3`) is not seen here.

use bun_sort::SharedSort as _;
use core::cell::OnceCell;

use bun_collections::StringHashMap;

/// What a shell, a terminal or a login session sets anew each time, and what says nothing a test
/// file that lists the environment could depend on: the shell's own bookkeeping, the size and
/// identity of the terminal window, and the sockets and ids of the session. Listing reads every
/// variable by its name too, so in a file that lists, a read of one of these by name cannot be
/// told from the listing and is left out with it; in a file that does not list, it is an input.
const VOLATILE: [&[u8]; 30] = [
    // The shell: the last command, the working directory (which the fingerprint has), the nesting.
    b"_",
    b"PWD",
    b"OLDPWD",
    b"SHLVL",
    // The terminal window: its size and which one it is.
    b"COLUMNS",
    b"LINES",
    b"WINDOWID",
    b"TERM_SESSION_ID",
    b"ITERM_SESSION_ID",
    b"KITTY_WINDOW_ID",
    b"KITTY_PID",
    b"KITTY_LISTEN_ON",
    b"WEZTERM_PANE",
    b"WEZTERM_UNIX_SOCKET",
    b"ALACRITTY_WINDOW_ID",
    b"ALACRITTY_SOCKET",
    b"WT_SESSION",
    // The terminal multiplexer's pane.
    b"TMUX",
    b"TMUX_PANE",
    b"STY",
    b"WINDOW",
    // The login session: its id, its connection and its agents' sockets.
    b"XDG_SESSION_ID",
    b"SSH_TTY",
    b"SSH_CLIENT",
    b"SSH_CONNECTION",
    b"SSH_AUTH_SOCK",
    b"GPG_TTY",
    // The systemd unit the shell was started from.
    b"INVOCATION_ID",
    b"JOURNAL_STREAM",
    b"SYSTEMD_EXEC_PID",
];

/// The name a variable is recorded and looked up by: on Windows in ASCII upper case.
pub fn key(name: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    if cfg!(windows) && name.iter().any(u8::is_ascii_lowercase) {
        return std::borrow::Cow::Owned(name.to_ascii_uppercase());
    }
    std::borrow::Cow::Borrowed(name)
}

/// More distinct names than this, and the file is taken to depend on every variable instead.
const MAX_NAMES: usize = 1024;

/// The environment the run was started with: what the env loader held when recording started,
/// which is what seeds each test file's `process.env`.
pub struct Environment {
    /// Sorted by name.
    variables: Vec<(Box<[u8]>, Box<[u8]>)>,
    /// Whether the runner itself sets the variable of that name, so it is no input.
    set_by_runner: fn(&[u8]) -> bool,
    listed: OnceCell<[u8; 32]>,
}

impl Environment {
    pub fn new(
        variables: impl Iterator<Item = (Box<[u8]>, Box<[u8]>)>,
        set_by_runner: fn(&[u8]) -> bool,
    ) -> Environment {
        let mut variables: Vec<_> = variables
            .map(|(name, value)| match key(&name) {
                std::borrow::Cow::Owned(upper) => (upper.into_boxed_slice(), value),
                std::borrow::Cow::Borrowed(_) => (name, value),
            })
            .filter(|(name, _)| !set_by_runner(name))
            .collect();
        variables.shared_sort();
        variables.dedup_by(|a, b| a.0 == b.0);
        Environment {
            variables,
            set_by_runner,
            listed: OnceCell::new(),
        }
    }

    /// Puts `value` in place of what `name` has; `None` unsets it.
    pub fn set(&mut self, name: &[u8], value: Option<&[u8]>) {
        let name = &*key(name);
        let at = self.variables.binary_search_by(|(it, _)| (**it).cmp(name));
        match (at, value) {
            (Ok(at), Some(value)) => self.variables[at].1 = Box::from(value),
            (Ok(at), None) => drop(self.variables.remove(at)),
            (Err(at), Some(value)) => {
                self.variables
                    .insert(at, (Box::from(name), Box::from(value)));
            }
            (Err(_), None) => {}
        }
        self.listed = OnceCell::new();
    }

    pub fn get(&self, name: &[u8]) -> Option<&[u8]> {
        let name = &*key(name);
        let at = self
            .variables
            .binary_search_by(|(it, _)| (**it).cmp(name))
            .ok()?;
        Some(&self.variables[at].1)
    }

    /// What an entry of the variable `name` carries: a hash of the name and the value, so the
    /// store holds no value and equal values of two variables do not show; `None` when not set.
    pub fn check(&self, name: &[u8]) -> Option<[u8; 32]> {
        let name = &*key(name);
        let value = self.get(name)?;
        let mut text = Vec::with_capacity(name.len() + 1 + value.len());
        text.extend_from_slice(name);
        text.push(0);
        text.extend_from_slice(value);
        Some(sha256(&text))
    }

    /// What the entry of a file that listed the variables carries: a hash of every variable that
    /// is not one of [`VOLATILE`].
    pub fn listed_check(&self) -> [u8; 32] {
        *self.listed.get_or_init(|| {
            let mut text = Vec::with_capacity(4096);
            for (name, value) in &self.variables {
                if VOLATILE.contains(&&**name) {
                    continue;
                }
                text.extend_from_slice(name);
                text.push(0);
                text.extend_from_slice(value);
                text.push(0);
            }
            sha256(&text)
        })
    }
}

fn sha256(bytes: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    bun_sha_hmac::sha::hashers::SHA256::hash(bytes, &mut out);
    out
}

/// What one test file read from the environment.
#[derive(Default)]
pub struct EnvReads {
    /// The variables read by name, in the order of their first read.
    names: Vec<Box<[u8]>>,
    seen: StringHashMap<()>,
    /// The variables the file wrote or deleted.
    written: StringHashMap<()>,
    listed: bool,
}

impl EnvReads {
    /// `name` is a [`key`].
    pub fn read(&mut self, environment: &Environment, name: &[u8]) {
        if cfg!(windows) && !name.is_ascii() {
            self.listed = true;
            return;
        }
        if (environment.set_by_runner)(name)
            || self.written.contains_key(name)
            || self.seen.contains_key(name)
        {
            return;
        }
        if self.names.len() == MAX_NAMES {
            // A listing covers every name but the volatile ones, also the ones that are not set.
            self.listed = true;
            return;
        }
        bun_core::handle_oom(self.seen.put(name, ()));
        self.names.push(Box::from(name));
    }

    /// `name` is a [`key`].
    pub fn wrote(&mut self, name: &[u8]) {
        if !self.written.contains_key(name) && self.written.count() < MAX_NAMES {
            bun_core::handle_oom(self.written.put(name, ()));
        }
    }

    pub fn list(&mut self) {
        self.listed = true;
    }

    pub fn listed(&self) -> bool {
        self.listed
    }

    /// The variables that are inputs by name.
    pub fn names(&self) -> impl Iterator<Item = &[u8]> {
        let listed = self.listed;
        self.names
            .iter()
            .map(|it| &**it)
            .filter(move |name| !(listed && VOLATILE.contains(name)))
    }
}
