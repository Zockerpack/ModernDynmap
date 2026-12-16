# Modern Dynmap

A live, browser-based map for **Minecraft 1.12.2 Forge servers**.

Modern Dynmap is a fork of [Dynmap](https://github.com/webbukkit/dynmap) by mikeprimm and
the Dynmap contributors. It supports **Minecraft 1.12.2 on Forge only**, and it is not
affiliated with or supported by the original Dynmap project. Please don't report problems
with this fork upstream. Dynmap is licensed under the Apache License 2.0; see `LICENSE` and
`NOTICE`.

## What's different from Dynmap

- **On-demand rendering.** A tile is rendered the moment the web map requests it, then cached
  on disk. When a chunk changes, the affected tiles are only marked stale:
  - tiles someone is currently looking at are re-rendered right away;
  - all other tiles are re-rendered the next time someone requests them.

  The stale flags survive restarts. To get Dynmap's background re-rendering back, set
  `render-on-demand: false`.
- **Live tile status on the map** (can be switched off in the sidebar):
  - blue dashed: requested
  - orange pulsing: rendering
  - gray dashed: not rendered yet (queued)
  - plain black: no map data (the chunks haven't been generated yet)
- **Fast overviews.** Zoomed-out tiles are rendered directly at low resolution, so every
  zoom level fills in tile by tile right away instead of waiting for all detailed tiles below.
- **Worlds as tabs**: Overworld, Nether and The End each get a tab; the Overworld is the default.
- **WebSocket push updates** instead of AJAX polling: port `websocket-port`, default 8124.
- **Modern web UI.** It has a collapsible sidebar, a location readout, a chat box and dark
  styling. The map area ends where the sidebar starts, so no map control is hidden under it.
- **Slimmed down.** Only file-tree storage is supported; the SQLite, MySQL, MariaDB,
  PostgreSQL, MS SQL and S3 backends are gone. External-webserver/PHP mode is also gone,
  so the embedded web server is always used.

## Repository layout

All code lives under `src/`. The modules stay in separate folders:

- `src/api/` is the public API (formerly `DynmapCoreAPI`).
- `src/core/` is the core implementation (formerly `DynmapCore`): the rendering pipeline,
  the embedded web server, the web UI (`src/core/resources/extracted/web`), storage and markers.
  `src/core/test/` holds JUnit reference tests that aren't wired into the build.
- `src/forge/` is the Forge 1.12.2 platform code and the mod entry point.

A single Gradle project (the root `build.gradle`) compiles all three source folders into one
mod jar.

## Building

**JDK 8 is required.** The legacy toolchain (Gradle 4.10 wrapper + ForgeGradle 2.3) does not
run on newer JDKs.

```bash
./gradlew build
```

The reobfuscated mod jar is written to `target/ModernDynmap-<version>-forge-1.12.2.jar`.

## Installing

Drop the jar into the `mods/` folder of a Minecraft 1.12.2 Forge server. The mod id is still
`dynmap`, so existing `dynmap/` data folders, configs and mods using the Dynmap API keep
working. The map is served by the embedded web server on port 8123 by default (see
`configuration.txt`).
