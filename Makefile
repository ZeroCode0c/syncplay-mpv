.PHONY: all install build test typecheck check it clean

all: check build

install:
	npm ci

build:
	npm run build

typecheck:
	npm run typecheck

test:
	npm test

# What CI runs (no shared core needed).
check: typecheck test

# Integration test with a real mpv and ffmpeg.
it:
	SYNCPLAY_MPV_IT=1 npm test

clean:
	rm -rf dist
