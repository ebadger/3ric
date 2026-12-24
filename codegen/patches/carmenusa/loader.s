; CD CARMEN / BRUN CARM0800.PRG 0800
OPEN_CD     = $ECEA
FIND        = $E9A0
SEEK        = $E3EB
SD_READ     = $E1B9
NEXT        = $CC0C
SPC         = $CC32
FAT_NAME    = $CD70
BUFFER      = $C800
PTR         = $06
LIMIT       = $08
SUM         = $0A
LBA         = $B0
ENTRY       = $B8

        .org $0800
        sei
        cld
        stz PTR
        stz SUM
        stz SUM+1
        lda #$E1                ; ROM SD, FAT32, DOS and NMI proxy
        sta PTR+1
        ldy #0
checksum:
        lda (PTR),y
        clc
        adc SUM
        adc #0
        sta SUM
        clc
        adc SUM+1
        adc #0
        sta SUM+1
        iny
        bne checksum
        inc PTR+1
        lda PTR+1
        cmp #$F2
        bne checksum
        lda SUM
        cmp #SUM1
        bne bad_rom
        lda SUM+1
        cmp #SUM2
        beq install
bad_rom:
        ldx #rom_msg-messages
        bra fail
bad_data:
        ldx #data_msg-messages
        bra fail
bad_save:
        ldx #save_msg-messages
fail:
        lda messages,x
        beq stopped
        ora #$80
        jsr $FDF0
        inx
        bra fail
stopped:
        bra stopped

install:
        stz $CAFE
        bit $C007
copy:
        lda $0C00,y
        sta $CF00,y
        lda $0D00,y
        sta $B000,y
        lda $0E00,y
        sta $B100,y
        lda $0F00,y
        sta $B200,y
        lda $1000,y
        sta $B300,y
        lda $1100,y
        sta $B400,y
        lda $1200,y
        sta $B500,y
        lda $1300,y
        sta $B600,y
        lda $1400,y
        sta $B700,y
        iny
        bne copy
        lda SPC
        beq bad_data
        dec a
        and SPC
        bne bad_data
        stz PTR
        lda #>TABLE
        sta PTR+1
        ldx #0
        jsr map_file
        bcs bad_data
        ldx #save_file-files
        jsr map_file
        bcs bad_save
        jmp START_GAME

; Map one file into consecutive four-byte entries, even on a fragmented
; card. Only the first SEEK follows a directory read. Subsequent calls
; can reuse the FAT sector in $C800 until we read the file header.
map_file:
        stx which
        lda PTR
        sta header+1
        lda PTR+1
        sta header+2
        lda files+15,x
        sta LIMIT
        lda files+16,x
        sta LIMIT+1
        ldy #0
name_loop:
        lda files,x
        sta FAT_NAME,y
        inx
        iny
        cpy #11
        bne name_loop
        jsr OPEN_CD
        jsr FIND
        bcs invalid
        ldx which
        ldy #11
        lda (ENTRY),y
        cpx #0
        beq attributes
        bit #1                  ; raw writes must honor a read-only save file
        bne invalid
attributes:
        and #$18
        bne invalid
        ldy #$1C
size_loop:
        lda (ENTRY),y
        cmp files+11,x
        bne invalid
        inx
        iny
        cpy #$20
        bne size_loop
        ldy #$1A
        lda (ENTRY),y
        sta NEXT
        iny
        lda (ENTRY),y
        sta NEXT+1
        ldy #$14
        lda (ENTRY),y
        sta NEXT+2
        iny
        lda (ENTRY),y
        and #$0F
        sta NEXT+3
        clc
cluster:
        php
        lda NEXT+3
        cmp #$10
        bcs no_cluster
        ora NEXT+2
        ora NEXT+1
        bne seek_cluster
        lda NEXT
        cmp #2
        bcs seek_cluster
no_cluster:
        plp
invalid:
        sec
        rts
seek_cluster:
        plp
        jsr SEEK
        ldx SPC
sector:
        ldy #3
put:
        lda LBA,y
        sta (PTR),y
        dey
        bpl put
        clc
        lda PTR
        adc #4
        sta PTR
        bcc check_end
        inc PTR+1
check_end:
        cmp LIMIT
        bne more
        lda PTR+1
        cmp LIMIT+1
        beq check_header
more:
        inc LBA
        bne next_sector
        inc LBA+1
        bne next_sector
        inc LBA+2
        bne next_sector
        inc LBA+3
next_sector:
        dex
        bne sector
        sec
        bra cluster

check_header:
        lda NEXT+3
        cmp #$F8
        bcc invalid
        ldx #3
header:
        lda TABLE,x
        sta LBA,x
        dex
        bpl header
        stz ENTRY
        lda #>BUFFER
        sta ENTRY+1
        jsr SD_READ
        ldx which
        ldy #0
match:
        lda BUFFER,y
        cmp files+17,x
        bne invalid
        inx
        iny
        cpy #8
        bne match
        clc
        rts

which:  .byte 0
; 8.3 name, size in bytes, end of table, format marker
files:
        .byte "USA     DAT",0,<SAVE_HEADER,>SAVE_HEADER,0
        .word TABLE+SAVE_HEADER+SAVE_HEADER
        .byte "CARMEN01"
save_file:
        .byte "RECORDS SAV",0,<(END_PAGE-SAVE_HEADER),>(END_PAGE-SAVE_HEADER),0
        .word TABLE+END_PAGE+END_PAGE
        .byte "CARECS01"
messages:
rom_msg:  .asciiz "CARMEN: WRONG ROM"
data_msg: .asciiz "CARMEN: CHECK USA.DAT"
save_msg: .asciiz "CARMEN: CHECK RECORDS.SAV"
