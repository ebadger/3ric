; BRUN MER0800.PRG 0800. Install both $D000 banks with ROM still
; visible for interrupts, then enter EXEC in high main RAM.
        .org $0800
        sei
        cld
        ; FAT32 internals and the interrupt proxy are ROM-specific.
        stz $06
        lda #$D0
        sta $07
        stz $08
        stz $09
        ldy #0
sum:
        clc
        lda ($06),y
        adc $08
        sta $08
        clc
        adc $09
        sta $09
        iny
        bne sum
        inc $07
        bne sum
        lda $08
        cmp #$42
        bne bad
        lda $09
        cmp #$E0
        beq install
bad:
        lda msg,y
        beq stop
        ora #$80
        jsr $FDED
        iny
        bra bad
stop:
        brk
msg:    .asciiz "MERLIN: WRONG 3RIC ROM"
install:
        stz $CAFE
        bit $C007
        ldx #0
copy_irq:
        lda $0900,x
        sta $CF00,x
        inx
        bne copy_irq
        lda #$0A
        ldy #$B2
        ldx #12
        jsr copy
        bit $C089
        bit $C089
        lda #$16
        ldy #$D0
        ldx #16
        jsr copy
        bit $C081
        bit $C081
        lda #$26
        ldy #$D0
        ldx #40
        jsr copy
        lda #$F8
        ldy #$F8
        ldx #8
        jsr copy
        ldx #$31
tail:
        lda $4E00,x
        sta $F800,x
        dex
        bpl tail
        stz $FFFA
        lda #$CF
        sta $FFFB
        lda #<IRQ
        sta $FFFE
        lda #>IRQ
        sta $FFFF
        bit $C082
        jmp START

copy:
        sta $07
        sty $09
        stz $06
        stz $08
        ldy #0
next:
        lda ($06),y
        sta ($08),y
        iny
        bne next
        inc $07
        inc $09
        dex
        bne next
        rts
