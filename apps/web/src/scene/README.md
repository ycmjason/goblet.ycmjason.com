# The Great Hall (3D scene)

The lazily loaded Three.js scene behind the page: a Gothic stone hall, and at its heart the Goblet
burning with cold blue fire. One rule shapes everything in it: **the Goblet is the subject.** The
rest of the hall is there to give it somewhere to stand, and must never compete with it.

## Map

| Module | What it builds |
| --- | --- |
| [gobletEngine.ts](gobletEngine.ts) | The orchestrator: renderer, camera rig (orbit, zoom, hover, click), clock, and the numbers every part animates from |
| [engineTypes.ts](engineTypes.ts) | The contract React talks to, kept free of `three` so it stays off the critical path |
| [sceneParts.ts](sceneParts.ts) | `BuildContext` and the per-frame `Frame` every part below is built against |
| [goblet.ts](goblet.ts) | The carved cup, rune band, gilt, pedestal, hover outline and hit proxy |
| [flame.ts](flame.ts) | Flame sheets, sparks, wisps, the pillar of light, burning paper flakes |
| [ageLine.ts](ageLine.ts) | The ring on the floor, its veil, and the rings of light that roll out from it |
| [hall.ts](hall.ts) | Walls, windows, piers, floor, the rune-inlaid medallion, dust |
| [candles.ts](candles.ts) / [candleField.ts](candleField.ts) | The floating candles, and the pure layout that places them |
| [moonlight.ts](moonlight.ts) | Shafts through three windows and their pools on the floor |
| [lights.ts](lights.ts) | The light rig and the reflection environment |
| [paper.ts](paper.ts) | The thrown application |
| [postfx.ts](postfx.ts) | HDR scene buffer, bloom, and the composite (exposure, tone map, grade, grain) |
| [quality.ts](quality.ts) | Quality tiers (pixel ratio, pixel budget, edge samples, bloom) and the governor that steps down on slow GPUs |
| [noise.ts](noise.ts) | The tiling noise texture, baked once on the GPU, that the fire, mist and moonlight shaders read |
| [textures.ts](textures.ts) | Every procedural canvas texture |
| [resolveThrow.ts](resolveThrow.ts), [layout.ts](layout.ts), [gobletProfile.ts](gobletProfile.ts) | Throw physics, screen framing and the cup's silhouette, shared with the static poster |

## How it fits together

- **One `Frame` per tick.** The engine owns the clock and a handful of eased numbers (`burn`,
  `ignite`, `awake`, `flicker`, `candlelight`, ...) and hands them to each part's `update`. Parts
  never read each other's state, so a new one only needs a `create…(context)` and an `update`.
- **Linear HDR throughout.** Every material writes scene-referred colour into a half-float buffer;
  `postfx.ts` blooms what is brighter than white and tone-maps the frame once. A value above 1 is a
  decision to glow. A GPU that cannot render to half-float falls back to the static poster instead.
- **One fire palette.** The flame, sparks, runes, Age Line and lights all take their colour from
  `FIRE_PALETTE` in [glsl.ts](glsl.ts) or `firelightColour` in [firelight.ts](firelight.ts), so a
  single `burn` value turns the whole hall from cobalt to crimson-gold.
- **Most light is not a lamp.** The candles, the moonlight, the Age Line's glow on the pedestal and
  the firelight spilling over the lip are shaders, not lights. The real rig is the fire, three
  candle clusters, a moon rim and a hemisphere. The fire's point light has a twin spot light of
  opposite strength aimed straight down: inside its cone they cancel, which is the shadow the bowl
  casts, with no shadow map.
- **The hall sleeps until woken.** A `dormant` engine shows the Goblet smouldering in the dark;
  `wake()` runs the awakening. The page wakes it once the first frame is on screen and the entry
  sound prompt is answered, whichever comes last, so a visitor who answers before the hall has
  loaded still sees it wake.

## How it loads

- **The shell comes first.** Before any script runs, `index.html` paints the dark hall and a
  breathing cobalt ember where the Goblet will stand (`#hall-shell`, placed by the same formulas as
  `computeHallLayout` and pinned to them by `hallShell.test.ts`). It animates only `opacity` and
  `transform`, so it stays smooth while the main thread is busy, and fades out once the page sets
  `html[data-renderer]` to `webgl` or `fallback`.
- **`three` downloads from the start.** The HTML preloads this chunk at low priority beside the
  boot chunk, and the canvas imports it as soon as it mounts.
- **Shaders compile off the critical path.** `createGobletEngine` builds everything synchronously
  (so a GPU without half-float targets fails fast to the poster), then `postfx.compileAsync`
  compiles every program in parallel against the target it will draw into. The loop starts only
  once they have linked, and `onFirstFrame` tells the page to fade the canvas in. A context loss or
  `dispose()` mid-compile ends the wait.

## What a frame costs

The hall is fill-rate bound: almost all of a frame is pixels, not JavaScript or draw calls. Four
choices keep it close to the cost of a plain forward render, and they are easy to undo by accident:

- **Noise is a texture.** Flame, veil, pillar and moonlight read `fbm` from the texture baked by
  [noise.ts](noise.ts) rather than evaluating simplex noise per pixel, per layer. A new effect
  should include `NOISE` from [glsl.ts](glsl.ts), not write its own noise.
- **Edge samples follow the screen.** Multisampling the half-float scene buffer is the dearest
  single thing in a frame, and four samples cost far more than twice two. Dense screens get two;
  only a coarse screen on the best tier gets four (`edgeSamplesFor` in [quality.ts](quality.ts)).
- **Only what glints is physically shaded.** The walls and piers are diffuse-only
  (`MeshLambertMaterial`): at their distance a rough stone highlight is invisible, and its cost is
  not. The floor, the medallion and the Goblet keep the full model, because their highlights show.
  The floor is drawn last, so a GPU that shades in draw order skips what the stonework hides.
- **Slow GPUs step down, never up.** The governor in [quality.ts](quality.ts) watches frame times
  and walks down the tiers: fewer pixels, fewer edge samples, then no bloom. The last tiers render
  a large coarse screen below its own resolution, because a softer hall beats a stuttering one.

To measure a change, launch Chrome with `--disable-frame-rate-limit --disable-gpu-vsync` and
compare frames per second: with vsync on, a fast GPU reports 60 whatever the frame costs.

## Keeping the Goblet the subject

- Candles hang in clusters clear of the air above the cup, of the lane an application is thrown
  down and of the wedge behind the flame, and they dim wherever they would cross the Goblet's
  silhouette from the current camera.
- Moonlight pools stop short of the medallion: the Goblet's own circle is lit by its fire alone.
- The rest height of the flame is capped so its crown clears the title on short viewports; it only
  towers while flaring or burning.
