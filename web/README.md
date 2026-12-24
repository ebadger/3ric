# 3RIC Studio — 65C02 emulator and editor in the browser (WebAssembly)

This folder powers **3RIC Studio**, the browser-based emulator, editor, gallery, and
learning hub for the `3RIC` Apple-II-class 65C02 computer. It compiles the existing C++
VM core
(`emulator/Badger6502VMLib`) and disk library (`emulator/WozLib`) to WebAssembly,
boots the real 512KB ROM, renders Apple-II text/hi-res/lo-res video to an HTML
`<canvas>`, feeds keyboard and gamepad input through the machine's hardware paths,
and plays both the `$C030` system speaker and slot-4 dual-AY Mockingboard through
Web Audio.

The VM peripherals remain in the shared C++ core so native and WASM builds behave
identically. Browser-only presentation code stays in the bridge and JavaScript.

## What works

- Boots the unmodified `badger6502.bin` ROM to the monitor.
- Hi-res color, lo-res color, and 40×24 text rendering — ported verbatim from
  the WinUI host renderer (`MainWindow.xaml.cpp`) into the bridge so the color /
  fringe logic is identical.
- Keyboard input via the Apple-II `$C000` / `$C010` strobe mechanism, including a
  collapsible touch keyboard matching the 1983 Apple IIe layout (minus Reset and
  both Apple keys) for phones.
- **Two gamepads** through the standard browser Gamepad API. USB and Bluetooth
  devices use the same path after OS pairing; the shared VM serializes them as real
  SNES pads through VIA1 and the unmodified ROM fills `GAMEPAD1/2`.
- **Micro-SD card** (bit-banged SPI through VIA1) backing a FAT32 disk image. The page
  powers on with the card inserted, so the ROM mounts it at reset and starts its DOS shell
  (`>` prompt); **Mount SD** restarts the machine that way and lists the card. `DIR`,
  `CAT`, `CD <dir>`, `BLOAD`/`BRUN <file>` all work. The card holds **Dirt Bike**:
  `?brun=DIRTBIKE/DIRTBIKE.PRG` starts it (see below).
- **Disk II 5.25″ floppy** emulation (WozLib) through the standard boot ROM at
  `$C600`. A **Boot Disk** button boots the bundled `.woz`, and **Insert .woz…**
  boots a supported WOZ2 image you pick. **Swap .woz…** changes drive 1's disk
  without resetting the running program. Self-booting machine-code game disks run into
  their hi-res title; DOS 3.3 / Quick-DOS disks don't (this clone has no
  Applesoft for their auto-run greeting — see below).
- **Adjustable CPU clock** (**Speed** selector): 0.5× / 1× (≈1.57 MHz, native) /
  2× / 4× / 8× / Max, with a per-frame wall-clock cap so the page stays responsive.
- **3RIC audio**: the mono `$C030` system speaker is centered and mixed with two
  AY-3-8910s at `$C400/$C480`, clocked directly from 1.5734375 MHz PHI2 and
  hard-panned stereo. Sound is enabled by default; the first pointer or keyboard
  interaction creates the browser audio context, and **Disable Sound** opts out.
  Audio plays at 1× and pauses at other speed settings while the emulated latch
  and chips continue to advance.
- **In-browser assembler** (**Assemble & Run**): edit 65C02 source in the page,
  assemble it client-side with the very same assembler the CLI uses
  (`codegen/tools/asm6502.mjs`), run the resulting image like **Load .PRG**, and
  download the `.PRG`. Ships the project's sample programs; deep-linkable with
  `?src=` / `?code=`, and a **Share** button that copies a one-click link to the
  current program.
- **Source debugger**: instruction breakpoints on the assembled source listing,
  pause/continue, step into/over, live registers, arbitrary-address breakpoints, and
  raw-memory inspection. PCs in the ROM are correlated to ca65 symbol and
  source-file/line metadata from `badger6502.dbg`.
- **Embeddable player**: `?embed=1` hides the workbench, fits a 4:3 screen to an
  iframe, and keeps compact sound, restart, fullscreen, and touch-keyboard controls.
  `?woz=` automatically downloads and boots your own disk.

## Layout

