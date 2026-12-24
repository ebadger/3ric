# 221B Baker Street on 3RIC DOS

**2026-12-23.** The Apple II program and both 30-case sets run from one
FAT32 folder. The game is not on the public emulator card. Keep the source
disks and the converted folder local.

## Make and play the card

Put just the three DOS-order images in a directory. The converter identifies
them by SHA-256 after decompression, so names and order do not matter.
It accepts `.dsk` and `.do`, raw or gzipped, and refuses an existing `BAKER`
output folder.

| Supplied image | Role | SHA-256 of 143,360 uncompressed bytes |
|---|---|---|
| `221b_baker_street_1.dsk.gz` | Program | `beb19978e09c5b3663d81d4adb1de908d6edc181f1c915fdf70582850434c4d8` |
| `221b_baker_street_2.dsk.gz` | Set 1 | `478ebfd9421fbf9858e86e79f083bf96c93b1967761d482047170f68ace83fb7` |
| `221BBakerStreetCaseDisk.dsk.gz` | Set 2 | `84ce85f56f4a2bf9dd635026f4eb28a8e533c2817e4287a018edca0d11432d2a` |

```powershell
$env:BAKER_DISKS = 'C:\Games\221b_baker_street'
node codegen\tools\port-221b.mjs $env:BAKER_DISKS C:\Cards
```

Copy `C:\Cards\BAKER` **as a folder** to the card root. The PRG needs its
62 companion files; loading just the PRG in a browser does not mount them.
At the `>` prompt:

```text
CD BAKER
BRUN 221B0800.PRG 0800
```

Let the title music and credits finish. Use the keyboard for player names,
options and case numbers. At the case-set prompt press **1** or **2**;
Return defaults to 1 and Esc goes back to setup. Each set is numbered 1-30.
Return on an empty case number switches pages. Enter a number and press
Return. There is no disk to flip during play.

Press **Space** to start the die and **Space** again to stop it. Move with
**I/J/K/L** (up/left/down/right) or arrows. **M** shows the map. Esc on
the board asks whether to start over. Choose **Y** for joystick to use
either SNES pad: tap the D-pad to move, **B/X** to roll or confirm, **A/Y**
for the map. To try a solution, collect a badge at Scotland Yard and
return to 221B. The game does not write the card.

## What had to change

The Applesoft greeting only launches `KMA1`. The four KMA files already
join exactly at `$64A8-$A914`, so the PRG installs them and enters `$69C5`
after the bootstrap reads. The board eventually replaces the loader at
`$0800` with `PATH 221B`. The adapter at `$B800` stays above all game data.

Replacing only the bulk loader would lose the interiors and the mysteries.
`$68DF` loads binaries with explicit destination overrides, but `$9350`
reads an interior one scanline at a time and `$9704` scans a group for
tagged records. All use `$6797` (open) and `$66A6` (next byte). The adapter
maps the original high-bit names to short FAT names, opens the current
directory with `$ECEA`, finds and opens the entry with `$E9A0` and `$E7B4`,
and streams bytes through `$EA67`. `$65BF/$65C0` counts bytes delivered;
normal EOF sets carry and X=1. The ROM follows the FAT chain, so files
need not be contiguous.

`INDEX`, `MENU`, `CASES1`-`CASES8` and `QUIZ1`-`QUIZ8` use extensions `.1`
or `.2` for the chosen set. In particular, set 2's index still loads at
`$1400` despite the `$8000` in its DOS header. An incorrect answer reopens
the same case. After a win the old disk-swap call resets the stack instead:
otherwise the jump to setup strands ten bytes of return addresses per win.

The board's tile decoder hides the ROM while reading both language-card
banks. Installing the Seven Cities interrupt resident needs `$DFFF` in each
bank and `$FFFA-$FFFF` in shared RAM. Four compressed tiles would lose bytes.
The converter appends those tiles intact to `BAKER3` in main RAM and redirects
their offsets in `BAKERTBL` before installing the signatures and vectors.
The resident handles keyboard edges and strobes and restores the selected
bank after forwarding other interrupts. The pad routine clocks VIA1 port B
directly rather than raising paddle-timer NMIs.

The converter checks the repository ROM's first 64 KiB. At startup the
loader checks the first 11 bytes of the four FAT routines and the NMI proxy,
not the whole board ROM. `221B SD ERROR` names a missing or wrong-sized file
or a FAT chain that ends early; recopy the complete folder. Same-size contents
are trusted. A hardware read failure stops in the ROM at `$E21A` instead.
Its `SD READ FAILED` message may be hidden by graphics mode.

## Evidence and limits

```powershell
pwsh web\build.ps1
node codegen\tools\port-221b.test.mjs
pwsh codegen\tools\port-ultima5.native.ps1 -Resident codegen\patches\sevencities\resident.s
```

The Node test needs no game for the tile relocation, RAM vectors, ROM DOS
stream, fragmented-file, three cluster-size and refusal checks. With
`BAKER_DISKS` set as above it
also checks all 60 case/quiz associations, boots the title, interrupts a
banked tile read, walks to a clue and a badge, solves a case, reaches the
rating and starts set 2 with overlapping button presses on both pads.
It verifies the wrong-answer reload on set 2 and a ROM-forwarded interrupt
in each language-card bank. The native test exercises the shared resident
with PS/2 frames, not the full game.

Additional local WASM runs reached rating on set 2 case 30, retried a wrong
answer, and passed the turn in a two-player game with coded clues. Separate
routine-level checks compared all 60 case and 60 quiz records and the 15
interiors with the SD files. All 1,940 board tile entries decoded identically
before and after relocation. This is not a playthrough of every case or a
physical-board test. Music and delays use the 3RIC clock.
