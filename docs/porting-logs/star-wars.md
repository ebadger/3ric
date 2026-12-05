# Star Wars: SD RWTS below the mission, SNES pads in language-card RAM

**2026-12-04. Emulator-verified through active hires gameplay; no board trial.**
The owner supplied `STARWARS.DSK` and asked for a 3RIC port. The 140 KB
DOS-order image is the Five Star crack of Star Wars. The disk and generated
folder contain the commercial game and stay local; this repository contains
only the converter, 6502 glue and tests.

## What the disk turned out to be

The image SHA-256 is:

```text
94936ed97a4f0667368b3adc4b926dcc082f8bb64c4cd1758dacd241b5a06de3
```

The DOS catalog is replaced with a Five Star banner. The real boot is a
self-loading track image:

- Track 0 sector 0 is the Disk II stage-one loader.
- Track 0 sectors 0-9 are left at `$B600-$BFFF` as the DOS/RWTS helper block.
- Track 0 sector 7 through track 3 sector 2 are copied to `$8A00-$B5FF`.
- `$B744` calls `SETKBD` and jumps to `$9C00`.

`$B7B5` is the normal DOS 3.3 wrapper: `PHP / SEI / JSR $BD00`, with the
usual carry return. Callers provide Y/A = the IOB pointer and this disk's IOB
is `$B7E8`: +4 track, +5 sector, +8/+9 buffer, +`$0C` command and +`$0D`
status. After the opening, the game relocates control/asset code through
tracks 18-31; the RWTS remains the only disk interface needed to reach the
welcome screen.

The welcome screen names the controls: paddle 0 turns left/right, paddle 1
moves up/down, button 0 fires, and button 1 starts. The active paddle calls
use `PREAD $FB1E`. On 3RIC, touching `$C070` raises the ROM gamepad NMI; the
game's relocated loader then resumes at a wrong PC and reaches BRK.

## The port

`node codegen/tools/port-starwars.mjs <STARWARS.DSK> <out-dir>` accepts only
that SHA-256 and writes:

- `STAR0800.PRG` at `$0800`
- `STARWARS.DSK`, the exact 140 KB image with byte-guarded 3RIC patches

Copy `<out-dir>\STARWARS` to the card. At the DOS prompt:

```text
CD STARWARS
BRUN STAR0800.PRG 0800
```

The loader fingerprints the ROM DOS/SD ABI, `FLOAD`s the first 256 bytes to
obtain the first cluster, verifies the first sector and walks the FAT chain.
Missing, fragmented and wrong-disk cases stop with a visible message. It
reconstructs the two boot runs above, copies the upper-ROM bank, then calls
`HOME`, `SETKBD`, `SETVID` and `INIT`. It installs the residents after `INIT`
so DOS initialization cannot erase them, then enters `$9C00`.

**RWTS.** `codegen/patches/starwars/shim.s` lives at `$CC40-$CD65`, outside
the SD routine's `$C800-$C9FF` sector buffer, `$CC00-$CC3B` FAT variables,
`$CAFE` and live DOS state beginning at `$CD6C`.
The DSK's `$B7B7` is changed from `JSR $BD00` to this entry. Each logical
256-byte DSK sector is one half of card sector `base + (T*16+S)/2`; read and
write use `sd_readsector` / `sd_writesector`. Write is read-modify-write, so
the other half survives. The IOB mapping and `$B0-$B9` use the stack, and the
track×16 calculation is 16-bit so tracks 32-34 cannot alias the boot tracks.
The shim selects upper ROM with `$C082` around each raw SD call, then restores
bank 1 before copying the IOB buffer whenever it was active on entry.
Start/setup later reuses RAM2, including this resident's pages; no post-welcome
RWTS call occurred in the measured gameplay window.

**Language-card copy.** The game's mission setup clears and reuses almost all
of RAM2 and the lower language-card pages. The loader therefore copies all
12 KB of the current 3RIC upper ROM into language-card bank 1 through
write-only `$C089`, which keeps the ROM/NMI vectors readable for the whole
copy, but restores ROM reads before the title. Runtime `$DE00-$DFFF` remained byte-identical
through the measured mission run, so the controller resident is installed
there. No ROM, VM, web bridge or hardware change is required.

**Controls.** `codegen/patches/starwars/pads.s` is at `$DE00`. The converter
patches the duplicate PREAD sites, both button-0 reads, the combined button
checks and the Start loop. The `$BF2C` Start wait first executes `$C08B`,
mapping bank 1, then calls the resident; `scan_pads` executes a second
`$C08B` before its stores, so bank-1 writes are enabled. Subsequent calls
run directly in language-card RAM. The resident sets VIA1 PB6/PB7 to outputs, latches and
clocks both SNES pads, and never strobes `$C070`:

| Input | Result |
|-------|--------|
| Left / Right | Paddle 0 low / high |
| Up / Down | Paddle 1 low / high |
| B or X | Button 0 |
| A, Y or Start | Button 1 |

## Evidence

`codegen/tools/port-starwars.test.mjs` assembles the residents and verifies
the exact boot map. It boots a synthetic folder on the unchanged ROM DOS with
512-byte and 4 KB FAT clusters, reads track 4 sector 0, reads the odd sector,
writes sector 0, reads both back and proves the other half is unchanged. It
then reads/writes track 34 sector 15 into an LC-mapped `$DD00` buffer and
proves the adjacent half and track 2 stay unchanged. It also calls paddle 0,
B and Start from the LC resident. Missing, fragmented, wrong-ROM and
wrong-disk loader paths stop before entry. The CLI refuses another SHA-256
and refuses to overwrite its input or an existing destination.

With `STARWARS_DSK` set to the owner image, the exact converter output reaches
the hires title, a key reaches `WELCOME TO STAR WARS`, and SNES Start maps
bank 1 and enters hires gameplay. The measured gameplay frame contained 6,986
lit pixels; B, Left and Start were observed in the resident's button/paddle
state, and the run executed past 250 million emulated cycles without entering
the monitor's BREAK handler.

No physical-board trial or full mission is claimed. Game speed, saves/high
score persistence and the later mission states are unverified. The SD file
must be contiguous, and the port is bound to the current ROM's SD routines.
