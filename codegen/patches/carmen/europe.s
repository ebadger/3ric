; Preserve B's dispatch table and text copier. All operations enter and
; leave with bank 2 selected, except the original bank-1 text lookup.
        .org $1b00
        jmp file
        jmp intro
        jmp headquarters
        jmp city
        jmp picture
        jmp save_g
        jmp save_f
        jmp save_h
        jmp text_copy

start:
        bit $c08b
        bit $c08b
        lda #16
        sta COUNT+1
        lda #<ALT
        ldx #>ALT
        ldy #$d0
        jsr LOAD_PAGES
        bit $c083
        bit $c083
        lda #<BANK
        sta POS+1
        lda #>BANK
        sta POS+2
        lda #$d0
        sta ADDR+1
        lda #$fa
        sta COUNT
        lda #$2f
        sta COUNT+1
        jsr READ
        lda #$4c
        sta $dc1f
        lda #<overlay
        sta $dc20
        lda #>overlay
        sta $dc21
        lda #1
        sta COUNT+1
        lda #<INIT
        ldx #>INIT
        ldy #$24
        jsr LOAD_PAGES
        bit $c050
        bit $c052
        bit $c055
        bit $c057
        ldy #3
        jsr file
        ldy #4
        jsr file
        jsr $2400
intro:
        ldy #6
        jsr file
        ldy #5
        jsr file
        jmp $6000
headquarters:
        ldy #0
        jsr overlay
        ldy #1
        jsr overlay
        ldy #2
        jsr overlay
        ldy #3
        jsr overlay
        jmp $6000
file:
        cpy #21
        beq scores
        cpy #19
        beq clues
        cpy #5
        bcc settings
        tya
        clc
        adc #6
        tay
        bra overlay
settings:
        tya
        clc
        adc #11
        tay
        bra overlay
clues:  ldy #13
        bra overlay
scores: ldy #16
overlay:
        jsr setup
        jsr READ
        ldy #0
        ldx #0
        clc
        rts
save_f: ldy #14
        bra save
save_g: ldy #15
        bra save
save_h: ldy #16
save:   jsr setup
        jmp STORE
setup:
        tya
        asl a
        asl a
        tax
        lda modules,x
        sta POS+1
        lda modules+1,x
        sta POS+2
        lda modules+2,x
        sta ADDR+1
        lda modules+3,x
        sta COUNT+1
        stz ADDR
        stz POS
        stz COUNT
        rts
city:
        jsr picture
        ldx city_no
        inx
        inx
        inx
        inx
        lda #$76
        bra part
picture:
        cmp #32
        bcc first_page
        ldx #>(cities+256)
        bra patch_table
first_page:
        ldx #>cities
patch_table:
        stx city_page+2
        asl a
        asl a
        asl a
        tax
        stx city_no
        lda #$12
part:   sta ADDR+1
        ldy #0
copy:
city_page:
        lda cities,x
        sta params,y
        inx
        iny
        cpy #4
        bne copy
        lda params
        sta POS+1
        lda params+1
        sta POS+2
        lda params+2
        sta COUNT
        lda params+3
        sta COUNT+1
        stz ADDR
        stz POS
        jmp READ
city_no:.byte 0
params: .res 4
        .res $1e10-*
