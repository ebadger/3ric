# Spy vs Spy II: the crack's second key, read from the card

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied `spy_vs_spy2.dsk.gz` and asked for a 3RIC port in the style
of the other SD-card ports. The image is the cracked "Spy vs Spy 1 & 2" disk
(Digital Gang / Dragon Lord). The disk and the generated folder contain First
Star Software's game; they stay local. This repository holds the converter,
the glue and its tests only. The earlier [Spy vs Spy](spy-vs-spy.md) note is a
different disk and a splash-only patch.

## What the disk turned out to be

One 143,360-byte DOS-order image, SHA-256
`13ac3d113299459ffc139616cec18f10499e5b6ae50b5166d705e71470462b80`. There is
no catalog. The boot ROM loads track 0 sector 0 (`01 2C 17 08`) to `$0800` and
jumps to `$0801`. That stage pulls sectors 1–6 down into `$0200`, `$0300`,
`$0C00`, `$0D00`, `$BD00` and `$BE00`, then jumps to `$BD00`.

`$0200`/`$0300` is a relocated DOS 3.3 nibble RWTS. `JSR $0269` takes a
five-byte entry at `$BE1A`: track, sector, address, page count. Sectors count
down and wrap to sector `$0F` of the next track. `$BD00` is the crack's menu.
Key `1` is the original Spy vs Spy. Key `2` is Island Caper, and it is the
only path this port takes.

Island Caper loads track 0 sector 7 to `$1F00` and calls it. That routine
builds decode tables in both `$D000` banks and returns with bank 1 mapped.
Bank 2 then gets two pages at `$DE00`. Bank 1 gets fourteen pages at `$DE00`,
which runs through the shared `$E000-$EBFF`. Three chunk headers follow, each
one page at `$BF00` whose third byte is the page count when it is `$FC` or
less:

| Header track/sector | Destination | Pages | First sector |
|---------------------|-------------|-------|--------------|
| 6 / `$0F` (`00 40 76 29`) | `$4000` | `$29` | 6 / `$0E` |
| 9 / `$0F` (`7A 68 69 28`) | `$687A` | `$28` | 9 / `$0E` |
| `$0C` / `$0F` (`E7 8F 1C 2D`) | `$8FE7` | `$2D` | `$0C` / `$0E` |

An unaligned destination keeps its low byte and steps the high byte. The
picture is track `$13` sector `$0F`, `$20` pages, to `$2000`. The menu then
zeros zero page and the stack, keeps `$020A`, and points NMI, IRQ and RESET
at a wipe stub. That stub is fatal on 3RIC, because PS/2 clocks and the
`$C010` strobe are NMIs. The copy-protection check at `$BB00` reads raw
nibbles a `.dsk` does not have, so it is not run.

`$4000` is a second nibble loader, not another call to `$0269`. The game
enters it with Y = 1, which reads track 4 sector 0, seventeen pages, to
`$0B00` and jumps there. Later overlays come back through `JMP $4006` with
another Y and the same `$0B00` destination, so a shim placed over the dead
Disk II routines survives. The read contract is `$EC` track, `$ED` sector,
`($13)` buffer, `$08` pages, counting down and wrapping the same way. The
physical-sector table at `$41D8` has to stay.

`$020A` is `$FF` for the keyboard, `$00` for one joystick, `$01` for two. The
port forces `$FF`. With that value the joystick branch is skipped and the
direction byte comes from the keyboard decoder. Three `LDY $C000` sites, all
`AC 00 C0`, are the action key (`$66F2`), Escape (`$66FE`) and the direction
keys (`$6746`). A is left, Z is right, K is up, L is down, Ctrl-R is the
action, Q is the trap, Escape sets the pause bit.

## The port

`node codegen/tools/port-svs2.mjs <spy_vs_spy2.dsk> <out-dir>` (a `.gz` is
accepted) writes `<out-dir>/SVS2/`:

