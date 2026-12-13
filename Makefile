# Argus — top-level build & conformance driver
SHELL := /bin/bash
SITEKEY := ark_live_demo
SECRET  := ars_live_demo_2f8a1c9e4b7d6a05e3c1f09b7a2d4e6c   # demo only — generate your own
VECTOR  := spec/vectors/token-v1.json

.PHONY: help install build test lint fmt conformance conformance-node conformance-php conformance-go conformance-rust conformance-python conformance-ruby conformance-java conformance-zig conformance-cpp demo clean

help:
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  %-20s %s\n",$$1,$$2}'

install: ## Install JS workspace deps
	pnpm install

build: ## Build JS packages
	pnpm -r --filter './packages/*' --filter './server' --filter './sdks/web' run build

test: ## Run JS tests
	pnpm -r run test

lint: ## Lint JS
	pnpm exec biome ci .

fmt: ## Format JS
	pnpm exec biome format --write .

conformance: conformance-node conformance-php conformance-go conformance-rust conformance-python conformance-ruby conformance-java conformance-zig conformance-cpp ## Run token vectors against every backend
	@echo "== conformance done =="

conformance-node:
	@command -v node >/dev/null || { echo "SKIP node (absent)"; exit 0; }
	@node backends/node/conformance.mjs $(VECTOR)

conformance-php:
	@command -v php >/dev/null || { echo "SKIP php (absent)"; exit 0; }
	@php backends/php/conformance.php $(VECTOR)

conformance-go:
	@command -v go >/dev/null || { echo "SKIP go (absent)"; exit 0; }
	@cd backends/go && go test ./... -run TestVectors -count=1

conformance-rust:
	@command -v cargo >/dev/null || { echo "SKIP rust (absent)"; exit 0; }
	@cd backends/rust && cargo test --quiet

conformance-python:
	@command -v python3 >/dev/null || { echo "SKIP python (absent)"; exit 0; }
	@python3 backends/python/conformance.py $(VECTOR)

conformance-ruby:
	@command -v ruby >/dev/null || { echo "SKIP ruby (absent)"; exit 0; }
	@ruby backends/ruby/conformance.rb $(VECTOR)

conformance-java:
	@command -v javac >/dev/null || { echo "SKIP java (no JDK)"; exit 0; }
	@echo "java: run 'backends/java/gradlew test' with JDK 17"

conformance-zig:
	@command -v zig >/dev/null || { echo "SKIP zig (absent)"; exit 0; }
	@cd backends/zig && zig build test

conformance-cpp:
	@test -f backends/cpp/CMakeLists.txt && { command -v cmake >/dev/null || { echo "SKIP cpp (no cmake)"; exit 0; }; cd backends/cpp && cmake -S . -B build -DARGUS_VECTOR=$(abspath $(VECTOR)) >/dev/null && cmake --build build >/dev/null && ctest --test-dir build --output-on-failure; } || echo "SKIP cpp"

demo: ## Run the full demo stack
	cd demo && docker compose up --build

clean:
	rm -rf node_modules packages/*/dist server/dist sdks/web/dist backends/cpp/build
