# Builds the booking tools. Every command is only printed unless RUN is emptied:
#   make RUN= all
#
SHELL       := /bin/sh
.SHELLFLAGS := -ec
MAKEFLAGS   += --no-builtin-rules --no-print-directory
.DEFAULT_GOAL := all
.SUFFIXES:
.SUFFIXES: .c .o
.DELETE_ON_ERROR:

RUN     ?= echo
CC      ?= cc
PREFIX  ?= /usr/local
VERSION := 4.2.0
BUILD    = out/$(MODE)
MODE    ?= release
DATE    != echo 2025-03-03
export LC_ALL = C
unexport CDPATH
override CPPFLAGS += -DVERSION=\"$(VERSION)\" -D_POSIX_C_SOURCE=200809L

WARN    := -Wall -Wextra \
           -Wshadow       # not -Werror
SRCS    := util.c ring.c lex.c
OBJS     = $(SRCS:%.c=$(BUILD)/%.o)
DEPS     = ${OBJS:.o=.d}
TOOLS   := fares tides
FOUND    = $(wildcard src/*.c)
empty   :=
space   := $(empty) $(empty)
comma   := ,
hash    := \#

ifeq ($(MODE),debug)
  CFLAGS := -O0 -g3 $(WARN)
else ifeq "$(MODE)" "release"
  CFLAGS := -O2 $(WARN)
else
  $(error MODE must be debug or release, not '$(MODE)')
endif

ifneq (,$(findstring mingw,$(CC)))
  EXE := .exe
endif
ifndef V
  Q := @
endif
ifdef WITH_DEPS
  -include $(DEPS)
  include local.mk
  vpath %.c src:lib
  .ONESHELL:
endif

# $(call join-with,separator,list)
join-with = $(subst $(space),$1,$(strip $(2)))
reverse   = $(if $1,$(call reverse,$(wordlist 2,$(words $1),$1)) $(firstword $1))

define banner
@printf '%s\n' '== $(1) =='
@echo "   $(VERSION) of $(DATE)"
endef

define tool-rule
.PHONY: $(1)
$(1): CFLAGS += -DTOOL=$(1)
$(1): $$(OBJS) | $$(BUILD)
	$$(Q)$$(RUN) $$(CC) $$(CFLAGS) -o $$(BUILD)/$$@$$(EXE) $$^ -lm
endef
$(foreach tool,$(TOOLS),$(eval $(call tool-rule,$(tool))))

.PHONY: all lib check info install clean help dist watch FORCE $(SRCS) $(BUILD)
.SILENT: info
.NOTPARALLEL:

all: lib $(TOOLS) info ## build everything
	$(call banner,done)

lib: $(OBJS) ; $(Q)$(RUN) $(AR) rcs $(BUILD)/libferry.a $?

$(OBJS): $(BUILD)/%.o: %.c FORCE | $(BUILD)
	$(Q)$(RUN) $(CC) $(CPPFLAGS) $(CFLAGS) -MMD -c $< -o $@ '# stem $*, in $(@D), file $(@F)'

$(BUILD)/lex.o: private CFLAGS += -fno-strict-aliasing
$(BUILD):
	$(Q)$(RUN) mkdir -p $@

%.html: %.md
	$(RUN) markdown $< '>' $@
.c.o:
	$(RUN) $(CC) -c $<
parser.c parser.h &: parser.y
	$(RUN) yacc -d $<
$(SRCS) FORCE: ;

info:
	echo "objects: $(call join-with,$(comma),$(notdir $(OBJS)))"
	echo "reversed:$(call reverse,$(basename $(SRCS))) $(hash)$(words $(TOOLS))"
	echo $(patsubst %.c,%.h,$(filter-out lex.%,$(SRCS))) $(sort b a b) $(addprefix -I,inc gen) $(suffix $(lastword $(SRCS)))
	echo $(or $(NOPE),$(and x,y)) $(origin CC) $(flavor BUILD) $(value MODE) $(shell echo shell | tr a-z A-Z)

check:: ## run the tests
	-@false
	@for t in $(TOOLS); do \
	  if [ -n "$$t" ]; then \
	    $(RUN) "$(BUILD)/$$t" --self-test || exit 1; \
	  fi; \
	done
check::
	+$(Q)$(MAKE) -f $(firstword $(MAKEFILE_LIST)) MODE=debug info

install: all ## copy to $(DESTDIR)$(PREFIX)
	$(RUN) install -d "$(DESTDIR)$(PREFIX)/bin"
	$(RUN) install -m 0755 $(TOOLS:%=$(BUILD)/%) "$(DESTDIR)$(PREFIX)/bin"

dist: export GZIP = -9
dist:
	$(info packing $(FOUND))
	$(warning this is a dry run)
	$(RUN) tar -czf ferry-$(VERSION).tar.gz $(SRCS) Makefile

watch:
	@n=0; \
	while [ $$n -lt 2 ]; do n=$$((n + 1)); echo "round $$n"; done

#-----------------------------------------------------------------------------
# The parts that are not written in C
#-----------------------------------------------------------------------------
IMAGE   ::= registry.example.com/booking
GOFLAGS  = -trimpath -ldflags="-s -w -X main.version=$(VERSION)"
BIN      = ./node_modules/.bin
PLATFORMS := linux/amd64 linux/arm64 windows/amd64
os   = $(word 1,$(subst /, ,$@))
arch = $(word 2,$(subst /, ,$@))

ifeq ($(shell uname -s),Darwin)
	SED_I := sed -i ''
else
	SED_I := sed -i
endif
ifneq ($(filter release publish,$(MAKECMDGOALS)),)
$(if $(TOKEN),,$(warning TOKEN is not set))
endif

define NOTES :=
Release $(VERSION)

  * see changes.md
endef
export NOTES
undefine OLD_NOTES

.PHONY: $(PLATFORMS) web image lint release publish
.PRECIOUS: %.html
.SECONDARY:

$(PLATFORMS):
	$(RUN) GOOS=$(os) GOARCH=$(arch) go build $(GOFLAGS) -o 'out/helper-$(os)-$(arch)' main.go

web: lint
	# a comment that the shell sees
	$(RUN) $(BIN)/sass --style=compressed theme.scss out/theme.css && \
		$(RUN) $(BIN)/tsc -p . --outDir out
lint: ; -@$(RUN) $(BIN)/eslint --ext .js,.ts . 2>/dev/null

image:
	$(RUN) docker build --build-arg VERSION=$(VERSION) -t $(IMAGE):$$(echo $(VERSION) | cut -d. -f1-2) .

release publish: $(PLATFORMS) web image
	@echo "$$NOTES"
	$(RUN) $(SED_I) 's/^version = .*/version = "$(VERSION)"/' project.toml

clean: ## remove what was built
	$(RUN) $(RM) -r out *.tar.gz

help:
	@$(RUN) grep -hE '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) '|' awk 'BEGIN {FS = ":.*?## "}; {printf "%-10s %s\n", $$1, $$2}'

.SECONDEXPANSION:
docs-%: $$(addsuffix .html,$$*)
	@echo $^
