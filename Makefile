RUST_TOOLCHAIN ?= 1.94.0
RELEASE ?= 0
HOST_OS := $(shell uname -s)

ifeq ($(RELEASE),1)
PROFILE := release
BUILD_FLAGS :=
else
PROFILE := debug
BUILD_FLAGS := --debug
endif

ifeq ($(HOST_OS),Darwin)
APP_DIR ?= $(HOME)/Applications
BUNDLE_FLAGS := --bundles app
APP_BUNDLE := src-tauri/target/$(PROFILE)/bundle/macos/Branchwork.app
else ifeq ($(HOST_OS),Linux)
APP_DIR ?= $(HOME)/.local/bin
BUNDLE_FLAGS := --no-bundle
APP_BINARY := src-tauri/target/$(PROFILE)/branchwork
endif

.PHONY: build install test

build:
ifneq ($(BUNDLE_FLAGS),)
	cargo +$(RUST_TOOLCHAIN) tauri build $(BUILD_FLAGS) $(BUNDLE_FLAGS)
else
	@printf 'make build and make install support Linux and macOS (detected %s).\n' '$(HOST_OS)' >&2; exit 1
endif

install: build
ifeq ($(HOST_OS),Darwin)
	mkdir -p "$(APP_DIR)"
	ditto "$(APP_BUNDLE)" "$(APP_DIR)/Branchwork.app"
else ifeq ($(HOST_OS),Linux)
	install -d "$(APP_DIR)"
	install -m 755 "$(APP_BINARY)" "$(APP_DIR)/branchwork"
endif

test:
	cargo +$(RUST_TOOLCHAIN) test --locked
