# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is **Modern Dynmap**, a hard fork of Dynmap (a dynamic web mapping plugin/mod for Minecraft
servers) that targets **Minecraft 1.12.2 on Forge ONLY**. The display name is "Modern Dynmap", but
the Forge mod id stays `dynmap` (data folder, configs and API consumers depend on it). Credit to
upstream Dynmap must stay visible (mcmod.info, NOTICE, README, web UI sidebar footer). All other platforms/versions (Spigot/Bukkit,
Fabric, Forge 1.14+) have been removed from the codebase and build system.

## Build Commands

```bash
# Build the mod (JDK 8 required - set JAVA_HOME accordingly)
./gradlew build
```

The reobfuscated mod jar (`ModernDynmap-<version>-forge-1.12.2.jar`) ends up in the `target/`
directory; intermediates land in `build/`.

**JDK Requirements:**
- JDK 8 ONLY — Gradle 4.10 + ForgeGradle 2.3 do not work on newer JDKs

**Build notes:**
- The toolchain is legacy by necessity: Gradle 4.10.2 wrapper + ForgeGradle 2.3-SNAPSHOT
  (resolved from repo.spongepowered.org) + shadow plugin 2.0.4
- `gradle.properties` sets `org.gradle.parallel=false` and `org.gradle.daemon=false` — do not change these
- `snakeyaml` is pinned at 1.23 intentionally — newer versions break on Windows-encoded config files
- **Storage is file tree only** — the SQL/SQLite/S3 backends and the external-webserver (PHP,
  `JsonFileClientUpdateComponent`) mode were removed; do not reintroduce them
- **Server stats** (`server-stats: true`): `ServerStatsRecorder` samples players / process CPU
  (avg over the minute) / load avg / JVM heap / disk of the dynmap folder's drive every 60s into
  `dynmap/serverstats.db` (sqlite-jdbc 3.41.2.2, shaded but NOT relocated - native lib lookup;
  driver instantiated directly, not via DriverManager). Served by `ServerStatsServlet`
  (`/up/serverstats?from=&to=`), shown by `js/serverstats.js` (top-left button, per-day charts),
  cleared with `/dynmap serverstats reset`. This is not a storage backend.
- **Commands are op-only**: `DynmapCommandHandler.checkPermission` (DynmapPlugin.java) allows ops
  of any level, console and command blocks; non-ops can neither run nor tab complete
  /dynmap, /dmap, /dmarker, /dynmapexp. Tab completion is wired via `getTabCompletions` →
  `DynmapCore.getTabCompletions` (uses the silent `hasPermission`, never `checkPlayerPermission`,
  which messages the player). /dynmap was trimmed to: help version url hide show fullrender
  cancelrender pause purgemap purgeworld stats [reset] serverstats sendtoweb webregister.
