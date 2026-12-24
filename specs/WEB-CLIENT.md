# 3ric — Web / WASM Client Spec (WEB-CLIENT.md)

> The Emscripten/WebAssembly port and the browser UI that make 3ric playable at
> <https://ebadger.github.io/3ric/> with no install. It compiles the **same** VM core
> (`EMULATOR.md`) to WASM and renders it to an HTML canvas. Everything here is additive to
> the shared sources — see `web/README.md` for the deep dive.

---

## Purpose

Boot the real 512 KB ROM in any browser: render Apple-II text/lo-res/hi-res video to a
`<canvas>`, play the `$C030` system speaker and slot-4 Mockingboard, feed keyboard and
standard Gamepad API input through the machine's real input paths, run Disk II and
micro-SD images, and assemble/run 65C02 source client-side — all 100%
client-side so GitHub Pages can host it as static files.

## Contracts / Interfaces

- **Model challenges:** `challenges.html` introduces the software-first series;
  `challenges/tts/index.html` presents 3RIC Talks with the complete, statically rendered
  v1 prompt, a copyable kickoff task, references, submission instructions and an honest
  empty entries state. `codegen/challenges/tts/v1/` owns the canonical brief and submission
  contract. `build-challenges.mjs` generates the HTML, raw Markdown, metadata and entry
  assets; generated copies are ignored, never hand-edited. No TTS implementation,
  intelligibility result, hardware verification, ballot or video is fabricated.
  The immutable baseline is the Git commit that first adds the v1 prompt (full history
  is required). Public downloads include its SHA; subsequent entry commits do not move it.
  Uncommitted previews are explicitly labeled and cannot be used for official entries.
  Entrants commit independent directories/PRs; only maintainer-merged entries are staged.
  Each entry uses a unique flat `programs/tts-v1-<id>.s` launch path, preserving workbench
  sharing and download identity. Build/PCM checks are not listening or hardware approval.
  Public PR previews and voting are outside this first challenge release.
  Entries use the shared player's embedding/fullscreen support described below.
  Links remain relative under the `/3ric/` project root. Navigation, `llms.txt`, sitemap,
  build staging and Pages triggers expose the same challenge.
- **Local serving:** `serve.ps1` delegates to `serve.py`, preserving the existing
  default port 8000 and allowing `-Port` overrides, bound to local IPv4 loopback.
  The static handler explicitly
  serves `.mjs`/`.js` as JavaScript and `.wasm` as WebAssembly instead of relying on
  Windows registry MIME associations, so challenge source links can assemble locally.
- **Build:** `web/build.ps1` compiles `Badger6502VMLib` (vm, cpu, Instructions, acia, via,
  snesgamepads, mockingboard, ay38910, PS2Keyboard, badgervmpal) + `WozLib` (DriveEmulator, WozDisk,
  WozFile) + `MockMicroSD` (SDCard, MappedFile) + `web/web_bridge.cpp` with
  `-DPLATFORM_WEB`. Excludes `symbols.cpp` and `Disassemble.cpp`. Key flags:
  `-std=c++17 -O2 -lembind -sMODULARIZE=1
  -sEXPORT_NAME=createBadgerVM -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web,node`. Output:
  `web/badger6502.js` + `web/badger6502.wasm` (git-ignored — regenerated).
- **Bridge API (embind, `web_bridge.cpp`):** `loadData(addr, bytes)`, `seedBasicRom()`,
  `loadFont(bytes)`, `loadSD(bytes)`, `insertDisk(drive, bytes)`, `reset()`, `run(maxSteps)`,
  `runCycles(cycleBudget)`, `step()`, instruction-address breakpoint add/remove/clear/query
  methods plus mapping-qualified breakpoint insertion, `setPC`, raw `poke/peek`, bank-aware
  side-effect-free `peekMapped`, `memoryMapping`, `romVisible`, `keyDown(code)`,
  `drainOutput()` (serial),
  `setGamepadState(index, pressedMask)`,
  `enableAudio(sampleRate)`, `disableAudio()`, `drainAudio()` (interleaved Float32 stereo PCM:
  centered system speaker summed with hard-panned Mockingboard AY channels),
  `renderFrame()` (RGBA framebuffer), `pc/sp/regA/regX/regY/status`, `sdReadCount()`,
  `resetSD()` (power-on state of the SD card's SPI interface, contents kept; see
  `EMULATOR.md`).
  `MAX_WOZ_FILE_SIZE` exports the shared parser's 8 MiB image limit.
- **Compat shims (`web_compat.h`):** map MSVC-isms (`OutputDebugString`, `sprintf_s`,
  `fopen_s`, `_ASSERT`, …) onto Emscripten so `WozLib`/`MockMicroSD` compile unchanged.
- **UI (`index.html`):** `requestAnimationFrame` driver, physical/virtual keyboard and gamepad
  input, disk/SD/clock/sound controls (one on-by-default control for both system-speaker and
  Mockingboard output), and the in-browser **Assembler** panel (imports
  `assemble()` from the staged
  `asm6502.mjs`). Honors optional `window.ASSET_BASE` / `?assets=` for CDN/R2 offload and
  `?src=` / `?prg=` / `?code=` / `?brun=` deep links, plus a **Share** button that builds a one-click
  link to the current editor program. The sample-source loads (the **sample** dropdown and
  `?src=programs/<name>.s`) fetch with `{ cache: "no-cache" }` so the browser **revalidates**
  against Pages instead of serving a stale `max-age=600` copy — a freshly deployed program
  shows up on the next selection without a hard refresh. (There is no service worker, and
  GitHub Pages purges its CDN on every deploy, so the revalidation returns the new source.)
  A flat `programs/<name>.s` deep link selects the matching built-in option or adds and
  selects a new option for an unlisted source (including `tts-v1-<id>` entries). Repeated
  selection must not duplicate options; the loaded source/name remain the sharing and
  download identity. Sandbox tests execute the real page's selection code with the
  `Option` constructor and `select.add()` DOM surface represented.
