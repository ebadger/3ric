# 3ric — System Status

> The **current runtime reality** of the system: how to build it, run it, and verify it's
> healthy. Read at session start. Keep it lean and *current* — stale status is worse than
> no status. Move historical detail to `status/CHANGELOG.md` and deep runbooks to
> `docs/runbooks/`.

_Last updated: 2026-10-22 — ebadger (via Copilot): Dirt Bike is the SD card; `?brun=` link_

---

## Environments

| Environment | Where | URL | Notes |
|-------------|-------|-----|-------|
| Dev (native emulator) | Windows + Visual Studio 2022 | — | Open `emulator/Badger6502VM.sln`; run the `Console` or WinUI host. |
| Dev (WASM, local) | emsdk 6.0.1 + Node + Python 3 | `http://localhost:8011/index.html` | `web/build.ps1` then `web/serve.ps1`. |
| Production | GitHub Pages (static) | <https://ebadger.github.io/3ric/> | 100% client-side; deployed by `.github/workflows/deploy-pages.yml` on push to `main`. |
| Production (optional self-host) | Raspberry Pi + Cloudflare Tunnel / R2 | — | `web/Caddyfile`; `ASSET_BASE` offloads the `.wasm` and `data/` (ROM, font, `sd.v2.sparse`). See `web/README.md`. |

## How to run it (dev)

**Native emulator (Windows):** open `emulator/Badger6502VM.sln` in Visual Studio 2022 and
build/run the `Console` or WinUI (`Badger6502Emulator`) host.

**Browser / WebAssembly build:**

```powershell
pwsh web/build.ps1     # Emscripten 6.0.1 -> web/badger6502.js + .wasm, stages data/
pwsh web/serve.ps1 -Port 8011  # open http://localhost:8011/index.html
```

For challenge development use Node 22+ on PATH and `pwsh web/serve.ps1 -Port 8011`
(the server defaults to port 8000). The server pins JavaScript/WASM MIME types even
when Windows registry mappings label `.mjs` as plain text. `web/build.ps1` stages the
challenge pages; full Git history is required to resolve the immutable launch baseline.
Before the first foundation commit only, `-PreviewChallenges` produces a labeled draft.

Prereqs on this machine (see `web/README.md`): emsdk **6.0.1** at `C:\Users\ebadger\emsdk`,
Node at `C:\Users\ebadger\emsdk\node\22.16.0_64bit\bin\node.exe` (not on `PATH`), Python 3.

## How to verify it's healthy