| File | Purpose |
| --- | --- |
| `web_bridge.cpp` | embind bridge: wraps `VM`, exposes load/run/keyboard/gamepad/registers/audio, drives the SD card, and produces the RGBA framebuffer. |
| `gamepad.js` | Dependency-free standard-layout browser controller mapping and stable two-player assignment. |
| `virtual-keyboard.js` | Touch-keyboard layout, one-shot Shift/Control state, physical-key mapping, and DOM renderer. |
| `debugger.js` | Dependency-free assembled-source mapper and ca65 `.dbg` parser for ROM symbol/file:line correlation. |
| `emulation-clock.js` | Elapsed-time cycle pacer that keeps finite CPU speeds independent of display refresh rate and carries instruction overshoot between frames. |
| `audio-worklet.js` | Stereo PCM queue on the browser audio-rendering thread; no `SharedArrayBuffer` or cross-origin isolation required. |
| `web_compat.h` | Tiny shims so `WozLib` + `MockMicroSD`'s MSVC-isms (`OutputDebugString`, `sprintf_s`, `swprintf_s`, `fopen_s`, `_ASSERT`, …) compile under Emscripten. |
| `make_sd_sparse.py` | Streams `emulator/Data/sd.zip` (a 64 MB, mostly-zero FAT32 card image) into a compact `data/sd.v2.sparse` keeping only its ~130KB of non-zero sectors. |
| `build.ps1` | Compiles the core + WozLib + MockMicroSD + bridge to `badger6502.js` / `.wasm`, stages the data files, generates `sd.v2.sparse` (whenever `sd.zip` is newer), and stages the demo `disk.woz`. |
| `index.html` | Canvas UI + `requestAnimationFrame` driver + keyboard + clock-speed/disk/sound controls + the in-browser assembler/editor/debugger. Honors an optional `ASSET_BASE` (R2/CDN offload). |
| `challenges.html`, `challenges.css` | Static introduction to the public model challenges and first TTS round. |
| `challenges/tts/index.template.html` | Template for the complete TTS brief, kickoff task, submission guide and entries; generated from `codegen/challenges/tts/v1/`. |
| `challenge-copy.js` | Optional clipboard enhancement with visible manual-copy fallback. |
| `asm6502.mjs` | The 65C02 assembler, staged from `codegen/tools/asm6502.mjs` (git-ignored). Dual-use: the same file is a Node CLI and a browser ES module — `index.html` imports its `assemble()` for **Assemble & Run**. |
| `serve.ps1`, `serve.py` | Static loopback-only server (default port 8000; `-Port 8011` to override), with explicit ES-module/WASM MIME types. |
| `Caddyfile` | Production static server config (compression + cache headers) for hosting behind a Cloudflare Tunnel. |
| `test_*.cjs` | Headless Node validations (boot, render, input, audio, screen decode, SD, disk). |

Build outputs (`badger6502.js`, `badger6502.wasm`), the staged `data/` copies,
and the editor's staged `asm6502.mjs` + `programs/*.s` sample sources are
git-ignored; regenerate them with `build.ps1`.

## Model challenges

`challenges.html` introduces the series; `challenges/tts/` and its versioned `v1/`
page contain the full 3RIC Talks brief and submission guide without requiring JS.
The canonical text lives under `codegen/challenges/tts/v1/`, not in generated HTML.
`node codegen/tools/build-challenges.mjs` stages the pages, raw prompt, exact launch
SHA and approved source/download links. The launch SHA is the commit that first added
the versioned prompt; publication requires full Git history (`fetch-depth: 0`).
Later entry commits do not move it. Changes to the frozen prompt/guide/metadata require
a new version, not silent edits.

Before the initial foundation commit, `build.ps1 -PreviewChallenges` (or the generator's
`--preview`) permits explicitly labeled local drafts. This is not an official run baseline.
After commit, use the ordinary production build. The generator never invents entries
or recordings; no entries means a visible empty state. `check-tts.mjs --all` produces
recordings/reports, then rerun the generator to stage matching successful captures.
Run `node codegen/tools/challenges.test.mjs`, `node codegen/tools/tts-entry.test.mjs --runtime`
and `node web/test_challenges.mjs` for the publication/tooling checks.

Models submit source in independent entry directories/PRs. The read-only PR workflow
uploads PRG/WAV/check artifacts for inspection; only maintainer-merged code is published
by Pages. Captured PCM is not intelligibility, AY-only or physical-hardware verification.
See the [submission guide](../codegen/challenges/tts/v1/SUBMITTING.md).

## Prerequisites

- **emsdk 6.0.1** (x86_64). On Windows, the default location is
  `%USERPROFILE%\emsdk`; set `$env:EMSDK` to use another installation. The build
  invokes `em++.exe` or `em++.bat` by full path after sourcing `emsdk_env.bat`
  in the same `cmd` process. Installing a version is not the same as activating it.
- **Node 22 or newer on PATH**, for challenge staging and headless tests.
- **Python 3** for serving (sets the `application/wasm` MIME type; `.wasm` must
  be served over http, not `file://`).

## Build

```powershell
cd web
.\build.ps1
```

This compiles these sources with `-DPLATFORM_WEB`:

```
Badger6502VMLib: vm cpu Instructions acia via snesgamepads ay38910 mockingboard PS2Keyboard badgervmpal
WozLib:          DriveEmulator WozDisk WozFile
MockMicroSD:     SDCard MappedFile
bridge:          web_bridge.cpp
```

`symbols.cpp` and `Disassemble.cpp` are excluded (Windows-only). Key flags:
`-std=c++17 -O2 -lembind -sMODULARIZE=1 -sEXPORT_NAME=createBadgerVM
-sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web,node`. The data files
(`badger6502.bin`, `fontrom.dat`, `badger6502.dbg`) are copied from
`emulator/Data` into `web/data`, `sd.v2.sparse` is generated from
`emulator/Data/sd.zip` (whenever `sd.zip` is newer; under a second), and the demo `disk.woz` is staged
from the in-repo WOZ test images.

## Run in the browser

```powershell
cd web
.\serve.ps1            # python -m http.server 8011
```

