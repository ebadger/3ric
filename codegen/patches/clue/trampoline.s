; Main-RAM side of the Clue disk shim.
;
; The MLI body lives in language-card RAM at $E000, which disappears while
; the ROM's SD routines run. These two calls map ROM, do the transfer, and
; map bank 2 again so the body can continue. LC_SOFT tells the NMI resident
; which mapping to put back if a non-keyboard NMI lands inside the transfer.
;
; The new-game menu zeros $0800-$0FFF (then restores only $0FF0-$0FFF), so
; this cannot live there. $CFA0 is above the resident and below the disk
; state at $CFF0, and it stays visible while ROM is mapped.

LC_SOFT     = $CFF9
SD_READ     = $E1B9
SD_WRITE    = $E21C

        .org $CFA0

read_card:
        lda #$82
        sta LC_SOFT
        bit $C082
        bit $C082
        jsr SD_READ
        lda #$83
        sta LC_SOFT
        bit $C083
        bit $C083
        rts

write_card:
        lda #$82
        sta LC_SOFT
        bit $C082
        bit $C082
        jsr SD_WRITE
        lda #$83
        sta LC_SOFT
        bit $C083
        bit $C083
        rts

tramp_end:
