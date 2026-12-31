/* For ENABLE(BRANCH_TARGET_IDENTIFICATION). The sysroot's objects have no BTI, so they get pages of their own. */
SECTIONS {
  HIDDEN(jsc_bti_text_begin = ADDR(.text));
  .text.nobti : ALIGN(CONSTANT(MAXPAGESIZE)) {
    HIDDEN(jsc_bti_text_end = .);
    */Scrt1.o (.text .text.*)
    */crti.o (.text .text.*)
    */crtn.o (.text .text.*)
    */crtbeginS.o (.text .text.*)
    */crtendS.o (.text .text.*)
    *libc_nonshared.a:* (.text .text.*)
    *libpthread_nonshared.a:* (.text .text.*)
    *libgcc.a:* (.text .text.*)
    *libclang_rt.*.a:* (.text .text.*)
  }
  .init : { KEEP(*(SORT_NONE(.init))) }
  .fini : { KEEP(*(SORT_NONE(.fini))) }
  /* It would make the loader map all of the above with PROT_BTI too. */
  /DISCARD/ : { *(.note.gnu.property) }
} INSERT AFTER .text;
