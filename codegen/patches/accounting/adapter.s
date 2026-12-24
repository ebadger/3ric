; ACCY stays at $0D80, with its answer workspace below and its current script
; page / scratch at $2000-$2202. No language card, ProDOS or 80-column card.
        .org $2300
COL     = $057B                 ; Apple 80-column cursor, in a text-page hole
ROW     = $25
NAME    = $0312
FATNAME = $CD70
SIZE    = $CC10
DEST    = $BC
REC     = $60
SRC     = $62
LINE    = $64
VIDEO   = $66
MENU    = $B200
SCREEN  = $B500                 ; 24 x 80, high bit clear means inverse
ROWLO   = $BC80
ROWHI   = $BCA0
VIDLO   = $BCC0
VIDHI   = $BCE0
; At most three 40-column runs per logical row, in reading order.
RUNROW  = $BD00
FIRST   = $BE00
LIMIT   = $BF00

start:
        cld
        ldx #7
rom_check:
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
        lda $EDBC,x
        cmp dos_entry,x
        bne wrong_rom
        lda $F146,x
        cmp message,x
        bne wrong_rom
        dex
        bpl rom_check
        ldx #18
check_proxy:
        lda $F1BB,x
        cmp proxy,x
        bne wrong_rom
        dex
        bpl check_proxy
        bra compatible
wrong_rom:
        ldx #0
warn:
        lda rom_error,x
        beq halt
        ora #$80
        jsr $FDF0               ; no DOS calls on an unknown ROM
        inx
        bra warn
halt:
        brk
rom_error: .asciiz "ACCT: INCOMPATIBLE ROM"
compatible:
        stz $CAFE
        bit $C007
        ldx #0
        stz LINE
        lda #>SCREEN
        sta LINE+1
init_rows:
        lda LINE
        sta ROWLO,x
        clc
        adc #80
        sta LINE
        lda LINE+1
        sta ROWHI,x
        adc #0
        sta LINE+1
        txa
        jsr $FBC1
        lda $28
        sta VIDLO,x
        lda $29
        sta VIDHI,x
        inx
        cpx #24
        bne init_rows
        lda #<output
        sta $36
        lda #>output
        sta $37
        jmp $0D80

open_cd:    .byte $48,$DA,$5A,$AD,$20,$CC,$8D,$0C
find_entry: .byte $AD,$3B,$CC,$48,$AD,$3C,$CC,$48
open_entry: .byte $A0,$1C,$B1,$B8,$8D,$10,$CC,$C8
read_part:  .byte $20,$EA,$EA,$B0,$45,$20,$14,$ED
dos_entry:  .byte $20,$32,$ED,$20,$B8,$F1,$20,$9A
message:    .byte $68,$85,$B4,$68,$85,$B5,$D0,$07
proxy:      .byte $EE,$FE,$CA,$2C,$06,$C0,$48,$DA,$4C,$A9,$B6
            .byte $CE,$FE,$CA,$D0,$03,$2C,$07,$C0

; Entered by JMP, including non-returning menu selections from inside
; callbacks. Drop the old interpreter frames before starting another part.
select_part:
        ldx #$FF
        txs
        jsr $0F3B
        jmp $0EC9

; ACCY builds an unprefixed name and length before calling $0DFB.
; S and K overlays at $3000 leave the current Q and the menu intact.
load_file:
        phx
        jsr $ECEA
        ldx #10
        lda #$20
pad:
        sta FATNAME,x
        dex
        bpl pad
        ldx $030B
        cpx #6
        bcs bad_file
copy_name:
        dex
        bmi lookup
        lda NAME,x
        sta FATNAME,x
        bra copy_name
lookup:
        lda #<files
        sta REC
        lda #>files
        sta REC+1
next_record:
        lda (REC)
        beq bad_file
        ldy #4
compare:
        lda (REC),y
        cmp FATNAME,y
        bne advance
        dey
        bpl compare
        bra found
advance:
        clc
        lda REC
        adc #8
        sta REC
        bcc next_record
        inc REC+1
        bra next_record
bad_file:
        jmp file_error
found:
        ldy #7
        lda (REC),y
        cmp #$40
        bne read
        stz $0303
        lda REC
        cmp cached
        bne read
        lda REC+1
        cmp cached+1
        beq loaded
read:
        ldx #0
loading:
        lda load_msg,x
        sta $07D0,x
        inx
        cpx #40
        bne loading
        jsr $E9A0
        bcs bad_file
        jsr $E7B4
        lda SIZE+2
        ora SIZE+3
        bne bad_file
        ldy #5
        lda (REC),y
        cmp SIZE
        bne bad_file
        iny
        lda (REC),y
        cmp SIZE+1
        bne bad_file
        iny
        lda (REC),y
        sta DEST+1
        stz DEST
        cmp #$40
        bne transfer
        lda REC
        sta cached
        lda REC+1
        sta cached+1