Open <http://localhost:8011/index.html>, click the canvas and type, or expand
**Virtual Keyboard** below the screen to use its full symbol and arrow layout on a phone.
Press **Boot Disk** to boot the bundled 5.25″ floppy, or **Insert .woz…** to boot one
of your own WOZ images. The machine powers on with its micro-SD card inserted: the ROM
mounts it at reset and prints the DOS shell's `>` prompt, so `DIR`, `CD <dir>`,
`BRUN <file> <addr>`, `CAT <file>` etc. work straight away. Press **Mount SD** to restart
the machine with the card (loading it again if it failed) and list it with `DIR`.
The **Speed** selector sets the CPU clock (0.5×–8× or Max).
The system-speaker and stereo Mockingboard mix is enabled by default. Browser
autoplay rules delay it until the first pointer or keyboard interaction; press
**Disable Sound** to opt out. Sound is intentionally generated only at native 1×.

> Port 8011 is used because 8000 is taken on this machine.

At a game's disk-change prompt, use the workbench's **Swap .woz…**, select the
requested disk, then confirm in the game. **Insert .woz…** deliberately reboots;
do not use it to load a second disk into a running game. Swapping preserves the
CPU/RAM/banks, queued input, debugger pause/breakpoints, speed and sound settings.
It accepts the same single-sided 5.25-inch WOZ2 images and 8 MiB limit as booting.
If an invalid container ejects the old disk, reinsert it with **Swap .woz…**.
This adds neither floppy writing nor save/export support. Ordinary **Reset**
still returns to the ROM; embedded **Restart** retains its original boot disk.
Reset, disk, SD, PRG-load and Assemble & Run controls wait for any active machine
action to finish. Overlapping requests, including the assembly keyboard shortcut,
report that the machine is busy rather than queueing a delayed reset or disk swap.
Controls become available again on success or failure.

## Embed a player and auto-boot your own WOZ

Host a bootable `.woz` at a public URL, then point an iframe at the existing player.
For example, replace the encoded disk URL below with your own:

```html
<iframe
  title="My 3RIC game"
  src="https://ebadger.github.io/3ric/index.html?embed=1&amp;woz=https%3A%2F%2Fexample.com%2Fmy-game.woz"
  width="800" height="660"
  style="width: 100%; border: 0;"
  allow="fullscreen; autoplay; gamepad"
  allowfullscreen>
</iframe>
```

The disk boots automatically; no file picker or **Boot Disk** click is required.
The player uses the same WASM VM and Disk II ROM as the workbench, automatically
entering `MON` from the current ROM's DOS shell before `C600G`. **Restart**
reboots the loaded disk from its in-memory copy without another download.
Loading and error messages remain visible inside the iframe.

| Parameter | Meaning |
| --- | --- |
| `embed=1` | Minimal player instead of the editor/workbench. |
| `woz=<url>` | Auto-boot a single-sided 5.25-inch WOZ2 bitstream disk from an HTTP(S) URL. Encode the complete URL with `encodeURIComponent`, especially any `&`, `#`, `+`, or spaces. |
| `src`, `code`, `prg`, `org` | Existing program links also work with `embed=1`. If targets are combined, startup chooses `woz`, then `prg`, then `code`, then `src`. |
| `assets=<url>` | Optional CDN for the emulator's own assets; it does not change where `woz` or `prg` URLs resolve. |

A relative disk path such as `?embed=1&woz=data/disk.woz` is relative to the
**emulator page**, not the embedding website. You can also omit `embed=1` to
auto-boot a WOZ in the normal workbench; its **Reset** still returns to the ROM.
Embeds do not restore or save the editor's local storage, fetch the default
editor sample or SD image, or steal keyboard focus from the host page.

**Disk hosting:** the browser fetches the disk directly, with no upload/proxy
service. A cross-origin disk server must send `Access-Control-Allow-Origin: *`
for a public disk, or allow the emulator origin (`https://ebadger.github.io`
for the hosted player). Use HTTPS disks on HTTPS pages and a direct file URL,
not a file-sharing preview page. Failed fetches or invalid images show an error;
they never silently boot the bundled demo. Only distribute disks you have the
right to share. **Download .woz** in the assembler creates a bootable image of
your own source; the existing Applesoft/DOS 3.3 compatibility limits still apply.

**Limits and validation:** WOZ images are limited to **8 MiB**, including decoded
download bytes when Content-Length is absent or wrong. Local file picks use the
same limit before reading, and the shared native/WASM parser independently enforces
it. Only WOZ2 bitstreams are supported: WOZ1, 3.5-inch, and flux-stream images are
rejected explicitly. The parser checks chunk/table/track bounds and any nonzero
CRC32 before activating the disk; an omitted (zero) CRC is allowed by the format.
The native reader retains a bounded snapshot, so later file edits cannot replace
validated track data. Rejected images do not leave the parser partially loaded.

Fetch-based data/program/source downloads have a **30-second deadline** covering
the entire response body, not just the headers. Size or timeout failures abort the
transfer, show an error, and release the controls. In an embed, **Restart** retries
a failed WOZ URL; after a successful load it reuses the cached image. In the normal
workbench, **Reset** and the file controls remain available for recovery.

**Fullscreen:** click **Fullscreen** to enlarge the entire player, including
its controls; click **Exit Fullscreen** or press Escape to return. The iframe
must allow fullscreen, as above, and any parent Permissions Policy must also
permit it. Browsers require a user gesture for true fullscreen and for sound:
neither is forced automatically, even with `allow="autoplay"`. Click the screen
for keyboard input and sound, or expand **Virtual Keyboard** on a touchscreen.
The display preserves its 4:3 CRT shape at any size, letterboxing rather than
cropping or stretching.

