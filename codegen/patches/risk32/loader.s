; RISK0800.PRG. Resolve the two files while ROM DOS is still visible.
; $C081 keeps ROM reads (including the NMI vector) while populating LC RAM.
OPEN_CD     = $ECEA
FIND_FILE   = $E9A0
SEEK_CL     = $E3EB
FAT_NAME    = $CD70
NEXT_CL     = $CC0C
FAT_SIZE    = $CC1C             ; sectors per FAT
PREV_CL     = $CC2C             ; cluster just resolved by SEEK_CL
SPC         = $CC32
PENDING     = $CC33
DIRENT      = $B8
LBA         = $B0
BUF         = $C800
PTR         = $00
SUM1        = $02
SUM2        = $03
NSECT       = $04
LIMIT       = $05
PRG_TAIL    = $09
GAME_TAIL   = $0D

        .org $0800
        cld
        sei
        bit $C082
        stz PTR
        lda #$D0
        sta PTR+1
        stz SUM1
        stz SUM2
        ldy #0
fingerprint:                    ; Fletcher sums of the reference $D000-$FFFF
        lda (PTR),y
        clc
        adc SUM1
        adc #0
        sta SUM1
        clc
        adc SUM2
        adc #0
        sta SUM2
        iny
        bne fingerprint
        inc PTR+1
        bne fingerprint
        lda SUM1
        cmp #$99
        bne bad_rom
        lda SUM2
        cmp #$05
        beq rom_ok
bad_rom:
        ldx #msg_rom-msgs
        bra fail
bad_game:
        ldx #msg_game-msgs
        bra fail
bad_save:
        ldx #msg_save-msgs
fail:
        bit $C082
        cli
print:
        lda msgs,x
        beq stop
        ora #$80
        jsr $FDF0
        inx
        bra print
stop:   brk

rom_ok:
        stz $CAFE
        bit $C007
        lda SPC
        beq bad_game
        dec a
        and SPC
        bne bad_game
        ldx #3
geometry:
        lda PREV_CL,x           ; BRUN left the launcher's final cluster here
        sta PRG_TAIL,x
        lda FAT_SIZE,x
        sta LIMIT,x
        dex
        bpl geometry
        ldx #7                  ; 128 four-byte entries per FAT sector
capacity:
        asl LIMIT
        rol LIMIT+1
        rol LIMIT+2
        rol LIMIT+3
        bcs bad_game
        dex
        bne capacity
        bit $C081
        bit $C081
        lda #>GAME_TABLE
        ldx #0
        ldy #GAME_SECTORS
        jsr map_file
        bcs bad_game
        ldx #3
remember:
        lda PREV_CL,x
        sta GAME_TAIL,x
        dex
        bpl remember
        lda #>SAVE_TABLE
        ldx #11
        ldy #SAVE_SECTORS
        jsr map_file
        bcs bad_save
        ; Two terminating FAT chains that intersect must share their tail.
        ldx #3
check_prg:
        lda PREV_CL,x
        cmp PRG_TAIL,x
        bne check_data
        dex
        bpl check_prg
        bra bad_save
check_data:
        ldx #3
check_tail:
        lda PREV_CL,x
        cmp GAME_TAIL,x
        bne install
        dex
        bpl check_tail
        jmp bad_save

install:
        ldx #0
copy_res:
        lda RES_IMAGE,x
        sta $CF00,x
        inx
        bne copy_res
        lda #$83
        sta LC_SOFT
        ldy #SHIM_PAGES
copy_src:
        lda SHIM_IMAGE,x
copy_dst:
        sta $E000,x
        inx
        bne copy_src
        inc copy_src+2
        inc copy_dst+2
        dey
        bne copy_src
        ldx #5
vectors:
        lda ram_vectors,x
        sta $FFFA,x
        dex
        bpl vectors
        bit $C083
        bit $C083

        ldx #0
        ldy #>BUF
        jsr READ_GAME
        ldx #7
check_game:
        lda BUF,x
        cmp game_tag,x
        bne wrong_game
        dex
        bpl check_game
        ldx #0
        ldy #>BUF
        jsr READ_SAVE
        ldx #7
check_save:
        lda BUF,x
        cmp save_tag,x
        bne wrong_save
        dex
        bpl check_save
        ldx #1
        ldy #>BUF
        jsr READ_SAVE
        ldx #0
