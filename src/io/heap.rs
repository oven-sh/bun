use core::cell::Cell;
use core::ptr::{self, NonNull};

/// An intrusive heap implementation backed by a pairing heap[1] implementation.
///
/// Why? Intrusive data structures require the element type to hold the metadata
/// required for the structure, rather than an additional container structure.
/// There are numerous pros/cons that are documented well by Boost[2]. Here
/// the primary benefits are making data structures allocation free
/// (rather, shifting allocation up to the consumer which can choose how they
/// want the memory to be available). There are various costs to this such as
/// the costs of pointer chasing, larger memory overhead, requiring the element
/// type to be aware of its container, etc. But for certain use cases an intrusive
/// data structure can yield much better performance.
///
/// Usage notes:
/// - The element T is expected to have a field "heap" of type IntrusiveField.
/// - You can easily make this a min or max heap by inverting the result of
///   [`HeapNode::less`].
///
/// [1]: https://en.wikipedia.org/wiki/Pairing_heap
/// [2]: https://www.boost.org/doc/libs/1_64_0/doc/html/intrusive/intrusive_vs_nontrusive.html
pub struct Intrusive<T: HeapNode> {
    root: Cell<*mut T>,
    /// `None` once that element has left the heap.
    last_appended: Cell<Option<NonNull<T>>>,
    /// One bit for each of the last eight appends: whether its element was greater than the one before.
    ascents: Cell<u8>,
}

/// An element of an [`Intrusive`] heap.
pub trait HeapNode: Sized {
    fn heap(&self) -> &IntrusiveField<Self>;
    fn less(&self, other: &Self) -> bool;
}

impl<T: HeapNode> Default for Intrusive<T> {
    fn default() -> Self {
        Self {
            root: Cell::new(ptr::null_mut()),
            last_appended: Cell::new(None),
            ascents: Cell::new(0),
        }
    }
}

impl<T: HeapNode> Intrusive<T> {
    /// Insert a new element v into the heap. An element v can only
    /// be a member of a single heap at any given time. When compiled
    /// with runtime-safety, assertions will help verify this property.
    pub unsafe fn insert(&self, v: *mut T) {
        // SAFETY: caller guarantees `v` is a valid node not
        // currently in any heap; `self.root` is either null or a valid node.
        let root = self.root.get();
        self.root.set(if !root.is_null() {
            self.meld(v, root)
        } else {
            v
        });
    }

    /// As [`Self::insert`]. Elements appended in ascending order form a chain, so each is popped in constant time.
    pub unsafe fn append(&self, v: *mut T) {
        // SAFETY: as in `insert`; `last` is a node in this heap.
        let last = self.last_appended.replace(NonNull::new(v));
        let ascends = last.is_some_and(|last| last.as_ref().less(&*v));
        self.ascents.update(|bits| (bits << 1) | u8::from(ascends));
        // Short chains cost more than they save.
        if self.ascents.get() == u8::MAX
            && let Some(last) = last
            && last.as_ref().heap().child.get().is_null()
        {
            last.as_ref().heap().child.set(v);
            (*v).heap().prev.set(last.as_ptr());
        } else {
            self.insert(v);
        }
    }

    /// As [`Self::remove`], but a chain that `v` is in the middle of stays in one piece.
    pub unsafe fn remove_appended(&self, v: *mut T) {
        // SAFETY: as in `remove`; the links of `v` are either null or valid nodes.
        let (prev, child) = ((*v).heap().prev.get(), (*v).heap().child.get());
        let is_only_child = |parent: *mut T, node: *mut T| {
            (*parent).heap().child.get() == node && (*node).heap().next.get().is_null()
        };
        if prev.is_null() || child.is_null() || !is_only_child(prev, v) || !is_only_child(v, child)
        {
            return self.remove(v);
        }
        self.forget_if_last_appended(v);
        (*prev).heap().child.set(child);
        (*child).heap().prev.set(prev);
        (*v).heap().clear();
    }

    fn forget_if_last_appended(&self, v: *mut T) {
        if self.last_appended.get() == NonNull::new(v) {
            self.last_appended.set(None);
        }
    }

    /// Look at the next minimum value but do not remove it.
    pub fn peek(&self) -> *mut T {
        self.root.get()
    }

    /// SAFETY: the linked nodes are valid, and none is linked or unlinked while the iterator is in use.
    pub unsafe fn iter(&self) -> impl Iterator<Item = *mut T> {
        let root = self.root.get();
        // SAFETY: fn contract.
        core::iter::successors((!root.is_null()).then_some(root), |&node| unsafe {
            Self::visited_after(node)
        })
    }

    /// Depth first, without recursion: a heap can degenerate into a single chain. One copy serves every walk.
    #[inline(never)]
    unsafe fn visited_after(mut node: *mut T) -> Option<*mut T> {
        let child = (*node).heap().child.get();
        if !child.is_null() {
            return Some(child);
        }
        loop {
            let next = (*node).heap().next.get();
            if !next.is_null() {
                return Some(next);
            }
            // `prev` is the left sibling, or the parent for the leftmost child.
            let mut prev = (*node).heap().prev.get();
            while !prev.is_null() && (*prev).heap().child.get() != node {
                node = prev;
                prev = (*node).heap().prev.get();
            }
            if prev.is_null() {
                return None;
            }
            node = prev;
        }
    }

    /// Delete the minimum value from the heap and return it.
    pub unsafe fn delete_min(&self) -> *mut T {
        let root = self.root.get();
        if !root.is_null() {
            self.forget_if_last_appended(root);
            self.unlink_root(root);
        }
        root
    }

