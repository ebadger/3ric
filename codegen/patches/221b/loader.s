; CD BAKER, BRUN 221B0800.PRG 0800. The converter fills the three images.
SRC     = $00
DST     = $02
SIG_LEN = 11                    ; through JMP $B6A9 in the ROM NMI proxy

        .org $0800
        sei
        cld
        ldx #$FF
        txs
        bit $C082
        stz $CAFE
        bit $C007

        ldx #0                  ; [ROM address, SIG_LEN bytes] records
check:
        lda signatures,x
        sta SRC
        lda signatures+1,x
        beq install
        sta SRC+1
        ldy #0
compare:
        lda (SRC),y
        cmp signatures+2,x
        bne wrong_rom
        inx
        iny
        cpy #SIG_LEN
        bne compare
        inx
        inx
        bra check
wrong_rom:
        ldy #0
print:
        lda message,y
        beq stop
        ora #$80
        jsr $FDF0
        iny
        bra print
stop:   brk
message: .asciiz "221B: WRONG ROM"

install:
        stz SRC
        lda #>resident_image
        sta SRC+1
        stz DST
        lda #$CF
        ldx #1
        jsr pages
        lda #$B8
        ldx #8
        jsr pages
        lda #$A8
        sta DST
        lda #$64
        ldx #$45                ; KMA1-4 + padding into the setup text buffer
        jsr pages
        jmp $69C5               ; after HELLO and KMA1's loads of KMA2-4

pages:  sta DST+1
        ldy #0
copy:   lda (SRC),y
        sta (DST),y
        iny
        bne copy
        inc SRC+1
        inc DST+1
        dex
        bne copy
        rts

signatures:     .res 67         ; five records + zero address
        .res $0900-*
resident_image: .res $100
shim_image:     .res $800
game_image:     .res $4500