To fill the embedding website's viewport immediately (without requesting
browser fullscreen), replace the iframe's `style` with:

```html
style="position: fixed; inset: 0; width: 100%; height: 100%; border: 0;"
```

No new build or SDK is required to embed the hosted player. For a self-hosted
copy, build/serve this folder normally and change the iframe's player URL.
After building locally, `node web\test_embed.cjs` exercises the actual page
markup/CSS, startup and Disk II boot, restart/retry, fullscreen state, download
limits/timeouts, non-resetting disk swaps, errors, and existing program links
against the real WASM core.
`node web\test_woz_validation.cjs` covers malformed containers, checksums, formats,
and the exact size boundary directly through the shared parser. Native equivalents
are in `Badger6502VMTest`'s `WozFileTests` class.

## Play Dirt Bike, or any program on the SD card (`?brun=`)

The micro-SD card holds one game, **Dirt Bike** (Arnaud Verhille's Apple II motocross,
GNU GPL v3, modified for 3RIC: see
[`emulator/Data/sd-card/README.md`](../emulator/Data/sd-card/README.md)). This link starts
it:

**<https://ebadger.github.io/3ric/?brun=DIRTBIKE/DIRTBIKE.PRG>**

`?brun=FOLDER/FILE.PRG` runs a program from the card through the ROM's own DOS, typed as
you would: the page loads the card, powers the machine on with it, then types `CD FOLDER`
for each folder and `BRUN FILE.PRG 0800`. You see the commands on the screen, then the
DOS loads the program (Dirt Bike: about 8 s, then its title). `&org=` changes the `BRUN`
address (hex, default `0800`, as for `?prg=`). Each name must be a FAT 8.3 name (letters,
digits, `_`, `~`, `-`; case does not matter); anything else is refused with a message and
types nothing. Click the screen once for sound. Play with the keyboard or a gamepad:
either SNES-mapped pad leans (D-pad), accelerates (B/X) and brakes (A/Y); Start is Esc.
Keyboard: A/Up gas, Z/Down half gas, J/L or Left/Right lean, Space brake, Esc menu.

It works in the embedded player too, where **Restart** runs the launch again:

```html
<iframe
  title="Dirt Bike on 3RIC"
  src="https://ebadger.github.io/3ric/index.html?embed=1&amp;brun=DIRTBIKE/DIRTBIKE.PRG"
  width="800" height="660"
  style="width: 100%; border: 0;"
  allow="fullscreen; autoplay; gamepad"
  allowfullscreen>
</iframe>
```

The card's contents, including the game's hall of fame, last until the page is reloaded.
The embedded player hides the page footer, which carries the game's credit, licence and
source links; the game's title screen still names its author.

## Browser gamepads

Pair a Bluetooth controller in the operating system, or connect one over USB, then
press a controller button after opening the page. The browser may not expose a pad
until that first input. The header assigns the first two connected devices to stable
**P1** and **P2** slots and releases every button immediately on disconnect.

Standard-layout face buttons map to SNES B/A/Y/X, Select/Start map to the center
buttons, either bumper or trigger maps to L/R, and the D-pad or left stick controls
directions (0.5 deadzone). Games read the normal ROM `PTRIG` and `GAMEPAD1/2`
interface; JavaScript does not bypass the VIA or ROM scan.

## SUNSLING

Pick **SUNSLING** in the Gallery or the assembler's **Hi-res** group, or open
`index.html?src=programs/sunsling.s`. This is a separate original 65C02 game;
STAR DUEL remains available unchanged. Run at **native 1x** and press **Enter**
or a controller's **Start** to launch a two-player match. First to five wins;
simultaneous final kills can produce a draw.

| Action | Keyboard P1 | Keyboard P2 | Each SNES pad |
|--------|-------------|-------------|---------------|
| Rotate | A/D or Left/Right | J/L | Left/Right |
| Burn / coast | W / S or Up / Down | I / K | Hold / release Up or B |
| Fire | F or Space | U | Hold A or Y |
| Hyperspace | E | O | Fresh Select press |

**Keyboard burn stays on until Coast is pressed.** The hardware keyboard supplies
characters, not held-key/key-up state; explicit throttle latches let both pilots
keep accelerating while steering or firing independently. Each fire key starts
a short burst; repeated presses extend it. Momentum persists when coasting.
Standard USB/Bluetooth controller face-button positions map through the existing
SNES interface: bottom=B, right=A, left=Y, top=X.

P1 starts on the left in a delta ship; P2 starts on the right in a forked ship.
The sun attracts both ships and torpedoes; thrust tangentially to swing around it.
The arena wraps on both axes. Each pilot has four live torpedo slots, and a shot
inherits the ship's velocity. A sun crash or enemy hit awards the opponent a point.
Respawn shields blink briefly and block enemy contact, **not the sun**.
Hyperspace relocates to the safe outer arena; the HUD's `H:READY`/`H:WAIT` indicates
its eight-second recharge. `T:+` means the engine is burning.

**P** or a fresh **Start** pauses/resumes. **Enter/Start** rematches after a win.
**M** mutes effects; **Q/Esc** restores the monitor. Sound uses the actual `$C030`
speaker and needs the browser's usual first interaction. There is no host-side
physics or drawing.