```powershell
$node = "C:\Users\ebadger\emsdk\node\22.16.0_64bit\bin\node.exe"
& $node codegen/tools/asm6502.test.mjs   # assembler encoding tests (no WASM build needed)
& $node codegen\tools\bouncing-ball.test.mjs # original pixels, 10x cycles, live 3D math, WOZ boot
& $node codegen/tools/hackaday.test.mjs # Built from Bits scenes, music, timing, controls, WOZ boot
& $node web/test_hackaday_page.cjs      # showcase page, source links, and committed preview
& $node web/test_boot.cjs                # ROM boots, sane PC, video RAM written
& $node web\test_embed.cjs              # iframe player, real URL disk boot/restart, fullscreen state, errors; SD power-on, ?brun=, Mount SD
& $node web\test_woz_validation.cjs     # native-parser bounds/CRC/formats, 8 MiB boundary, safe recovery
& $node web/test_render.cjs              # framebuffer has lit pixels
& $node web/test_keyboard.cjs            # monitor echoes typed commands
& $node web/test_virtual_keyboard.cjs    # touch layout covers symbols/modifiers/key codes
& $node web/test_screen_text.cjs         # decode the 40x24 text screen to ASCII
& $node web/test_emulation_clock.cjs     # 1x timing at 60/120/144 Hz displays
& $node web/test_sound_default.cjs       # default-on UI + first-gesture activation
& $node web/test_audio_pacing.cjs        # real WASM PCM rate at 60/144 Hz displays
& $node web/test_audio_worklet.cjs       # prebuffer + bounded PCM queue
& $node web/test_mockingboard.cjs        # slot-4 mirrors, stereo PCM, 3RIC clock, VIA IRQ
& $node web/test_system_speaker.cjs     # $C030 read/write toggles + mixed speaker/AY PCM
& $node web/test_gamepad.cjs             # browser mapping, VIA serial pads, ROM tables
& $node codegen\tools\groovebox.test.mjs  # sequencer, real AY audio, gamepad editing, timing
& $node codegen\tools\spacewar.test.mjs   # STAR DUEL gravity, wrap, shots, collisions, pads
& $node codegen\tools\sunsling.test.mjs   # SUNSLING duel, dual input, timing, monitor exit, WOZ boot
& $node codegen\tools\pulsar.test.mjs    # PULSAR DUEL orbits, curved torpedoes, XOR draw/erase, pads
& $node web/test_debugger.cjs            # breakpoints, stepping, source map, ROM debug lookup
& $node web/test_sd.cjs                  # shipped SD card: mount at reset, DIR, BSAVE/BLOAD/DEL, BRUN Dirt Bike to its title
& $node codegen/tools/make-sd-card.test.mjs # the card = Dirt Bike release + converter patches + committed glue (DIRTBIKE_DSK = byte-for-byte rebuild)
& $node web/test_disk.cjs                # real browser cold boot -> MON -> C600G, with/without SD
& $node web/test_woz_download.cjs        # Disk II boots, overlap-safe images through 34,560 bytes, size guards
& $node codegen\tools\port-ultima5.test.mjs # Ultima V shim, pads and music (set U5_DISKS to also boot the real disks)
& $node codegen\tools\port-ultima3.test.mjs # Ultima III RWTS shim on ROM DOS (set U3_DISKS to also play the real disks)

pwsh codegen\tools\port-ultima5.native.ps1  # Ultima V resident: real PS/2 frames with language-card RAM mapped (MSVC)
& $node codegen\tools\port-sevencities.test.mjs # Seven Cities SD port on ROM DOS/SD (SEVENCITIES_DISKS boots the real disks)
& $node codegen\tools\port-ultima1.test.mjs # Ultima I ProDOS stand-in + SNES pads on ROM DOS (set U1_DISK to also play the real disk)
pwsh codegen\tools\port-ultima1.native.ps1  # Ultima I pad glue: real PS/2 frames while the pads are scanned (MSVC)
& $node codegen\tools\port-ultima2.test.mjs # Ultima II DOS 3.3 translator on ROM DOS (set U2_DISKS to also play the real disks)
& $node codegen\tools\port-wizardry1.test.mjs # Wizardry I block driver on ROM DOS + SD, 3 cluster layouts (WIZ1_DISKS = real disks)
pwsh codegen\tools\port-wizardry1.native.ps1  # Wizardry I resident through the native PS/2 harness (MSVC)
& $node codegen\tools\port-dirtbike.test.mjs  # Dirt Bike SD files, pads, Apple II speed on ROM DOS (DIRTBIKE_DSK = real disk)
```

C++ CPU unit tests (`emulator/Badger6502VMTest`, MSTest): **Test → Run All Tests** in
Visual Studio. Expected: a booted ROM sits at the monitor `*` prompt; the smoke tests all
print `PASS` / exit 0.

