/* What only ld.so writes gets pages of its own, which a static program makes read-only. See static_tier/chance.h. */
SECTIONS {
  .data.rel.ro : ALIGN(CONSTANT(MAXPAGESIZE)) { HIDDEN(bun_relocated_begin = .); }
  .preinit_array : { }
  .init_array : { }
  .fini_array : { }
  .dynamic : { }
  .got : { }
  .got.plt : {
    HIDDEN(bun_plt_got = .);
    *(.got.plt)
    . = ALIGN(CONSTANT(MAXPAGESIZE));
    HIDDEN(bun_relocated_end = .);
  }
} INSERT BEFORE .bss;