Canonical source: `codegen/programs/sunsling.s`. **Download .PRG** produces a raw
image for `BRUN SUNSLING.PRG 0800`; **Download .woz** makes a bootable disk using
the existing exporter. To assemble a local card image:

```powershell
node codegen\tools\asm6502.mjs codegen\programs\sunsling.s codegen\programs\sunsling.prg
node codegen\tools\sunsling.test.mjs
```

The guest is exercised on the real WASM core, not a substitute JavaScript physics
model; a hardware-compatible binary is not a claim of physical-board testing.

## 3RIC Groovebox

Open **3RIC Groovebox** in the Gallery or the assembler's **Music** sample group.
It plays an original 16-step demo through both Mockingboard AY chips: bass, lead, and
arpeggio on the left; kick, snare, and hi-hat on the right. The sequencer, editor,
envelopes, and controller handling are all 65C02 code in
`codegen/programs/groovebox.s`, using the actual VIA/AY register protocol.

Keep the emulator at **native 1x**, and click the canvas or press a keyboard key once
to activate browser audio. A gamepad press alone may expose the controller but does
not satisfy the browser's audio-activation requirement. Use the controller assigned
to **P1**. The on-screen controls use **SNES** button names:

| Action | SNES pad | Keyboard |
|--------|----------|----------|
| Select voice / step | D-pad or left stick | Arrows or WASD |
| Enable / disable step | A (east face button) | Space |
| Raise / lower note | B / Y (south / west) | `+` / `-` (`=` also raises) |
| Mute / unmute voice | X (north) | M |
| Cycle Pluck / Soft / Long envelope | Select / Back | I |
| Stop / restart from step 1 | Start | Return |
| Decrease / increase tempo | L / R (bumper or trigger) | `[` / `]` |
| Silence and return to monitor | -- | Q |

The D-pad repeats after a short hold; other pad actions need a fresh press.
The inverse cell is the editor cursor, the moving `>` is the playback position,
and the rightmost digit shows each voice's current volume. Muted tracks show `M`.
Disabled steps retain their notes. Note edits enable a step and clamp to two octaves;
the hat instead edits noise period `N01`-`N24`. While stopped, enabled and unmuted
note/step/envelope edits audition the selected voice.

The snare and hat share the right chip's single noise generator, so a hat's noise
period also affects an overlapping snare. Timing comes from Mockingboard Timer 1,
not browser animation frames. **Edits live only in emulated RAM:** reloading the
program restores the demo, and Share / Download export the source program, not a
live recording of edited steps. Edit `demo_steps` in the source to share a new
starting pattern. **Download .PRG** can run on 3RIC hardware with
`BRUN GROOVEBOX.PRG 0800`.

After `web/build.ps1`, run `node codegen/tools/groovebox.test.mjs` from the repository
root for the focused sequencer, controller, timing, and real-PCM checks.

## In-browser assembler (Assemble & Run)

The page includes an **Assembler** panel that assembles 65C02 source entirely in
the browser and runs it in the emulator — no CLI, no server round-trip:

1. **Pick a sample** — hi-res games/demos (SUNSLING, STAR DUEL, STAR SWARM, ROCK STORM, JUNGLE QUEST, Matrix Rain),
   lo-res games (SNAKE, Conway's Life), text-mode games (Block Drop, Paddles,
   Brick Buster, 2048, Minefield), 3RIC Groovebox (music), or Hello (serial) — or type
   your own source into the editor.

2. **Assemble & Run** (button or <kbd>Ctrl</kbd>+<kbd>Enter</kbd>) assembles the
   source and loads the image exactly like **Load .PRG** (`BRUN` on hardware).
   Assembler errors show as `line N: …` and are non-fatal.
3. **Download .PRG** saves the assembled image so you can `BRUN` it on real
   hardware or off the SD card. **Download .woz** packages the same image as a
   bootable floppy for monitor command `C600G` after inserting the image.
   If the ROM shows the DOS `>` prompt, enter `MON` first.
4. Expand **Debugger** to click instruction rows as breakpoints, pause/continue,
   step into or over an absolute `JSR`, add a breakpoint by address, and inspect
   128 bytes of memory from any hexadecimal address.

