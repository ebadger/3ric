; BRUN RISK0800.PRG 0800. Build a sector map for each file while the
; ROM still owns the upper address space. Write through to LC RAM.

RES_SRC      = $0C00
PAGE_SRC     = $0D00
SHIM_SRC     = $0E00
OPEN_CD      = $ECEA
FIND_ENTRY   = $E9A0
SEEK_CLUSTER = $E3EB
SD_READ      = $E1B9
DATA_START   = $CC04
FAT_NAME     = $CD70
NEXT_CL      = $CC0C
FAT_SECTORS  = $CC1C
LAST_CL      = $CC2C
SPC          = $CC32
PENDING      = $CC33
LBA          = $B0
DIRENT       = $B8
PTR          = $00
DST          = $02
SUM1         = $04
SUM2         = $05
INDEX        = $06
COUNT        = $07
CL_LIMIT     = $08
GAME_LAST    = $0C
VOL_SIZE     = $10
PART_SIZE    = $14

        .org $0800
        sei                     ; no valid IRQLOC until the game installs one
        cld
        stz PTR
        lda #$E1
        sta PTR+1
        stz SUM1
        stz SUM2
        ldy #0
checksum:
        lda (PTR),y             ; Fletcher, $E100-$F1FF: SD, FAT32 and NMI proxy
        clc
        adc SUM1
        adc #0
        sta SUM1
        clc
        adc SUM2
        adc #0
        sta SUM2
        iny
        bne checksum
        inc PTR+1
        lda PTR+1
        cmp #$F2
        bne checksum
        lda SUM1
        cmp #$56
        bne bad_rom
        lda SUM2
        cmp #$E8
        bne bad_rom
        lda SPC
        beq bad_game
        dec a
        and SPC
        bne bad_game
        ldx #3
fat_size:
        lda FAT_SECTORS,x
        sta CL_LIMIT,x
        dex
        bpl fat_size
        ldx #7                  ; 128 cluster entries per FAT sector
fat_entries:
        asl CL_LIMIT
        rol CL_LIMIT+1
        rol CL_LIMIT+2
        rol CL_LIMIT+3
        bcs bad_game
        dex
        bne fat_entries
        jsr volume_limit
        bcs bad_game

        stz $CAFE               ; the NMI proxy must return with BASIC off
        bit $C007
        bit $C081
        bit $C081
        stz $DFFF               ; bank 2, later replaced by the graphics code
        bit $C089
        bit $C089
        lda #SIG_BANK1
        sta $DFFF
        ldx #0
        lda #GAME_BLOCKS
        ldy #>GAME_MAP
        jsr map_file
        bcs bad_game
        ldx #3
remember:
        lda LAST_CL,x
        sta GAME_LAST,x
        dex
        bpl remember
        ldx #11
        lda #SAVE_BLOCKS
        ldy #>SAVE_MAP
        jsr map_file
        bcs bad_saves
        ldx #3                  ; intersecting FAT chains share the same tail
distinct:
        lda LAST_CL,x
        cmp GAME_LAST,x
        bne install
        dex
        bpl distinct
        bra bad_saves

bad_rom:
        ldx #rom_msg-msgs
        bra fail
bad_game:
        ldx #game_msg-msgs
        bra fail
bad_saves:
        ldx #save_msg-msgs
fail:
        bit $C082
        phx
        jsr $FE93
        plx
print:
        lda msgs,x
        beq stop
        ora #$80
        jsr $FDED
        inx
        bra print
stop:   brk

install:
        ldx #0
copy_page:
        lda RES_SRC,x
        sta $CF00,x
        lda PAGE_SRC,x
        sta $BF00,x
        inx
        bne copy_page
        stz PTR
        stz DST
        lda #>SHIM_SRC
        sta PTR+1
        lda #$E0
        sta DST+1
        ldx #SHIM_PAGES
        ldy #0
copy_body:
        lda (PTR),y
        sta (DST),y
        iny
        bne copy_body
        inc PTR+1
        inc DST+1
        dex
        bne copy_body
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
        bit $C08B
        bit $C08B
        jsr START_GAME          ; returns only for bad file contents
        bcs bad_saves
        bra bad_game

; A = sectors, X = 8.3 name offset, Y = first of four LBA byte planes.
; SEEK_CLUSTER returns the first sector in $B0-$B3 and follows the FAT
; into NEXT_CL. Carry set reuses the FAT sector in $C800 if still current.
map_file:
        sta COUNT
        stz PTR
        sty PTR+1
        stz INDEX
        ldy #0
name_loop:
        lda names,x
        sta FAT_NAME,y
        inx
        iny
        cpy #11
        bne name_loop
        jsr OPEN_CD
        jsr FIND_ENTRY
        bcs invalid
        ldy #11
        lda (DIRENT),y
        and #$18                ; directory or volume label
        bne invalid
        lda PTR+1
        cmp #>SAVE_MAP
        bne check_size
        lda (DIRENT),y
        and #1                  ; SAVES.DAT must be writable
        bne invalid