    /// SAFETY: `root` is the heap's root.
    unsafe fn unlink_root(&self, root: *mut T) {
        // SAFETY: `root` is non-null and valid.
        let child = (*root).heap().child.get();
        self.root.set(if !child.is_null() {
            self.combine_siblings(child)
        } else {
            ptr::null_mut()
        });

        // Clear pointers with runtime safety so we can verify on
        // insert that values aren't incorrectly being set multiple times.
        (*root).heap().clear();
    }

    /// Remove the value v from the heap.
    pub unsafe fn remove(&self, v: *mut T) {
        self.forget_if_last_appended(v);

        // If v doesn't have a previous value, this must be the root
        // element. If it is NOT the root element, v can't be in this
        // heap and we trigger an assertion failure.
        // SAFETY: caller guarantees `v` is a valid node currently in this heap.
        let prev = (*v).heap().prev.get();
        if prev.is_null() {
            debug_assert!(self.root.get() == v);
            // Through `v`: its owner may be dropping it, which the stored pointer must not alias.
            self.unlink_root(v);
            return;
        }

        // Detach "v" from the tree and clean up any links so it
        // is as if this node never nexisted. The previous value
        // must point to the proper next value and the pointers
        // must all be cleaned up.
        let v_next = (*v).heap().next.get();
        if !v_next.is_null() {
            (*v_next).heap().prev.set(prev);
        }
        if (*prev).heap().child.get() == v {
            (*prev).heap().child.set(v_next);
        } else {
            (*prev).heap().next.set(v_next);
        }
        (*v).heap().prev.set(ptr::null_mut());
        (*v).heap().next.set(ptr::null_mut());

        // If we have children, then we need to merge them back in.
        let child = (*v).heap().child.get();
        if child.is_null() {
            return;
        }
        (*v).heap().child.set(ptr::null_mut());
        let x = self.combine_siblings(child);
        // SAFETY: `self.root` is non-null here — `v` had a `prev`, so it was not the
        // root, hence the heap is non-empty.
        self.root.set(self.meld(x, self.root.get()));
    }

    /// Meld (union) two heaps together. This isn't a generalized
    /// union. It assumes that a.heap.next is null so this is only
    /// meant in specific scenarios in the pairing heap where meld
    /// is expected.
    ///
    /// For example, when melding a new value "v" with an existing
    /// root "root", "v" must always be the first param.
    unsafe fn meld(&self, a: *mut T, b: *mut T) -> *mut T {
        // SAFETY: `a` and `b` are distinct valid nodes (caller invariant).
        debug_assert!((*a).heap().next.get().is_null());

        if (*a).less(&*b) {
            // B points back to A
            (*b).heap().prev.set(a);

            // If B has siblings, then A inherits B's siblings
            // and B's immediate sibling must point back to A to
            // maintain the doubly linked list.
            let b_next = (*b).heap().next.get();
            if !b_next.is_null() {
                (*a).heap().next.set(b_next);
                (*b_next).heap().prev.set(a);
                (*b).heap().next.set(ptr::null_mut());
            }

            // If A has a child, then B becomes the leftmost sibling
            // of that child.
            let a_child = (*a).heap().child.get();
            if !a_child.is_null() {
                (*b).heap().next.set(a_child);
                (*a_child).heap().prev.set(b);
            }

            // B becomes the leftmost child of A
            (*a).heap().child.set(b);

            return a;
        }

        // Replace A with B in the tree. Any of B's children
        // become siblings of A. A becomes the leftmost child of B.
        // A points back to B
        (*b).heap().prev.set((*a).heap().prev.get());
        (*a).heap().prev.set(b);
        let b_child = (*b).heap().child.get();
        if !b_child.is_null() {
            (*a).heap().next.set(b_child);
            (*b_child).heap().prev.set(a);
        }
        (*b).heap().child.set(a);
        b
    }

    /// Combine the siblings of the leftmost value "left" into a single
    /// new rooted with the minimum value.
    unsafe fn combine_siblings(&self, left: *mut T) -> *mut T {
        // SAFETY: `left` is a valid non-null node (caller invariant).
        (*left).heap().prev.set(ptr::null_mut());

        // Merge pairs right
        let mut root: *mut T = 'root: {
            let mut a: *mut T = left;
            loop {
                let mut b = (*a).heap().next.get();
                if b.is_null() {
                    break 'root a;
                }
                (*a).heap().next.set(ptr::null_mut());
                b = self.meld(a, b);
                let next_a = (*b).heap().next.get();
                if next_a.is_null() {
                    break 'root b;
                }
                a = next_a;
            }
        };

        // Merge pairs left
        loop {
            let b = (*root).heap().prev.get();
            if b.is_null() {
                return root;
            }
            (*b).heap().next.set(ptr::null_mut());
            root = self.meld(b, root);
        }
    }
}

/// The state that is required for IntrusiveHeap element types. This
/// should be set as the "heap" field in the type T.
pub struct IntrusiveField<T> {
    child: Cell<*mut T>,
    prev: Cell<*mut T>,
    next: Cell<*mut T>,
}

impl<T> IntrusiveField<T> {
    fn clear(&self) {
        self.child.set(ptr::null_mut());
        self.prev.set(ptr::null_mut());
        self.next.set(ptr::null_mut());
    }
}

impl<T> Default for IntrusiveField<T> {
    fn default() -> Self {
        Self {
            child: Cell::new(ptr::null_mut()),
            prev: Cell::new(ptr::null_mut()),
            next: Cell::new(ptr::null_mut()),
        }
    }
}
