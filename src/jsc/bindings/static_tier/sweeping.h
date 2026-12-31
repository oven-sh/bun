// clang-format off
// A string gets a new cell of the engine each time that it crosses, and a dead cell keeps what it owns until its block is swept.
//
// So the blocks that are still unswept when a collection begins are swept after it: as many bytes of blocks as the engine has allocated since the last one.
// That bounds the time by the allocation, and the wait of a dead cell by two rounds through the blocks.
struct Sweeping final : JSC::HeapObserver, JSC::WeakGCHashTable {
  static B reaches(auto& list, u32 index) {
    while (list.size() <= index) if (!list.tryConstructAndAppend()) return false;
    return true;
  }
  // The blocks of a directory that have been swept here, and have neither got nor lost a cell since. They are left out, although a full collection takes all for unswept.
  struct Settled {
    // One for each word of the directory's bits.
    struct Group { u32 bits; u16 cells[32]; };
    static_assert(JSC::BlockDirectoryBits::bitsPerSegment == 32 && JSC::MarkedBlock::atomsPerBlock <= UINT16_MAX);
    WTF::Vector<Group, 0, WTF::CrashOnOverflow, 1> groups;

    u32 word(u32 n) const { return n < groups.size() ? groups[n].bits : 0; }
    B has(u32 index) const { return word(index / 32) >> index % 32 & 1; }
    void add(u32 index, u16 cells) { if (reaches(groups, index / 32)) groups[index / 32].bits |= 1u << index % 32, groups[index / 32].cells[index % 32] = cells; }
    // Without new cells, the same number means the same ones.
    void recount(u32 index, u16 cells) { if (Group& group = groups[index / 32]; group.cells[index % 32] != cells) group.bits &= ~(1u << index % 32); }
    void review(JSC::BlockDirectory& directory, B is_full) {
      directory.assertMayAccessBitsUnlocked();
      // That includes a block which has replaced another.
      for (u32 n = 0; n < groups.size(); n++) groups[n].bits &= ~directory.edenBitsView().unsafeWords().word(n);
      if (!is_full || groups.isEmpty()) return;
      directory.emptyBitsView().forEachSetBit([&](u32 index) { if (has(index)) recount(index, 0); });
      directory.forEachNotEmptyBlock([&](auto* block) { if (has(block->index())) recount(block->index(), block->markCount()); });
    }
  };

  JSC::Heap& heap;
  // By the number of the directory. New ones come last, and none ever goes.
  WTF::Vector<Settled> settled;
  // What is left of this round. These are only hints: by its turn, a block may have been swept, or freed and replaced.
  struct Place { JSC::BlockDirectory* directory; u32 number, index; };
  WTF::Vector<Place, 64> overdue;
  u64 allocated = heap.totalBytesAllocated();

  Sweeping(JSC::Heap& heap) : heap(heap) {
    heap.addObserver(this), heap.registerWeakGCHashTable(this);
    heap.addGCCompletionCallback({ [](JSContextGroupRef, void* self) { ((Sweeping*)self)->go_on(); }, this });
  }
  // These two may be on the collector's thread, while the program's is stopped.
  void willGarbageCollect(void) final {
    // Or only a full collection would call the next one.
    markDirty(heap.vm());
    if (overdue.size()) return;
    u32 number = 0;
    for (auto* directory = heap.objectSpace().firstDirectory(); directory; directory = directory->nextDirectory(), number++) {
      // Mere storage owns nothing.
      if (!JSC::isJSCellKind(directory->cellKind())) continue;
      directory->assertMayAccessBitsUnlocked();
      auto unswept = directory->unsweptBitsView();
      for (u32 n = 0; n < unswept.arrayLength(); n++)
        for (u32 bits = unswept.unsafeWords().word(n) & ~(number < settled.size() ? settled[number].word(n) : 0); bits; bits &= bits - 1)
          if (!overdue.tryAppend(Place { directory, number, 32 * n + std::countr_zero(bits) })) return;
    }
  }
  // The program allocates during a collection too. Only here are the marks final while the engine still knows which blocks have got new cells.
  void reconcileWeakReferencesAtGCEnd(JSC::VM&, JSC::CollectionScope scope) final {
    auto* directory = heap.objectSpace().firstDirectory();
    for (Settled& each : settled) each.review(*directory, scope == JSC::CollectionScope::Full), directory = directory->nextDirectory();
  }
  void didGarbageCollect(JSC::CollectionScope) final {}
  // Where the engine itself sweeps all blocks if memory is short, and in the same way.
  void go_on(void) {
    for (u64 paid = std::exchange(allocated, heap.totalBytesAllocated()); paid < allocated && overdue.size();) {
      auto [directory, number, index] = overdue.takeLast();
      directory->assertMayAccessBitsUnlocked();
      auto* block = directory->isUnswept(index) ? directory->findBlockToSweep(index) : nullptr;
      if (!block) continue;
      if (reaches(settled, number)) settled[number].add(index, block->markCount());
      block->sweep(nullptr), directory->didFinishUsingBlock(block), paid += JSC::MarkedBlock::blockSize;
    }
    if (overdue.isEmpty()) overdue.shrinkToFit();
  }
};
