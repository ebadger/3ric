; The old floppy workspace holds this driver and a four-byte LBA per
; 512-byte sector. Page numbers count 256-byte halves across both files.
BUFFER      = $C800
SD_READ     = $E1B9
SD_WRITE    = $E21C
TRACK       = $FA

        .org $B000
; Program disk: JSR $B000, track, descending sector, destination page, count.
; Separate ranges for the roster/scores, program runs, and case area.
front:
        lda #4
        jsr params
        jsr arg
        tax
        jsr arg
        sta sector
        jsr arg
        sta dest
        jsr arg
        sta count
        cmp #0
        beq bad_run
        lda sector
        cmp #16
        bcs bad_run
        cpx #0
        beq record_read
        cpx #$21
        beq case_read
        cpx #6
        bcc bad_run
        cpx #23
        bcs bad_run
        eor #15
        clc
        adc #2                  ; one header sector before T6/S15
        sta page
        stz page+1
        txa
        sec
        sbc #6
        asl a
        asl a
        asl a
        asl a
        rol page+1              ; T22 starts above page 255
        clc
        adc page
        sta page
        bcc check_run
        inc page+1
check_run:
        lda count
        dec a
        clc
        adc page
        tax
        lda page+1
        adc #0
        cmp #>LOCATIONS         ; last page must precede the location data
        bcc read_pages
        bne bad_run
        cpx #<LOCATIONS
        bcc read_pages
bad_run:
        sec
        rts
record_read:
        ldx count
        cpx #1
        bne bad_run
        sec
        sbc #7
        cmp #2
        bcs bad_run
        adc #<RECORDS
        sta page
        lda #>RECORDS
        sta page+1
        bra read_pages
case_read:
        cmp #15
        bne bad_run
        lda count
        cmp #19
        bcs bad_run
        lda #<(RECORDS+2)
        sta page
        lda #>(RECORDS+2)
        sta page+1
read_pages:
        jsr read_page
        jsr advance
        dec count
        bne read_pages
        clc
        rts

; A bytes inline after the caller's JSR. The game also calls from $D000+,
; so read the parameters with language-card RAM visible.
params:
        tsx
        ldy $0103,x
        sty arg+1
        ldy $0104,x
        sty arg+2
        clc
        adc $0103,x
        sta $0103,x
        bcc params_ok
        inc $0104,x
params_ok:
        ldy #1
        rts
arg:
        lda $FFFF,y
        iny
        rts

advance:
        inc dest
        inc page
        bne advanced
        inc page+1
advanced:
        rts

read_page:
        jsr fetch
        lda dest
        sta copy_to+2
        ldy #0
copy_from:
        lda BUFFER,y
copy_to:
        sta $FF00,y
        iny
        bne copy_from
        rts

; Cache one pair of pages. Writes also go through the buffer, so a
; single roster update retains the hall of fame, and vice versa.
fetch:
        lda page
        and #1
        ora #>BUFFER
        sta copy_from+2
        sta store_to+2
        lda page
        and #$FE
        cmp cached
        bne miss
        lda page+1
        cmp cached+1
        beq hit
miss:
        lda #0
        jsr transfer
hit:
        rts

transfer:
        sta writing
        ldx #9
push_zp:
        lda $B0,x
        pha
        dex
        bpl push_zp
        lda page
        and #$FE
        sta cached
        asl a
        tax
        lda page+1
        sta cached+1
        rol a
        clc
        adc #>TABLE
        sta lookup+2
        ldy #0
lookup:
        lda TABLE,x
        sta $00B0,y
        inx
        iny
        cpy #4
        bne lookup
        stz $B8
        lda #>BUFFER
        sta $B9
        lda mode                ; explicit write bank during installation only
        bne save_mode
        jsr RAM_MODE            ; same $DFFF check as the NMI receiver
save_mode:
        pha
        bit $C082
        lda writing
        bne write_block
        jsr SD_READ
        bra restore
write_block:
        jsr SD_WRITE
restore:
        plx
        lda $C000,x
        lda $C000,x
        ldx #0
pop_zp:
        pla
        sta $B0,x
        inx
        cpx #10
        bne pop_zp
        rts

page:    .word 0
sector:  .byte 0
cached:  .word $FFFF
dest:    .byte 0
count:   .byte 0
writing: .byte 0
mode:    .byte $81

        .res $B300-*
; Location disk: track in $FA, then one control byte and 18 destination
; pages inline. Zero skips the page. Sectors 16/17 used to call AUXMOVE.
location:
        lda #19
        jsr params
        lda TRACK
        cmp #35
        bcs bad_track
        asl a
        tax
        lda tracks,x
        sta page
        lda tracks+1,x
        sta page+1
        iny
loc_loop:
        jsr arg
        cmp #0
        beq skip
        sta dest
        phy
        jsr read_page
        ply
skip:
        jsr advance
        cpy #20
        bne loc_loop
        inc TRACK
        clc
        rts
bad_track:
        sec
        rts

        .res $B380-*
; No disk exchange: the loader has checked and mapped both files.
location_ready:
        clc
        rts

; ROM reads stay selected until *all* upper RAM, including the NMI
; vector, is ready. The original floppy boot's $6000 intro jumps to play.
start_game:
        ldx #$FF
        txs
        lda #$81
        sta mode
        jsr front
        .byte 9,2,$D0,48
        lda #<NMI_ENTRY
        sta $FFFA
        lda #>NMI_ENTRY
        sta $FFFB
        lda #<IRQ_ENTRY
        sta $FFFE
        lda #>IRQ_ENTRY
        sta $FFFF
        lda #$89
        sta mode
        jsr front
        .byte 19,15,$D0,16
        bit $C083
        bit $C083
        stz mode
        jsr front
        .byte 6,1,$60,47
        bit $C010
        jmp $6000

play:
        ldx #$FF
        txs
        jsr front
        .byte 14,8,$67,73
        jsr front
        .byte 20,15,$60,4
        lda #<RECORDS
        sta page
        lda #>RECORDS
        sta page+1
        lda #2
        sta dest
        jsr read_page
        lda $C205
        sta $59
        stz $00
        stz $60
        lda #1
        sta $18
        lda #2
        sta $63F0
        sta $5E
        lda #4
        ldx #5
init_loop:
        sta $63F0,x
        dex
        bne init_loop
        jmp $6700

        .res $B700-*
; A = source page, X/Y = track/sector. Only T0/S7 and T0/S8 are writable.
record:
        sta dest
        cpx #0
        bne refused
        tya
        sec
        sbc #7
        cmp #2
        bcs refused
        adc #<RECORDS
        sta page
        lda #>RECORDS
        sta page+1
        bra write_page

        .res $B71B-*
; The game has just updated page $05 + slot. Its 13-entry table at $FF1E
; and CMP #$0D roster loops stop before the five unused disk pages.
cases:
        lda $5D
        cmp #13
        bcs refused
        adc #<(RECORDS+2)
        sta page
        lda #>(RECORDS+2)
        adc #0
        sta page+1
        lda $5D
        clc
        adc #5
        sta dest
write_page:
        jsr fetch
        lda dest
        sta store_from+2
        ldy #0
store_from:
        lda $FF00,y
store_to:
        sta BUFFER,y
        iny
        bne store_from
        lda #1
        jsr transfer
        clc
        rts
refused:
        sec
        rts
