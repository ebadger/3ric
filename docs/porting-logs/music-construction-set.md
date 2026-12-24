# Music Construction Set '85 on 3RIC DOS

Use the **Dr. Encinitas** 140 KB DOS-order edition. The disk, generated
program and scores stay local. From the repository root:

```powershell
pwsh web\build.ps1
$env:MCS_DSK = 'C:\disks\Music Construction Set (Dr. Encinitas crack).dsk'
node codegen\tools\port-mcs.mjs $env:MCS_DSK .\codegen\out
node codegen\tools\port-mcs.test.mjs
```

Copy the **MCS folder** from `codegen\out` to a FAT32 SD card. Keep both
files together. The converter refuses an existing folder. When updating the
program, **keep your own `SONGS.DSK`**: that's where all your music lives.

```text
CD MCS
BRUN MCS0800.PRG 0800
```

The program opens on a blank score, with the keyboard and slot-4 Mockingboard
already selected. Use native speed. A browser session's SD changes are not
written back to the host file; use a writable physical card for lasting saves.

## Playing and writing

Press **V** for volume commands. Type `CAT` and Return to list the 14 included
scores. Type `LOAD CANON` and Return, then **Return on an empty line** to
resume editing. **J** plays from the current view; press a key to stop.

For a new piece, load `NEW` the same way. **G** moves to the upper staff
just after the opening bar. Press **3** to place a note. Move right a few
steps, change pitch with **A/Z** (up/down), then press another number.
Left/right arrows move horizontally. Number keys select notation tools;
**Return** acts as the pointer button. Escape releases a tool or removes
the symbol under the hand. For a quick stereo example on `NEW`, press
G, 3, then Z twelve times, then 3 and J.

Press **V**, type `SAVE DUET` and Return. Wait for the prompt to return
before resetting. Use a fresh name beginning with a letter, without an
extension. `LOAD DUET` restores both staves. The original file manager
writes a score and its `.OBJ` companion separately, not atomically. Use
new names for revisions, avoid overwriting `NEW`, and back up the entire
volume. `FORMAT` is deliberately rejected. Printing is not supported.

## Port boundary

The converter checks SHA-256, boots the supplied disk through the WASM
Disk II, drives the setup menus and checks the installed drivers at `$9600`
and `$9800`. It captures the `$0827` handoff, not a running IRQ or a
host-side music player. The generated program restores zero page and runs
the editor on the 65C02. The sound driver uses slot 4 directly rather than
probing the SD VIA. Its 72 tone periods and Timer 1 latch account for the
1.5734375 MHz clock. The ROM stays mapped for keyboard NMIs and IRQ dispatch.

Use the repository ROM. Before any guest SD calls the loader checks two
running sums of `$E100–$EDFF` and stops on `MCS: WRONG 3RIC ROM`. This is
a revision check, not a substitute for a healthy filesystem or backups.
The original disk has very little free space. The converter repacks only
the score pairs into a data volume. The loader checks its size, signature
and FAT chain, then stores the 280 sector addresses at `$B800–$BC5F`.
The `$BD00` adapter replaces floppy I/O; a write reads the containing SD
sector, changes one half, and writes it back. Do not swap cards while running.

The WASM test exercises ROM DOS, including fragmented cards, both halves
of the final sector, and missing, short and wrong volumes. With `MCS_DSK`
it also checks all 14 score pairs, plays Canon, authors a two-staff duet,
saves, resets, reboots, reloads both parts byte for byte and checks stereo
PCM and stop. Physical hardware and full-disk behavior remain unverified.
