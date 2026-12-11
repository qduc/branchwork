RUST_TOOLCHAIN ?= 1.94.0
APP_DIR ?= $(HOME)/Applications
RELEASE ?= 0

ifeq ($(RELEASE),1)
PROFILE := release
BUILD_FLAGS :=
else
PROFILE := debug
BUILD_FLAGS := --debug
endif

APP_BUNDLE := src-tauri/target/$(PROFILE)/bundle/macos/Branchwork.app

.PHONY: build install test

build:
	cargo +$(RUST_TOOLCHAIN) tauri build $(BUILD_FLAGS) --bundles app

install: build
	mkdir -p "$(APP_DIR)"
	ditto "$(APP_BUNDLE)" "$(APP_DIR)/Branchwork.app"

test:
	cargo +$(RUST_TOOLCHAIN) test --locked
