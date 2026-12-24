# 3ric — Codegen Tooling Spec (CODEGEN.md)

> The Node.js toolchain that assembles 65C02 programs for 3ric, validates them headlessly on
> the WASM emulator, and emits a card-ready `.PRG`. The design of record lives in
> [`codegen/SPEC.md`](../codegen/SPEC.md); this sub-spec is the layer summary + its
> cross-layer contracts. Read `codegen/SPEC.md` before changing the toolchain.

---

## Purpose

Give a program author (human or AI) a fast, deterministic loop: write 65C02 source →
assemble → run on the same emulator the browser uses → assert on serial / text screen /
graphics / registers → produce a `.PRG` that also `BRUN`s on real hardware.

## Contracts / Interfaces

**Tools (`codegen/tools/`):**

| Tool | Role |
|------|------|
| `asm6502.mjs` | Dependency-free two-pass 65C02 assembler (`assemble()` + CLI). **Dual-use:** the exact same file is a Node CLI *and* a browser ES module (the web assembler imports it) — the CLI tail is guarded by a `process`/node check and its `node:url` import is dynamic. |
| `asm6502.test.mjs` | Assembler encoding tests (`node asm6502.test.mjs`) — the fast, no-build gate wired into `pre-push`. |
| `harness.cjs` | Boots the WASM emulator, loads a program, runs it, captures serial/text/registers, detects halt. |
| `run6502.mjs` | CLI: assemble/load → run → apply checks → emit `.PRG` + verdict (exit 0 only if it halted cleanly and every check passed). |
| `gen_platform_ref.mjs` | Regenerates `platform/platform-ref.{md,json}` from `vm.h` + `badger6502.dbg`. |
| `port-quarx.mjs` | Fingerprint-checked local Quarx shareware port: ProDOS file extraction, LZSA2 asset conversion, guest-code relocation, packed `$0800` PRG, ordinary bootable WOZ, and JSON hashes. |
| `port-quarx.test.mjs` / `.test.ps1` | Asset-free format tests; optional supplied-disk WASM integration and native physical-PS/2/Mockingboard checks. |
| `port-quarx-apple2.mjs` | Separate NMOS-6502 / 64 KiB Apple II companion WOZ from the same pinned shareware input and unchanged 3RIC base. |
| `port-quarx-apple2.test.mjs` / `.browser.cjs` | Lowering/ABI/CLI regression checks plus optional real Apple2TS browser acceptance. The browser check uses externally installed Playwright; conversion remains dependency-free. |
| `patch-archon.mjs` | Exact-image local WOZ compatibility patcher; see `ROM-SOFTWARE.md`. Contains only adapter code and guarded replacements, never downloads game assets, and refuses input overwrite or fingerprint/sector validation failure. |
| `patch-halley.mjs` | Exact-image local DSK-to-WOZ compatibility patcher; see `ROM-SOFTWARE.md`. Removes unsupported vertical-blank polling and restores full input sampling in hyperspace, with fingerprint/preimage guards and exclusive output creation. |
| `port-ultima5.mjs` | Converts the eight Ultima V ProDOS disk sides into a micro-SD `U5/` folder (`U5.PRG` + one folder per disk, with repacked `SONGnn` music files); see `ROM-SOFTWARE.md`. Uses `ultima5/prodos.mjs` (read-only ProDOS reader), `ultima5/music.mjs` (repacks and losslessly compresses the 128K edition's songs - duration re-encoding, phrase subroutines, a replay check against the original - and derives the player's tables from the user's `MUDR`) and, for tests, `ultima5/fat32.mjs` (builds a sparse FAT32 card for the WASM SD mock; options for larger clusters, fragmented files and FAT entries with the reserved bits set). Game data never enters the repository. |
| `port-sevencities.mjs` | Converts the Seven Cities of Gold program and map disk images into a micro-SD `7CITIES/` folder (`7CITIES.PRG`, `GAME.BIN`, `PROGRAM.DSK`, `MAP.DSK`); see `ROM-SOFTWARE.md`. Reproduces the boot loader's decryption and the game's relocation, applies byte-guarded patches, and refuses an existing output folder. Game data never enters the repository. |
| `port-ultima1.mjs` | Converts the Ultima I ProDOS disk (`/U1`) into a micro-SD `U1/` folder: `U1.PRG` (loader + ProDOS stand-in + SNES pad glue from `codegen/patches/ultima1/`) and every game file under an 8-character key, plus a zero-filled `U1VARS` save (kept if one already exists); see `ROM-SOFTWARE.md`. Reuses `ultima5/prodos.mjs` and, for tests, `ultima5/fat32.mjs`. Game data never enters the repository. |
| `port-ultima2.mjs` | Converts the three Ultima II DOS 3.3 disks (program, player master, galactic) into a micro-SD `U2/` folder (`U2.PRG` + `PROGRAM`/`PLAYER`/`GALACTIC`); see `ROM-SOFTWARE.md`. Uses `ultima2/dos33.mjs` (read-only DOS 3.3 reader) and, for tests, `ultima5/fat32.mjs`. Game data never enters the repository. |
| `port-ultima3.mjs` | Converts the two Ultima III DOS-order disk images into a micro-SD `U3/` folder (`U3.PRG` + the 96 game files); rebuilds side 1's boot memory image, checks the game DOS's SHA-256, reads files top-down from its track/sector table rescales the Mockingboard score's timer and note periods and chains its IRQ behind the SNES gamepad tick; see `ROM-SOFTWARE.md`. Game data never enters the repository. |
| `port-dirtbike.mjs` | Converts Dirt Bike's DOS 3.3 disk (GNU GPL v3) into a micro-SD `DIRTBIKE/` folder: `DIRTBIKE.PRG` (loader + resident from `codegen/patches/dirtbike/` + the SHA-256-checked game with byte-guarded patches) and the raw-sector files `TITLE`, `T01`-`T30` and `DIRTHOF`; see `ROM-SOFTWARE.md`. Its output is the emulators' micro-SD card (`make-sd-card.mjs`). |
| `make-sd-card.mjs` | Builds the emulators' micro-SD card, `emulator/Data/sd.zip` (one entry, `sd.001`: a 64 MB FAT32 image), from the upstream `DIRTBIKE.dsk` (SHA-256-checked): `port-dirtbike.mjs`'s folder plus the notices in `emulator/Data/sd-card/DIRTBIKE/`, laid out by `ultima5/fat32.mjs` (`buildFat32Image`; `readFat32` reads a card back) and zipped deterministically. `make-sd-card.test.mjs` checks the committed card against these sources without the disk and, with `DIRTBIKE_DSK`, rebuilds it byte for byte. |
| `patch-adventure.mjs` | Exact-image local `.dsk` / `.woz` compatibility patcher for the 1980 A Bit Better Associates *Adventure* disk; see `ROM-SOFTWARE.md`. Relocates 3ric's ROM MSBASIC to Language Card RAM (`$D000-$F0FF`), patches DOS 3.3 + `CHAIN` (`$0208`) + Applesoft hooks, retokenizes both BASIC programs (`ADVENTURE` and `ADVENTURE^Q PART TWO`), and emits a bootable WOZ2 image without bundling copyrighted game assets. |
| `port-svs2.mjs` | Converts the cracked Spy vs Spy 1 & 2 DOS-order disk into a micro-SD `SVS2/` folder (`SVS2.PRG` + `SVS2.DSK`); see `ROM-SOFTWARE.md`. Replays the Island Caper sector runs and replaces the second nibble loader with direct SD reads. Game data never enters the repository. |
| `port-jungle.mjs` | Converts the cracked Atarisoft Jungle Hunt DOS 3.3 disk into a micro-SD `JUNGLE/` folder (`JUNGLE.PRG` + `JUNGLE.DSK`); see `ROM-SOFTWARE.md`. Replays the boot's three sector runs, replaces RWTS with direct SD reads, and refuses any other boot-image hash. Game data never enters the repository. |
| `port-pitstop.mjs` | Converts the file-based Pitstop II crack into a micro-SD `PITSTOP/` folder (`PITSTOP.PRG`, `PITMAIN`, `PIT1`); see `ROM-SOFTWARE.md`. Replaces the one Ctrl-D BLOAD with `FLOAD` and points the language-card vectors at a resident that acks VIA NMIs. Game data never enters the repository. |
| `port-sargon3.mjs` | Converts the Sargon III DOS 3.3 disk into a micro-SD `SARGON/` folder (`SARGON.PRG` + `SARGON.DSK`); see `ROM-SOFTWARE.md`. Replays the protected boot's track runs, replaces RWTS with direct SD reads, and refuses any other disk. Game data never enters the repository. |
| `port-cm2k.mjs` | Converts the Chessmaster 2000 program and games disks into a micro-SD `CM2K/` folder (`CM2K.PRG` plus the two disk images); see `ROM-SOFTWARE.md`. Replays the fast loader's three sector runs, replaces the relocated RWTS with direct SD reads, and switches images at the insert-disk prompt. Game data never enters the repository. |
| `port-conan.mjs` | Converts the Conan program and side disks into a micro-SD `CONAN/` folder (`CONAN.PRG` plus the two disk images); see `ROM-SOFTWARE.md`. Replaces the boot RWTS with direct SD reads and switches images at the picture prompt. Game data never enters the repository. |
| `port-clue.mjs` | Converts the Clue Master Detective front and back disks into a micro-SD `CLUE/` folder (`CLUE.PRG` plus the two disk images); see `ROM-SOFTWARE.md`. Keeps the crack loader and replaces ProDOS block I/O with direct SD reads. Game data never enters the repository. |
| `patch-apshai.mjs` | Exact-image local compatibility patcher for the Temple of Apshai DOS 3.3 disk; see `ROM-SOFTWARE.md`. Reuses Adventure's relocated MSBASIC and retokenizer, and calls the ROM hi-res routines from glue at `$F200`. Game data never enters the repository. |
| `port-lemonade.mjs` | Converts the Lemonade Stand DOS 3.3 disk into `LEMONADE.PRG` (`BRUN LEMONADE.PRG 0800`); see `ROM-SOFTWARE.md`. Retokenizes the Applesoft program for the ROM BASIC, rewrites lo-res and monitor calls, and refuses any other disk hash. Game data never enters the repository. |
| `port-defender.mjs` | Converts the Defender DOS 3.3 disk into `DEFENDER.PRG` (`BRUN DEFENDER.PRG 0800`); see `ROM-SOFTWARE.md`. Replaces the keyboard poll and the fire hook, and paces the attract loop and gameplay slices. Game data never enters the repository. |
| `port-shamus.mjs` | Converts the Shamus DOS 3.3 disk into a micro-SD `SHAMUS/` folder (`SHAM0800.PRG`, `SNAP.BIN`, `GAME.BIN`); see `ROM-SOFTWARE.md`. Loads the language-card snapshot and the game, and records the bank around the copy. Game data never enters the repository. |
| `wozedit.mjs` | Node-only checked WOZ2 sector reading/editing, reusing the dual-use `wozgen.mjs` CRC and 6-and-2 codec. Preserves non-edited bitstream and metadata bytes. |

**Quarx port builder:** transform the fingerprint-checked local
`a2quarx-sw.po` shareware disk into a physical-3RIC program, preserving the original
game logic and restrictions while adapting graphics and memory use as specified in
`ROM-SOFTWARE.md`. Generated game bytes stay outside Git. Conversion errors, unknown
inputs, memory overflow, and attempts to overwrite the source must be explicit errors.
Use the existing assembler and emulator for guest code and execution evidence rather
than introducing a different CPU or a browser-only implementation.
The builder also verifies the canonical system-ROM hash. The PRG's 65C02 loader
expands backward into `$0900-$BFFF`, explicitly checking that writes never overtake
unread packed bytes; `$0800-$08FF` is reconstructed separately. The existing WOZ
generator boots that same PRG without changes. Relocated guest code, source-derived
assets and the active tracker module fit below `$C000`, leaving ROM/NMI visible.
The original 6502 decompressor remains the runtime decoder; the Node LZSA2 encoder
is only a build-time asset tool. No commercial bytes or generated game media enter Git.
The test script clearly reports when supplied-disk integration was not run.

**Apple II+ companion builder:** consume the same pinned shareware
input and reuse the converted assets while generating a separate 64 KiB/NMOS-6502
WOZ. Preserve the 3RIC builder's exact outputs. Language-card expansion stubs must
preserve instruction semantics and avoid incoming branch/call targets and
self-modifying operands. The boot-time ROM shadow comes from the running machine,
not embedded Apple ROM data. Reject pool overflow and unknown executable opcodes;
an illegal-opcode trap on the actual Apple II emulator is part of acceptance.
The image pins the hardware-confirmed 3RIC base WOZ hash before adaptation.
Flag/register/stack-correct NMOS stubs replace 98 CMOS instruction sites/blocks
without moving the game's data or public entry points. The known self-modifying
font operands are explicitly relocated; unknown unsafe boundaries fail closed.
A 1,501-byte language-card payload includes the interrupt veneer. The loader
retains the machine's own monitor and saves its firmware vectors; software reset
silences the sound card, restores ROM and returns to a usable monitor.
The optional browser check uses a fresh profile, boots the actual generated WOZ,
and observes the existing worker API without changing the emulator. It verifies
both Apple II+ and enhanced-IIe configurations, actual image expansion, controls,
music register frames, game-over/restart, and normal-speed Reset. In II+ mode it
also demonstrates that the illegal-6502 breakpoint traps a separate `PHX` fixture.

**Platform reference (`codegen/platform/`)** — the generator's machine/human contract:
`prompt-system.md` (assembler dialect, entry/exit conventions), `platform-ref.md` +
`platform-ref.json` (memory map, including the `$C030` speaker toggle, soft switches, zero
page, ROM entry points). These are
**generated** from the VM — regenerate after any `vm.h` `MM_*` or ROM-symbol change.

**Assembler dialect:** `$hex` / `%bin` / decimal / char literals; labels; directives
`.org`/`*=`, `.byte`, `.word`, `.res`, `.asciiz`; full 65C02 ISA + addressing modes;
zero-page forcing; branch resolution. A source's own origin directive is authoritative.
`assemble()` returns `listing` records for every emitted source statement. Each record
contains its start PC, emitted bytes, one-based source line, and `instruction`/`data` kind;
the browser debugger uses only instruction records as source-breakpoint targets.

**Validation channels** (a program declares which it uses): serial (`drainOutput()`), text
screen (decode `$0400`, 40×24 interleaved), graphics (`renderFrame()` RGBA), CPU/memory
(final `regA/X/Y`, `status`, `peek`). Halt detection: BRK-to-monitor, WAI, idle loop, timeout.

## Behaviour / Rules

- **TTS v1 submissions:** canonical prompt and guide live in `codegen/challenges/tts/v1/`;
  an entrant owns only `submissions/<id>/` (`tts.s`, `entry.json`, `README.md` and optional
  tests/generators). IDs match `[a-z0-9]+(?:-[a-z0-9]+)*`, at most 60 characters. Metadata
  has schemaVersion 1, challenge `tts-v1`, id, title, author, model, agent, baseline (40-hex
  launch SHA), description, assistance, license, memory and limitations (nonempty strings).
  Metadata describes provenance, not independently verified badges.
  `tts-entry.mjs` validates regular files, metadata and assembly at `$0800`, with the raw
  image ending at or below `$C000`. Fixed callable symbols are `TTS_INIT`, `TTS_SPEAK` and
  `TTS_INPUT` (122 reserved bytes in always-mapped application RAM). Init must be callable
  after image load without entering the UI. Speech takes string pointer low byte A/high
  byte X, preserves the string, returns A=0 complete, A=1 cancelled or A=2 invalid input.
  Reserve `$0300-$031F` for the shared check's caller trampoline. Return with upper ROM
  visible. Banked workspace is allowed, but hardware loading must be documented.
- **TTS checks:** `check-tts.mjs --entry <id>` / `--all` validates and assembles, then
  calls guest routines in the unchanged WASM VM, with bounded emulated execution and
  regular PCM draining. Init/empty/invalid calls have a 2-second emulated deadline;
  speech has 90 seconds, cancellation must return within 1 second of Escape.
  Check repeated public sentences, unchanged strings, empty/space-only/overlength input,
  cancellation and post-call silence. Write raw PRG, PCM-derived WAVs and JSON reports
  under ignored `codegen/out/tts-v1/`, including source hash and Git revision.
  Zero entries is an explicit empty result, not a successful TTS implementation.
  Shared checks never execute entrant-supplied JavaScript. Interactive editing, ROM/SD
  loading, sound-source compliance, intelligibility and physical hardware still need
  separate review; reports must not imply those were automatically established.
  PR jobs have read-only permissions, no secrets/deployment credentials and timeouts.
- **Challenge publication:** `build-challenges.mjs` renders a restricted Markdown subset
  (headings, paragraphs, lists, fences, links, inline code/emphasis; raw HTML escaped).
  The launch revision comes from the first-add commit of the versioned prompt; active
  prompt/guide/metadata cannot silently differ from that commit. Before the initial
  commit only `--preview` permits unresolved-baseline generation. Build production from
  full Git history. Reference links use the resolved SHA, not moving `main`.
- **Card filenames.** A folder prepared for the machine uses FAT 8.3 names. The file
  the operator `BRUN`s ends with the four-digit load address, leading zeros included
  (`SHAM0800.PRG` at `$0800`). Other files in that folder do not carry an address.
  The contract is in `ROM-SOFTWARE.md`. Folders already listed here keep their shipped names.
- The harness runs the **same `badger6502.js/.wasm`** the browser uses — build it first
  (`pwsh web/build.ps1`). Keep the toolchain **dependency-free** (no npm packages).
- `asm6502.mjs` must stay browser-safe: no static `node:*` imports at module top level, no
  reliance on `process` outside the guarded CLI tail — breaking this breaks the in-browser
  assembler (`WEB-CLIENT.md`).
- `platform-ref.*` is generated, not hand-edited; edit `vm.h`/symbols then regenerate.
- Local WOZ editing must validate container bounds/CRC, address fields, 6-and-2
  checksums and exact preimages before changing data. Re-encode only changed sector
  data fields; do not rebuild a supplied disk into a different track layout. Synthetic
  fixtures must cover malformed input, round trips and unchanged surrounding bits.
- Halley Project patching starts from a checked DOS-order DSK, not an existing
  WOZ bitstream. Only the specified instruction bytes may change before
  `buildWozFromDsk` encodes it. Optional owner-image integration must verify all
  560 decoded sector payloads against those exact edits and exercise hyperspace;
  a title or ordinary-flight screenshot is not sufficient acceptance.
- **AI-contributor path.** The codegen guide is exposed for external AI tools: `web/llms.txt`
  (published at the site root, owned by `WEB-CLIENT.md`) is the machine-readable entry point
  that links `prompt-system.md` + `platform-ref.md`, and `prompt-system.md` closes the loop to
  the gallery (write → test → submit a `gallery.json` entry, per `CONTRIBUTING.md`). Keep
  `llms.txt`'s inline quickstart in sync with `prompt-system.md` when the dialect or entry/exit
  conventions change.

## Data flow

`.s source → asm6502.assemble() → bytes + symbols + source listing metadata → harness loads
into RAM at --org → run → capture serial/text/gfx/regs → checks PASS/FAIL → optional .PRG
(+ manifest)`. The browser additionally maps listing instruction PCs back to source rows for
breakpoints and current-PC highlighting.

## Dependencies

- **Upstream:** the WASM build (`WEB-CLIENT.md`) and the VM memory map/ROM symbols
  (`EMULATOR.md`, `ROM-SOFTWARE.md`).
- **Downstream:** the `.PRG` programs (`ROM-SOFTWARE.md`) and the browser assembler, which
  stages `asm6502.mjs` + sample `.s` sources.

## Implementation Status

| Item | Status | Notes |
|------|--------|-------|
| Versioned TTS brief, entry validation and PCM checks | Implemented | Bounded guest calls, PRG/WAV/reports and positive/negative tooling fixtures; human listening/hardware checks remain separate. |
| `asm6502` assembler + encoding tests | Shipped | dual-use; `asm6502.test.mjs`. |
| Source listing metadata | Shipped | Each emitted record reports PC, bytes, source line, and instruction/data kind for browser debugging; covered by `asm6502.test.mjs`. |
| `harness` + `run6502` validation loop | Shipped | serial/text/gfx/register checks + `.PRG`. |
| `gen_platform_ref` platform reference | Shipped | from `vm.h` + `badger6502.dbg`. |
| Archon local WOZ patching | Experimental / emulator-verified | `patch-archon.test.mjs` covers synthetic editor fixtures and optional owner-supplied-disk gameplay; `patch-archon.test.ps1` covers native PS/2 timing and LED commands. Both game images stay outside the repository. |
| Halley Project local DSK patching | Experimental / emulator-verified | `patch-halley.test.mjs --dsk <original.dsk>` checks all 560 sectors, exclusive output, original failure reproductions, unchanged ordinary-flight frames and repeated hyperspace/exit controls with high `$C019`. Without the private image, integration is explicitly skipped. No game assets or new emulator behavior. |
| Ultima V SD-card converter | Experimental / emulator-verified | `port-ultima5.test.mjs` covers the ProDOS reader, the guarded patches (keyboard and 46 music sites), the full shim on the ROM FAT32 routines with synthetic volumes, SNES pads, a synthetic two-region song played end to end, the song packer and the stale-folder check;
 `U5_DISKS` adds an original-disk title boot with the music timer running.
 `port-ultima5.native.ps1` builds the VM with MSVC and checks the resident's PS/2 fast path against real keyboard frames, Caps Lock LED exchanges and a stop-bit strobe collision. |
| Seven Cities of Gold SD-card converter | Experimental / emulator-verified | `port-sevencities.test.mjs` covers the decryption, relocation map and guarded patches, then the real loader/resident/shim copies on synthetic FAT32 cards (512-byte and 4 KB clusters) and the loader's refusals; `SEVENCITIES_DISKS` adds an original-disk title boot. The native PS/2 check runs via `port-ultima5.native.ps1 -Resident`. |
| Ultima I SD-card converter | Experimental / emulator-verified | `port-ultima1.test.mjs` covers the guarded STUPH patches, the generated tree, every ProDOS stand-in call on the ROM DOS with synthetic files and the SNES pad glue; `port-ultima1.native.ps1` (MSVC) clocks real PS/2 frames while the glue scans the pads; `U1_DISK` adds an original-disk play-through (creation, save, continue, quick-save, castle via the pad) with stand-in and pad-glue integrity checks. |
| Ultima II SD-card converter | Experimental / emulator-verified | `port-ultima2.test.mjs` covers the DOS 3.3 reader, the guarded prompt patches and the resident DOS 3.3 translator on the ROM DOS with synthetic disks, including fail-loud errors and the SNES-pad keystroke poller (direct VIA1 clocking, no `$C070` NMIs) against the emulated pads; `U2_DISKS` adds original-disk play through creation, save, overworld and both space disk swaps. |
| Ultima III SD-card converter | Experimental / emulator-verified | `port-ultima3.test.mjs` covers boot-image reconstruction, the file table, top-down reads, the guarded MBS patch, the RWTS shim on the ROM DOS with synthetic files and the SNES gamepad tick; `U3_DISKS` plays the original disks from set-up to a dungeon and an autosave resume. |
| Adventure local DSK/WOZ patching | Experimental / emulator-verified | `patch-adventure.test.mjs` covers synthetic relocation/retokenizer/float-bug fixtures and optional owner-supplied-disk boot, `CHAIN` into `ADVENTURE^Q PART TWO`, hi-res title, above-ground and underground gameplay, `POP`, and ROM ABI mismatch guard. Game images stay outside the repository. |
| Spy vs Spy II SD-card converter | Experimental / emulator-verified | `port-svs2.test.mjs` covers the loader and sector shim on synthetic FAT32 cards (512-byte and 4 KB clusters, both language-card banks, one odd sector, refusals); `SVS2_DSK` adds a WASM boot of the original disk into the hires Island Caper. Game images stay outside the repository. |
| Jungle Hunt SD-card converter | Experimental / emulator-verified | `port-jungle.test.mjs` covers the boot map and the loader/shim on synthetic FAT32 cards (512-byte and 4 KB clusters, one sector read, refusals); `JH_DSK` adds a WASM play of the original disk through the title, the options and a started game. Game images stay outside the repository. |
| Pitstop II SD-card converter | Experimental / emulator-verified | `port-pitstop.test.mjs` assembles the resident and checks the patch sites. With `PITSTOP_DSK`, the original disk boots to the title, then the players, skill and laps questions, and a pad read returns left, centre and right. Game images stay outside the repository. |
| Sargon III SD-card converter | Experimental / emulator-verified | `port-sargon3.test.mjs` covers the boot map and the loader/shim on synthetic FAT32 cards (512-byte and 4 KB clusters, a sector read, a read-modify-write, refusals); `SARGON_DSK` adds a WASM boot of the original disk to the title, then Ctrl-N asks `NEW GAME?`. Game images stay outside the repository. |
| Chessmaster 2000 SD-card converter | Experimental / emulator-verified | `port-cm2k.test.mjs` covers the loader and RWTS shim on synthetic FAT32 cards (a sector read, a read-modify-write, the disk swap, two cluster sizes, refusals); `CM2K_DISKS` adds a WASM play of the original disks through the menu and `E2-E4`. Game images stay outside the repository. |
| Conan SD-card converter | Experimental / emulator-verified | `port-conan.test.mjs` covers the loader and RWTS shim on synthetic FAT32 cards (both drives, a read-modify-write, two cluster sizes, refusals); `CONAN_DISKS` adds a WASM boot of the original disks through the title and into side 2. Game images stay outside the repository. |
| Clue SD-card converter | Experimental / emulator-verified | `port-clue.test.mjs` covers the loader and ProDOS block shim on synthetic FAT32 cards (a block read, a read-modify-write, both drives, two cluster sizes, refusals); `CLUE_DISKS` adds a WASM boot of the original disks through the hires intro and into the relocated main. Game images stay outside the repository. |
| Temple of Apshai disk adapter | Experimental / emulator-verified | `patch-apshai.test.mjs` boots the owner disk through the inn, a generated character and the level-1 hi-res dungeon. Game images stay outside the repository. |
| Lemonade Stand PRG converter | Experimental / emulator-verified | `port-lemonade.test.mjs` covers the retokenizer on synthetic lines and, with `LEMONADE_DSK`, a WASM play of the owner disk through the title and one day's sales. Game images stay outside the repository. |
| Defender PRG converter | Experimental / emulator-verified | `port-defender.test.mjs` assembles the loader and checks the patch sites. With `DEFENDER_DSK`, the original disk draws the hires title, starts a wave, climbs and fires from the pad. Game images stay outside the repository. |
| Shamus SD-card converter | Experimental / emulator-verified | `port-shamus.test.mjs` covers the loader on a synthetic card (snapshot, game, vectors, a wrong snapshot). With `SHAMUS_DISK`, the original disk reaches the difficulty menu and draws room 0. Game images stay outside the repository. |
| Shipped micro-SD card builder | Implemented | `make-sd-card.mjs` + `make-sd-card.test.mjs` (in the Pages build): the card is the upstream Dirt Bike release plus exactly `port-dirtbike.mjs`'s patches, built by the committed loader and resident, with the GPL v3 notices; `DIRTBIKE_DSK` adds a byte-for-byte rebuild. |
| Sample programs | Shipped | `codegen/programs/hello.s`; games under `emulator/AICodeGen/`. |
| Quarx physical-port builder | Implemented | Reproducible local PRG/WOZ/manifest; existing-file protection, RAM geometry and ROM/input guards, original tracker-loop comparisons, gameplay/score/restart, native PS/2, and real ROM SD loading. See `docs/runbooks/quarx-3ric.md`. |
| Quarx Apple II companion | Implemented | 16 conversion/semantic/CLI checks and live Apple2TS acceptance; original 3RIC output hash remains unchanged. No firmware or game media are committed. See `docs/runbooks/quarx-apple2.md`. |
| AI-contributor entry point | Shipped | `web/llms.txt` + `CONTRIBUTING.md`; `prompt-system.md` closes the loop to the gallery. |
