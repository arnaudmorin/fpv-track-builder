BINARY  := fpv-track-builder
ADDR    ?= 127.0.0.1:8082
DATA    ?= tracks
DIST    := dist
PLATFORMS := linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64

THREE_VERSION := 0.160.0
THREE_CDN     := https://cdn.jsdelivr.net/npm/three@$(THREE_VERSION)

GOFLAGS := -trimpath
LDFLAGS := -s -w

.PHONY: all build run open dev vet fmt test check dist clean vendor help docker-build up down logs

all: build

## build: compile the binary (web assets are embedded)
build:
	go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o $(BINARY) .

## run: build and start the server (ADDR=..., DATA=... to override)
run: build
	./$(BINARY) -addr $(ADDR) -data $(DATA)

## open: build, start the server and open the browser
open: build
	./$(BINARY) -addr $(ADDR) -data $(DATA) -open

## dev: run without building a binary (go run)
dev:
	go run . -addr $(ADDR) -data $(DATA)

## fmt: format Go code
fmt:
	gofmt -w .

## vet: run go vet
vet:
	go vet ./...

## test: run Go tests
test:
	go test ./...

## check: fmt check + vet + test
check:
	@test -z "$$(gofmt -l .)" || (echo "gofmt needed on:"; gofmt -l .; exit 1)
	go vet ./...
	go test ./...

## dist: cross-compile release binaries into dist/
dist:
	@mkdir -p $(DIST)
	@for p in $(PLATFORMS); do \
		os=$${p%/*}; arch=$${p#*/}; ext=; \
		[ "$$os" = windows ] && ext=.exe; \
		out=$(DIST)/$(BINARY)-$$os-$$arch$$ext; \
		echo "building $$out"; \
		CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o $$out . || exit 1; \
	done

## vendor: re-download three.js into web/vendor (THREE_VERSION=...)
vendor:
	curl -sfL -o web/vendor/three.module.min.js $(THREE_CDN)/build/three.module.min.js
	curl -sfL -o web/vendor/OrbitControls.js $(THREE_CDN)/examples/jsm/controls/OrbitControls.js

## docker-build: build the Docker image
docker-build:
	docker compose build

## up: start with Docker Compose in the background (FPV_PORT=9000 to change the port)
up:
	docker compose up -d --build

## down: stop the Docker Compose stack (saved tracks are kept in the volume)
down:
	docker compose down

## logs: follow the container logs
logs:
	docker compose logs -f

## clean: remove build outputs
clean:
	rm -rf $(BINARY) $(BINARY).exe $(DIST)

## help: list targets
help:
	@grep -E '^## ' $(MAKEFILE_LIST) | sed 's/^## /  /'
