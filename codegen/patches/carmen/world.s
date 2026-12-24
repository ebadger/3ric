; Replace the four Disk II entry vectors in the snapshot's banked RAM.
        .org $f000
        rts
        nop
        nop
        jmp track
        rts
        nop
        nop
        rts
track:
        sta ADDR+1
        stz ADDR
        stz POS
        stz COUNT
        lda #16
        sta COUNT+1
        txa
        asl a
        asl a
        asl a
        asl a
        sta POS+1
        txa
        lsr a
        lsr a
        lsr a
        lsr a
        sta POS+2
        clc
        lda POS+1
        adc #<DISK
        sta POS+1
        lda POS+2
        adc #>DISK
        sta POS+2
        jmp READ

; The two roster requests use DOS RWTS, not the track reader. The caller
; still saves its zero page in $F600 and restores it after the transfer.
roster:
        lda #<DISK
        clc
        adc #$20
        adc $9974
        sta POS+1
        lda #>DISK
        adc #2
        sta POS+2
        stz POS
        stz ADDR
        lda $9978
        sta ADDR+1
        stz COUNT
        lda #1
        sta COUNT+1
        jmp STORE

start:
        bit $c050
        bit $c052
        bit $c054
        bit $c057
        lda #32
        sta COUNT+1
        lda #<TITLE
        ldx #>TITLE
        ldy #$20
        jsr LOAD_PAGES
        lda #$60
        sta COUNT+1
        lda #<(SNAP+$60)
        ldx #>(SNAP+$60)
        ldy #$60
        jsr LOAD_PAGES
        lda #$20
        sta COUNT+1
        lda #<(SNAP+$d0)
        ldx #>(SNAP+$d0)
        ldy #$d0
        jsr LOAD_PAGES
        bit $c08b
        bit $c08b
        lda #$10
        sta COUNT+1
        lda #<(SNAP+$c0)
        ldx #>(SNAP+$c0)
        ldy #$d0
        jsr LOAD_PAGES
        bit $c083
        bit $c083
        lda #<(SNAP+$f8)
        sta POS+1
        lda #>(SNAP+$f8)
        sta POS+2
        lda #$f8
        sta ADDR+1
        lda #$fa
        sta COUNT
        lda #7
        sta COUNT+1
        jsr READ
        lda #$18
        sta COUNT+1
        lda #<(SNAP+8)
        ldx #>(SNAP+8)
        ldy #8
        jsr LOAD_PAGES
        lda #1
        sta COUNT+1
        lda #<SNAP
        ldx #>SNAP
        ldy #$40
        jsr LOAD_PAGES
        ldx #0
zp:     lda $4000,x
        sta $00,x
        inx
        bne zp
        lda #<roster
        sta $99b7
        lda #>roster
        sta $99b8
key:    lda $c000
        bpl key
        bit $c010
        jmp $61bf               ; game's title-key handler