**Matrix Rain** is a full-screen falling-character demo written entirely in 6502
assembly. Open [`?src=programs/matrix.s`](https://ebadger.github.io/3ric/?src=programs/matrix.s)
at native **1x** speed; **Space** pauses/resumes and **Q** or **Esc** returns to the
monitor. Its source lives in `codegen/programs/matrix.s` and is also featured in the
Community Gallery.

Implementation notes:

- The assembler is the project's own `codegen/tools/asm6502.mjs`, made *dual-use*:
  its CLI tail is guarded by a `process`/`node` check and its lone `node:url`
  import is dynamic, so the exact same file runs as a Node CLI **and** imports
  cleanly as a browser ES module. `index.html` lazily `import()`s its `assemble()`.
- A source's own `.org` / `*=` is authoritative; the **org $** field is only used
  when the source has no origin directive (passing both would corrupt the layout).
- Bootable WOZ exports require a page-aligned load address at or above `$0800`.
  The page-padded image plus one staging page must fit below `$9000`: at `$0800`,
  up to **34,560 bytes** are supported, including the 32,256-byte Astra: Copper
  Voice TTS image. The loader stages one page above the destination, then copies
  forward safely through the overlap. `build.ps1` stages the canonical
  `codegen/tools/wozgen.mjs`; `node web/test_woz_download.cjs` verifies actual Disk II
  boots, full payload bytes, padding and size limits. A successful boot does not
  establish Apple II compatibility, speech intelligibility or physical-board operation.
- The editor autosaves to `localStorage`, and any program is deep-linkable. The
  **Share** button copies a self-contained link to the current program: an
  unmodified built-in sample links as the short `?src=programs/<name>.s` (fetches
  that source, fills the editor, auto-runs); edited or hand-written source is
  embedded inline as URL-safe base64 in `?code=`. Either link carries `&org=<hex>`
  when the source has no `.org` directive. Opening a `?src=`/`?code=` link auto-runs
  it and shows a "remixing a shared program" banner. No server is involved — the
  link is the whole payload, so very large sources make long `?code=` links.
- `build.ps1` stages `asm6502.mjs` and every `codegen/programs/*.s` plus the ten
  `emulator/AICodeGen` sample sources into `web/` and `web/programs/` (git-ignored,
  regenerated each build; CI does the same before publishing).
- `assemble()` listing records carry the emitted PC/bytes, one-based source line,
  and instruction/data kind. Breakpoint checks remain in the C++ `WebVM` loop so
  normal and Max-speed execution do not cross the JS/WASM boundary per instruction.
  The ROM `.dbg` map is fetched only when the debugger is opened; the source files
  named by that map are not in this repository, so the UI shows their file/line
  coordinate rather than the ROM source text.

## Community Gallery

`gallery.html` is a lightweight, WASM-free showcase of programs written for 3RIC,
linked from the emulator header. It fetches the committed **`gallery.json`** manifest
and renders one card per program; each card's **&#9654; Run & Remix** button is just a
`?src=`/`?code=` deep link into `index.html`, so a click loads the source into the
editor, auto-runs it, and shows the remix banner — no separate storage or server.

`gallery.json` is the single source of truth (a `{ "version", "entries": [...] }`
document). Each entry has:

| field | required | notes |
|-------|----------|-------|
| `title` | yes | shown as the card heading |
| `mode` | no | badge text, e.g. `Hi-res` / `Lo-res` / `Text` / `Serial` |
| `description` | no | one- or two-line blurb |
| `author`, `authorUrl` | no | credit; `authorUrl` is linked only when `http(s)` |
| `tags` | no | array of short labels |
| `src` **or** `code` | yes | run target: a `programs/<name>.s` path, or an inline URL-safe base64 program (paste the `?code=` value from a Share link) |
| `org` | no | hex load address, only when the source has no `.org` directive |

The page builds every card with `textContent` (never `innerHTML`) and only ever
produces `index.html?…` links, so a manifest entry can't inject markup or a
`javascript:` URL.

**Add your program:** drop the `.s` into `codegen/programs/` (every `*.s` there is
staged into `web/programs/` automatically) and append an entry to `gallery.json`,
then open a pull request. The gallery's *Add your program* card links straight to
GitHub's in-browser editor for `gallery.json`.

**Contribute with AI:** `llms.txt` (staged to the site root) is a machine-readable brief that
hands any AI coding tool the 65C02 dialect, entry/exit rules, a worked example, and the gallery
submission flow in a single fetch — <https://ebadger.github.io/3ric/llms.txt>. The repo-root
[`CONTRIBUTING.md`](../CONTRIBUTING.md) has a copy-paste prompt and both submission paths, and
the gallery's *Make one with AI* card links to it.

## Headless tests (fast iteration)

```powershell
$node = "C:\Users\ebadger\emsdk\node\22.16.0_64bit\bin\node.exe"
& $node web\test_boot.cjs        # ROM boots, sane PC, video RAM written
& $node web\test_render.cjs      # framebuffer has lit pixels
& $node web\test_keyboard.cjs    # monitor echoes typed commands
& $node web\test_screen_text.cjs # decode the text screen to ASCII
& $node web\test_emulation_clock.cjs # 1x timing at 60/120/144 Hz displays
& $node web\test_sound_default.cjs # default-on UI + first-gesture activation
& $node web\test_audio_pacing.cjs # real WASM PCM rate at 60/144 Hz displays
& $node web\test_audio_worklet.cjs # prebuffer + bounded PCM queue
& $node web\test_mockingboard.cjs # mirrors, stereo PCM, 3RIC clock, timer IRQ
& $node web\test_system_speaker.cjs # $C030 read/write toggles + mixed PCM
& $node web\test_gamepad.cjs    # mapping, VIA serialization, ROM GAMEPAD1/2 scan
& $node web\test_debugger.cjs   # source map, ROM lookup, breakpoints, step-over
& $node web\test_sd.cjs          # shipped SD card: mount, DIR, BSAVE/BLOAD/DEL, BRUN Dirt Bike
& $node codegen\tools\make-sd-card.test.mjs # the card against its sources (no build needed)
& $node web\test_disk.cjs        # boot a WOZ floppy via C600G into a hi-res title
```

## ROM load recipe (mirrors the WinUI host)

1. Write the first `0x10000` bytes of `badger6502.bin` into `VM::GetData()`
   (`loadData(0, bytes)`) — provides the reset vector at `$FFFC` and ROM/OS at
   `$D000-$FFFF`.
2. `seedBasicRom()` — `memcpy(GetBasicRom(), &GetData()[0x9000], 0x3000)`.
3. `loadFont(fontromBytes)` — used by the text renderer.
4. `reset()` — loads PC from `$FFFC/$FFFD`.

The CPU is driven cooperatively: each animation frame calls `run(maxSteps)`,
which calls shared `VM::Step()` to sample IRQ and tick the onboard VIA plus both
Mockingboard VIA/AY pairs and the combined PCM mixer per returned cycle, then
advances keyboard plumbing (the blocking `VM::Run()` is never used).

## How the micro-SD card works

The card is a bit-banged SPI device wired to VIA1's port-A register, exactly like
the WinUI host (`MainWindow.xaml.cpp`). Each CPU write to `$C201`/`$C20F` clocks
the SD state machine (`emulator/MockMicroSD/SDCard.cpp`): `CS`=bit4, `SCK`=bit3,
`MOSI`=bit2, and the resulting `MISO` drives the VIA's external port-A bit1
input. The bridge installs this pump via `VM::CallbackWriteMemory`.

The disk image (`emulator/Data/sd.zip`, built by `codegen/tools/make-sd-card.mjs`;
see `emulator/Data/sd-card/README.md`) decompresses to a **64 MB** FAT32 card image
that is almost entirely zeros. `make_sd_sparse.py` streams it straight out of the zip
and emits only its ~260 non-zero 512-byte sectors as `data/sd.v2.sparse` (~130KB, an
`SDSP` container). The Emscripten branch of `MMappedFile` (`MockMicroSD/MappedFile.cpp`)
backs the logical image with a lazily-allocated `unordered_map<sector, 512 bytes>`;
never-written sectors read back as zero. The card holds only `DIRTBIKE/` (the game,
its `README.TXT` notice and `LICENSE.TXT`). The served name changes with the card's
contents (`sd.v2.sparse`, then `sd.v3.sparse`...), because the `Caddyfile` caches
`data/` for a year.

The ROM mounts a card only at reset (`fat32_start`), so the workbench fetches the card
alongside the ROM and hands it to `loadSD()` (`SDCard::LoadSparseImage`) before the
first power-on; the ROM's own FAT32 driver then reads and writes it over SPI. The card
lives in the bridge, so its contents (writes included) survive resets until the page is
reloaded. Every power-on from the page (`loadRom`: re-seed memory, `resetSD()`,
`reset()`) also resets the card's SPI interface: a CPU reset alone would leave a sector
transfer the guest was in the middle of, and the ROM's mount would then fail
(`SD READ FAILED`). `test_sd.cjs` proves the round trip on the shipped card: the
mount at reset, `DIR` (only `DIRTBIKE`), a `BSAVE`/`BLOAD`/`DEL` round trip, the
folder's files, `CAT README.TXT`, and `BRUN DIRTBIKE.PRG 0800` to the hi-res title.

## How the Disk II floppy boots

The 5.25″ drive is the WinUI host's `WozLib` emulator (`DriveEmulator` +
`WozDisk` + `WozFile`), already embedded in `VM`. The CPU reaches it through the
standard hardware path: the Disk II boot PROM lives at `$C600` (part of the ROM
image), and the data registers at `$C0E0-$C0EF` route to `DriveEmulator` via
`VM::DoDisk`. The bridge advances the drive on every `$C0E0-$C0EF` access
(`AddCycles(elapsed)`), exactly like the host.

