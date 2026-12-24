/* What only ld.so writes gets pages of its own, which a static program makes read-only. See static_tier/chance.h. */
SECTIONS {
  /* To trimming, a use of a symbol is a use of what lies at its address. So none of these may be in .data.rel.ro. */
  .got : ALIGN(CONSTANT(MAXPAGESIZE)) { HIDDEN(bun_relocated_begin = .); }
  .got.plt : { HIDDEN(bun_plt_got = .); }
  .dynamic : { }
  .preinit_array : { }
  .init_array : { }
  .fini_array : { }
  .data.rel.ro : {
    *(.data.rel.ro .data.rel.ro.*)
    . = ALIGN(CONSTANT(MAXPAGESIZE));
    HIDDEN(bun_relocated_end = .);
  }
} INSERT BEFORE .bss;