For the focused native WOZ regressions, use a Visual Studio Developer PowerShell
(restore the project's existing NuGet packages first if CppWinRT is missing):

```powershell
msbuild emulator\Badger6502VM.sln /t:Badger6502VMTest /p:Configuration=Debug /p:Platform=x64 /m
& "$env:VSINSTALLDIR\Common7\IDE\Extensions\TestPlatform\vstest.console.exe" emulator\x64\Debug\Badger6502VMTest.dll /TestCaseFilter:FullyQualifiedName~WozFileTests
```

## Credentials & secrets

**None.** 3ric is a 100% client-side static site — no database, no API server, no runtime
secrets. Nothing to configure and nothing to commit. (The only "secret" is the standard
`GITHUB_TOKEN` the Pages workflow uses, provided automatically by Actions.)

## Key scripts

| Script | Purpose |
|--------|---------|
| `scripts/dev/install-hooks.sh` | Activate the git `pre-push` guards (run once per clone). |
| `scripts/dev/check-learnings-budget.sh` | Enforce the `docs/LEARNINGS.md` token cap. |
| `scripts/dev/pre-push-tests.sh` | Project test gate — runs the 65C02 assembler tests (+ boot smoke test if a WASM build is present). |
| `web/build.ps1` | Compile the VM core + WozLib + MockMicroSD + bridge to WASM; stage data. |
| `web/serve.ps1` | Local static server for the browser build (port 8011). |
| `codegen/tools/run6502.mjs` | Assemble → run → check a 6502 program; emit a card-ready `.PRG`. |
| `codegen/tools/gen_platform_ref.mjs` | Regenerate `codegen/platform/platform-ref.*` from `vm.h` + `badger6502.dbg`. |

## Current state / known gaps

- **Model challenges:** `challenges.html` introduces the series; `challenges/tts/` and
  `challenges/tts/v1/` publish the complete original-TTS brief, baseline SHA and PR
  submission guide. No engines, speech-quality results, hardware tests or ballot exist
  in the initial publication. Entries live under `codegen/challenges/tts/v1/submissions/`.
  `node codegen/tools/check-tts.mjs --all` validates and captures emulator PCM; it does
  not certify intelligibility, interactive UI correctness or physical loading.
  PR checks upload reports/recordings without deploying; owner merge gates Pages.
- **SUNSLING:** a separate original `$0800` two-player gravity duel at
  `codegen/programs/sunsling.s`, available in the gallery and Hi-res sample picker.
  Ships and torpedoes bend around the sun; first to five wins, with simultaneous
  final kills producing a draw. Both SNES pads work, or use P1 A/D, W/S, F, E and
  P2 J/L, I/K, U, O (turn, burn/coast, burst, hyperspace). Keyboard burn stays on
  until Coast. Enter/Start launches, P/Start pauses, M mutes, Q/Esc restores the
  monitor. Its native-1x clock accounts for the ROM's SNES scan reloading both
  onboard timers. The existing PRG and bootable-WOZ exports need no special loader.
  STAR DUEL is unchanged; no physical-board playtest is claimed.
- **STAR DUEL:** two-player mixed-hi-res gravity war at `$0800` (`emulator/AICodeGen/spacewar/`).
  SNES pads or a split keyboard steer two ships around a central sun; first to 5 kills
  wins. `codegen/tools/spacewar.test.mjs` covers gravity, wrap, shots, collisions, and
  dual-pad input.
- **PULSAR DUEL:** a second, independently written two-player orbital duel at `$0800`
  (`emulator/AICodeGen/pulsar/`). Both pilots start *in orbit* around a central pulsar, so
  thrust reshapes an orbit instead of steering a ship, and torpedoes fall into the well
  too and have to be banked around it. 256×160 logical field wrapping on both axes,
  octagonal-norm inverse-square gravity via an `r^-3` force table, 8.8 semi-implicit Euler,
  XOR vector ships over a persistent starfield. Two SNES pads or a split keyboard; first to 5
  wins. A live frame measures ~8,600 cycles against the 26,224-cycle budget.
  `codegen/tools/pulsar.test.mjs` runs 66 checks, including 240 frames of orbit stability
  and an exact draw/erase round-trip of the playfield.
- **Bouncing Ball:** scottybe's community demo still computes the same checkerboard
  sphere, room, and bounces on the 65C02, now averaging 419,704 rather than 4,814,984
  cycles per frame (11.47x faster; 14% faster than the first optimized version). The
  gallery source is `web/programs/bouncing-ball.s`;
  its raw `.PRG` loads at `$0800` (`BRUN BOUNCE.PRG 0800`), and the ordinary `.woz`
  export boots via `$C600`. Both hi-res pages and a `$7000-$8FFF` room cache fit below
  BASIC ROM. The Pages build guards the original pixels/motion and the cycle budget.
  Any key retains the original `BRK` exit. Timing is emulator-measured, not a
  physical-board benchmark.
- **Built from Bits:** `hackaday.html` introduces a one-minute, four-scene 65C02 showcase:
  hi-res starfield, 16-color plasma, rotating wireframe, and original six-channel stereo
  music. The landing page launches the editable `programs/hackaday.s` through the existing
  assembler. Use 1x and click the emulator for sound; 1-4 selects scenes, Space pauses,
  M mutes, and Q/Esc exits. The `.PRG` and bootable `.woz` target 3RIC's VIA/sound hardware,
  not an unmodified Apple II; no physical-board test is claimed.
  Q/Esc preserves the ROM text window and returns to a usable visible monitor.
  Source/export links ending in `#ide` focus and reveal the editor after loading,
  including on phones; ordinary Run links retain emulator focus.
- **Emulator:** boots the unmodified 512 KB ROM to the DOS shell (`MON` reaches the
  monitor); text/lo-res/hi-res color
  video; keyboard; two serial SNES pads; ACIA serial; Disk II WOZ boot; micro-SD FAT32 DOS
  shell (the page powers on with the card; each page power-on also resets the card's SPI
  interface, so a restart mid-load still mounts it); `$C030` system speaker centered into the slot-4 dual-AY Mockingboard stereo stream
  at the hardware's 1.5734375 MHz clock; adjustable CPU clock. The browser maps standard
  USB/Bluetooth controllers through the SNES/VIA path. Shared VM core runs identically on
  Windows and in the browser. VIA timers count after reset release without being programmed;
  warm reset retains timer storage but disarms timeout interrupts and PB7 events.
- **Embedded player:** `index.html?embed=1&woz=<encoded-disk-url>` fills an iframe
  with a 4:3 display and compact restart/sound/fullscreen/touch-keyboard controls.
  WOZ URLs auto-boot using the real Disk II path, including `MON` before `C600G`
  because the current ROM starts in DOS. Disk bytes are retained for **Restart**.
  Cross-origin images require CORS and HTTPS pages require HTTPS disk URLs.
  Single-sided 5.25-inch WOZ2 bitstreams only; WOZ1, 3.5-inch, flux, malformed,
  or over-8-MiB images are rejected safely by the shared native/WASM parser.
  Data/program/source fetches time out after 30 seconds, including stalled bodies;
  controls recover, and an embedded **Restart** retries a failed disk URL.
  Fullscreen and sound still need a visitor gesture; the iframe must delegate
  fullscreen/autoplay/gamepad permissions. Copyable embed/full-viewport examples
  are in `web/README.md`. Without `embed=1`, the normal workbench remains available.
  `?brun=FOLDER/FILE.PRG` (workbench or embed) runs a program from the SD card through
  the ROM DOS (`CD`, then `BRUN`); an embedded **Restart** runs it again.
- **In-browser assembler:** assembles 65C02 source client-side with the project's own
  `asm6502.mjs` and runs it like `BRUN`; ships ~11 sample programs; deep-linkable via `?src=`.
  Exports the assembled program as a raw **.PRG** or a bootable **.woz** disk image
  (`wozgen.mjs`, a JS port of `dsk2woz2` with a multi-track boot loader) that boots via `C600G`.
  WOZ staging uses one extra page, supporting up to 34,560 bytes at `$0800`, including
  the 32,256-byte Astra: Copper Voice image. If reset shows DOS `>`, enter `MON` before
  `C600G`. This is emulator boot coverage, not speech-quality or physical-board approval.
- **Browser debugger:** bank-qualified, source-correlated instruction breakpoints and
  highlighting for assembled programs, pause/continue, bank-aware step into/over, live
  registers, raw-memory inspection, unconditional arbitrary-PC breakpoints, and lazy ROM
  symbol/source-file:line correlation from `badger6502.dbg`.
- **3RIC Groovebox:** the Gallery and Music sample group launch a six-voice, 16-step
  Mockingboard sequencer with gamepad/keyboard editing, 60-180 BPM, and three envelope
  presets. The 65C02 drives both AY chips through their real VIAs. Use native 1x and
  click/press a key once for browser audio; edits are RAM-only until encoded in source.
- **Disk gap:** DOS 3.3 / Quick-DOS and games that chain through an Applesoft auto-run
  greeting don't run — this clone's `$E000` BASIC is generic Microsoft BASIC, not Applesoft.
  Self-booting machine-code disks work; a title-specific patch can bypass a BASIC
  greeting when the game itself is machine code. Disk II writes are not implemented,
  so an in-game save message does not imply persistence.
- **Castle Wolfenstein keyboard/SNES candidate:** `codegen\tools\patch-castle-wolfenstein.mjs`
  accepts the exact owner-supplied English 13-sector `.woz` or French `.do` image
  and creates a separate bootable WOZ. English editing preserves the original
  bitstream layout, metadata and mixed-format bootstrap.
  It changes DOS startup to `BRUN @INIT` and returns BASIC-dependent exits to the
  monitor, without changing the ROM or VM. A disk-loaded resident adds pad-1
  D-pad movement, X/A/B/Y aim up/right/down/left, L fire and R search/open. Start
  advances the title/options and continues after capture; release it between screens.
  Tap Select for inventory, Select+L for grenade, Select+R for use/equip and
  Start+Select for quit. Keyboard controls remain available (Space searches,
  T throws a grenade, U uses/equips, Return inventories).
  The corrected resident lets physical action keys interrupt a held D-pad;
  release the D-pad before moving again so timed U actions can finish.
  The `castle-wolfenstein-3ric-english-ps2.woz` candidate also installs a
  read-only RAM copy of the monitor with a fast PS/2 NMI front end; no ROM reburn
  is needed. It fixes a reproduced late-DATA sampling failure that corrupted
  Return/Caps Lock at faster valid keyboard clocks. Title/gameplay LED exchanges
  and mixed SNES traffic pass native checks, but the owner still reports
  intermittent physical Return/Caps Lock failures; that diagnosis remains open.
  Exit restores the original ROM and its original keyboard timing.
  Boot with `C600G` from `*` (`MON` first from `>`). The web Insert action may leave
  `EH?` at `>`; enter `MON`, then `C600G` manually in that case.
  Both profiles pass native PS/2/SNES and WASM gameplay/restart/exit checks,
  including U collecting plans or equipping a uniform from open-chest fixtures.
  The `castle-wolfenstein-3ric-english-fastload.woz` trial changed one additional
  DOS byte to skip mechanical spin-up waiting on 3RIC's solid-state disk interface.
  At unchanged 1x speed, cold title loading measures 85.44 -> 15.49 seconds and
  options-to-game loading 305.86 -> 59.40 seconds. Readiness polling, checksums,
  retries, game data and the introduction remain intact; not for mechanical drives.
  The `castle-wolfenstein-3ric-english-packetfix.woz` trial retained that speedup
  and fixes a separately reproduced packet-boundary fault: the next PS/2 byte
  could start before receive state was reset, or overwrite a byte still being
  decoded. The handler now resets/acknowledges early and uses a private shift
  byte; initialization clears stale phase/prefix state. Native tests send
  consecutive make/break/extended bytes and verify raw and ASCII codes plus
  LED exchanges. A matching packet diagnostic is available locally. The earlier
  board report was Return `KEY=C7`, `BYTE=80`; the new candidate is not yet
  fully board-confirmed. The owner subsequently confirmed improved input but
  reported U/LED failure despite Select+R working.
  The latest `castle-wolfenstein-3ric-english-controls.woz` makes gameplay Start
  lower the gun; release held face buttons before aiming again. It also replaces
  the game's keyboard-strobe IRQ requests with direct latch clearing, masks only
  CB1 while the game runs (including across LED setup), and restores it on exit.
  This removes a reproduced overlapping-strobe/PS2 receive failure; native U,
  LED and holster checks pass, but the new physical U/LED result remains open.
  Saves and new castles do not persist in the emulator; no
  full-playthrough or physical-board approval is claimed. See the
  [porting log](../docs/porting-logs/castle-wolfenstein.md).
- **The Halley Project:** the conversion-only image is superseded after an owner
  report of white horizontal bands and a hyperspace lockup on physical 3RIC.
  `codegen\tools\patch-halley.mjs` makes five guarded disk-side edits: remove
  unsupported Apple IIe `$C019` waits and refresh SNES input during hyperspace.
  The ROM and VM are unchanged. Native/WASM hyperspace and controller exit work
  with `$C019` forced high; the reported white bands remain unresolved.
  Browser **Boot Disk** / **Insert .woz** suspend debugger breakpoints during
  ROM initialization before queuing `MON` and `C600G`, avoiding a discarded
  first key or a DOS `EH?` response. The game stays local; this candidate needs
  physical-board confirmation and is not a full-playthrough result. See
  [`docs/porting-logs/halley-project.md`](../docs/porting-logs/halley-project.md).
- **Archon compatibility candidate:** the owner-supplied disk needs a game-specific
  bank-safe input adapter; its menu/board otherwise hide the ROM NMI handler.
  `codegen\tools\patch-archon.mjs` creates a separate local WOZ without changing the
  ROM or VM. Native PS/2/LED and WASM board/combat checks pass; hardware confirmation
  remains open. See [`docs/porting-logs/archon.md`](../docs/porting-logs/archon.md).
- **Ultima V (SD-card port, experimental):** `node codegen\tools\port-ultima5.mjs <disks> <out>`
  converts the owner's eight ProDOS disk sides into a `U5\` folder; copy it to the
  card, then `CD U5` and `BRUN U5.PRG 0800`. Game data stays local. A shim replaces
  Origin's DINKEYDOS loader with direct calls to the ROM's FAT32 routines, and a
  `$CF00` resident decodes PS/2 bits itself while language-card RAM is mapped.
  Running on the board (owner, 2026-10-17). Both SNES pads play the game (D-pad
  moves, A Return, B pass, X talk, Y attack, L Esc, R enter, Start Ztats, Select
  save; emulator-tested, board trial pending). Mockingboard music: a compact 64 KB
  player plays all 15 songs (losslessly compressed by the tool; the title theme
  borrows the block buffer), bit-exact per tick against the reverse-engineered
  driver after clock scaling; emulator-tested, board trial pending. WASM play
  reached character creation, save, the overworld, combat and a towne; dialogue and
  dungeons are unverified. Missing files are detected. To update a card, delete the
  old `U5` folder first (the loader reports leftovers). New overworld blocks cost
  ~1.1 s each.


  See [`docs/porting-logs/ultima-v.md`](../docs/porting-logs/ultima-v.md).
- **Seven Cities of Gold (SD-card port, experimental):**
  `node codegen\tools\port-sevencities.mjs <program.dsk> <map.dsk> <out>` builds a
  `7CITIES\` folder; copy it to the card, then `CD 7CITIES` and
  `BRUN 7CITIES.PRG 0800`. The game reads and writes the original 140 KB disk images
  in place through the ROM's SD sector routines (~0.1 s per sector, like the floppy),
  so the files must be contiguous (the loader checks) and the ROM's SD routines
  unchanged. Play with an SNES pad (the game's joystick). WASM play covered menus,
  sailing, landing and natives; the World Maker built a new world that then played
  (it overwrites `MAP.DSK`: keep a copy). Saving at the Pub and the board are untried.
  See [`docs/porting-logs/seven-cities-of-gold.md`](../docs/porting-logs/seven-cities-of-gold.md).
- **Ultima I (SD-card port, experimental):** `node codegen\tools\port-ultima1.mjs <u1.dsk> <out>`
  converts the owner's ProDOS disk (`/U1`) into a `U1\` folder; copy it to the card,
  then `CD U1` and `BRUN U1.PRG 0800`. Game data stays local. Only ProDOS is replaced:
  a stand-in global page and MLI at `$BB00-$BFFF` turn file reads/writes into
  `FLOAD`/`OWRITE`; `U1.SYSTEM`, Origin's file layer and the game run unmodified apart
  from two STUPH patches: one skips the mouse-card probe, one routes the game's
  input-wait keyboard read through `$0300` glue that also reads the **SNES
  controllers** (D-pad moves, A Attack, B Enter, X eXit, Y Transact, L Klimb, R Fire,
  Select Ztats, Start pass; either port). The glue clocks the pads itself on VIA1
  port B - not through `PTRIG`, whose NMI-time scan corrupts PS/2 keyboard frames
  (native PS/2 harness). The language card is never mapped, so the ROM's
  own keyboard NMI path serves the game. WASM play covered the intro, character
  creation and save, continue, quick-save, a town, a castle, overworld combat and a
  dungeon (also with the pad only); space, the time machine and the endgame are
  unverified. The owner's first SD-card run loaded the game and went through character
  creation; saving, play and the pads are not yet confirmed outside the emulator.
  Loads cost ~0.45 s/KB (startup ~22 s, a town ~8 s). The save is
  `U1\U1VARS` (the converter keeps an existing one). Card contents are trusted.
  See [`docs/porting-logs/ultima-i.md`](../docs/porting-logs/ultima-i.md).
- **Ultima II (SD-card port, experimental):** `node codegen\tools\port-ultima2.mjs <disks> <out>`
  converts the owner's three DOS 3.3 disks (program, player master, galactic) into a
  `U2\` folder; copy it to the card, then `CD U2` and `BRUN U2.PRG 0800`. Game data stays
  local. The game only spoke to DOS 3.3 through Ctrl-D text commands, so a resident at
  `$9600` translates them to ROM DOS `FLOAD`/`OWRITE`/`CD`; seven "insert disk" prompts
  became folder switches. Both SNES pads type keys through a ~30 Hz slot-4 Mockingboard
  timer IRQ that clocks the pads directly (no `$C070` paddle-timer NMIs) (D-pad = move, A Attack, B Enter, X Transact, Y Get, L Ztats, R Ignite,
  Select ESC, Start Space; 2.1% CPU); the keyboard still works. WASM play reached the title, demo, character creation and
  save, the overworld, a dungeon and a saved-game reload; the space disk swaps were run
  in place. No board trial yet; towns, space flight and the endgame are unplayed, and
  the game runs ~1.54x faster than an Apple II. Card contents are trusted. Known issue
  (owner decision): each 4 KB map save writes one extra SD sector past the file, and
  saves need a 512-byte-cluster card.
  See [`docs/porting-logs/ultima-ii.md`](../docs/porting-logs/ultima-ii.md).
- **Ultima III (SD-card port, experimental):** `node codegen\tools\port-ultima3.mjs <disks> <out>`
  converts the owner's two DOS-order images into a `U3\` folder; copy it to the card,
  then `CD U3` and `BRUN U3.PRG 0800`, answer the Mockingboard prompt with type `2`,
  slot `4`, and the disk prompt with `1`. Game data stays local. The game's own DOS
  runs unchanged; only its RWTS is replaced by whole-file ROM DOS commands. WASM play
  reached creation, the world, a castle, combat, a dungeon and save/resume, with music
  retimed for the 3RIC clock. Either SNES pad plays too (D-pad moves; B Space, A Attack,
  X Enter, Y Transact, L Klimb, R Descend, Select Ignite, Start Get); talking, shops and
  the board are unverified. Loads run
  ~2 KB/s in the emulator. Card contents are trusted: copy the whole folder.
  See [`docs/porting-logs/ultima-iii.md`](../docs/porting-logs/ultima-iii.md).
- **Adventure compatibility candidate:** the owner-supplied 1980 A Bit Better Associates
  *Adventure* DOS 3.3 disk (`adventure.dsk`) chains two Applesoft programs through machine-code
  `CHAIN` at `$0208`. `codegen\tools\patch-adventure.mjs` creates a bootable local WOZ2
  image by relocating 3ric's ROM MSBASIC to Language Card RAM (`$D000-$F0FF`), patching
  DOS 3.3 + `CHAIN` + Applesoft runtime hooks + the 1977 KIM-1 `FMULT` `ROR RESULT+2` bug,
  and retokenizing both BASIC programs without changing `badger6502.bin` or the VM. See
  [`docs/porting-logs/adventure.md`](../docs/porting-logs/adventure.md).
- **Wizardry I (SD-card port, experimental):** `node codegen\tools\port-wizardry1.mjs <disks> <out>`
  turns the owner's Apple Pascal boot + scenario disks into `WIZ1\` (`WIZ1.PRG` +
  `WIZ1.VOL`, one combined Pascal volume); copy it to the card, then `CD WIZ1` and
  `BRUN WIZ1.PRG 0800`, and press RETURN at both disk prompts. The loader replaces the
  Pascal boot blocks and hooks the runtime's BIOS disk entry; the shim reads and writes
  sectors directly with the ROM's `sd_readsector`/`sd_writesector` through a cluster
  table (fingerprinted ROM internals; any cluster size or fragmentation), ~150 K
  cycles per block. Four byte-verified p-code patches remove Sir-Tech's Disk II timing
  checks. WASM play reached the castle, a tavern roster write and the maze; no board
  trial yet. Game data stays local. See
  [`docs/porting-logs/wizardry-i.md`](../docs/porting-logs/wizardry-i.md).
- **Dirt Bike (SD-card port, experimental; on the web page):** play it at
  <https://ebadger.github.io/3ric/?brun=DIRTBIKE/DIRTBIKE.PRG>. Since 2026-10-22 the
  emulators' micro-SD card (`emulator/Data/sd.zip`, web `data/sd.v2.sparse`) holds only
  the `DIRTBIKE\` folder, built from the upstream release disk
  (`node codegen\tools\make-sd-card.mjs <DIRTBIKE.dsk>`); the ~100 game PRGs on the old
  card are gone (owner's decision). Dirt Bike is Arnaud Verhille's free software (GNU
  GPL v3); the card carries `README.TXT` and `LICENSE.TXT`, the page footer credits it,
  and `emulator/Data/sd-card/README.md` gives the licence, the modification notice and
  the corresponding source (upstream commit `8140d9ffca77` + this repo's converter). The
  workbench powers on with the card mounted, so `CD DIRTBIKE`, then
  `BRUN DIRTBIKE.PRG 0800` also works at the first `>` prompt; `?brun=` types exactly
  that. The WinUI host keeps its earlier copy of `sd.001` in its local data folder until
  that copy is deleted.
  `node codegen\tools\port-dirtbike.mjs <DIRTBIKE.dsk> <out>` still writes the folder for
  a physical card: copy it to the card, then `CD DIRTBIKE` and
  `BRUN DIRTBIKE.PRG 0800`. The game read its own raw sectors
  through RWTS; each card file holds those sectors, and the resident turns its loads and
  hall-of-fame saves into `FLOAD`/`OWRITE` (records and the input setting persist in
  `DIRTHOF`; the converter keeps an existing one). It runs at Apple II speed: race frames
  are paced on the slot-4 Mockingboard's Timer 1, and sound effects, music and pauses
  are retimed (300 emulated frames within 0.5% of an Apple II). Without a Mockingboard,
  frames run 1.54x fast. Either SNES pad plays (D-pad lean/menus, B/X gas, A/Y brake,
  Start Esc, Select restart); the keyboard keeps its own keys. The menu's quit
  returns to the DOS. WASM play covered the title, the menu, a race, the saved setting
  and a staged record; no board trial yet. See
  [`docs/porting-logs/dirt-bike.md`](../docs/porting-logs/dirt-bike.md).
- **Disk II spin-up gap:** after the motor stops, the emulated drive gives no data for
  one second after motor-on, so Apple Pascal disks report error 9 between slow
  accesses (recorded in `EMULATOR.md`; not changed).
- **Branch timing gap:** the emulated 65C02 counts a branch not taken as 3 cycles and
  most taken backward branches as 4 (the chip: 2 and 3). Delay loops therefore run ~20%
  long in the emulator, and emulator-measured cycle budgets include this (recorded in
  `EMULATOR.md`; found while porting Dirt Bike; not changed).
- **SD warm-reset gap:** the emulated SD card does not resynchronize on chip select, so a
  CPU-only reset during a sector transfer leaves the ROM unable to mount it. The web page
  resets the card's interface at every power-on; the native hosts' Reset does not
  (recorded in `EMULATOR.md`; not changed for warm resets).
- **CI:** `deploy-pages.yml` rebuilds and publishes to GitHub Pages on every push to `main`
  that touches the emulator/web/codegen sources it lists.
- **Usage analytics:** every staged page loads a privacy-first, cookieless **GoatCounter**
  counter (`//gc.zgo.at/count.js` → `https://3ric.goatcounter.com/count`); no cookies, no PII,
  no server, and the site is unaffected if it is blocked. Totals live on the owner dashboard at
  <https://3ric.goatcounter.com> — **register the `3ric` code there once to claim the stats.**
- **Hardware:** the final build uses 74-series logic chips for address decoding.
  `22v10/` contains intermediate GAL experiments retained as history, not final-build
  components. The physical build is documented in the YouTube series; the emulator
  models the same machine.
