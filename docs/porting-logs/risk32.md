# Risk v1.4 on 3RIC DOS (RISK32)

**2026-12-23. Keyboard play, emulator-verified.** This is a converter for the
owner's Apple II disk, not a replacement game. The disk and output stay local.

```powershell
node codegen\tools\port-risk32.mjs .\RISK.DSK .\out
```

Copy `out\RISK32` to the root of a FAT32 micro-SD card, keeping all three files
together. The converter refuses an existing `RISK32` folder. If updating a card,
back up **`SAVES.BIN`** first: the generated one starts empty.
If you already made this version in `RISK` with `SAVES.BIN`, rename that whole
folder to `RISK32` before adding the other `RISK` port. Its `SAVES.DAT`, loader
and overlay image use a different layout. Do not mix files between the two.

```text
CD RISK32
BRUN RISK0800.PRG 0800
```

Press Space at the graphic title to play rather than wait for the demo.
Use the arrows and Return to choose **Continue**, **Start Game** and options.
For a solo game, enter `2` players, your name, then `COMPUTER` as the other
name. Choose both colors. Answer `Y` to distribute and fortify at random
to get to a turn quickly. Use the arrows or `QWE` / `A D` / `ZXC` to move
the cursor, Return to select, Esc to finish a phase and `H` for help.

During play press **F** or **Ctrl-F** for File Management. Select a number
and press Return. Use **1** to save under a name, **2** to restore, **3** to
delete and **7** to save configuration (skips setup on the next launch).
Reuse a name to overwrite that position. **6** now asks whether to quit to
3RIC DOS; it does not format anything. **8** continues play. To resume after
launch, select **Restore Game** above Start Game and type a listed name.

## How the disk becomes three files

The [exact input](../../specs/ROM-SOFTWARE.md) is 143,360 bytes in DOS
sector order. Its ProDOS catalog lists only `PRODOS`, `RISK.SYSTEM` and
`Y`. The 32 overlay runs in `RISK.SYSTEM` use blocks outside those files.

- `RISK0800.PRG` (8,704 bytes) includes the disk's `Y` initializer, the
  system file at `$2000`, and the 3RIC adapter. The system file copies its
  dispatcher from `$2300` to `$B400`. The converter skips IIgs detection,
  vector replacement and the ProDOS clock call, and selects the 64K path.
- `RISK.BIN` (104,960 bytes) is an identification sector followed by blocks
  8 through 211 in ProDOS order. The decoder at `$B513` still picks the
  sector count, first block and destination page from `$B780`. The hook at
  `$B53F` reads the run directly. Unlike [Clue](clue.md), Risk copies
  4 KiB of graphics code into bank 2 at `$D000`. Writing a successful
  ProDOS status to `$D370` in that bank would change an instruction.
- `SAVES.BIN` (50,176 bytes) replaces the separate `/R` save disk. The
  first sector holds an eight-byte tag and the game's 22-byte configuration.
  The next has 32 slots of one length byte and up to 15 name bytes. The rest
  stores three sectors per slot. File Management still prepares and redraws
  the game's `$0800-$0DFF` state. The adapter writes the three sectors before
  publishing the name. Deleting clears the length, not the old data. No FAT
  allocation, directory update, disk swap or `OWRITE` is needed.

The loader checks the reference upper ROM (Fletcher sums `$99,$05` over
`$D000-$FFFF`), resolves both data files through `fat32_open_cd`,
`fat32_finddirent` and `fat32_seekcluster`, and stores a sector map for each
at `$F000` and `$F400`. The adapter at `$E000` calls `sd_readsector` or
`sd_writesector` through Clue's `$CFA0` bridge. Its `$CF00` resident handles
keyboard NMIs while ROM is hidden. The game stays in bank 2 outside those
ROM calls. `F` maps to Ctrl-F only at the command poll: browsers reserve
Ctrl-F, and names must still accept the letter F.

Use a healthy, trusted card. The loader checks file tags, lengths and FAT
chains, not every game or save byte. Do not remove the card, move files or
interrupt a write during play. In-place saves are not power-loss atomic.

## Evidence and limits

```powershell
pwsh web\build.ps1
$env:RISK_DSK = (Resolve-Path .\RISK.DSK).Path
node codegen\tools\port-risk32.test.mjs
```

Without the disk the test boots a synthetic program via `BRUN`, checks actual
ROM write addresses including the final slot on fragmented 512-byte, 4 KiB
and 32 KiB cluster cards, and exercises loader refusals. With the disk it
plays against `COMPUTER`, saves, quits to DOS, relaunches, restores the
owners and armies of all 42 territories and deletes the save.

Additional WASM keyboard play placed reinforcements in Japan, passed the
attack and move phases and rolled the dice against a computer attack. A
local MSVC run using the PS/2 harness from `port-ultima5.native.cpp` and the
native SD mock reached two-player placement, saved and listed a position.
Only its three data sectors and the index changed. No physical-board trial
or complete campaign. The port runs at the 3RIC clock; it does not emulate
an Apple mouse, paddles or a modem.
