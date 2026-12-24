; BRUN from a subdirectory. Resolve CASES.DAT once, before borrowing the
; DOS command workspace. The resident uses only the ROM sector primitives.
        .org $0800
        cld
        stz $cafe
        bit $c007
        stz $00
        lda #$e1
        sta $01
        stz $02
        stz $03
        ldy #0
fingerprint:
        lda ($00),y
        clc
        adc $02
        adc #0
        sta $02
        clc
        adc $03
        adc #0
        sta $03
        iny
        bne fingerprint
        inc $01
        lda $01
        cmp #$f3
        bne fingerprint
        lda $02
        cmp #SUM1
        bne bad_rom
        lda $03
        cmp #SUM2
        bne bad_rom
        ldx #10
name_loop:
        lda filename,x
        sta $cd70,x
        dex
        bpl name_loop
        jsr $ecea               ; fat32_open_cd
        jsr $e9a0               ; fat32_finddirent
        bcs bad_file
        ldy #11
        lda ($b8),y
        and #$19                ; reject read-only, label, directory
        bne bad_file
        ldy #28
size_loop:
        lda ($b8),y
        cmp expected-28,y
        bne bad_file
        iny
        cpy #32
        bne size_loop
        jsr $e7b4               ; opendirent maps the first cluster
        ldx #3
base_loop:
        lda $b0,x
        sta base_lba,x
        dex
        bpl base_loop
        bra chain
bad_rom:
        ldx #0
        bra fail
bad_file:
        ldx #file_error-messages
        bra fail
bad_chain:
        ldx #chain_error-messages
fail:
        phx
        jsr $fe93
        plx
print_error:
        lda messages,x
        beq halt
        ora #$80
        jsr $fded
        inx
        bra print_error
halt:   brk

; Compare each link with the preceding cluster + 1, including the
; expected chain length. $C800 still holds the FAT sector, so use SEC.
chain:
        sec
        lda left
        sbc $cc32
        sta left
        lda left+1
        sbc #0
        sta left+1
        bcc last
        ora left
        beq last
        ldx #0
        ldy #4
        sec
next_byte:
        lda $cc2c,x
        adc #0
        php
        cmp $cc0c,x
        bne bad_link
        plp
        inx
        dey
        bne next_byte
        sec
        jsr $e3eb
        bra chain
bad_link:
        plp
        bra bad_chain
last:
        lda $cc0f
        cmp #$f8
        bcc bad_chain
        ldx #3
first_sector:
        lda base_lba,x
        sta $b0,x
        dex
        bpl first_sector
        stz $b8
        lda #$c8
        sta $b9
        jsr $e1b9
        ldx #15
compare:
        lda $c800,x
        cmp signature,x
        bne bad_file
        dex
        bpl compare

        ldx #0
install:
        lda io_image,x
        sta $cc00,x
        lda io_image+$100,x
        sta $cd00,x
        lda interrupts,x
        sta $cf00,x
        inx
        bne install
        ldx #3
set_base:
        lda base_lba,x
        sta FIRST,x
        dex
        bpl set_base
        bit $c089               ; establish the NMI bank signatures before
        bit $c089               ; either bank becomes visible for reads
        stz $dfff
        bit $c081
        bit $c081
        lda #<NMI_ENTRY
        sta $fffa
        lda #>NMI_ENTRY
        sta $fffb
        lda $fffc
        sta $fffc
        lda $fffd
        sta $fffd
        lda #<IRQ_ENTRY
        sta $fffe
        lda #>IRQ_ENTRY
        sta $ffff
        lda #1
        sta $dfff
        bit $c083
        bit $c083
        ldx #DRIVER_PAGES
        ldy #0
copy:
        lda driver,y
put:    sta DRIVER_ORG,y
        iny
        bne copy
        inc copy+2
        inc put+2
        dex
        bne copy
        ldx #$ff
        txs
        jmp START

left:       .word SECTORS
base_lba:   .res 4
filename:   .byte "CASES   DAT"
messages:   .asciiz "WRONG ROM"
file_error: .asciiz "CHECK CASES.DAT"
chain_error:.asciiz "CASES.DAT NOT CONTIGUOUS"
expected:   .byte 0,<PAGES,>PAGES,0
signature:
