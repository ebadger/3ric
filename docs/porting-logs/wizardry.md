# Wizardry I-V on 3RIC DOS

**2026-12-23.** These ports run the supplied Apple II programs on the normal
3RIC ROM, not a new host-side game engine. The disks, play reference and
converted games stay local. Nothing is added to the public SD card.

## Prepare a card

Use Node 22 or later. For the five supplied folders together, set `$disks` to
their parent and `$out` to a new directory outside the repository:

```powershell
$disks = 'C:\Games\rpg'
$out = 'C:\Games\3ric-card'
node codegen\tools\port-wizardry.mjs all $disks $out
```

Copy `WIZ1` through `WIZ5` to the root of a FAT32 micro-SD card. Keep each
folder intact. **Back up the `.VOL` files before replacing a folder**: the
games save in place. The converter refuses existing game folders, but an
ordinary file copy can still overwrite them. Never copy a master over a save.

| At the DOS `>` prompt | Then | Getting started |
|---|---|---|
| `CD WIZ1` | `BRUN WIZ10800.PRG 0800` | Space at the title, `S`, Return at both disk prompts. |
| `CD WIZ2` | `BRUN WIZ20800.PRG 0800` | Return at the title, `S`, Return twice. The supplied scenario has an existing roster. |
| `CD WIZ3` | `BRUN WIZ30800.PRG 0800` | Space skips the story. `S`, Return at both disk prompts. The duplicate is already made. See below for the Rite of Passage. |
| `CD WIZ4` | `BRUN WIZ40800.PRG 0800` | `S`, Return for Play, Return for a new game, then Return to begin. `Q`, `Y`, then `1`-`8` saves to a slot. Leave Game returns to DOS. |
| `CD WIZ5` | `BRUN WIZ50800.PRG 0800` | `S`, then `E`, `T`, `C` to create a character. The original Magic Word prompt still applies. Open the supplied `WIZ5\CODES.TXT` on a separate device. |

IV's sixth disk has its own program: `CD WIZ4`, `BRUN ANIM0800.PRG 0800`.
Use the keyboard. Boot and location changes take several seconds. There is
one virtual drive; use the PC to back up saves, not the floppy-copy utilities.

### Starting III with a party

The supplied Legacy roster is empty, and the game creates descendants rather
than letting you roll new characters. The `all` conversion copies healthy
characters in the castle from I. No one is removed from I. At the castle in
III use `E`, `T`, then `*` and Return to see the roster. Enter an ancestor's
name and password (Return if blank), `R` for Rite of Passage, Return, and
choose an alignment. Leave training, go to Gilgamesh's Tavern, and add the
descendant. Repeat for the rest of the party.

To build one game, pass its number and its own disk folder. For III, also
pass a previously converted `WIZ1.VOL` or `WIZ2.VOL` as the source of the
ancestors. This is a one-time copy, not synchronization between saves.

```powershell
node codegen\tools\port-wizardry.mjs 2 "$disks\wizardry_II" $out
node codegen\tools\port-wizardry.mjs 3 "$disks\wizardry_III" $out "$out\WIZ2\WIZ2.VOL"
```

## How the ports work

The converter checks a SHA-256 over each complete set in Pascal block order
before changing any bytes. The supported inputs are the supplied 140 KiB
images: I-III's boot and scenario pairs, IV's six gzip `.dsz` files, and V's
A-I `.dsk.gz` files. The known damaged E is ignored; the supplied
`wizardry_5_e_fixed.dsk.gz` is required in its place. If present,
`wizardry_5_codes.txt.gz` is unpacked unchanged for the player, not read by
the game. The release fingerprints are in `codegen/tools/port-wizardry.mjs`.

**I-III.** The [original Wizardry I converter](wizardry-i.md) still produces
`WIZ1.PRG` when called directly. The series command gives every launcher its
four-digit load address. The 2 KiB loader runs `RTSTRP.APPLE` at `$9200`,
with the scenario blocks followed by the boot files. II has the same runtime
but different Disk II timing call sites in `WIZBOOT` and `SPECIALS`. III boots
the story before `WIZUTIL.CODE`. Its game looks at only three directory
entries, so the port supplies the relocated fourth file, `SYSTEM.CHARSET`
(block 277), directly. The duplicate prompt re-reads the serial instead of
writing the protected directory. Only `SCENARIO.DATA` is writable in II-III.

**IV-V.** Concatenating the sides would put most blocks in the wrong places.
`SYSTEM.RELOC` describes a logical volume as runs of logical start, physical
start and length for each side. The converter keeps the first side's boot
and ID, requires overlapping data to agree and records missing blocks. It
assembles 556 blocks for IV and 707 for V. Disk six of IV is not in that map.

The 2.5 KiB launcher checks the ROM, directory, FAT chain and `SYSTEM.INTERP`
before entering its second stage at `$BC00`. The interpreter occupies bank 2
and shared high RAM; the SD driver replaces the Disk II routines on either
side of the live `$E261-$E290` video tables. A compact map of up to 128
contiguous runs replaces the boot-time cluster table. More runs stop with
`VOLUME TOO FRAGMENTED`; copy to a less fragmented card. The `$CF00` resident
keeps keyboard NMIs live while ROM is hidden. Bank 1's font ends in `$00`;
bank 2 has `$5A` at `$DFFF`.

The game supplies unit, buffer, byte count and logical block at `$2D-$35`.
The adapter translates these to the earlier stack ABI, without applying the
floppy relocation twice. ROM `sd_readsector` and `sd_writesector` use the
real SPI interface. Absent blocks report 8, another drive 9 and protected
writes 16. A whole write must fit one permitted range before any sector is
changed. Both games change and restore a byte in block 0 to test the play
copy. IV also writes `WERDNA.DATA` (44-67); V has `PLAYER.DATA` (36-45),
the `DRAGON.DATA` header (294-295) and `BOLTAC.INFO` (400-401). The
animation volume is read-only. IV's top-level return would fetch p-code at
`$C000`; only that continuation switches back to the ROM reset vector.

## Reproduce the checks

```powershell
pwsh web\build.ps1
$env:WIZ1_DISKS = "$disks\wizardry_I"
$env:WIZARDRY_DISKS = $disks
node codegen\tools\port-wizardry1.test.mjs
node codegen\tools\port-wizardry.test.mjs
pwsh codegen\tools\port-wizardry1.native.ps1
```

Without the environment variables the Node suites use synthetic media.
With them, the unmodified WASM VM boots the card through `CD` and `BRUN`.
The series regression reaches the first three mazes, performs the Rite of
Passage, saves IV, leaves to DOS, resumes the slot and runs the separate
animation player. V creates a character and reads the roster after reset.
Manual play with the supplied reference reached V's first stairs. A separate
fragmentation check reached the castle with 128 runs and refused 129.
The native harness checks PS/2 frames and bank restoration, not a physical
board. Full playthroughs, later levels and real-card operation remain unverified.