- `SVS2.PRG` at `$0800`: the loader, with the shim and the resident appended.
- `SVS2.DSK`: the original image, unchanged, 280 SD sectors.

Copy the folder to the card, then `CD SVS2`, `BRUN SVS2.PRG 0800`.

The loader checks `COUT`, the DOS hook and the checksum of the SD routines at
`$E141-$E279`. It turns the BASIC overlay off (`$C007`) and clears the NMI
nest count (`$CAFE`). `FLOAD` of the first 256 bytes goes to `$1E00`, because
the appended images sit across `$1000`. The first cluster comes from the ROM
FAT variables and the chain must be contiguous. The first sector is stored at
`$CFF0`. A missing file, a fragmented file, a ROM whose SD code does not
match, or a disk whose boot sector is not `01 2C 17 08` or whose track 6
sector `$0F` is not `00 40 76 29` stops with a message.

It then reads the Island Caper runs above, calls `$1F00` after the one-page
table builder, and checks the `$4000` and `$4100` signatures. The shim is
copied onto `$405A`. `$4053`, `$4059` and `$41AF` become `RTS`. The three
keyboard sites are patched when `$66F2` is still `LDY $C000`. Zero page, the
stack and `$0200-$02FF` are cleared except `$020A`, which is set to `$FF`.
The ROM reset vector is copied into the language-card vector page. NMI and
IRQ point at the resident. The stack is set to `$D7` and the loader jumps to
`$4000` with bank 1 mapped.

**Shim** (`codegen/patches/svs2/shim.s`). `$4089` is `RTS` (the seek). `$4100`
reads pages from the card: track T sector S is one half of SD sector
`base + (T*16+S)/2`, through `sd_readsector` (`$E1B9`). `$B0-$B9` are saved.
ROM is mapped for the card call and bank 1 is restored before the copy, so a
buffer in main RAM sees the right memory. The reader's exit and its saved
zero page sit in the gap at `$40E0`, because `$41AF` has to remain the
recalibrate `RTS`. The code ends at `$41B0`, short of the sector table at
`$41D8`.

The pad scan is at `$405A` and clocks VIA1 port B directly. It does not touch
`$C070`. Bit clear means pressed. Left, right, up and down become A, Z, K and
L. B becomes Ctrl-R, Y becomes Q, Start becomes Escape. A typed key wins.
`LDY` did not change A or the flags the game tests, so the replacement stores
the key, restores A and X, and reloads Y.

**Resident** (`codegen/patches/svs2/resident.s`, `$CF00`, ending before
`$CFF0`). PS/2 clock edges and the `$C010` strobe are handled before any bank
switch. Any other NMI selects ROM with two `$C082` accesses, jumps through
the ROM vector, and restores bank 1. One access leaves the RAM vector in
place, and the forwarder jumps to itself. IRQ sets the I flag in the saved
status and returns. The game pointed IRQ at the wipe stub, and a pending
serial IRQ otherwise re-enters forever the moment I is clear. Disk reloads
run from main RAM and the shim puts bank 1 back unconditionally. A reload
that starts while bank 2 is selected is not handled.

The game runs at the 3RIC clock, about 1.54 times the Apple II's 1.02 MHz.
Nothing was retimed.

## What was verified

`codegen/tools/port-svs2.test.mjs` builds the glue and drives it on the ROM
DOS. A synthetic disk checks the sector runs, both language-card banks, an
unaligned destination, and one shimmed read of an odd logical sector, on
512-byte and 4 KB clusters. Missing, fragmented, wrong-ROM and wrong-disk
cases each stop with their message and do not reach the entry.

With `SVS2_DSK` pointed at the owner's `.gz`, the original image boots to the
Island Caper overlay (`$0B00` is `JMP`, `$1FA0` is `$FF`), switches to full
hires, and keeps executing in the game. A played level, the traps, the pad
map against the real movement routine, and the physical board are open. Spy
vs Spy 1, the copy-protection nibble check and the splash wait are not in
this port.
