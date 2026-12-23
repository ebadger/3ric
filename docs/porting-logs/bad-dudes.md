# Bad Dudes on 3RIC DOS

**2026-12-22.** This port runs the supplied Apple IIe game's own 6502 logic
on the 64 KB 3RIC. It needs neither a floppy drive nor IIe auxiliary RAM.
The disks and converted game stay local. The public emulator's card is unchanged.

## Make a card

With Node.js, run from the repository root:

```powershell
node codegen\tools\port-baddudes.mjs "Bad Dudes - Front.DSK" "Bad Dudes - Back.DSK" codegen\out
```

Copy the **whole** `codegen\out\BADDUDES` folder (19 files) to the root of a
FAT32 micro-SD card. The converter refuses an existing output folder. On the
machine, at the DOS `>` prompt:

```text
CD BADDUDES
BRUN DUDE0800.PRG 0800
```

Allow about 7-10 seconds for the title and 10-15 seconds after pressing Start
for the first room at 1x in the emulator. The briefing stays up while loading.
Both sides are on the card; there is no disk swap. A `CHECK SD FILE` message
names a missing or damaged file. Recopy the complete set and restart.

| Action | Keyboard | Either SNES pad |
| --- | --- | --- |
| Start | Space or Return | Start or a face button |
| Move / crouch | Arrows or WASD | D-pad |
| Strike | Z or Space | B or X; hold to charge, release to strike |
| Jump | X | A or Y |
| Change floors | Up or Down, then X | Up or Down + jump |
| Pause / resume | Esc, then any key | |
| Sound / restart | Ctrl-S / Ctrl-R | |

The original title screen also accepts **1-7** to start on a particular stage.
Keyboard directions last five polls per keystroke because `$C000` has no key-up
event. A pad gives continuous directions and independent held buttons. Scores
last for the running session only.

## Why a disk adapter alone was not enough

Front file `B` calls the floppy loader at `$D300`, moves half of the title
through the IIe's `AUXMOVE` at `$C311`, and installs two renderers (`M`, `N`)
behind alternate zero page and auxiliary RAM. The original drawing code needs
both memory planes on both graphics pages. Treating the IIe switches as no-ops
would lose half the art and let the auxiliary copies overwrite live code.

The [converter](../../codegen/tools/port-baddudes.mjs) reads the two DOS 3.3
catalogs independently. `Q` differs by side, and a letter such as `R` means
different things on the two disks. It takes the title `C`, font `J`, scores
from `B`, engine `E`/`F`, attract overlay `L` and play overlay `G` from Front.
The map/boss pairs are Front `R/X`, then Back `D/R`, `F/S`, `H/T`, `J/U`,
`L/V`, `N/W`. The only accepted images are 143,360 bytes each, DOS order:

| Side | SHA-256 |
| --- | --- |
| Front | `59b158efa9b0cdb8fb6ae12aa43c56c102ee8871436a324cd179d1671c285003` |
| Back | `a3423ce5093ce9a1d97f6883700180c8cc9cdab247a9815a661baaccdbc5513b` |

Four alternating auxiliary/main bytes encode seven four-bit pixels. The
converter keeps the seven positions in two hi-res bytes, with fewer colors.
It repacks the actors' column-major image and mask planes separately. Each
byte's spare bit carries the preceding dot, so the [blitter](../../codegen/patches/baddudes/video.s)
can shift a frame by one dot even when the preceding column is clipped. The
game still checks the original tile IDs and frame dimensions for collisions.

| 3RIC RAM | Use during play |
| --- | --- |
| `$0400-$17FF`, `$1800-$1FFF` | 40 x 128 background cache and 128 tiles; the cache replaces the installer and stages each new map |
| `$2000-$5FFF` | Two hi-res pages, each with its own dirty-rectangle list in the engine |
| `$6000-$89FF` | Shared frames 0-89, or title and attract code before play |
| `$8A00-$9DFF`, `$9E00-$A7FF` | Extra enemies or current boss, then up to eight 20 x 16 room maps |
| `$A800-$BFFF`, `$CF00` | Permanent engine and adapters, plus the [Seven Cities interrupt forwarder](../../codegen/patches/sevencities/resident.s) |
| Bank 1 `$DF00`, bank 2 `$D000-$DDFF` | Spawn list in bank 1; font, scanlines and sprite tables in bank 2 |
| Bank 2 `$DE00-$DFFF` and shared `$E000-$FFFF` | Attract/play overlay, game state and vectors |

The [loader](../../codegen/patches/baddudes/loader.s) checks the current ROM's
FAT32 entry points and NMI proxy. [File reads](../../codegen/patches/baddudes/io.s)
follow the FAT chain through the ROM routines used by `FLOAD`. The last byte
offset is inclusive; the adapter checks the directory size, final destination
and two rolling byte sums. This detects transfer errors, not malicious edits:
use only trusted card files. The overlay ends before `$FF00`, preserving live
state and the RAM vectors. [Input](../../codegen/patches/baddudes/input.s)
clocks both pads on VIA1 port B without starting paddle-timer NMIs.

## Reproduce

```powershell
pwsh web\build.ps1
node codegen\tools\port-baddudes.test.mjs
$env:BADDUDES_FRONT = "Bad Dudes - Front.DSK"
$env:BADDUDES_BACK = "Bad Dudes - Back.DSK"
node codegen\tools\port-baddudes.test.mjs
pwsh codegen\tools\port-ultima5.native.ps1 -Resident codegen\patches\sevencities\resident.s
```

The asset-free test boots a synthetic card, exercises both banks, clipped
sprites, dirty restoration, controls and error paths. The real-disk test
boots through DOS, defeats the first boss on pad 2 and loads stage 2 on
fragmented FAT32. A separate cold boot selects stage 7, uses pad 1 to reach
the helicopter, defeats the final boss and returns from the ending to attract
mode. Neither replay injects game state. Separate emulator runs reached every
boss room, checked speaker output and mute, and booted the generated folder
with 32 KiB clusters. The native test covers the shared interrupt handler,
not the full game. No continuous seven-stage run or physical-board trial.
Speaker pitch and delays use the 3RIC clock.