check_names:                    ; one count and at most 15 characters per slot
        lda BUF,x
        ora BUF+256,x
        cmp #16
        bcs wrong_save
        txa
        clc
        adc #16
        tax
        bne check_names
        bra start
wrong_game:
        jmp bad_game
wrong_save:
        jmp bad_save

start:
        ldx #$FF
        txs
clear:
        stz $00,x
        stz $BF00,x
        stz $2A00,x             ; last four pages of the $2300 -> $B400 copy
        stz $2B00,x             ; extend beyond RISK.SYSTEM
        stz $2C00,x
        stz $2D00,x
        dex
        cpx #$FF
        bne clear
        lda #$60
        sta $BF98               ; 64K, no ProDOS /RAM cache
        jsr INIT
        jmp SYS

; A = high page of four parallel LBA arrays, X = name offset,
; Y = exact sector count. SEEK_CL takes NEXT_CL and returns the
; cluster's first LBA, sector count and the next (28-bit) FAT entry.
map_file:
        sta PTR+1
        stz PTR
        sty NSECT
        ldy #0
name_loop:
        lda names,x
        sta FAT_NAME,y
        inx
        iny
        cpy #11
        bne name_loop
        jsr OPEN_CD
        jsr FIND_FILE
        bcs invalid
        ldy #11
        lda (DIRENT),y
        and #$18                ; neither a directory nor a volume label
        bne invalid
        lda PTR+1
        cmp #>SAVE_TABLE
        bne check_size
        lda (DIRENT),y
        and #1                  ; SAVES.BIN must be writable
        bne invalid
check_size:
        ldy #28
        lda (DIRENT),y
        bne invalid
        iny
        lda NSECT
        asl a
        tax
        lda #0
        rol a
        iny
        cmp (DIRENT),y
        bne invalid
        dey
        txa
        cmp (DIRENT),y
        bne invalid
        ldy #31
        lda (DIRENT),y
        bne invalid
        ldy #26
        lda (DIRENT),y
        sta NEXT_CL
        iny
        lda (DIRENT),y
        sta NEXT_CL+1
        ldy #20
        lda (DIRENT),y
        sta NEXT_CL+2
        iny
        lda (DIRENT),y
        sta NEXT_CL+3
        bra cluster
invalid:
        sec
        rts
cluster:
        lda NEXT_CL+3
        cmp #$10
        bcs invalid
        cmp #$0F
        bne check_low
        lda NEXT_CL+2
        and NEXT_CL+1
        cmp #$FF
        bne seek
        lda NEXT_CL
        cmp #$F0
        bcs invalid
check_low:
        lda NEXT_CL+3
        ora NEXT_CL+2
        ora NEXT_CL+1
        bne seek
        lda NEXT_CL
        cmp #2
        bcc invalid
seek:
        ldx #0
        ldy #4
        sec
in_fat:
        lda NEXT_CL,x
        sbc LIMIT,x
        inx
        dey
        bne in_fat
        bcs invalid
        lda PTR
        cmp #1                  ; carry clear on first FAT read, set to reuse cache
        jsr SEEK_CL
sector:
        ldx #0
store:
        lda LBA,x
        sta (PTR)
        inc PTR+1
        inx
        cpx #4
        bne store
        lda PTR+1
        sec
        sbc #4
        sta PTR+1
        inc PTR
        lda PTR
        cmp NSECT
        beq last
        dec PENDING
        beq cluster
        inc LBA
        bne sector
        inc LBA+1
        bne sector
        inc LBA+2
        bne sector
        inc LBA+3
        bne sector
bad_chain:
        sec
        rts
last:
        lda NEXT_CL+3           ; SEEK_CL marks EOC by copying $F8..$FF here
        cmp #$F8
        bcc bad_chain
        clc
        rts

ram_vectors: .word NMI_ENTRY, RETURN_TO_DOS, IRQ_ENTRY
names:      .text "RISK    BINSAVES   BIN"
msgs:
msg_rom:    .byte $8D,"RISK NEEDS THE 3RIC ROM DOS",$8D,0
msg_game:   .byte $8D,"RISK.BIN MISSING OR INVALID",$8D,0
msg_save:   .byte $8D,"SAVES.BIN MISSING, INVALID OR READ ONLY",$8D,0
