; CASES.DAT: 24-bit byte offset POS, 16-bit ADDR and COUNT. All file
; bases are page aligned. Return with the caller's mapping and ZP intact.
        .org $cc00
first:  .res 4
pos:    .res 3
addr:   .res 2
count:  .res 2
write:  .byte 0
mode:   .byte 0
saved:  .res 16

; A/X = file page (lo/hi), Y = destination page, pages in COUNT+1.
load_pages:
        sta pos+1
        stx pos+2
        sty addr+1
        stz addr
        stz pos
        stz count
read:
        stz write
        bra begin
store:
        lda #1
        sta write
begin:
        cld
        ldx #15
save_zp:
        lda $b0,x
        sta saved,x
        dex
        bpl save_zp
        lda #$82
        ldx $fffa
        bne remember
        jsr RAM_MODE
remember:
        sta mode
        lda addr
        sta $bc
        lda addr+1
        sta $bd
next:
        lda count
        ora count+1
        bne sector
        ldx #15
restore:
        lda saved,x
        sta $b0,x
        dex
        bpl restore
        clc
        rts
sector:
        lda pos+1
        cmp #<PAGES
        lda pos+2
        sbc #>PAGES
        bcs invalid
        lda write
        beq allowed
        lda pos+1
        cmp #<WRITABLE
        lda pos+2
        sbc #>WRITABLE
        bcs allowed
invalid:
        bit $c082
        bit $c051
        bit $c054
        jsr $fe93
        jsr $fc58
        ldx #0
error:
        lda message,x
        beq stop
        ora #$80
        jsr $fded
        inx
        bra error
stop:   brk
message:.asciiz "CASES.DAT RANGE ERROR"
allowed:
        lda pos+2
        lsr a
        sta $b1
        lda pos+1
        ror a
        sta $b0
        clc
        adc first
        sta $b0
        lda $b1
        adc first+1
        sta $b1
        lda first+2
        adc #0
        sta $b2
        lda first+3
        adc #0
        sta $b3
        stz $b8
        lda #$c8
        sta $b9
        bit $c082
        jsr $e1b9
        jsr map_back
        lda pos+1
        and #1
        ora #$c8
        sta $bb
        stz $ba
        ldy pos
        sec
        lda $bc
        sbc pos
        sta $bc
        bcs transfer
        dec $bd
transfer:
        lda write
        bne put
        lda ($ba),y
        sta ($bc),y
        bra moved
put:
        lda ($bc),y
        sta ($ba),y
moved:
        lda count
        bne low
        dec count+1
low:    dec count
        iny
        beq page
        lda count
        ora count+1
        bne transfer
        bra done
page:
        inc $bd
        inc pos+1
        bne same
        inc pos+2
same:   inc $bb
        lda $bb
        cmp #$ca
        beq done
        lda count
        ora count+1
        bne transfer
done:
        sty pos
        lda write
        beq more
        bit $c082
        jsr $e21c
        jsr map_back
more:   jmp next
map_back:
        ldx mode
        lda $c000,x
        lda $c000,x
        rts