- **Web updates are WebSocket-pushed** (no more AJAX polling by default): `DynmapWebSocketServer`
  (org.dynmap.web, Java-WebSocket 1.5.7, shaded+relocated with slf4j-api) listens on `websocket-port`
  (default 8124; 0 = disabled). `InternalClientUpdateComponent.writeUpdates()` broadcasts each cycle;
  clients subscribe per world with a single-use token from `WsTokenServlet` (`/up/wstoken`) and get
  the same filtered JSON the old `ClientUpdateServlet` produced (`ClientUpdateServlet.buildUpdateResponse`
  is shared by both paths). map.js: `startWebSocket()`/`processUpdate()`; polling remains as fallback
  when `websocketport <= 0`. Chat messages are delivered **event-driven**: `MapManager.pushUpdate`
  requests a coalesced immediate flush (`InternalClientUpdateComponent.requestFlushUpdates()`,
  scheduled on the server thread next tick) instead of waiting for the cycle. The WS protocol also
  carries `view` (client's current view rect → render prioritization for what viewers look at) and
  `rendering` (tiles currently being rendered → pulsing overlay rectangles on the map). Full renders
  are ordered in rings from the world origin (`RenderTileQueue` in MapManager).
- **Refresh pacing**: a request for an existing-but-stale tile re-renders it at most every
  `refreshIntervalMs` (the world's `tileupdatedelay`, default 60s, all zoom levels), via the
  background lane (`recentRenders`, recorded when `processTile` finishes). Without this, random
  block ticks around players + the client's reload of every finished tile formed a 1 Hz render loop.
  A missing tile that was rendered recently (it produced no image, e.g. only the 1-block chunk margin
  had data) is answered as nodata and put in `emptyTiles` instead of being re-queued (that looped at
  ~20 Hz); `clearEmptyTiles` (on chunk touch, incl. the overview tiles above) drops such blank tiles
  from `emptyTiles` and `recentRenders`.
- **Tile queue has two lanes** (`AsynchronousQueue`): `pushUrgent` (on-demand tile requests from
  viewers) always goes before `push` (background re-renders); within the urgent lane
  `MapManager.viewerTilePriority` picks the tile closest to a viewer's view center at the zoom
  level that viewer sees (out-of-view / other-zoom tiles fall behind), evaluated at dequeue time.
- **Update-render pacing is event-driven, not interval-based**: `AsynchronousQueue` (the update
  tile queue) dequeues as fast as `tiles-rendered-at-once` in-flight single-tile jobs allow — there
  is deliberately NO fixed inter-dequeue sleep anymore (the old `renderinterval` pacing trickled
  tiles out ~1/second even with a backlog). Concurrency is bounded by `tiles-rendered-at-once`
  (pendinglimit) and the blocking queue take; each tile's chunk cache fetch is a sync round-trip
  to the server thread (`createMapChunkCache`), which is the real throughput ceiling.
- **On-demand rendering** (`render-on-demand: true`, default): tiles render when requested and
  stay cached in storage. `MapStorageResourceHandler` calls `MapManager.onTileRequested(tile, exists)`
  for every tile request: missing tiles and stale tiles (`MapTypeState.isTileStale`, i.e. invalidated
  by a chunk change, incl. still-pending invalidations) are pushed to the tile queue right away and
  validated. Every tile is ONE job at every zoom level: zoomed-out tiles are rendered directly as
  coarse overviews (`HDMapTile.zoom > 0` → `MapManager.processOverviewTile` →
  `IsoHDPerspective.renderOverview`: one ray per output pixel stepping 2^z map px, chunks loaded in
  bounded square batches via `ChunkCacheSource`), not assembled from the 4^z base tiles. A zoom z
  tile (x,y) covers base tx∈[x,x+2^z-1], ty∈[y-2^z+1,y] (`MapTypeState.overviewX/overviewY`).
  `MapTypeState` keeps per-level `overviewStale` flags (set with base invalidations, rebuilt from
  the base flags on restore). `DynmapWorld.processZoomFile` keeps the existing parent quadrant
  when a child tile is missing, so the zoom-out cascade does not blank directly rendered
  overviews. The background update loop (`addNextTilesToUpdate`) only re-renders stale tiles a
  viewer is looking at, at the zoom-out level the viewer sees (the WS `view` message carries
  `zoomout`): base tiles via `MapTypeState.takeInvalidTilesInRects`, overview tiles throttled
  per tile (`refreshIntervalMs`); everything else stays flagged stale (persisted). Without a
  WebSocket server it falls back to classic background re-rendering. Tiles whose chunk cache is empty
  (ungenerated chunks) are remembered in `MapManager.emptyTiles` (cleared on touch, 5 min retry) and a
  `Client.TileEmpty` ("tileempty") update is pushed. `render-debug: true` logs per-tile timings and
  "no chunk data available" skips. Defaults lowered for liveness: `zoomoutperiod` 2s; `tileupdatedelay` defaults to 60s (refresh pacing of changed tiles).
- **Tile status overlay (client-side)**: `DynmapTileLayer.setTileStatus` (dynmaputils.js) draws per
  tile: `request` (blue dashed, 5s TTL), `queued` (gray); `nodata` tiles get no overlay, just the
  `dynmap-tile-nodata` class (plain black background). Missing tiles are
  served as tiny transparent placeholders and told apart by `naturalWidth` (1 = queued, 2 = nodata,
  distinct ETags); `markTileEmpty` handles the "tileempty" push. Server-pushed `rendering` rects
  (orange) are drawn by map.js `updateRenderFeedback`: the WS `rendering` message carries
  `start`/`end` lists of storage tile URIs (`reset` = full set, sent on subscribe), emitted by
  `MapManager.noteRenderTileStart/End` around the whole job (chunk loading + render) in
  `processTile`; boxes sit exactly on the tile grid (`tileUriBounds`) and on `end` the tile image is
  reloaded immediately. Finished boxes fade out over 0.8s (`fadeOutRenderBox`, CSS `dynmap-render-tile-done`) to avoid flicker from ~20ms renders. The sidebar toggle (`setShowTileStatus`,
  localStorage) hides both. `clearTileStatus()` runs on map/world switch.
- **Zoom steps**: map.js overrides `map._limitZoom` (`zoomSnap`/`zoomDelta` 0.5): allowed levels
  are the whole levels plus one half step between the two most zoomed-out ones; snapping follows
  the zoom direction and never skips the half step. At x.5 Leaflet shows the next level's tiles.
  The zoom bar above the +/- buttons (`createZoomBar`, a Leaflet control added after the zoom
  control so it stacks above it) shows and sets the level; it sets `map._exactZoom` so a click/drag
  can jump past the half step.
- **World/map selector**: one tab per world (`showWorldTab`, labelled Overworld/Nether/The End by
  `environment`), the selected world's maps below. Worlds are ordered overworld → nether → end
  on the server (`ClientConfigurationComponent`, which also makes the first one the default
  world) and again in map.js `configure`.
- **Web UI layout**: the map element ends at the sidebar's left edge (`right: var(--dm-sidebar-w)`
  in dynmap_style.css), so Leaflet controls can never sit under the sidebar; the sidebar collapses
  (`setSidebarCollapsed`, calls `map.invalidateSize()`). Watch for unclosed CSS-nesting blocks in
  the login-page section of dynmap_style.css - one previously swallowed the following rules.
- **Access transformer location matters**: FML 1.12.2 (`ModAccessTransformer.addJar`) only looks
  for `FMLAT`-referenced cfg files under `META-INF/` inside the jar (the manifest value is a
  space-separated list of file names). `dynmap_at.cfg` must therefore exist at
  `src/forge/resources/META-INF/dynmap_at.cfg` — with it only at the resource root, no AT rules
  load and the mod crashes at runtime with `IllegalAccessError` on `Biome.biomeName`. Keep the
  root copy too: ForgeGradle applies it at build time (that's what makes the private MC fields
  visible during compilation).
- **Chunk snapshots** (`ForgeMapChunkCache.getLoadedChunks`): chunks queued for unload are read from
  `cps.loadedChunks` directly (never `loadChunk`, which cancels the unload; never from disk, where
  they may not be saved yet - that produced empty holes). Chunk generate/populate events
  invalidate `SnapshotCache` entries so re-renders don't reuse pre-population snapshots.
  `readChunk` takes chunks waiting in the 1.12.2 save queue (`chunksToSave`, ChunkPos -> NBT)
  before the region file. `ChunkSnapshot` estimates sky light column-wise (`estimateSkyLight`,
  never darkens, copies the arrays first) for chunks with `LightPopulated` false - otherwise water
  in them renders black (their water sky light is 0 until the lighting pass runs).
- The `runServer`/`runClient` tasks are not maintained/tested in this fork

## Architecture

### Module Structure

All code lives under `src/`, one folder per module (each with `java/` and `resources/`):

- `src/api/` — public API (formerly DynmapCoreAPI: markers, mod support, rendering). The
  `org.dynmap.renderer` package defines `DynmapBlockState` — the central block state abstraction.
- `src/core/` — internal shared implementation (formerly DynmapCore; NOT stable). The web UI
  lives in `src/core/resources/extracted/web`.
- `src/forge/` — the Forge 1.12.2 platform code. Entry point: `DynmapMod.java`.

The root `build.gradle` is the only Gradle project; its `sourceSets` compile all three folders
into one jar.

### Dependency Flow
```
DynmapCoreAPI (public API)
    ↓
DynmapCore (internal implementation)
    ↓
forge-1.12.2 (platform entry point)
```

### Key Components in DynmapCore

- `DynmapCore.java` — main coordination hub; bootstrapped by the Forge module
- `MapManager.java` — tile rendering orchestration; owns the render thread pool and `FullWorldRenderState` queue
- `hdmap/` — HD map rendering pipeline:
  - `IsoHDPerspective` — isometric raytrace engine (the hot rendering path)
  - `HDBlockModels` / `HDScaledBlockModels` — block geometry (patch/volumetric/scaled models)
  - `TexturePack` / `TexturePackLoader` — texture resolution from resource packs
  - `hdmap/renderer/` — custom block renderers (stairs, fences, doors, etc.) implementing `CustomRenderer`
  - Shaders (`DefaultHDShader`, `CaveHDShader`, `TopoHDShader`, etc.) — post-process pixel color
  - Lighting (`DefaultHDLighting`, `ShadowHDLighting`, etc.) — light level calculation
- `storage/` — storage backends (FileTree, MySQL, MariaDB, PostgreSQL, SQLite, MSSQL, AWS S3)
- `web/` — embedded Jetty 9 server with custom HTTP routing (no standard servlet container)
- `markers/impl/` — full marker system implementation; public interface is in `DynmapCoreAPI`
- `utils/MapChunkCache` + `utils/MapIterator` — abstract interfaces that the Forge module implements

### Platform Integration

`forge-1.12.2` implements the platform integration:
- `ForgeMapChunkCache.java` — loads and caches chunk data for a tile's required chunks
- `ForgeWorld.java` / `ForgeMapChunkCache` — block-by-block iteration over the loaded chunk cache
- `DynmapMod.java` — Forge entry point that bootstraps `DynmapCore`
- `ClientProxy`/`Proxy` — side-specific initialization

## Testing

Unit tests exist in `src/core/test/java/` (JUnit 4) covering `Matrix3D`, `Vector3D`, `IpAddressMatcher`,
`DynIntHashMap`, and `BufferInputStream`. Note: they are NOT wired into the build —
`./gradlew test` does not run them. Treat them as reference material for the core classes.

## Critical Rules for This Fork

- **Java 8 compatibility required** — code must compile and run on Java 8 (Minecraft 1.12.2)
- **Java only** — no Kotlin, Scala, or other JVM languages
- **No dependency updates** — library versions are pinned to the legacy toolchain; respect the
  comments in `build.gradle`
- **No code for other Minecraft versions or platforms** — do not reintroduce Bukkit/Fabric/newer-Forge code
- **Small changes only** — one feature per change, no style/formatting-only churn
- **Apache License v2** — all code must be compatible