`insertDisk(drive, bytes)` writes the WOZ bytes to Emscripten's in-memory
filesystem and calls `WozDisk::InsertDisk(path)` (the loader reads through a
`FILE*`, which MEMFS provides). **Swap .woz…** uses only this insertion path:
the running game reads the replacement disk without a reset or boot command.
**Boot Disk**
and **Insert .woz…** re-seed a clean machine, insert the image into drive 1, and
queue `MON` followed by `C600G` after ROM initialization to leave DOS and enter
the boot ROM. Cold reset enters the DOS `>` shell, which does not understand
`C600G`; typing before initialization also loses the first character.

This clone's `$E000` BASIC is a generic Microsoft BASIC (it prompts
`MEMORY SIZE?`), **not** Applesoft, so disks whose boot auto-runs an Applesoft
greeting — DOS 3.3 / Quick-DOS System Masters, and games that chain through them
— load DOS but then trap to `$0000`. Self-booting machine-code game disks (the
bundled demo and most of the WOZ test images) bring their own code and run fine.
`test_disk.cjs` boots one through `C600G` and asserts it reaches a painted hi-res
screen without trapping.

## CPU clock speed

The frame loop converts elapsed monotonic time to cycle debt at the machine's
native 1.5734375 MHz clock (25.175 MHz VGA dot clock ÷ 16), then calls
`runCycles()` in bounded batches. Whole-instruction overshoot is carried into the
next frame, so 1× remains 1× on 60 Hz, high-refresh, and variable-refresh
displays. Catch-up is bounded and reset after machine resets, speed changes, and
hidden-tab transitions. `Max` runs as many instructions as fit in the same
~12 ms wall-clock budget.

## Hosting on GitHub Pages (zero-cost, public)