check_size:
        ldy #$1F                ; byte length must be exactly COUNT * 512
        lda (DIRENT),y
        bne invalid
        dey
        lda (DIRENT),y
        lsr a
        bne invalid
        dey
        lda (DIRENT),y
        ror a
        bcs invalid
        cmp COUNT
        bne invalid
        dey
        lda (DIRENT),y
        bne invalid
        ldy #$1A
        lda (DIRENT),y
        sta NEXT_CL
        iny
        lda (DIRENT),y
        sta NEXT_CL+1
        ldy #$14
        lda (DIRENT),y
        sta NEXT_CL+2
        iny
        lda (DIRENT),y
        and #$0F
        sta NEXT_CL+3
        bra cluster
invalid:
        sec
        rts
cluster:
        ldx #3
in_fat:
        lda NEXT_CL,x
        cmp CL_LIMIT,x
        bcc in_range
        bne invalid
        dex
        bpl in_fat
        bra invalid
in_range:
        lda NEXT_CL+3
        cmp #$10                ; ROM expands end-of-chain to $F8-$FF
        bcs invalid
        cmp #$0F
        bne low_cluster
        lda NEXT_CL+1
        and NEXT_CL+2
        cmp #$FF
        bne low_cluster
        lda NEXT_CL
        cmp #$F0
        bcs invalid
low_cluster:
        lda NEXT_CL+3
        ora NEXT_CL+2
        ora NEXT_CL+1
        bne seek
        lda NEXT_CL
        cmp #2
        bcc invalid
seek:
        lda INDEX
        cmp #1                  ; force a fresh FAT read for the first cluster
        jsr SEEK_CLUSTER
        ldy INDEX
sector:
        ldx #0
plane:
        lda LBA,x
        sta (PTR),y
        inc PTR+1
        inx
        cpx #4
        bne plane
        sec
        lda PTR+1
        sbc #4
        sta PTR+1
        iny
        cpy COUNT
        beq last
        dec PENDING
        beq next
        inc LBA
        bne sector
        inc LBA+1
        bne sector
        inc LBA+2
        bne sector
        inc LBA+3
        bne sector
        bra bad_chain
next:   sty INDEX
        jmp cluster
last:   lda NEXT_CL+3
        cmp #$F8
        bcc bad_chain
        clc
        rts
bad_chain:
        sec
        rts

; The last FAT sector can describe clusters beyond the volume. Read the
; same first type-$0C partition as fat32_init (the ROM doesn't retain its
; extent). Limit the map to full clusters before the FAT32 volume end.
volume_limit:
        ldx #3
zero_lba:
        stz LBA,x
        dex
        bpl zero_lba
        stz DIRENT
        lda #$C8
        sta DIRENT+1
        jsr SD_READ
        ldx #0
partition:
        lda $C9C2,x
        cmp #$0C
        beq partition_found
        txa
        clc
        adc #16
        tax
        cpx #64
        bcc partition
        rts                     ; carry set: no FAT32 partition
partition_found:
        ldy #0
copy_part:
        lda $C9C6,x
        sta LBA,y
        lda $C9CA,x
        sta PART_SIZE,y
        inx
        iny
        cpy #4
        bne copy_part
        jsr SD_READ
        sec
        ldx #0
        ldy #4
fits:
        lda PART_SIZE,x
        sbc $C820,x             ; BPB_TotSec32
        inx
        dey
        bne fits
        bcc bad_volume
        clc
        ldx #0
        ldy #4
volume_end:
        lda LBA,x
        adc $C820,x
        sta VOL_SIZE,x
        inx
        dey
        bne volume_end
        bcs bad_volume
        sec
        ldx #0
        ldy #4
data_sectors:
        lda VOL_SIZE,x
        sbc DATA_START,x
        sta VOL_SIZE,x
        inx
        dey
        bne data_sectors
        bcc bad_volume
        lda SPC
divide:
        lsr a
        bcs first_cluster
        lsr VOL_SIZE+3
        ror VOL_SIZE+2
        ror VOL_SIZE+1
        ror VOL_SIZE
        bra divide
first_cluster:
        clc
        ldx #0
        ldy #4
        lda #2                  ; data cluster numbers start at 2
add_two:
        adc VOL_SIZE,x
        sta VOL_SIZE,x
        lda #0
        inx
        dey
        bne add_two
        bcs bad_volume
        ldx #3
lower_limit:
        lda CL_LIMIT,x
        cmp VOL_SIZE,x
        bcc bounded
        bne use_volume
        dex
        bpl lower_limit
        bra bounded
use_volume:
        ldx #3
set_limit:
        lda VOL_SIZE,x
        sta CL_LIMIT,x
        dex
        bpl set_limit
bounded:
        clc
        rts
bad_volume:
        sec
        rts

names:      .text "RISK    BINSAVES   DAT"
msgs:
rom_msg:    .asciiz "RISK NEEDS THE 3RIC ROM DOS"
game_msg:   .asciiz "RISK.BIN MISSING OR INVALID"
save_msg:   .asciiz "CHECK SAVES.DAT AND WRITE ACCESS"
