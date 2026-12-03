# Clue Master Detective: a ProDOS block shim under the crack loader

**2026-12-02. Emulator-verified; not yet tried on the board.**
The owner supplied the two Apple II disk images and asked for a 3RIC port in the
style of the other SD-card ports. The disks and the generated folder contain the
1988/89 Leisure Genius / Waddingtons game, this copy cracked by The Blade with
deprotection credited to Ian Matthias (version 1.5). They stay local. This
repository holds the converter, the glue and its tests only.

## What the disks turned out to be

Both images are 143,360-byte ProDOS disks in DOS order. The front
(`46ebd6539b187c28f4b9217d13d175205c088829b65de0f09de7654fda86442e`) is volume
`/CLUE` and is the whole game. Its catalog has `PRODOS`, `CLUE.SYSTEM` (type
`$FF`, auxiliary `$B400`, 2560 bytes, sapling, data blocks 272, 274, 275, 276,
277, SHA-256 `715276cedd6e3b616b4fc2a4074e021c1830420d7443355b9948fb0b6350453c`)
and `ATINIT`. The game itself is raw blocks, not files. `ATINIT` is the same
block as the last 512 bytes of `CLUE.SYSTEM`, the deprotection string, so it is
not loaded again.

The back image
(`9efebb1621f26c1ff8f4d5aeaed596bf3ff17cd1fecb4c38e8b16435ac34299d`) is volume
`/MASTER`, a science-quiz disk (`LCHAP`, `MCHAP`, `QUIZ.OHD`). It is not Clue
side B. This crack still needs a second drive: the relocated saver at `$6872`
(it runs at `$0972` after the intro copies `$6700` down to `$0800`) issues
`WRITE_BLOCK` with unit `$B0` and then sets the high bit of that module's
load-table count, so the next read of the module comes from drive 2. Play
starts from the front disk alone. A save, and any later read of a module that
has been marked, needs drive 2.

`CLUE.SYSTEM` at `$2000` prints the crack title by storing each character
`AND #$3F` (inverse video), then copies its own loader to `$B800` and calls it
three times: 11 blocks `$C4-$CE` to `$A000` with the first eight pages copied
into language-card bank 2 at `$D000`, 23 blocks `$CF-$E5` to `$6000`, and 8
blocks `$19-$20` to `$1000`. It then jumps to `$6000`. That entry clears hires,
turns graphics on, and copies `$6700-$6DFF` to `$0800-$0EFF` before the title
animation. A key leaves the animation with `JMP $0800`. The text harness drops
bytes below `$20`, so the inverse title does not read as "CLUE"; the boot
signal is `$0800=$A2`, `$0801=$40`.

The loader at `$B800` is `JSR $BF00` with `READ_BLOCK` (`$80`). Its table is
twenty 3-byte entries, indices `$00-$13`, and every one of them names unit
`$60`. After each read it requires `$D370=1` or it retries forever on the
press-any-key screen. The check uses whichever language-card bank is mapped.
`$B600` is not spare: a later module swaps it with `$1000`. An index of `$FF`
at `$A2AB` wraps the 8-bit multiply past the table; that call is not on the
boot path.

## The port

`node codegen/tools/port-clue.mjs <front.dsk> <back.dsk> <out-dir>` (either
order) writes `<out-dir>/CLUE/`:

- `CLUE.PRG` at `$0800`: the loader, with the trampoline, the shim and the resident appended.
- `CLUE1.DSK` and `CLUE2.DSK`: the two images, unchanged, 280 SD sectors each. The front must be volume `/CLUE`. The other image is drive 2, quiz disk or otherwise.

Copy the folder to the card, then `CD CLUE`, `BRUN CLUE.PRG 0800`.

The loader follows the Seven Cities shape. It checks the ROM's DOS hook, `COUT`,
and the checksum of the SD routines at `$E141-$E279`. It `FLOAD`s the first 256
bytes of each image, takes the first cluster from the ROM's FAT variables, and
walks the chain. Both files must be contiguous. A missing file, a fragmented
file, or a ROM whose SD code does not match stops with a message. It then reads
the five `CLUE.SYSTEM` blocks from the fixed list above. `$2000=$D8`, `$2001=$A2`
and `$211B=$C3` (the high-bit C of the title) have to match or it reports that
the image is not this Clue. A release that stores `CLUE.SYSTEM` on different
blocks is refused the same way.

Before `JMP $2000` it plants `JMP $E000` at `$BF00` and `$BF03`, sets `DEVNUM`
and `MACHID` (`$BF30`, `$BF98`) to `$60`, and sets the `ATINIT` zero page
(`$39=$19=$1A=$1B=0`, `$1C=$22=$D5`). `$60` does not match the `$30` the
relocated main tests in `MACHID`, so the game takes its keyboard path.

**Shim** (`codegen/patches/clue/shim.s`, `$E000-$E235`). `READ_BLOCK` (`$80`)
and `WRITE_BLOCK` (`$81`) are served. Anything else returns `$01` with carry
set. The unit byte's high bit selects the file (`$CFF8`); unit 0 uses `$BF30`.
A ProDOS block is two DOS sectors, generally two different SD sectors:
`base + (track*16+sector)/2`, with the half in the low bit of the sector index.
A write reads the SD sector, patches one half, and writes it back, so the other
half survives. Blocks past 279 return I/O error `$27`. `$B0-$BF` and `$FE/$FF`
are saved inside the shim, because the ROM SD call reuses them. On success the
shim writes `$D370=1` in bank 1 and bank 2 and returns with bank 2 mapped.
Carry is set from the result after `PLP`, so the caller's I flag comes back and
the result still shows in carry.

The shim cannot call `sd_readsector` itself: mapping ROM hides `$E000`. The
trampoline at `$CFA0` (above the resident, below the disk state at `$CFF0`)
maps ROM (`$C082`), calls `$E1B9` or `$E21C`, and maps bank 2 again. It cannot
live at `$0F00`: the new-game menu zeros `$0800-$0FFF` and keeps only
`$0FF0-$0FFF`. A card call through those zeros is a `BRK`, and the game's IRQ
vector is the wipe-and-boot routine at `$B99D`, so the hires screen goes black
and the Disk II PROM waits forever.
`$CFF9` holds the soft-switch offset to restore, `$82` during the card call and
`$83` after.

**Resident** (`resident.s`, `$CF00-$CF99`, state at `$CFF0-$CFF9`). The Seven
Cities NMI/IRQ forwarder, except both resume paths restore whatever `$CFF9`
names instead of a hard-coded `$C083`. PS/2 edges are handled in place and do
not touch the language card. The loader copies the ROM reset vector into
language-card RAM and points NMI and IRQ at the resident. `CLUE.SYSTEM` later
overwrites only the reset vector.

The assembler's symbols are case-insensitive, so a loop label `cr` replaced the
`CR` equate and the `FLOAD` line never received its carriage return. The loop
is `cres`. `read_pblock` uses X, and the five-block loop's index is also X, so
that loop saves X around the call.

Joystick, mouse and the machine's speed are left as the game wrote them.
Keyboard is the path `MACHID $60` selects. Thinking and animation run at the
3RIC clock, about 1.54 times an Apple II.

## Evidence

`codegen/tools/port-clue.test.mjs` boots the glue on the ROM DOS. A synthetic
`CLUE.SYSTEM` reads block 0 of the front image, writes a byte back, reads block
7 (the other half of the same two SD sectors) and reads block 0 of drive 2.
The written byte reads back, the other half is unchanged, and both banks have
`$D370=1` when the call returns. That passes on 512-byte clusters and on 4 KB
clusters. The loader is refused for a missing drive 2, a fragmented program
disk, a ROM whose SD checksum does not match, and a program disk whose title
byte differs.

With `CLUE_DISKS` pointed at the original images, the same boot reaches the
intro: `$0800=$A2`, `$0801=$40`, and bank 2 at `$D000` is no longer empty. The
inverse title shows through the text filter in pieces (the `1.5`, the blade
line, `1988, 1989`). A space then lands in the relocated main, and Return on
Start New Game gets past the module load that used to reboot.

No physical-board trial. A played game, the hires board, a save, and the
joystick were not exercised. A save writes the generated `CLUE2.DSK` and
replaces whatever image was copied there; the owner's quiz disk is not modified
by the converter. An `$FF` load index, or any index past `$13`, reads past the
real table and was not hit on the boot path. The resident's PS/2 fast path is
the Seven Cities one and was not re-run on the native harness. Files must be
contiguous, and the loader is bound to this ROM's SD routines and to these
five blocks.