- **Embeddable player (`index.html?embed=1`):** the same page and VM provide a minimal
  iframe player, without site navigation, editor, debugger, or footer. The display fills
  the available space while preserving its 4:3 CRT aspect ratio and pixelated rendering;
  unused space is letterboxed, never cropped. Compact reset, sound, fullscreen, virtual
  keyboard, and visible loading/error status controls remain inside the player.
  An expanded touch keyboard can shrink and scroll in short frames so wrapped
  controls and error messages are not clipped below the viewport.
  The ordinary workbench remains the default when `embed=1` is absent.
  An embed does not restore/save editor storage, load the default editor sample, load
  the SD card (unless `?brun=` asks for it), or take keyboard focus from its host during
  automatic startup.
  Existing explicit `?src=`, `?code=`, `?prg=` and `?brun=` launch links also work in player mode;
  `#ide` only reveals/focuses source in the ordinary workbench.
- **Automatic WOZ boot (`?woz=<url>`):** an encoded HTTP(S) URL, or a path relative to
  the emulator page, fetches a visitor-supplied disk directly in the browser. This works
  in both embedded and ordinary views and is independent of `?assets=`. After loading
  the ROM/font, the player lets ROM initialization finish, inserts drive 1, leaves
  the current ROM's DOS shell with `MON`, and boots through the existing `$C600`
  Disk II ROM and strobe-aware `C600G` keyboard path, without a Boot Disk click.
  Only one launch target runs: `woz` takes precedence over `prg`, then `brun`, then `code`,
  then `src`.
  Failed downloads, invalid images, and unsupported URL schemes are visible errors,
  never a silent fallback to the bundled demo. Cross-origin disk servers must permit
  CORS; HTTPS pages need HTTPS disks. No upload service, proxy, parent-page scripting
  API, or new VM/ROM contract is introduced. A successful disk is retained in memory;
  the embedded **Restart** control reboots it without downloading it again. The normal
  workbench's **Reset** still resets to the ROM, and disk compatibility is unchanged:
  self-booting machine-code disks work, not arbitrary Applesoft/DOS 3.3 software.
  Only single-sided 5.25-inch WOZ2 bitstream images are supported; WOZ1, 3.5-inch,
  and flux-stream images are explicitly rejected. The shared native/WASM parser
  validates the whole container before activating it (see `EMULATOR.md`).
  WOZ downloads count decoded stream bytes against the shared **8 MiB** limit,
  including when Content-Length is absent or inaccurate; their accumulator stays
  bounded regardless of network chunk fragmentation. Local picks check file
  size before reading. Fetch-based data/program/source transfers have a **30-second**
  deadline covering headers and the entire response body. Over-limit and timed-out
  downloads are aborted, reported visibly, and startup controls are released in
  cleanup so a failed launch can be reset or replaced without a page reload.
  An embedded **Restart** retries the configured WOZ URL when no disk has loaded.
- **Non-resetting disk swap:** the ordinary workbench's **Swap .woz** picker replaces
  drive 1's media through the existing `insertDisk(0, bytes)` bridge call. Unlike
  **Insert .woz** / **Boot Disk**, it does not reload ROM, reset/run the CPU, change
  RAM/banks, clear queued input, or alter speed, audio or debugger pause/breakpoints.
  Use it at a game's disk prompt, then confirm in the game. The picker participates
  in startup/reset control disabling and shares boot's WOZ2/header/8 MiB guards;
  oversized files are rejected before reading. Cancellation is a no-op; both file
  read and insertion failures are visible and allow retrying the same file.
  A parser rejection can eject the previous media, so the error tells the user to
  reinsert it. Swapping does not replace the cached boot disk used by embedded
  **Restart**, change ordinary **Reset**, or add floppy writes, saving or disk export.
  User-triggered reset, boot, insert, swap, SD mount, PRG load and Assemble & Run
  share one busy guard spanning their asynchronous reads and VM changes. Related
  controls are disabled until the active action completes or fails; attempted
  overlapping actions (including Ctrl/Cmd+Enter) are rejected visibly, not queued.
  A rejected action cannot release another action's guard. Automatic startup
  remains sequential and blocks user actions until it finishes. This prevents a
  delayed file read or disk download from replacing a later action's media/state.
- **Micro-SD card at power-on, and Mount SD:** the ROM mounts a card only at reset, then
  starts its DOS shell (`>`). The workbench therefore loads the card (`data/sd.v2.sparse`,
  in parallel with the ROM) before its first power-on, so typing `DIR` or
  `CD DIRTBIKE` at the first prompt works; a card that fails to load is not fatal. Every
  page power-on (`loadRom`: re-seed memory, `resetSD()`, `reset()`) resets the card's SPI
  interface too, so a restart during a file load still mounts the card; its contents,
  including the game's writes, last until the page is reloaded. **Mount SD** loads the card
  if needed (retrying a load that failed or was rejected), powers the machine on again with
  it, and types `DIR`.
- **SD-card launch (`?brun=FOLDER/FILE.PRG[&org=hex]`):** runs a program from the card
  through the ROM's own DOS, typed as a user would. The page loads the card, powers on
  with it, lets the ROM start, then types `CD <FOLDER>` for each folder and
  `BRUN <FILE> <org>` (`org` defaults to `0800`, as for `?prg=`). Names are upper-cased
  and must each be FAT 8.3 (`[A-Z0-9_~-]`, 1-8 + optional 1-3); anything else, including
  an empty path, `..`, spaces or control characters, is a visible error and types nothing.
  A card that fails to load is a visible error too. Works in the workbench and in
  `?embed=1`; there an embedded **Restart** runs the launch again (retrying the card if
  it had failed). The published link for the shipped card is
  `https://ebadger.github.io/3ric/?brun=DIRTBIKE/DIRTBIKE.PRG`; there is no dedicated
  button (owner's choice).
- **Fullscreen:** the fullscreen button requests the entire player, including its
  controls, through the browser Fullscreen API. Entry requires a user gesture; it is
  not attempted automatically. Exit (button or browser Escape) restores the prior
  layout and button state without resetting the VM. Unsupported/blocked fullscreen
  is explained on the control or in the visible status. Iframe examples delegate
  `fullscreen`, `autoplay`, and `gamepad` permissions and include `allowfullscreen`.
  Browser autoplay rules still require an interaction for sound. The iframe can fill
  its host's viewport using CSS even without browser fullscreen permission.
- **Site identity:** the published web experience is branded **3RIC Studio** in page titles,
  visible page headers and footers, social metadata, the gallery manifest, and `llms.txt`.
  **3RIC** remains the name of the computer itself. Existing repository/Page URLs, the
  `3ric.goatcounter.com` analytics endpoint, and `3ric.editor.*` local-storage keys stay
  unchanged so the rebrand does not break links, metrics, or browser-saved source.
- **Mobile virtual keyboard (`virtual-keyboard.js` + `index.html`):** a collapsed
  `<details>` panel directly below the emulator canvas renders the five-row keyboard from
  the **1983 Apple IIe Owner's Manual, Figure 2-1**, without invoking the phone's incomplete
  software keyboard. Key order and relative widths match that diagram, including Delete,
  dual Shift, Caps Lock, the separate grave/tilde key, the wide space bar, and arrows ordered
  left/right/down/up. Reset and the Open/Solid Apple keys are intentionally omitted; blank
  bottom-row spacers preserve the remaining keys' physical positions. One-shot Shift and
  Control modifiers complete the emulator's character set. Key buttons enqueue the same
  7-bit bytes as physical `keydown` events; the frame driver remains the single writer to
  `keyDown()` and waits for the `$C000` strobe to clear before delivering each byte. At
  phone widths (480 CSS pixels or less), each row fits the keyboard panel's available width
  without horizontal scrolling while retaining the diagram's relative key widths.
- **Browser gamepads (`gamepad.js` + `index.html`):** the frame driver polls the standard
  Gamepad API before running the CPU, keeps the first two connected devices in stable player
  slots, maps each to the 12-button SNES mask, and calls `setGamepadState()` for both slots.
  Standard-layout face buttons 0/1/2/3 map to SNES B/A/Y/X; 8/9 to Select/Start; 4 or 6 to
  L; 5 or 7 to R; D-pad buttons 12–15 and left-stick axes 0/1 (0.5 deadzone) map directions.
  USB and Bluetooth pairing is handled by the operating system — the page does not use Web
  Bluetooth. Browsers may hide a connected pad until the user presses one of its buttons;
  the header reports API availability and the currently assigned players.
- **Assembler downloads (`index.html` + staged `wozgen.mjs`):** the Assembler panel offers
  **Download .PRG** (the raw assembled bytes) and **Download .woz** — a bootable 5.25″ WOZ2
  disk image of the current program, generated fully client-side by `wozgen.mjs` (a
  dependency-free JS port of the `emulator/dsk2woz2` nibbliser). The `.woz` boots the program
  via `C600G` in the emulator; Apple II compatibility additionally depends on the
  program's CPU, ROM and peripheral requirements.
- **Source debugger (`index.html` + `debugger.js`):** assembled programs expose a source
  listing whose instruction rows carry their generated address and can be toggled as
  breakpoints. The debugger can pause/continue, step one instruction, step over an absolute
  `JSR`, add an arbitrary hexadecimal PC breakpoint, inspect raw memory without triggering
  device side effects, and display the live register set already exposed by the bridge.
  Step-over decodes the opcode through the VM's current BASIC/language-card read mapping,
  without invoking a bus read. Source rows capture the primary-image mapping selected after
  program load; their breakpoints and current-row highlighting apply only while that same
  backing store is visible. Temporary step-over return breakpoints likewise retain the
  caller's mapping, while manually entered address breakpoints remain unconditional.
  Breakpoint checks stay inside `WebVM`'s native instruction loop so normal-speed and Max
  execution do not cross the JS/WASM boundary once per instruction. The checked-in ca65
  `badger6502.dbg` is staged as a lazy-loaded data asset; while execution is outside the
  assembled image, `debugger.js` correlates a PC in a read-only, ROM-binary-backed ca65
  segment to an exact symbol and/or source filename/line only while the VM reports that ROM
  visible at the current address. RAM, zero-page, banked RAM, and device-address equates are
  not treated as ROM locations. The ROM source text is not shipped in this repository, so
  the browser identifies its listing coordinate rather than displaying the original ROM
  source line.
- **SD image:** `make_sd_sparse.py` streams `emulator/Data/sd.zip` (a 64 MB, mostly-zero
  FAT32 card; see `emulator/Data/sd-card/README.md`) into `data/sd.v2.sparse` (~130 KB
  `SDSP` container), regenerated by `build.ps1` whenever `sd.zip` is newer. The card holds
  only **Dirt Bike** (Arnaud Verhille, GNU GPL v3, modified for 3RIC) in `DIRTBIKE/`, with
  its `README.TXT` notice and `LICENSE.TXT`; `codegen/tools/make-sd-card.mjs` builds it
  from the upstream release disk. The served name changes with the card's contents,
  because `web/Caddyfile` caches `data/` for a year. The workbench footer credits the game
  and links its licence and both sources (the upstream commit and the 3RIC changes); the
  `?embed=1` player hides the footer, as for every embed.
- **Gallery (`gallery.html` + `gallery.json`):** a lightweight, WASM-free showcase page that
  fetches the curated `gallery.json` manifest and renders one card per program, each opening
  `index.html?src=programs/<name>.s` (or an inline `?code=`) so the Share/Remix loader
  auto-runs it. Manifest entries carry `title`, `author`/`authorUrl`, `mode`, `description`,
  `tags`, and a run target (a `src` program path or inline `code`, plus optional `org`). Both
  files are committed (not generated), so the deploy workflow stages them into `_site/`.
- **Bouncing Ball gallery entry:** `programs/bouncing-ball.s` remains the committed
  community source credited to scottybe. Its card identifies hi-res graphics and the
  hardware-oriented 65C02 optimization rather than recommending Max emulator speed.
  The existing editable-source loader and `.PRG`/`.woz` exports run the same program;
  animation and rendering remain entirely inside the 65C02 (see `ROM-SOFTWARE.md`).
  The existing Pages build runs its cycle/pixel and hardware-boot regressions before
  staging the site; changes to the test or its original-frame fixture trigger that build.
- **Groovebox sample:** the gallery and assembler sample picker expose **3RIC Groovebox**
  through `?src=programs/groovebox.s`. `build.ps1` stages its canonical
  `codegen/programs/groovebox.s` through the existing sample-source glob. The sequencer,
  text UI, controller handling, and synthesis execute on the 65C02; the browser uses
  only the existing SNES input and Mockingboard audio paths. Its controls are documented
  in `ROM-SOFTWARE.md` and `web/README.md`, including SNES-versus-standard-controller
  button positions, native-1x audio, the initial sound-activation gesture, and RAM-only
  edits. No additional JavaScript audio engine or host-side sequencer is introduced.
- **SUNSLING sample:** the gallery and the editor's Hi-res group expose
  `programs/sunsling.s`, a separate original two-player gravity game alongside STAR DUEL.
  The existing `build.ps1` wildcard stages `codegen/programs/sunsling.s`; source deep
  links, Share, and `.PRG`/bootable `.woz` downloads use the normal editor path.
  Keyboard burn/coast latches and both SNES pads are handled by the guest program;
  no host keyboard-state extension, JavaScript physics, or canvas overlay is added.
  Instructions explain native 1x, both control sets, and keyboard throttle remaining
  on until Coast is pressed. The Pages build runs the focused guest-game regression.
- **Matrix Rain sample:** the gallery and the editor's Hi-res sample group both expose
  `programs/matrix.s`, sourced from `codegen/programs/matrix.s` and staged by the existing
  `build.ps1` wildcard. Its gallery link opens `index.html?src=programs/matrix.s` and
  auto-runs the same editable 6502 source; Share and the existing `.PRG`/`.woz` downloads
  work without a separate loader. The catalog describes Space to pause/resume and Q/Esc
  to quit. The emulator's ordinary keyboard, CPU, and video paths implement the effect;
  there is no JavaScript animation overlay.
- **Hackaday showcase (`hackaday.html` + `programs/hackaday.s`):** a lightweight,
  responsive, WASM-free landing page presents **Built from Bits**, an original four-scene
  65C02 graphics/music demo. Its primary link opens
  `index.html?src=programs/hackaday.s`, using the existing editable, auto-running source
  loader rather than a second emulator or an iframe-specific bridge. A clearly labeled
  still at `media/hackaday-preview.png` is captured from the actual WASM framebuffer.
  The page explains the 65C02, hardware-generated VGA/artifact color, shared RAM timing,
  74-series address decode, and modern I/O; links to schematics, assembly, the build series, and the
  existing `.PRG` / `.woz` export controls; and distinguishes emulator-demonstrated
  features from physical-board measurements. The final build uses 74-series logic rather
  than the intermediate 22V10 design; the showcase does not promote the historical GAL
  files as current hardware. It makes no claim of Hackaday endorsement.
  It documents all four scenes and keyboard controls, browser sound's first-gesture/1x
  requirement, and the option to pause the demo. Static preview content never animates
  or auto-starts sound. The normal editor and gallery expose the same source. All local
  links/assets remain relative for project Pages, and navigation plus the sitemap make
  the landing page discoverable. The deploy workflow stages the page and preview.
  Known built-in `?src=` links also select their matching sample option so the editor's
  selection and downloaded filenames identify the program that actually loaded.
  Initial links ending in `#ide` focus the source textarea and scroll the editor into
  view after asynchronous editor initialization (including shared-source assembly/run)
  finishes. This final focus overrides startup's canvas autofocus. Ordinary Run links
  retain canvas focus, and later user-initiated Assemble & Run actions still focus the
  canvas even if the original URL contains `#ide`.
- **Story / landing page (`story.html`):** a committed, WASM-free narrative page that tells
  the story of 3ric and the wider hardware-hacking journey (the Atari-1200XL / learning-journey
  origin, the Lode-Runner goal that drove the push toward Apple II *compatibility* — 3ric is an
  original design, not a clone, with its own ROM and modern I/O (PS/2 keyboard/mouse, SNES pads,
  SD card), so some Apple II software and Applesoft do not run — the hardware-generated VGA
  graphics with NTSC-artifact color reproduced in logic (the part the author is proudest of), the
  shared-RAM CPU/video timing, breadboard → PCB, the Ultima IV payoff, the in-browser build →
  **Download .woz** Apple II dev-kit angle, and the related builds — the Badger6502 **Pico**
  kit/emulator, ESP32/Atari-2600 experiments, and the cross-platform Lode Runner saga). It links each chapter to its YouTube
  episode via a **lite-embed facade** (a static `img.youtube.com` thumbnail that, on click,
  swaps in a privacy-friendly `youtube-nocookie.com` iframe — so no third-party player loads
  until the visitor asks for it) and funnels visitors into the live emulator/editor, the
  Gallery, and the Tutorials. A **Community** section pairs a curated **real-time Reddit
  timeline** (16 milestone `r/beneater` / maker-community posts from 2020&ndash;2025, each linking
  to its permalink &mdash; day-one breadboard → the stated Lode-Runner goal → first run → Tom's
  Hardware writeup → Zork-on-Pico → Ultima IV finished → &ldquo;the conclusion&rdquo;) with link
  cards to the `r/beneater` subreddit, the `u/ebadger1973` profile, and the 6502.org project
  thread; the timeline is hand-curated in the page markup. Pure static markup (one small inline
  script for the facade); no WASM, no bundle
  dependency. Linked from the `index.html` / `gallery.html` / `tutorials.html` headers so it is
  reachable from anywhere in the web client.
- **`llms.txt`:** a committed, machine-readable entry point (published at the site root) that
  gives AI coding tools a 65C02 codegen quickstart plus links to the platform reference
  (`codegen/platform/*`), a worked example, the live editor, and the gallery submission flow
  (`CONTRIBUTING.md`). Static text; staged into `_site/` by the deploy workflow.
- **Discoverability of `llms.txt`:** `index.html` advertises it via a
  `<link rel="alternate" type="text/markdown" href="llms.txt">` plus a visible footer link
  (mirrored in `gallery.html`), and committed `robots.txt` + `sitemap.xml` list it for
  crawlers. NOTE: on a GitHub *project* page the served root is `…/3ric/`, not the domain
  root, so `robots.txt`/`sitemap.xml` there are advisory (crawlers honour the domain-root
  `robots.txt`) and become authoritative only under a custom domain — the in-page links and
  the human copy-paste prompt (`CONTRIBUTING.md`) are the discovery paths that work today.
- **Support / funding call-to-action:** the `index.html` and `gallery.html` footers link to
  the project's GitHub Sponsors page (`https://github.com/sponsors/ebadger`), the primary
  target declared in `.github/FUNDING.yml`, so visitors to the live emulator — the project's
  main traffic surface — can fund it. Static markup, external link
  (`target="_blank" rel="noopener noreferrer"`); no new runtime behaviour.

## Behaviour / Rules

- The CPU is paced from elapsed monotonic time, not an assumed display refresh rate.
  `runCycles(cycleBudget)` executes each finite-speed budget in bounded batches and carries
  instruction-boundary overshoot into the next animation frame. This keeps native **1× =
  1.5734375 MHz** (25.175 MHz VGA dot clock ÷ 16) on 60 Hz, high-refresh, and variable-refresh
  displays. A wall-clock execution cap keeps the tab responsive; **Max** remains unthrottled
  within that cap. Timing debt is reset after a machine reset, speed change, or hidden-tab
  transition rather than replaying a stale wall-clock interval.
- Sound is requested by default. Because browsers require a user gesture to start
  `AudioContext`, the first pointer or keyboard interaction activates it; the sound control
  can opt out before activation or disable/re-enable audio afterward. The bridge drains the
  VM's combined stream: `$C030` is centered mono and the two AYs retain their left/right
  placement. Synthetic and non-activating events do not consume the pending activation;
  autoplay rejection remains armed for the next interaction, while initialization failures
  stay visible on the sound control and can be retried explicitly. Disabling sound disconnects
  the AudioWorklet renderer and suspends its `AudioContext`; re-enabling resumes and reconnects
  them.
  `audio-worklet.js` consumes transferable Float32 chunks from the bridge without requiring
  `SharedArrayBuffer` or cross-origin isolation. It prebuffers a short bounded lead before
  playback, renders without per-sample allocation, and discards only the oldest queued frames
  if a stalled producer exceeds the latency bound. Sound is generated only at 1x speed;
  changing speed disconnects the renderer and flushes PCM while the speaker latch and emulated
  VIA/AY state continue to advance.
- Gamepad state is sampled once per rendered frame, independently of CPU speed. Disconnecting
  a pad releases every button immediately; reconnecting fills the first free player slot.
  The shared VM, not JavaScript, performs the SNES latch/clock protocol and active-low VIA
  input behavior.
- The virtual keyboard is collapsed by default so it does not displace the emulator or
  assembler until requested. Shift and Control are one-shot touchscreen modifiers: tapping
  either toggles its pressed state, and the next non-modifier key consumes both.
  Control uses conventional ASCII control mappings (`@`/letters/`[` through `_`, plus
  `?` for DEL). The bridge still uppercases alphabetic input to match the native host and
  ROM, so the virtual keycaps show uppercase letters. The IIe Caps Lock key is displayed in
  its physical position but disabled with an explicit uppercase-only label; it does not fake
  a lowercase mode the bridge cannot deliver. Both the virtual IIe Delete key and a physical
  keyboard's Delete key emit ASCII DEL (`$7F`). On phone-width viewports, key and spacer
  minimums collapse so the flex-unit layout scales to the panel rather than overflowing it;
  wider viewports retain the full-size 530-pixel keyboard and its horizontal fallback.
- Pointer/touch activation returns focus to the canvas after expanding the panel or pressing
  any virtual key, preserving immediate physical-keyboard input. Keyboard and assistive-
  technology activation retains focus on the activated control so consecutive accessible
  navigation is not interrupted. While the canvas has focus, physical `Shift+Tab` remains a
  browser focus-navigation escape instead of being consumed as emulator input. A focus-only
  **Skip emulator input** control immediately before the canvas moves focus to the virtual-
  keyboard summary, so forward keyboard navigation can bypass the canvas without sacrificing
  the emulator's unmodified Tab key.
- Key labels meet normal-text contrast, and dense rows retain at least 24 CSS-pixel key
  widths. On narrower screens the complete 530 CSS-pixel keyboard matrix pans horizontally
  as one unit instead of shrinking targets or distorting the manual-derived key-width ratios;
  the space bar retains its Figure 2-1 position within that matrix. Ratios digitized from the
  manual crop, normalized to a standard key, are Delete/Tab 1.58, Control 1.86, Return 1.87,
  left/right Shift 2.48/2.38, and Space 5.86. Every row uses the same key height.
- The Caps Lock key's uppercase-only limitation is both visible beneath the keys and associated
  with the focusable `aria-disabled` key, so touch and assistive-technology users do not depend
  on a hover-only tooltip.
- **Parity is the rule:** the WASM build must behave like the native build. Do not add
  behavior in the bridge that isn't in the shared core unless it's a genuinely
  presentation-only concern (canvas, clock pacing) — and never behind an unguarded fork.
- Debugger stops are cooperative and instruction-boundary exact. `run()` and `runCycles()`
  stop before executing an address breakpoint and expose that stop separately from
  `WAI`/`STP`; `step()` deliberately executes one instruction even when the current PC has a
  breakpoint. Continue first steps past a breakpoint at the current PC so it cannot
  immediately retrigger. A PC held dormant by `WAI`/`STP` is not breakpoint-eligible until
  the CPU can execute there, so continuing a waiting machine cannot loop on the same stop.
  A masked IRQ that releases `WAI` makes the held PC breakpoint-eligible before its
  instruction executes; pending NMI and unmasked IRQ service takes precedence over a
  breakpoint on the interrupted PC. Step-over enters an absolute `JSR` once, then runs to its
  three-byte fall-through address using a temporary breakpoint; opcode recognition follows
  the current bank mapping, and the temporary stop cannot trigger in an aliased bank. Every
  other opcode behaves as step-into. Source breakpoints cannot trigger against BASIC ROM or
  language-card RAM aliased over the assembled image. Resetting or loading a program clears
  transient stop state but does not silently discard user breakpoints. A reset that re-seeds
  the primary image unbinds source-line stops from the replaced bytes while retaining the
  selected lines; loading the next assembled program binds those selections again.
- Assets are relative so the site works under `/<repo>/` on Pages; the mandatory first-load
  payload is ~1.26 MB, plus the ~130 KB SD card in the workbench, with `disk.woz` fetched only
  on demand.
- **Share / Remix loop.** The editor's **Share** button copies a self-contained deep link
  that reproduces the exact program: an *unmodified* built-in sample links as the short
  `?src=programs/<name>.s`; any edited or hand-written source is embedded inline as URL-safe
  base64 in `?code=`. Either form carries `&org=<hex>` when the source has no `.org`
  directive, so the load address travels with the link. Opening a `?src=` or `?code=` link
  loads it into the editor, auto-assembles/runs it, and shows a "remixing a shared program"
  banner — so every shared program is an editable starting point. No server or storage is
  involved; the link is the whole payload. Large sources make long `?code=` links (the giant
  hi-res samples are shared via `?src=` precisely to avoid this); a future `?codez=` could
  deflate the payload if needed.
- **Bootable `.woz` export.** `wozgen.mjs`'s `buildBootableWoz(bytes, loadAddr, entryAddr)`
  lays the program onto a standard 35-track / 16-sector DOS-3.3 disk and nibblises it to WOZ2
  with the exact encoder ported from `dsk2woz2` (6-and-2, 4-and-4 address fields, `(sector*7)%15`
  interleave, WOZ2 INFO/TMAP/TRKS + CRC32). Track 0 sector 0 holds a 256-byte boot loader that
  the `$C600` P5 boot PROM auto-loads then `JMP $0801`s; the loader re-enters the ROM's
  `ReadSector` (`$C65C`) track-by-track into a page-aligned staging buffer, phase-steps the head
  inward between tracks, then relocates a position-independent copier to `$0200`, copies staging
  → the program's load address and `JMP`s its entry. Staging starts one page above the load
  address, keeping the loader at `$0800-$08FF` intact throughout the reads (including the
  ROM's count at `$0800` and return through `$0801`). Copying pages and bytes forward is
  overlap-safe because every destination is below its unread source; no second full-size
  buffer is needed. Constraints: the nonempty program's load address must be page-aligned
  and ≥ `$0800`, and `loadAddr + $100 + nPages*256 <= $9000`, including final-sector zero
  padding. At `$0800` the maximum is 135 pages / 34,560 bytes (`$8700` bytes); one more byte
  needs a 136th page and is rejected. The 32,256-byte Astra: Copper Voice image stages at
  `$0900-$86FF` before moving to `$0800-$85FF`. Alternate aligned load addresses and an
  explicit 16-bit entry address remain supported. The boot loader itself is assembled at
  generation time by the staged `asm6502.mjs`, so there is a single source of truth for the
  65C02 dialect. `web/build.ps1` stages the canonical generator unchanged for the download
  button; the next owner-approved merge and Pages build publish it.
- **Community Gallery.** `gallery.html` is the discovery front door: it reads `gallery.json`
  and shows every program as a one-click **Run & Remix** card that opens in the editor via the
  same `?src=` / `?code=` deep links, so each card lands on an editable, auto-running program.
  Contribution is PR-based — add a `.s` under `codegen/programs/` (staged into `programs/` by
  `build.ps1`) plus an entry in `gallery.json` — so every featured program credits its author
  and turns a visitor into a contributor. The page builds card text with `textContent` only:
  the manifest is repo-reviewed, but no entry field is ever injected as HTML.
- **Usage analytics are privacy-first and cookieless.** Every staged HTML page
  (`index.html`, `gallery.html`, `tutorials.html`, `story.html`, `hackaday.html`) loads one async GoatCounter
  snippet in `<head>` — `data-goatcounter="https://3ric.goatcounter.com/count"`, script
  `//gc.zgo.at/count.js`. It sets no cookies, stores no personal data, and needs no server: a
  page hit is a fire-and-forget beacon and nothing else. Totals live on the owner-only
  dashboard at <https://3ric.goatcounter.com>. It is inert if blocked (ad blocker/offline) and
  the emulator never depends on it. The pages declare no `Content-Security-Policy`, so no CSP
  allowlist entry is required today; if one is ever added it must allow `gc.zgo.at` and
  `*.goatcounter.com`.

## Data flow

`build.ps1 → badger6502.js/.wasm + data/ → index.html loads WASM → boot recipe (loadData /
seedBasicRom / loadFont / reset) → Gamepad API→gamepad.js mapping→setGamepadState()→shared
SNES/VIA peripheral; elapsed-time budget→runCycles() per frame →
renderFrame()→canvas, drainOutput()→log, `$C030` + AYs→VM mixer→drainAudio()→AudioWorklet→
speakers; canvas keydown or
virtual-keyboard button→shared input queue→strobe-clear frame→keyDown()→$C000;
page load → loadSD() before the first reset (ROM mounts the card, DOS ">");
Boot Disk → insertDisk() → MON + C600G; Mount SD → loadSD() if needed → resetSD() + reset →
DIR`.

SD-card launch: `?brun=FOLDER/FILE.PRG → 8.3 check → fetch data/sd.v2.sparse → loadSD() →
re-seed + resetSD() + reset → ROM mounts the card, DOS ">" → queued CD FOLDER / BRUN FILE org
→ strobe-aware keyboard → ROM DOS FLOAD → the program (Dirt Bike: its resident's FLOAD/OWRITE
on the card)`.

Disk swap: `Swap .woz file picker -> checked local bytes -> insertDisk(0, bytes) ->
existing guest disk-read routine`, with the running machine otherwise preserved.

Embedding: `host iframe URL -> embed presentation + selected launch target -> browser
fetch of WOZ (normal CORS) -> bootDisk/loadRom/insertDisk -> queued MON then C600G ->
shared Disk II/65C02 -> framebuffer/audio -> aspect-preserving player`. Fullscreen:
`user click -> iframe permission + Fullscreen API -> resize player -> same running VM`;
keyboard input starts only after interaction with the player.

Debugger: `asm6502 listing metadata → source/address rows + loaded read-mapping identity →
user source breakpoint set → WebVM instruction-readiness + mapping check → cooperative pause
before matching executable PC → registers + raw peek memory + mapping-qualified source row
highlight`; manual PC breakpoints bypass the mapping qualifier. Outside the assembled image,
`badger6502.dbg → debugger.js ROM-backed ca65-segment + current-ROM-visibility filter → ROM
symbol/file:line`.

Gallery: `gallery.html → fetch gallery.json → render cards → click Run & Remix →
index.html?src=programs/<name>.s → Share/Remix loader assembles + runs`.

Hackaday: `hackaday.html -> labeled framebuffer still and hardware explanation -> Run
Built from Bits -> existing source loader -> real 65C02 program -> shared VM graphics/
audio`; source, Share, and `.PRG` / `.woz` downloads remain in the existing editor.

Analytics: `any page load → async GoatCounter beacon (//gc.zgo.at/count.js) →
POST https://3ric.goatcounter.com/count`. Fire-and-forget; no cookies, no PII, and no effect
on the emulator whether it succeeds, is blocked, or 404s.

## Dependencies

- **Upstream:** the VM core (`EMULATOR.md`), the ROM/font/disk/SD data (`ROM-SOFTWARE.md`),
  `codegen/tools/asm6502.mjs` (staged for the in-browser assembler and reused to assemble the
  `.woz` boot loader — `CODEGEN.md`), and `codegen/tools/wozgen.mjs` (staged bootable-`.woz`
  generator, a JS port of `emulator/dsk2woz2`). The `.woz` boot loader depends on the `$C600`
  P5 boot PROM contract (`ROM-SOFTWARE.md`) and the Disk II phase-stepping model (`EMULATOR.md`).
- **Downstream:** GitHub Pages deploy (`.github/workflows/deploy-pages.yml`) — its **Stage
  site** step stages `gamepad.js` + `virtual-keyboard.js` + `gallery.html` + `gallery.json`
  + `story.html` + `hackaday.html` + `media/` + `llms.txt` + `robots.txt` + `sitemap.xml`
  (alongside `index.html` and `programs/`) into `_site/`; the public users of the demo, and AI coding tools that fetch
  `llms.txt`.
- **External (analytics):** GoatCounter — the `//gc.zgo.at/count.js` script and the
  `https://3ric.goatcounter.com/count` endpoint. A privacy-friendly, third-party hit counter
  loaded by every staged HTML page; best-effort and non-essential — the site behaves
  identically if it is blocked or the snippet is removed. Owner-managed account (the login is
  ebadger's; nothing about it is committed to the repo).

## Implementation Status

| Item | Status | Notes |
|------|--------|-------|
| Public model challenges and 3RIC Talks | Implemented | Static hub/full prompt, versioned baseline, PR submission flow, source/download identity and clipboard fallback; no submitted engines yet. |
| WASM build of the VM core + WozLib + SD | Shipped | `web/build.ps1`, Emscripten 6.0.1. |
| Canvas video + keyboard | Shipped | text/lo-res/hi-res, `$C000` input. |
| Mobile virtual keyboard | Shipped | Exact 1983 Apple IIe Figure 2-1 key order/widths below the canvas, minus Reset and both Apple keys; full emulator character set, one-shot Shift/Control, the same strobe-aware `$C000` queue as physical input, and viewport-fitting rows without phone-width horizontal scrolling. |
| USB/Bluetooth gamepads | Shipped | Two stable player slots through the standard Gamepad API and shared SNES/VIA peripheral; covered by browser-mapping, serial-protocol, and ROM-table tests. |
| Disk II WOZ boot + micro-SD DOS shell | Shipped | **Boot Disk** / **Mount SD** buttons; the workbench powers on with the card mounted. |
| Dirt Bike SD card + `?brun=` launch | Implemented | The shipped card holds only Dirt Bike (GPL v3, credited in the footer); `?brun=DIRTBIKE/DIRTBIKE.PRG` boots it through the ROM DOS; Mount SD powers on again with the card. `web/test_sd.cjs` (card listing, writes, `BRUN` to the title), `web/test_embed.cjs` (power-on mount, the link to the title, embedded launch/Restart, a restart mid-load, refused paths, failed loads) and `codegen/tools/make-sd-card.test.mjs` (the card against its sources) run in the Pages build. |
| Non-resetting Disk II swap | Implemented | Separate workbench **Swap .woz** control; `test_embed.cjs` covers live CPU/RAM/bank/input/audio/debugger preservation, readable replacement media, size/format errors, cancellation/retry, unchanged boot/restart behavior, and exclusion of overlapping asynchronous machine actions. |
| Embeddable/fullscreen player + automatic WOZ boot | Implemented | `?embed=1` minimal viewport-fitting player; `?woz=` direct disk fetch and real `MON`/`C600G` Disk II boot; shared WOZ2 validation, 8 MiB/30-second limits, cached restart/failed-download retry, and actual markup/CSS assertions alongside real-WASM page tests. |
| In-browser assembler (Assemble & Run) | Shipped | dual-use `asm6502.mjs`; built-in games, demos, and tutorials; `?src=`. Sample sources fetched with `cache:"no-cache"` (revalidate) so a new deploy isn't masked by the browser cache. |
| Source debugger | Shipped | Browser-assembled source listing with bank-qualified instruction breakpoints/highlighting, pause/continue, bank-aware step into/over, register and raw-memory inspection, plus lazy ca65 ROM symbol/file:line correlation; covered by `test_debugger.cjs`. |
| Program downloads (.PRG / .woz) | Shipped | **Download .PRG** (raw bytes) + **Download .woz** (bootable WOZ2 via `wozgen.mjs`, a port of `dsk2woz2`, with overlapping staging one page above the load address). Nine grouped cases in `web/test_woz_download.cjs` cover real Disk II boots, byte-perfect large/max-size images, page padding, alternate load/entry addresses and capacity rejection. Booting a 3RIC-specific program does not establish Apple II compatibility, speech intelligibility or physical-hardware validation. |
| Share / Remix deep links | Shipped | **Share** button; `?src=programs/<name>.s` for unmodified samples, inline base64url `?code=` otherwise, both carrying `&org=` when the source has no `.org`; remix banner on shared links. `hackaday.test.mjs` covers built-in/unlisted/challenge sample selection, source identity, and duplicate avoidance using the actual page code. |
| Community Gallery | Shipped | `gallery.html` renders the curated `gallery.json`; one-click **Run & Remix** via `?src=`/`?code=`; PR-based submissions credited by author. |
| Bouncing Ball gallery entry | Implemented | scottybe's committed `programs/bouncing-ball.s`; native-speed description, unchanged loader/exports, and `codegen/tools/bouncing-ball.test.mjs` in the Pages build. |
| 3RIC Groovebox sample | Shipped | Gallery and Music sample-picker entry for the guest-side Mockingboard sequencer; canonical source staged automatically, with focused guest/hardware checks in the Pages build. |
| SUNSLING sample | Implemented | Separate gallery and Hi-res editor entry, canonical source staged by the existing build, normal PRG/WOZ exports, and `codegen/tools/sunsling.test.mjs` in the Pages build. |
| Hackaday showcase | Implemented | Landing page, real framebuffer still, gallery/editor entry, and exports. Initial `#ide` links focus/reveal the editor after loading; ordinary Run links and subsequent Assemble & Run actions retain canvas focus. Regenerate the still with `node codegen/tools/hackaday.test.mjs --write-preview` after building/staging the source. |
| Matrix Rain sample | Shipped | Gallery and Hi-res sample entry for `programs/matrix.s`; source staging, auto-running editor deep links, and exports use the existing pipeline. The Pages build runs `codegen/tools/matrix.test.mjs` against the staged source and real WASM renderer. |
| Story / landing page | Shipped | `story.html` — narrative of 3ric + the wider hardware-hacking journey; lite-embed YouTube chapters (facade → `youtube-nocookie` iframe on click); a curated real-time **Reddit timeline** (16 `r/beneater`/maker milestone posts, 2020–2025, each linking to its permalink); links to emulator/gallery/tutorials + `r/beneater` / `u/ebadger1973` / 6502.org. Linked from the `index.html`/`gallery.html`/`tutorials.html` headers; staged by the deploy workflow. |
| 3RIC Studio site identity | Shipped | Published page titles, headers, footers, metadata, gallery attribution, and `llms.txt` use **3RIC Studio**; machine references remain **3RIC**, and compatibility-sensitive URLs/storage keys remain unchanged. |
| AI-contributor entry point (`llms.txt`) | Shipped | machine-readable 65C02 codegen quickstart + links; published at the site root, staged by the deploy workflow. |
| `llms.txt` discoverability | Shipped | `<link rel="alternate">` + footer links in `index.html`/`gallery.html`; `robots.txt` + `sitemap.xml` staged (advisory on the project-page root; authoritative under a custom domain). |
| Support / funding link | Shipped | GitHub Sponsors call-to-action in the `index.html`/`gallery.html` footers; target declared in `.github/FUNDING.yml`. |
| Adjustable CPU clock | Shipped | frontend-only pacing; native **1× ≈ 1.57 MHz** (25.175 MHz VGA dot clock ÷ 16) default. |
| `$C030` system speaker audio | Shipped | Centered mono output shares the VM PCM clock and browser sound control with the Mockingboard; covered by `test_system_speaker.cjs`. |
| Slot-4 Mockingboard audio | Shipped | User-gesture AudioWorklet sink for the combined speaker/dual-AY stereo PCM; defaults enabled, unlocks on the first pointer/keyboard interaction, and generates sound only at 1x. |
| Headless smoke tests | Shipped | `web/test_*.cjs` (boot/render/input/audio/screen/sd/disk). |
| GitHub Pages CI deploy | Shipped | on push to `main` touching emulator/web/codegen sources. |
| Usage analytics (GoatCounter) | Shipped | Cookieless, privacy-first hit counter on all staged pages (`index`/`gallery`/`tutorials`/`story`/`hackaday`); async `//gc.zgo.at/count.js` → `3ric.goatcounter.com`; no cookies/PII, no server, no CSP change. Owner dashboard `https://3ric.goatcounter.com` (register the `3ric` code once to claim it). |
