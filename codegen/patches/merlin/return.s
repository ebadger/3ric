; The DOS prompt runs with RAM visible, but dispatches BSAVE into the
; $9000-$BFFF copy of the BASIC bank. Rebuild that copy after Merlin.
; This whole path, including the return PC from user code, must stay
; outside that window even if the program selected BASIC before RTS.
        .org $CFB0
call:
        jsr $FFFF
dos:
        sei
        cld
        bit $C082
        stz $CAFE
        ldx #0
copy:
        inc $CAFE               ; keep ROM selected through a keyboard NMI
        bit $C006
read:
        lda $9000,x
        dec $CAFE
        bit $C007
write:
        sta $9000,x
        inx
        bne copy
        inc read+2
        inc write+2
        lda read+2
        cmp #$C0
        bne copy
        jsr $FE89
        jsr $ED27               ; DOS command collector
        jsr $ED32
        cli
        jmp $EDE7               ; prompt without remounting the card
