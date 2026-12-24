; BRUN loads one file below BASIC. Relocate its page-aligned payload to
; $6000 and expose the RAM under BASIC, including across keyboard NMIs.
        .org $0800
        cld
        stz $00
        stz $01
        ldx #0
check:
        clc
        lda $00
rom_byte:
        adc $e100,x
        sta $00
        bcc next
        inc $01
next:
        inx
        bne check
        inc rom_byte+2
        lda rom_byte+2
        cmp #$f2
        bne check
        lda $00
        cmp #<ROM_SUM
        bne wrong
        lda $01
        cmp #>ROM_SUM
        bne wrong
        stz $cafe
        bit $c007
        ldy #PAGES
copy:
        lda $0900,x
        sta $6000,x
        inx
        bne copy
        inc copy+2
        inc copy+5
        dey
        bne copy
        jmp $6000
wrong:
        ldx #0
print:
        lda msg,x
        beq stop
        ora #$80
        jsr $fdf0
        inx
        bra print
stop:
        brk
msg:    .asciiz "LISA NEEDS 3RIC DOS ROM"
