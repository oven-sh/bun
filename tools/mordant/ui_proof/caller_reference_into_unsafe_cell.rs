pub struct Shared<T>(std::cell::UnsafeCell<T>);

impl<T> Shared<T> {
    fn get(&self) -> &T {
        unsafe { &*self.0.get() }
    }

    fn set(&self, value: T) {
        unsafe { *self.0.get() = value }
    }
}

#[mordant::requires(!bytes.is_empty())] //~ not proved
fn first(bytes: &[u8]) -> u8 {
    bytes[0]
}

pub fn caller(shared: &Shared<Vec<u8>>) -> u8 {
    let bytes = shared.get();
    if bytes.is_empty() {
        return 0;
    }
    shared.set(Vec::new());
    first(bytes) //~ `requires` of `first` may not hold //~ counterexample
}

#[mordant::trusted("a view")]
#[mordant::ensures(true)]
fn view(shared: &Shared<u8>) -> &u8 {
    shared.get()
}

#[mordant::ensures(true)]
fn proved(shared: &Shared<u8>) -> u8 {
    *view(shared) //~ not supported by `prove`: a call that may make a reference from a pointer or an `UnsafeCell`
}

pub struct Raw(*const [u8]);

impl Raw {
    fn slice(&self) -> &[u8] {
        unsafe { &*self.0 }
    }
}

pub fn from_pointer(raw: &Raw, callback: fn()) -> u8 {
    let bytes = raw.slice();
    if bytes.is_empty() || bytes[0] == 0 {
        return 0;
    }
    callback();
    positive(bytes[0]) //~ `requires` of `positive` may not hold //~ counterexample
}

#[mordant::requires(n > 0)] //~ not proved
fn positive(n: u8) -> u8 {
    9 / n
}
