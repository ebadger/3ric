; STARTUP's $0E98 dispatch always uses the same MLI parameter blocks.
; Enter from main RAM with ROM visible. The $BF00 stubs restore the ROM.
        .org $d000
start:
        lda #24
        sta COUNT+1
        lda #<BOOT
        ldx #>BOOT
        ldy #8
        jsr LOAD_PAGES
        ldx #stub_end-stubs-1
install:
        lda stubs,x
        sta $bf00,x
        dex
        bpl install
        stz $bf91
        stz $8c80
        jmp $bf26

stubs:
        bit $c083
        bit $c083
        jsr mli
        bit $c082
        cmp #0
        jmp $0e9e
        bit $c083               ; $BF11: AUXMOVE with carry = main to aux
        bit $c083
        jsr auxmove
        bit $c082
        rts
        .res 2
        bit $c082               ; $BF20: quit
        jmp ($fffc)
        bit $c082               ; $BF26: launch
        lda #$c3
        sta $2058
        lda #$b4
        sta $2059
        stz $205a
        lda #$58
        ldx #$20
        jsr $1500
        ldx #$44
        lda #$12
        jsr $1520
        jmp $4400
stub_end:

auxmove:
        php
        cld
        sec
        lda $3e
        sbc $3c
        sta COUNT
        lda $3f
        sbc $3d
        sta COUNT+1
        inc COUNT
        bne direction
        inc COUNT+1
direction:
        plp
        bcc from_aux
        lda $3c
        sta ADDR
        lda $3d
        sta ADDR+1
        lda $42
        sta POS
        lda $43
        jsr aux_pos
        jmp STORE
from_aux:
        lda $42
        sta ADDR
        lda $43
        sta ADDR+1
        lda $3c
        sta POS
        lda $3d
        jsr aux_pos
        jmp READ
aux_pos:
        clc
        adc #<AUX
        sta POS+1
        lda #>AUX
        adc #0
        sta POS+2
        rts

mli:
        phx
        phy
        lda $0e9b
        cmp #$c8
        beq open
        cmp #$cc
        beq close
        cmp #$ce
        beq seek
        cmp #$d1
        beq eof
        cmp #$ca
        beq move
        cmp #$cb
        beq move
        lda #1
        bra finish
close:  stz opened
ok:     lda #0
finish:
        ply
        plx
        rts
eof:
        lda size
        sta $0fb8
        lda size+1
        sta $0fb9
        stz $0fba
        bra ok
seek:
        lda $0fb0
        bne range
        lda $0fae
        sta mark
        lda $0faf
        sta mark+1
        bra ok
range:  lda #$4d
        bra finish
move:   jmp transfer

; Match the last path component, including /C4/... on the original disk.
open:
        ldx $8d00
        stx length
scan:
        beq base
        lda $8d00,x
        cmp #$2f
        beq base
        dex
        bra scan
base:   stx name_at
        sec
        lda length
        sbc name_at
        sta length
        lda #<files
        sta entry+1
        lda #>files
        sta entry+2
find:
        ldy #0
        jsr entry
        beq missing
        cmp length
        bne advance
        ldx name_at
match:
        iny
        inx
        jsr entry
        cmp $8d00,x
        bne advance
        cpy length
        bne match
        ldy #8
        ldx #0
fields:
        jsr entry
        sta origin,x
        inx
        iny
        cpx #4
        bne fields
        stz mark
        stz mark+1
        lda #1
        sta opened
        sta $0fa1
        jmp ok
advance:
        clc
        lda entry+1
        adc #12
        sta entry+1
        bcc find
        inc entry+2
        bra find
missing:
        lda #$46
        jmp finish
entry:  lda files,y
        rts

bad_ref:
        lda #$43
        jmp finish
at_end:
        lda #$4c
        jmp finish
transfer:
        stz $0fa8
        stz $0fa9
        lda opened
        beq bad_ref
        sec
        lda size
        sbc mark
        sta COUNT
        lda size+1
        sbc mark+1
        sta COUNT+1
        bcc at_end
        ora COUNT
        beq at_end
        lda $0fa6
        cmp COUNT
        lda $0fa7
        sbc COUNT+1
        bcs ready
        lda $0fa6
        sta COUNT
        lda $0fa7
        sta COUNT+1
ready:
        lda $0fa4
        sta ADDR
        lda $0fa5
        sta ADDR+1
        lda mark
        sta POS
        clc
        lda mark+1
        adc origin
        sta POS+1
        lda origin+1
        adc #0
        sta POS+2
        clc
        lda COUNT
        sta $0fa8
        adc mark
        sta mark
        lda COUNT+1
        sta $0fa9
        adc mark+1
        sta mark+1
        lda $0e9b
        cmp #$cb
        beq save
        jsr READ
        jmp ok
save:   jsr STORE
        jmp ok
origin: .word 0
size:   .word 0
mark:   .word 0
opened: .byte 0
name_at:.byte 0
length: .byte 0