Because the emulator is 100% client-side, the repo publishes it straight to
**GitHub Pages** — no server to run. The live site is:

**<https://ebadger.github.io/3ric/>**

Anyone with a browser can open it; **no GitHub account is required**. For a
public repo, Pages hosting and the Actions build are free (soft limits: 1 GB
site, 100 GB/month bandwidth).

`.github/workflows/deploy-pages.yml` does it automatically on every push to
`main` that touches the emulator sources:

1. installs Python + Emscripten (`6.0.1`, matching this project),
2. runs `web/build.ps1` (it detects Linux CI and invokes `em++` directly, and
   stages `asm6502.mjs` + the `programs/*.s` sample sources for the editor),
3. stages `index.html` + `gallery.html` + `gallery.json` + `llms.txt` +
   `badger6502.js` + `.wasm` + `asm6502.mjs` + `data/` + `programs/` as the site root,
4. uploads it as a Pages artifact and deploys.

The build outputs stay git-ignored — CI regenerates them from the committed
sources (`emulator/Data/*`, the demo `.woz`, etc.) each run. To publish from a
fork, enable Pages with the **GitHub Actions** source (Settings → Pages), then
push to `main` or run the workflow manually from the Actions tab. The site is
served under `/<repo>/`, which works because every asset path in `index.html` is
relative.

## Serving in production (Raspberry Pi + Cloudflare)

The emulator is **100% client-side** — the server only hands out static files,
and all 65C02/video/disk emulation runs in the visitor's browser. So a tiny
origin (e.g. a Raspberry Pi behind a Cloudflare Tunnel) can serve a large number
of concurrent users; the only real constraint is bandwidth for *first-time*
downloads, which Cloudflare's edge cache absorbs.

Per fresh visit the mandatory payload is ~1.26 MB (`index.html` + `badger6502.js`
+ `.wasm` + `badger6502.bin` + `fontrom.dat`), plus the ~130 KB SD card
(`sd.v2.sparse`) in the workbench, which powers on with it. `disk.woz` (~230 KB) is
fetched only when the user clicks **Boot Disk**.

### Caddy (static origin)

Use the included `Caddyfile` instead of the dev `serve.ps1` — it adds gzip/zstd
compression, long cache headers for the immutable assets, and `no-cache` for
`index.html` so rebuilds appear immediately:

```bash
cd web
caddy run --config Caddyfile      # serves :8080
```

Point your Cloudflare Tunnel's public hostname at `http://localhost:8080`.

### Caching the SD image to minimize ISP upload

The `Caddyfile` already sends `Cache-Control: public, max-age=31536000, immutable`
on everything under `/data/` (including the ~130 KB `sd.v2.sparse`), so a returning
visitor's **browser** never re-downloads it. To also stop your **Pi** from
re-uploading it to each *new* visitor, let Cloudflare's edge cache it:

1. In the Cloudflare dashboard go to **Caching → Cache Rules** and add a rule:
   - **If** URI Path starts with `/data/` (or matches `*.sparse`), **then** set
     **Cache eligibility → Eligible for cache**, and an **Edge TTL** (e.g.
     "Use cache-control header" since the origin already sends a year, or pin
     "1 month").
   - This rule is *required*: a `.sparse` file is **not** one of the extensions
     Cloudflare caches by default, so without it the edge passes every request
     straight through to your Pi.
2. Verify with `curl -I https://your-host/data/sd.v2.sparse`. After the first
   request you should see `cf-cache-status: HIT` — meaning that download came
   from Cloudflare, not your uplink. (Free/Pro cache objects up to 512 MB.)

With the rule in place your Pi serves the SD card roughly **once per Cloudflare
location per TTL** instead of once per visitor. If you change the SD contents,
give the new image a different filename (`sd.v2.sparse` → `sd.v3.sparse` in
`build.ps1`, `make_sd_sparse.py` and `index.html`), otherwise cached copies persist
for up to a year.

For the strongest result — the data files never touching your home connection at
all — offload them to R2 (next section): zero egress fees, served straight from
Cloudflare's network.

### Offloading the heavy files to R2 (`ASSET_BASE`)

If the site gets popular, serving the `.wasm` and the data files from your home
connection can saturate your uplink (or hit an ISP data cap). `index.html`
supports an **`ASSET_BASE`** that relocates the `.wasm` binary and everything
under `data/` to any CDN — ideally a **Cloudflare R2** bucket (free tier: 10 GB
storage + **zero egress fees**, and policy-clean for large-file distribution):

1. Upload `badger6502.wasm` and the whole `data/` folder to a public R2 bucket,
   preserving paths (so `…/badger6502.wasm` and `…/data/sd.v2.sparse` resolve).
2. Configure the bucket's **CORS policy** to allow your site's origin (or `*`),
   and make sure objects are served with sensible content types — in particular
   `badger6502.wasm` as `application/wasm` for streaming compile.
3. Point the page at the bucket, either by editing the page or at runtime:
   - `window.ASSET_BASE = "https://pub-<hash>.r2.dev";` before the main script, or
   - append `?assets=https://pub-<hash>.r2.dev` to the page URL.

The small `index.html` + `badger6502.js` bootstrap still come from your origin;
everything large comes from R2. Leave `ASSET_BASE` empty to serve everything
locally (the default).
