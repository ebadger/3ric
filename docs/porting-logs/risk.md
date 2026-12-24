# Risk v1.4 on 3RIC DOS

The converter reads the owner's 143,360-byte DOS-order `RISK.DSK` and builds
a new folder. It checks the [exact disk revision](../../specs/ROM-SOFTWARE.md)
before converting. Keep the disk and generated folder local.

```powershell
node codegen\tools\port-risk.mjs RISK.DSK codegen\out
```

Copy `codegen\out\RISK` to the root of a FAT32 card. At the `>` prompt:

```text
CD RISK
BRUN RISK0800.PRG 0800
```

Press Return during the intro, then use the arrow keys and Return. The first
run offers display and demo settings. Leave **Continue** selected to play.
Choose **Start Game** and enter player names; `COMPUTER` gives that seat to
the game. On the map, move the crosshair with the arrows and press Return
to select a territory. A number key changes the step size.

**Ctrl-F** during play opens file management. Use **1** to save, **2** to
restore, **3** to delete or **7** to save the configuration, then Return.
Saving the configuration skips that screen on the next launch. **8** resumes
play. **Ctrl-Q** from the map quits to DOS without an automatic save.

**Keep `SAVES.DAT` when updating the card.** It is the writable save disk,
not a disposable cache. The converter refuses an existing `RISK` directory.
To update, convert into a fresh directory and copy just `RISK0800.PRG` and
`RISK.BIN` over the old versions. Back up the save file and leave the card
inserted throughout play. In-memory emulator writes last only as long as
that card stays mounted.

## How the port works

The ProDOS directory on `/RISK` does not list the game's overlays. `Y` sets
up zero page, then `RISK.SYSTEM` copies its dispatcher to `$B400`. Its
32-entry table at `$B780` gives the length, first block and destination
page of each overlay. `RISK.BIN` keeps blocks 8-211 in ProDOS order (one
512-byte SD sector per block); blocks 0-7 instead hold a version tag,
`Y` and `RISK.SYSTEM`. The original `$B513` routine still chooses what
to load. The restart path goes to the ROM reset vector instead of `$C600`.

`RISK0800.PRG` checks the ROM (`$E100-$F1FF` Fletcher pair `$56,$E8`),
finds both files with the ROM's `fat32_open_cd` and `fat32_finddirent`, and
walks the FAT with `fat32_seekcluster`. Each call returns the cluster's
first sector at `$B0-$B3` and advances `$CC0C` to the next cluster. Carry
must be clear after directory I/O; subsequent calls can reuse the FAT
sector in `$C800` with carry set. The loader checks sizes and chain ends
and rejects a shared tail. FAT padding can describe sectors past the
partition, so the loader also bounds clusters by the FAT32 data area in the
mounted MBR partition. It caches sector addresses at `$F000` and
`$F400`, so neither file needs contiguous allocation.

The `$BF00` ProDOS entry switches to bank 1 for the adapter at `$E000`.
After a block read the game expects `$D370=1`. Setting it in both banks
would corrupt the game's `$D000-$DFFF` graphics code in bank 2. The
[Seven Cities resident](../../codegen/patches/sevencities/resident.s)
handles PS/2 edges and keyboard strobes at `$CF00`. Its bank-1 signature
`$DFFF=$A5` is distinct from both graphics overlays (`$BF` and `$FF`).
The loader masks IRQs, then disables both Mockingboard VIAs' interrupts and
the serial receive interrupt. Risk's IRQ target at `$B487` is a restart, not
a device handler. A local handler masks stray IRQs while RAM is selected.
The start/file menu selects ROM, hiding that handler, so its `$84FE` `CLI`
becomes `SEI`. A banked `BRK` instead restores the monitor vectors cleared
by `Y` and gives the ROM the original break frame. ROM reset restores
serial input on exit.
The game uses the keyboard, not the Apple mouse-card or paddle probes.

The separate `/R` volume is just the game's file operations. `SAVES.DAT`
has 98 sectors: configuration in sector 0, a 32-name index in sector 1,
then three sectors per position. The adapter rebuilds the directory at
`$9000`, limits transfers to the game's buffers and writes through the
ROM's `sd_writesector`. New names stay private until the complete position
is written; closing a rejected write cannot expose a previous occupant.
No floppy needs formatting; option 6 is disabled,
and the adapter rejects raw block writes. Use a healthy, trusted card:
the checks are not a filesystem repair tool or power-loss protection.

## Verification

```powershell
pwsh web\build.ps1
node codegen\tools\port-risk.test.mjs
$env:RISK_DSK = (Resolve-Path RISK.DSK).Path
node codegen\tools\port-risk.test.mjs
pwsh codegen\tools\port-ultima5.native.ps1 -Resident codegen\patches\sevencities\resident.s
```

The synthetic tests cover fragmented 512-byte, 4 KB and 32 KB clusters,
the last overlay and save slot, bank isolation, file operations and refusal
paths. The owner-disk test types the DOS commands, starts two players, claims
a territory, saves the position and settings, quits, relaunches and compares
the restored turn, ownership and armies. Additional WASM play reached a
computer player's reply and the attack prompt after random setup and
reinforcement. The native test exercises the shared keyboard receiver, not
the whole game. No physical-board trial or complete campaign is claimed.