transfer:
        stz $CC3B
        stz $CC3C
        sec
        lda SIZE
        sbc #1
        sta $CC35               ; ROM end offset is inclusive
        lda SIZE+1
        sbc #0
        sta $CC36
        jsr $EB69
        lda $CC35
        and $CC36
        cmp #$FF
        bne file_error
loaded:
        plx
        rts
cached:     .word 0
load_msg:   .text "             READING SD...              "

file_error:
        jsr restore
        jsr $F146
        .asciiz "ACCT: MISSING OR INVALID FILE "
        ldx #0
show_name:
        cpx $030B
        bcs acknowledge
        cpx #5
        bcs acknowledge
        lda NAME,x
        and #$7F
        cmp #$20
        bcc acknowledge
        ora #$80
        jsr $FDF0
        inx
        bra show_name
engine_error:
        pha
        jsr restore
        jsr $F146
        .asciiz "ACCT: COURSE ERROR $"
        pla
        jsr $FDDA
acknowledge:
        jsr $F146
        .byte $8D
        .asciiz "PRESS A KEY FOR DOS"
        bit $C010
error_key:
        bit $C000
        bpl error_key
        bit $C010
        bra dos
quit:
        jsr restore
dos:
        ldx #$FF
        txs
        jmp $EDBC
restore:
        jsr $FE84
        jsr $FB2F
        jsr $FE93
        jsr $FE89
        jsr $03EA
        stz $CE09               ; DOS hook installs COUT with video muted
        jmp $FC58

; The engine increments the high byte in its AUXMOVE descriptor.
question_page:
        lda $0F96
        cmp #$40
        bcc invalid_page
        cmp #$B2
        bcs invalid_page
        sta SRC+1
        stz SRC
        ldy #0
copy_page:
        lda (SRC),y
        sta $2000,y
        iny
        bne copy_page
        rts
invalid_page:
        jmp engine_error
menu_copy:
        ldy #0
copy_menu:
        lda MENU,y
        sta $3000,y
        lda MENU+$100,y
        sta $3100,y
        lda MENU+$200,y
        sta $3200,y
        iny
        bne copy_menu
        rts

; COUT must preserve A/X/Y. ACCY also sets ROW and COL independently, and
; calls the slot-3 cell accessor with V clear for read, set for write.
line_ptr:
        lda ROWLO,x
        sta LINE
        lda ROWHI,x
        sta LINE+1
        rts
cursor_ptr:
        phx
        ldx ROW
        cpx #24
        bcc in_range
        ldx #23
        stx ROW
in_range:
        jsr line_ptr
        plx
        rts
cell:
        pha
        jsr cursor_ptr
        pla
        bvs put_cell
        lda (LINE),y
        rts
put_cell:
        sta (LINE),y
        rts
output:
        pha
        phx
        phy
        tax
        and #$7F
        cmp #$20
        bcs printable
        cmp #$0C
        beq clear
        cmp #$0D
        beq newline
        cmp #$0A
        beq feed
        cmp #$1A
        beq erase
        cmp #7
        bne out_done
        ldx #120
tone:
        bit $C030
        ldy #160
delay:
        dey
        bne delay
        dex
        bne tone
        bra out_done
printable:
        jsr cursor_ptr
        ldy COL
        txa
        sta (LINE),y
        inc COL
        lda COL
        cmp #80
        bcc out_done
newline:
        stz COL
feed:
        inc ROW
        bra out_done
erase:
        jsr cursor_ptr
        ldy #0                  ; Ctrl-Z erases the whole feedback line
        lda #$A0
erase_loop:
        sta (LINE),y
        iny
        cpy #80
        bcc erase_loop
        bra out_done
clear:
        stz ROW
        stz COL
        stz scroll
        stz mode
        ldx #0
        lda #$A0
clear_loop:
        sta SCREEN,x
        sta SCREEN+$100,x
        sta SCREEN+$200,x
        sta SCREEN+$300,x
        sta SCREEN+$400,x
        sta SCREEN+$500,x
        sta SCREEN+$600,x
        sta SCREEN+$680,x
        inx
        bne clear_loop
out_done:
        ply
        plx
        pla
        rts

; Replace FIRST's 65-wide box with the same heading from MENU. Keep the
; original credits below it, and wait instead of timing out during reading.
title:
        stz $0808
        ldx #79
        lda #$A0
clear_box:
        sta SCREEN+80,x
        sta SCREEN+160,x
        sta SCREEN+240,x
        sta SCREEN+320,x
        sta SCREEN+400,x
        dex
        bpl clear_box
        ldx #38
heading:
        lda MENU+3,x
        and #$7F
        sta SCREEN+240,x
        dex
        bpl heading
        ldx #0
continue_msg:
        lda begin_msg,x
        beq input
        ora #$80
        sta SCREEN+1680,x
        inx
        bra continue_msg
begin_msg: .asciiz "PRESS ANY KEY TO BEGIN"

; Invert the input cell while waiting, then let ACCY fold keyboard case.
input:
        phx
        phy
        jsr toggle
        jsr layout
        lda ROW
        cmp #21
        bcs redraw
        lda focus
        cmp scroll
        bcc follow
        sec
        sbc scroll
        cmp height
        bcc redraw
follow:
        lda focus
        lsr height
        sec
        sbc height
        bcs centered
        lda #0
centered:
        sta scroll
        jsr dimensions
redraw:
        jsr draw
wait_key:
        lda $C000
        bpl wait_key
        bit $C010
        cmp #$89
        beq tab
        cmp #$8B
        beq up
        cmp #$8A
        beq down
        pha
        jsr toggle
        pla
        ply
        plx
        jmp $1AAB
tab:
        inc mode
        lda mode
        cmp #3
        bcc redraw
        stz mode
        bra redraw
up:
        lda scroll
        sec
        sbc #10
        bcs moved
        lda #0
        bra moved
down:
        lda scroll
        clc
        adc #10
moved:
        sta scroll
        stz mode
        jsr dimensions
        bra redraw
toggle:
        jsr cursor_ptr
        ldy COL
        lda (LINE),y
        eor #$80
        sta (LINE),y
        rts

; Wrap on spaces without changing ACCY's coordinates. Keep the last three
; logical rows (feedback and prompts) visible even when the body scrolls.
layout:
        stz count
        stz blank
        stz focus
        ldx #0
row_loop:
        cpx #21
        bne measure
        lda count
        sta body
measure:
        jsr line_ptr
        ldy #80
trim_end:
        dey
        bmi empty
        lda (LINE),y
        cmp #$A0
        beq trim_end
        iny
        sty right
        stz blank
        ldy #0
trim_start:
        lda (LINE),y
        cmp #$A0
        bne wrap
        iny
        bra trim_start
empty:
        cpx #21
        bcs next_row
        lda blank
        bne next_row
        inc blank
        stz left
        ldy #0
        bra add_run
wrap:
        sty left
        tya
        clc
        adc #40
        cmp right
        bcc split
        ldy right
        bra add_run
split:
        tay
word_break:
        lda (LINE),y
        and #$7F
        cmp #$20
        beq add_run
        dey
        cpy left
        bne word_break
        tya
        clc
        adc #40
        tay
add_run:
        sty stop_col
        ldy count
        txa
        sta RUNROW,y
        lda left
        sta FIRST,y
        lda stop_col
        sta LIMIT,y
        cpx ROW
        bne added
        cpx #21
        bcs added
        lda COL
        cmp left
        bcc added
        cmp stop_col
        bcs added
        sty focus
added:
        inc count
        ldy stop_col
        beq next_row
        cpy right
        bcc trim_start
next_row:
        inx
        cpx #24
        beq dimensions
        jmp row_loop
dimensions:
        lda #23
        sec
        sbc count
        clc
        adc body
        sta height
        lda count
        sec
        sbc #23
        bcs clamp
        lda #0
clamp:
        sta maximum
        cmp scroll
        bcs sized
        sta scroll
sized:
        rts

draw:
        ldx #0
draw_row:
        stx physical
        lda VIDLO,x
        sta VIDEO
        lda VIDHI,x
        sta VIDEO+1
        ldy #0
        lda mode
        bne original
        cpx #23
        beq status
        txa
        sec
        sbc height
        bcc content
        clc
        adc body
        bra run
content:
        txa
        clc
        adc scroll
        cmp body
        bcs fill
run:
        tax
        lda LIMIT,x
        beq fill
        sta stop_col
        ldy FIRST,x
        lda RUNROW,x
        tax
        bra pixels
original:
        cmp #1
        beq half
        ldy #40
half:
        tya
        clc
        adc #40
        sta stop_col
pixels:
        jsr line_ptr
        stz dest_col
character:
        lda (LINE),y
        tax
        and #$7F
        cmp #$61
        txa
        bcc store
        and #$DF                ; 3RIC font repeats punctuation at $E0
store:
        phy
        ldy dest_col
        sta (VIDEO),y
        inc dest_col
        ply
        iny
        cpy stop_col
        bcc character
        ldy dest_col
fill:
        cpy #40
        bcs drawn
        lda #$A0
        sta (VIDEO),y
        iny
        bra fill
drawn:
        ldx physical
        inx
        cpx #24
        beq finished
        jmp draw_row
finished:
        rts
status:
        lda hints,y
        sta (VIDEO),y
        iny
        cpy #40
        bne status
        lda scroll
        beq no_up
        lda #'^'
        sta $07D1
no_up:
        lda scroll
        cmp maximum
        bcs no_down
        lda #'V'
        sta $07D2
no_down:
        rts
hints:  .text "    UP/DN:SCROLL   TAB:LEFT/RIGHT/WRAP  "

mode:       .byte 0
scroll:     .byte 0
maximum:    .byte 0
height:     .byte 0
body:       .byte 0
count:      .byte 0
blank:      .byte 0
left:       .byte 0
right:      .byte 0
stop_col:   .byte 0
physical:   .byte 0
dest_col:   .byte 0
focus:      .byte 0
