; Music Construction Set '85. Replace Disk II RWTS, not the MCS file manager.
; The original caller at $B79E passes the IOB at $B486 and masks IRQs.
IOB     = $B486
MAP     = $B800
BUFFER  = $C800
READ    = $E1B9
WRITE   = $E21C
LBA     = $B0
BUF     = $B8
NEXT    = $CC0C
SPC     = $CC32
PTR     = $80

        .org $BC60              ; first byte beyond the 280-entry map
; The ROM SD and FAT32 calls are internal addresses. Compare two running
; sums of $E100-$EDFF against the supported build before using any of them.
check_rom:
        stz PTR
        lda #$E1
        sta PTR+1
        stz sum
        stz sum2
        ldy #0
rom_byte:
        lda (PTR),y
        clc
        adc sum
        sta sum
        clc
        adc sum2
        sta sum2
        iny
        bne rom_byte
        inc PTR+1
        lda PTR+1
        cmp #$EE
        bne rom_byte
        lda sum
        cmp #ROM_SUM
        bne wrong_rom
        lda sum2
        cmp #ROM_SUM2
        bne wrong_rom
        rts
wrong_rom:
        ldx #0
show_rom:
        lda rom_message,x
        beq stop_rom
        ora #$80
        sta $0400,x
        inx
        bra show_rom
stop_rom:
        bit $C051
        bra stop_rom
rom_message: .asciiz "MCS: WRONG 3RIC ROM"
sum:    .byte 0
sum2:   .byte 0

; One 512-byte FAT sector holds 128 links. Reject references beyond the
; mounted FAT before letting seekcluster issue a sector read.
in_fat:
        lda NEXT
        asl a
        lda NEXT+1
        rol a
        sta fat_index
        lda NEXT+2
        rol a
        sta fat_index+1
        lda NEXT+3
        rol a
        sta fat_index+2
        lda $CC1F
        bne fits
        ldx #2
compare:
        lda fat_index,x
        cmp $CC1C,x
        bne compared
        dex
        bpl compare
        sec
compared:
        rts
fits:
        clc
        rts
fat_index: .res 3

        .res $BD00-*
rwts:
        cmp #>IOB
        bne error
        cpy #<IOB
        beq command
error:
        lda #$40
        sta IOB+13
        sec
        rts
command:
        lda IOB+12
        bne transfer
        jmp success
transfer:
        cmp #3
        bcs error
        lda IOB+4
        cmp #35
        bcs error
        lda IOB+5
        cmp #16
        bcs error
        ldx #9
save:
        lda LBA,x
        sta saved,x
        dex
        bpl save
        ; Four bytes per SD sector: track * 32 + (sector / 2) * 4.
        lda IOB+4
        lsr a
        lsr a
        lsr a
        clc
        adc #>MAP
        sta lookup+2
        lda IOB+4
        asl a
        asl a
        asl a
        asl a
        asl a
        sta lookup+1
        lda IOB+5
        and #$0E
        asl a
        ora lookup+1
        sta lookup+1
        ldx #3
lookup:
        lda MAP,x
        sta LBA,x
        dex
        bpl lookup
        jsr point_buffer
        jsr READ
        lda IOB+5
        and #1
        clc
        adc #>BUFFER
        sta get+2
        sta put+2
        lda IOB+8
        sta BUF
        lda IOB+9
        sta BUF+1
        ldy #0
        lda IOB+12
        cmp #2
        beq writing
get:
        lda BUFFER,y
        sta (BUF),y
        iny
        bne get
        bra restore
writing:
        lda (BUF),y
put:
        sta BUFFER,y
        iny
        bne writing
        jsr point_buffer
        jsr WRITE
restore:
        ldx #9
unsave:
        lda saved,x
        sta LBA,x
        dex
        bpl unsave
success:
        lda #0
        sta IOB+13
        clc
        rts
point_buffer:
        stz BUF
        lda #>BUFFER
        sta BUF+1
        rts
saved:  .res 10

boot:
        sei
        cld
        stz $CAFE
        bit $C007
        bit $C082
        bit $C054
        ldx #$FF
        txs
        jsr check_rom
        ldx #$FF
stage:
        lda MAP,x
        sta $0200,x
        dex
        cpx #$FF
        bne stage
        jsr $FE93
        jsr $FB2F
        jsr $FC58
        lda SPC
        beq fail
        dec a
        and SPC
        bne fail
        ldx #3
