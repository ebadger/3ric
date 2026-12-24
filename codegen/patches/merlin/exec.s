; 3RIC EXEC replaces Merlin's ProDOS layer. All disk work runs with
; upper ROM visible. Merlin uses $0A/B, $0C/D, $0E/F for start, limit, end.
        .org $B200              ; original three-byte file-service vectors
        jmp unsupported
        jmp menu
        jmp unsupported
        jmp unsupported
        rts                     ; CLOSE ALL: no files kept open
        .res 2
        jmp unsupported
        jmp unsupported
        jmp unsupported
        jmp unsupported
        jmp unsupported
        jmp unsupported
        jmp unsupported
        jmp unsupported
        jmp unsupported
        .org $B240              ; ProDOS MLI dispatcher
        jmp unsupported

start:
        lda $36
        sta dos_csw
        lda $37
        sta dos_csw+1
        ldx #0
        txa
clear:
        sta $0800,x
        sta $BE00,x
        sta $BF00,x
        inx
        bne clear
        ldx #$FF
clear_zp:
        stz $00,x
        dex
        bne clear_zp
        lda #$70
        sta $74
        sta $0D
        lda #1
        sta $0A
        sta $0E
        lda #$40
        sta $0B
        sta $0F
        lda #$8D
        sta $4000
        lda #$FF
        sta $4001
        lda #$A0
        sta $F3
menu:
        bit $C082
        cld
        ldx #$FF
        txs
        jsr $FE89
        jsr $FE93
        jsr $FE84
        jsr $FB2F
        jsr $FC58
        jsr say
        .text "MERLIN-8 V2.58          3RIC DOS"
        .byte 13,13
        .text "E  EDIT         L  LOAD SOURCE"
        .byte 13
        .text "S  SAVE SOURCE  O  SAVE OBJECT"
        .byte 13
        .text "R  RUN OBJECT   Q  QUIT TO DOS"
        .byte 13,13
        .text "EDITOR: A TO ADD, BLANK LINE TO END"
        .byte 13
        .text "L LIST   ASM ASSEMBLE   Q MENU"
        .byte 13,13,0
        lda valid
        beq prompt
        jsr say
        .asciiz "OBJECT: ORG $"
        lda $E7
        ldx $E6
        jsr $F941
        jsr say
        .asciiz "  LENGTH $"
        lda $E5
        ldx $E4
        jsr $F941
prompt:
        jsr say
        .byte 13,13
        .asciiz "COMMAND: "
wait:
        jsr $FD0C
        and #$5F
        cmp #'E'
        beq edit
        cmp #'Q'
        beq quit
        cmp #'L'
        beq get_name
        cmp #'S'
        beq get_name
        cmp #'O'
        beq object
        cmp #'R'
        bne wait
object:
        ldx valid
        beq not_ready
        cmp #'O'
        beq get_name
        jmp run
not_ready:
        jsr say
        .byte 13
        .asciiz "USE ASM THEN Q IN THE EDITOR"
        jmp pause
get_name:
        jmp filename
edit:
        bit $C083
        bit $C083
        jmp $E2F8
quit:
        jsr confirm
dos:
        lda dos_csw
        sta $36
        lda dos_csw+1
        sta $37
        jsr $ED32
        jmp $EDE7
dos_csw: .word 0
confirm:
        jsr say
        .byte 13
        .asciiz "LEAVE MERLIN? SAVE FIRST! (Y/N) "
yes_no:
        jsr $FD0C
        and #$5F
        cmp #'Y'
        beq done
        jmp menu
done:
        rts

; MOVE copies forward, so allow destinations up to the buffer itself.
run:
        lda $E7
        cmp #8
        bcc bad_origin
        cmp #$80
        bcc run_ok
        bne bad_origin
        lda $E6
        beq run_ok
bad_origin:
        jsr say
        .byte 13
        .asciiz "RUN NEEDS ORG $0800-$8000"
        jmp pause
run_ok:
        jsr confirm
        jsr $FC58
        lda $E6
        sta $42
        sta call+1
        lda $E7
        sta $43
        sta call+2
        stz $3C
        lda #$80
        sta $3D
        sec
        lda $E4
        sbc #1
        sta $3E
        lda $E5
        sbc #0
        ora #$80
        sta $3F
        ldy #0
        jsr $FE2C
call:
        jsr $FFFF
        jmp dos

; Keep a result only across the immediate Q after a successful ASM.
; Merlin normally keeps the last object even after editing the source.
command:
        lda $0200
        cmp #$D1
        beq done
        cmp #$F1
        beq done
        stz valid
        rts
finish:
        sta $E8
        ora $1D
        ora $89
        ora $76
        bne no_object
        lda $E4
        ora $E5
        sta valid
no_object:
        lda #$8D
        rts
valid:  .byte 0

emit:
        ldx $ED
        cpx #$80
        bcc overflow
        cpx #$B0
        bcs overflow
        sta ($EC)
        ldx #0
        rts
overflow:
        jsr say
        .byte 13
        .asciiz "OBJECT EXCEEDS 12K"
        bra abort
disabled_command:
        .byte 0                 ; end of Merlin command script
unsupported:
        jsr say
        .byte 13
        .asciiz "NOT SUPPORTED ON 3RIC"
abort:
        stz valid
        bit $C082
pause:
        jsr say
        .byte 13
        .asciiz "PRESS A KEY"
        jsr $FD0C
        jmp menu

; Inline zero-terminated text, through the active monitor output vector.
say:
        pla
        sta $06
        pla
        sta $07
        ldy #0
pr:
        inc $06
        bne pr_char
        inc $07
pr_char:
        lda ($06)
        beq pr_end
        ora #$80
        jsr $FDED
        bra pr
pr_end:
        lda $07
        pha
        lda $06
        pha
        rts

NAME    = $CD70
ENTRY   = $B8
LBA     = $B0
CLUSTER = $CC0C
BUFFER  = $C800

filename:
        sta action
        cmp #'O'
        bne src_name
        jsr say
        .byte 13
        .asciiz "NEW PROGRAM (.PRG): "
        bra input
src_name:
        cmp #'L'
        beq load_name
        jsr say
        .byte 13
        .asciiz "NEW SOURCE (.S): "
        bra input
load_name:
        jsr say
        .byte 13
        .asciiz "LOAD SOURCE (.S): "
input:
        ldx #10
        lda #' '
pad:
        sta NAME,x
        dex
        bpl pad
        ldx #0
key:
        jsr $FD0C
        and #$7F
        cmp #27
        beq cancel
        cmp #13
        beq entered
        cmp #8
        beq erase
        cmp #127
        beq erase
        cpx #8
        bcs bad_name
        cmp #'0'
        bcc bad_name
        cmp #'9'+1
        bcc append
        and #$5F
        cmp #'A'
        bcc bad_name
        cmp #'Z'+1
        bcs bad_name
append:
        sta NAME,x
        ora #$80
        jsr $FDED
        inx
        bra key
erase:
        cpx #0
        beq key
        dex
        lda #' '
        sta NAME,x
        lda #$88
        jsr $FDED
        lda #$A0
        jsr $FDED
        lda #$88
        jsr $FDED
        bra key
bad_name:
        jsr say
        .byte 13
        .asciiz "USE 1-8 LETTERS OR DIGITS"
        jmp pause
cancel:
        jmp menu
entered:
        cpx #0
        beq cancel
        lda #'S'
        sta NAME+8
        lda action
        cmp #'O'
        bne lookup
        lda #'P'
        sta NAME+8
        lda #'R'
        sta NAME+9
        lda #'G'
        sta NAME+10
lookup:
        stz $CC3B
        stz $CC3C
        jsr $ECEA               ; open current directory
        jsr $E9A0               ; find exact 11-byte short name
        bcs missing
        lda action
        cmp #'L'
        beq load
        jsr say
        .byte 13
        .asciiz "NAME IN USE - CHOOSE A NEW NAME"
        jmp pause
missing:
        lda action
        cmp #'L'
        beq not_found
        jmp save
not_found:
        jsr say
        .byte 13
        .asciiz "SOURCE NOT FOUND"
        jmp pause

; Load into symbol scratch. A bad file never displaces the current text.
load:
        ldy #11
        lda (ENTRY),y
        and #$18
        bne invalid
        ldy #$1F
        lda (ENTRY),y
        dey
        ora (ENTRY),y
        bne invalid
        dey
        lda (ENTRY),y
        cmp #$30
        bcs invalid
        sta length+1
        dey
        lda (ENTRY),y
        sta length
        ora length+1
        beq invalid
        jsr $E7B4               ; open file, then read [0,length-1]
        stz $BC
        lda #$10
        sta $BD
        sec
        lda length
        sbc #1
        sta $CC35
        lda length+1
        sbc #0
        sta $CC36
        jsr $EB69
        lda $CC35
        and $CC36
        cmp #$FF
        bne invalid
        stz $3C
        lda #$10
        sta $3D
        ldx #0
        bra scan
invalid:
        jsr say
        .byte 13
        .asciiz "INVALID OR TOO LARGE MERLIN SOURCE"
        jmp pause
scan:
        lda ($3C)
        cmp #$8D
        beq newline
        cmp #' '
        beq printable
        cmp #$A0
        bcc invalid
        cmp #$FF
        beq invalid
printable:
        inx
        beq invalid
        bra advance
newline:
        ldx #0
advance:
        inc $3C
        bne more
        inc $3D
more:
        lda $3D
        sec
        sbc #$10
        cmp length+1
        bne scan
        lda $3C
        cmp length
        bne scan
        cpx #0
        bne invalid
        lda $0E
        cmp $0A
        bne replace
        lda $0F
        cmp $0B
        beq commit
replace:
        jsr say
        .byte 13
        .asciiz "REPLACE CURRENT SOURCE? (Y/N) "
        jsr yes_no
commit:
        lda length
        sec
        sbc #1
        sta $3E
        lda $3D
        sbc #0
        sta $3F
        stz $3C
        lda #$10
        sta $3D
        lda #1
        sta $42
        lda #$40
        sta $43
        ldy #0
        jsr $FE2C
        lda $42
        sta $0E
        lda $43
        sta $0F
        lda #$FF
        sta ($0E)
        stz valid
        jmp edit

action: .byte 0
length: .word 0

; The ROM BSAVE allocator rounds *down* for multi-sector clusters and
; its write loop advances a cluster per sector. Use its FAT lookup and
; SPI routines instead. Never replace a file. Write and
; verify data first, then link clusters and publish the directory entry last.
SPC     = $CC32
SRC     = $10
LEFT    = $12
STAGE   = $0A00
CHECK   = $0C00

save:
        lda ENTRY+1             ; finddirent stopped on a zero entry?
        and #$FE
        cmp #$C8
        bne full
        lda (ENTRY)
        bne full
        lda ENTRY
        sta slot
        lda ENTRY+1
        sta slot+1
        clc                     ; readdirent leaves the *next* LBA
        ldx #0
        ldy #4
prev_sector:
        lda LBA,x
        sbc #0
        sta dir_lba,x
        inx
        dey
        bne prev_sector
        lda action
        cmp #'O'
        beq save_obj
        sec
        lda $0E
        sbc $0A
        sta length
        lda $0F
        sbc $0B
        sta length+1
        lda $0A
        sta SRC
        lda $0B
        sta SRC+1
        bra sizes
save_obj:
        lda $E4
        sta length
        lda $E5
        sta length+1
        stz SRC
        lda #$80
        sta SRC+1
sizes:
        lda length
        sta LEFT
        lda length+1
        sta LEFT+1
        ora LEFT
        beq empty
        lda LEFT+1
        cmp #$30
        bcc geometry
        bne full
        lda LEFT
        beq geometry
full:
        jsr say
        .byte 13
        .asciiz "NO SPACE FOR NEW FILE"
        jmp pause
empty:
        jsr say
        .byte 13
        .asciiz "EMPTY SOURCE"
        jmp pause
geometry:
        lda $CC34
        dec a
        cmp #2
        bcs full
        lda SPC
        beq full
        dec a
        and SPC
        bne full
        sec
        lda LEFT
        sbc #1
        lda LEFT+1
        sbc #0
        lsr a
        inc a
        sta sectors
        ldx #0
clusters:
        inx
        sec
        sbc SPC
        beq count_done
        bcs clusters
count_done:
        stx needed
        jsr $ED14               ; ROM sector buffer = $C800
        lda #3
        sta candidate
        stz candidate+1
        clc                     ; force first FAT sector read
restart:
        stz found
seek:
        lda candidate
        sta CLUSTER
        lda candidate+1
        sta CLUSTER+1
        stz CLUSTER+2
        stz CLUSTER+3
        jsr $E3EB               ; Y and ENTRY locate this FAT entry
        lda (ENTRY),y
        iny
        ora (ENTRY),y
        iny
        ora (ENTRY),y
        iny
        ora (ENTRY),y
        bne busy
        lda found
        bne extend
        lda candidate
        sta first
        lda candidate+1
        sta first+1
        ldx #3
keep_lba:
        lda LBA,x
        sta data_lba,x
        dex
        bpl keep_lba
extend:
        inc found
        lda found
        cmp needed
        beq write_data
        bra advance_cluster
busy:
        stz found
advance_cluster:
        inc candidate
        bne same_page
        inc candidate+1
same_page:
        ; Only the first 65525 data clusters (FAT32 minimum). Require a
        ; contiguous run in one FAT sector so we can commit in one flush.
        lda candidate+1
        cmp #$FF
        bne boundary
        lda candidate
        cmp #$F7
        bcc boundary
        jmp full
boundary:
        lda candidate
        and #$7F
        sec                     ; reuse the cached sector if still current
        beq restart
        bra seek

write_data:
        ldx #3
data_addr:
        lda data_lba,x
        sta LBA,x
        dex
        bpl data_addr
sector:
        ldx #0
        ldy #0
page:
        lda LEFT
        ora LEFT+1
        beq put
        lda LEFT
        bne reduce
        dec LEFT+1
reduce:
        dec LEFT
        lda (SRC),y
put:
        sta STAGE,y
        iny
        bne page
        inc SRC+1
        inc put+2
        inx
        cpx #2
        bne page
        lda #>STAGE
        sta put+2
        jsr write_checked
        inc LBA
        bne written
        inc LBA+1
        bne written
        inc LBA+2
        bne written
        inc LBA+3
written:
        dec sectors
        bne sector

        lda first
        and #$7F
        asl a
        asl a
        tay
        lda #>BUFFER
        adc #0
        sta ENTRY+1
        lda first
        sta candidate
        lda first+1
        sta candidate+1
link:
        dec found
        beq last
        inc candidate
        bne next_link
        inc candidate+1
next_link:
        lda candidate
        sta (ENTRY),y
        iny
        lda candidate+1
        sta (ENTRY),y
        iny
        iny
        iny
        bne link
        inc ENTRY+1
        bra link
last:
        lda #$FF
        sta (ENTRY),y
        iny
        sta (ENTRY),y
        iny
        sta (ENTRY),y
        iny
        lda #$0F
        sta (ENTRY),y
        ldx #3
fat_addr:
        lda $CC14,x             ; cached FAT sector's LBA
        sta LBA,x
        dex
        bpl fat_addr
        lda #>BUFFER
        jsr write_checked
        lda $CC34
        cmp #2
        bne one_fat
        clc
        ldx #0
        ldy #4
mirror:
        lda LBA,x
        adc $CC1C,x             ; sectors per FAT
        sta LBA,x
        inx
        dey
        bne mirror
        lda #>BUFFER
        jsr write_checked
one_fat:
        ldx #3
restore_dir:
        lda dir_lba,x
        sta LBA,x
        dex
        bpl restore_dir
        jsr $E531
        jsr $E1B9
        lda slot
        sta ENTRY
        lda slot+1
        sta ENTRY+1
        lda (ENTRY)
        bne io_error
        ldy #10
copy_name:
        lda NAME,y
        sta (ENTRY),y
        dey
        bpl copy_name
        ldy #11
        lda #$20
        sta (ENTRY),y
        lda #0
zero:
        iny
        sta (ENTRY),y
        cpy #31
        bne zero
        ldy #26
        lda first
        sta (ENTRY),y
        iny
        lda first+1
        sta (ENTRY),y
        iny
        lda length
        sta (ENTRY),y
        iny
        lda length+1
        sta (ENTRY),y
        lda #>BUFFER
        jsr write_checked
        jsr say
        .byte 13
        .asciiz "SAVED"
        jmp pause

; ROM sector I/O reports errors to the terminal, not in carry.
write_checked:
        stz ENTRY
        sta ENTRY+1
        sta compare+2
        inc a
        sta compare_hi+2
        jsr $E21C
        lda #>CHECK
        sta ENTRY+1
        jsr $E1B9
        ldy #0
verify:
        lda CHECK,y
compare:
        cmp STAGE,y
        bne io_error
        lda CHECK+$100,y
compare_hi:
        cmp STAGE+$100,y
        bne io_error
        iny
        bne verify
        rts
io_error:
        jsr say
        .byte 13
        .asciiz "SD ERROR - CHECK CARD"
        jmp pause

sectors:   .byte 0
needed:    .byte 0
found:     .byte 0
candidate: .word 0
first:     .word 0
slot:      .word 0
dir_lba:   .res 4
data_lba:  .res 4
