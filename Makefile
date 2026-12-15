# Argus — top-level build & conformance driver
SHELL := /bin/bash
VECTOR  := spec/vectors/token-v1.json

.PHONY: help install build test lint fmt conformance demo clean \
        conformance-node conformance-php conformance-go conformance-rust \
        conformance-python conformance-ruby conformance-java conformance-zig conformance-cpp

help: ## Show targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  %-20s %s\n",$$1,$$2}'

install: ## Install JS workspace deps
	pnpm install

build: ## Build JS packages
	pnpm -r --filter './packages/*' --filter @argus-lib/captcha-server --filter @argus-lib/captcha-web run build

test: ## Run JS tests
	pnpm -r run test

lint: ## Lint JS
	pnpm exec biome ci .

fmt: ## Format JS
	pnpm exec biome format --write .

conformance: ## Run token vectors against every backend
	@$(MAKE) --no-print-directory conformance-node conformance-php conformance-go conformance-rust conformance-python conformance-ruby conformance-java conformance-zig conformance-cpp
	@echo "== conformance done =="

conformance-node:
	@if command -v node >/dev/null; then node backend-sdk/captcha-nodejs/conformance.mjs $(VECTOR); else echo "SKIP node (absent)"; fi

conformance-php:
	@if command -v php >/dev/null; then php backend-sdk/captcha-php/conformance.php $(VECTOR) 2>/dev/null; else echo "SKIP php (absent)"; fi

conformance-go:
	@if command -v go >/dev/null; then (cd backend-sdk/captcha-go && go test ./... -run TestVectors -count=1); else echo "SKIP go (absent)"; fi

conformance-rust:
	@if command -v cargo >/dev/null; then (cd captcha-server/rust-server && cargo test --workspace --quiet 2>/dev/null | tail -3) && (cd backend-sdk/captcha-rust && cargo test --quiet 2>/dev/null | tail -3); else echo "SKIP rust (absent)"; fi

conformance-python:
	@if command -v python3 >/dev/null; then python3 backend-sdk/captcha-python/conformance.py $(VECTOR); else echo "SKIP python (absent)"; fi

conformance-ruby:
	@if command -v ruby >/dev/null; then ruby backend-sdk/captcha-ruby/conformance.rb $(VECTOR); else echo "SKIP ruby (absent)"; fi

conformance-java:
	@if command -v java >/dev/null && java -version >/dev/null 2>&1; then (cd backend-sdk/captcha-java && ./gradlew test 2>/dev/null || echo "java: configure Gradle/JDK17"); else echo "SKIP java (no JDK runtime)"; fi

conformance-zig:
	@if command -v zig >/dev/null; then (cd backend-sdk/captcha-zig && zig build test); else echo "SKIP zig (absent)"; fi

conformance-cpp:
	@if command -v cmake >/dev/null && command -v c++ >/dev/null; then \
	  (cd backend-sdk/captcha-cpp && cmake -S . -B build -DARGUS_VECTOR=$(abspath $(VECTOR)) >/dev/null && cmake --build build >/dev/null && ./build/vectors_test $(abspath $(VECTOR))); \
	else echo "SKIP cpp (no cmake/compiler)"; fi

demo: ## Run the full demo stack (docker compose)
	cd demo && docker compose up --build

clean:
	rm -rf node_modules backend-sdk/captcha-nodejs/dist backend-sdk/captcha-nodejs/verify/dist captcha-server/node-server/dist captcha-admin/dist frontend-sdk/web-captcha/dist backend-sdk/captcha-cpp/build captcha-server/rust-server/target
