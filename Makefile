# SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
# SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
# SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
# SPDX-License-Identifier: Apache-2.0

# Makefile - sentin8-e2e-engine (npm lib repo)
#
# The shared end-to-end test engine consumed by every suite
# (@sentin8/e2e-engine: config, cli, flutter semantics, transport,
# narration, guards). Source-only pipeline code + its node test suite;
# no build artifacts beyond the scratch dirs.

SHELL := /bin/bash

.PHONY: help install test lint clean

help: ## Show this help
	@echo "sentin8-e2e-engine (@sentin8/e2e-engine npm lib)"
	@grep -E '^[a-z-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

install: ## npm install
	@npm install

test: ## node --test suite
	@npm test

lint: ## TypeScript typecheck
	@npx tsc --noEmit

clean: ## Remove scratch/run dirs (.run .run/logs .tmp) - engine is source-only
	@rm -rf .run .run/logs .tmp