directory:
        lda $CC20,x
        sta NEXT,x
        dex
        bpl directory
        jsr validate
        ldx #10
name:
        lda filename,x
        sta $CD70,x
        dex
        bpl name
        jsr $ECEA
        jsr $E9A0
        bcs fail
        ldy #11
        lda ($B8),y
        and #$19                ; read-only, label or directory
        bne fail
        ; Inspect the first cluster before asking the ROM to seek it.
        ldx #3
size:
        ldy size_offsets,x
        lda ($B8),y
        cmp expected,x
        bne fail
        ldy cluster_offsets,x
        lda ($B8),y
        sta NEXT,x
        dex
        bpl size
        stz PTR
        lda #>MAP
        sta PTR+1
        stz cached
        bra cluster
fail:
        bit $C051
        ldx #0
print:
        lda message,x
        beq halt
        ora #$80
        jsr $FDED
        inx
        bra print
halt:
        brk
validate:
        lda NEXT+3
        cmp #$10
        bcs fail
        cmp #$0F
        bne low_cluster
        lda NEXT+2
        and NEXT+1
        cmp #$FF
        bne valid
        lda NEXT
        cmp #$F0                ; reserved, bad or premature EOC
        bcs fail
        bra valid
low_cluster:
        ora NEXT+2
        ora NEXT+1
        bne valid
        lda NEXT
        cmp #2
        bcc fail
valid:
        jsr in_fat
        bcs fail
        rts
cluster:
        jsr validate
        lda cached
        cmp #1                  ; only subsequent seeks have a cached FAT sector
        jsr $E3EB
        lda #1
        sta cached
        ldx SPC
sector:
        ldy #3
copy:
        lda LBA,y
        sta (PTR),y
        dey
        bpl copy
        clc
        lda PTR
        adc #4
        sta PTR
        bcc same_page
        inc PTR+1
same_page:
        cmp #$60
        bne advance
        lda PTR+1
        cmp #$BC
        beq mapped
advance:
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
        bra cluster
mapped:
        lda NEXT+3
        cmp #$F8
        bcs chain_ok
        jmp fail
chain_ok:
        ldx #3
start_lba:
        lda MAP,x
        sta LBA,x
        dex
        bpl start_lba
        jsr point_buffer
        jsr READ
        ldx #7
check:
        lda BUFFER,x
        cmp signature,x
        beq matched
        jmp fail
matched:
        dex
        bpl check
        ldx #0
zero_page:
        lda $0200,x
        sta $00,x
        inx
        bne zero_page
        jsr $FE93
        jsr $FE89
        lda #$27                ; $B800 is now a map, not a saved zero page
        sta $0801
        lda #$08
        sta $0802
        bit $C010
        bit $C057
        jmp $0827
filename:  .byte "SONGS   DSK"
cached:    .byte 0
size_offsets: .byte 28,29,30,31
cluster_offsets: .byte 26,27,20,21
expected:  .byte 0,$30,2,0
signature: .byte "MCS85SD1"
message:   .asciiz "CHECK WRITABLE SONGS.DSK"

; MCS tests the pointer button independently of its keyboard input. Consume
; Return once so a click on Play doesn't immediately stop the player.
button:
        lda $4008
        cmp #$8D
        bne released
        stz $4008
        sec
        rts
released:
        clc
        rts

; At the original JSR $8359, use the same stack as the icon handlers.
actions:
        lda $4008
        cmp #$CA                ; J: play
        beq play
        cmp #$D6                ; V: volume commands
        beq volume
        cmp #$C7                ; G: jump to the staff
        beq staff
        jmp $8359
play:
        stz $4008
        jmp $83D5
volume:
        stz $4008
        jmp $8564
staff:
        stz $4008
        lda #$60
        sta $0F50
        lda #$24
        sta $0F51
        jmp $812D

poll:
        jsr key
        bpl idle
        sta $C010
idle:
        rts
key:
        lda $C000
        cmp #$E1
        bcc unchanged
        cmp #$FB
        bcs unchanged
        and #$DF
unchanged:
        ora #0                  ; restore the strobe flag for BPL
        rts

prompt:
        ldx #0
hint:
        lda commands,x
        ora #$80
        sta $06D0,x
        inx
        cpx #end_commands-commands
        bne hint
        jmp $7101
commands:
        .byte "CAT / LOAD name / SAVE name / RET: EDIT"
end_commands:
