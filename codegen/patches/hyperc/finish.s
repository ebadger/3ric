        .org $CF00
        lda #0
        sta $B0
        sta $B2
        lda #$40
        sta $B1
        lda #8
        sta $B3
        ldx #$18
        ldy #0
copy:
        lda ($B0),y
        sta ($B2),y
        iny
        bne copy
        inc $B1
        inc $B3
        dex
        bne copy
        jmp $0800
