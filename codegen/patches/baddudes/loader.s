; DUDE0800.PRG. Install the permanent part before the room cache takes $0800.
        .org $0800
        sei
        cld
        ldx #$FF
        txs
        bit $C082
        ldx #7
check_rom:
        lda $ECEA,x
        cmp open_cd,x
        bne wrong_rom
        lda $E9A0,x
        cmp find_entry,x
        bne wrong_rom
        lda $E7B4,x
        cmp open_entry,x
        bne wrong_rom
        lda $EB69,x
        cmp read_part,x
        bne wrong_rom
        dex
        bpl check_rom
        ldx #10
check_nmi:
        lda $F1BB,x
        cmp proxy,x
        bne wrong_rom
        dex
        bpl check_nmi
        bra install
wrong_rom:
        ldx #0
rom_message:
        lda warning,x
        beq stopped
        ora #$80
        sta $0400,x
        inx
        bra rom_message
stopped:
        bra stopped
warning: .asciiz "BAD DUDES NEEDS THE 3RIC DOS ROM"

install:
        jsr $FC58
        ldx #0
loading:
        lda welcome,x
        ora #$80
        sta $052E,x
        inx
        cpx #welcome_end-welcome
        bne loading
        stz $CAFE              ; NMI proxy must return with BASIC disabled
        bit $C007
        ldy #0
copy_low:
        lda $0A00,y
        sta $0300,y
        lda $0B00,y
        sta $CF00,y
        iny
        bne copy_low
        ldx #$18
copy_engine:
        lda $0C00,y
        sta $A800,y
        iny
        bne copy_engine
        inc copy_engine+2
        inc copy_engine+5
        dex
        bne copy_engine

        lda $C089
        lda $C089
        lda #$A5               ; Seven Cities resident's bank-1 signature
        sta $DFFF
        lda $C081
        lda $C081              ; ROM reads, bank-2 writes until vectors are safe
        lda #$24
        ldy #$D0
        ldx #$0E
        jsr COPY_PAGES
        stz $DFFF
        ldx #0
clear_state:
        stz $FF00,x
        inx
        bne clear_state
        lda #<NMI_ENTRY
        sta $FFFA
        lda #>NMI_ENTRY
        sta $FFFB
        lda $FFFC
        sta $FFFC
        lda $FFFD
        sta $FFFD
        lda #<IRQ_ENTRY
        sta $FFFE
        lda #>IRQ_ENTRY
        sta $FFFF
        bit $C010
        lda $C083
        lda $C083
        jmp $A827
welcome:
        .byte "LOADING BAD DUDES FROM SD..."
welcome_end:
