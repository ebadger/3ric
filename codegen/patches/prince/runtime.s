; The game now owns the only zero page and stack. Its public $04xx jumps
; replace the cross-bank calls; the converter installs only these spans.
DATA_LBA   = $CFF0
SAVE_LBA   = $CFF4
READ       = $E1B9
WRITE      = $E21C
LBA        = $B0
BUF        = $B8
BLOCK      = $C800
ZPSAVE     = $CA40              ; $CA02-$CA04 absorb the blitter's bank stores
IOSAVE     = $CA30
PORT       = $C200
KEY        = $C000
STROBE     = $C010
KBD_X      = $39
KBD_Y      = $3A
BUTTON     = $1A
LASTKEY    = $020F
LEVELNO    = $03F4

; The original J/L/I/K/U/O decoder has run. Supply a brief key hold
; (no IIe key-up bit), or take held directions and action from either pad.
        .org $091E
quit:   bit $C082
        jmp ($FFFC)
controls:
        lda LASTKEY
        and #$DF
        cmp #$D1                ; Q
        beq quit
        cmp #$C1                ; A: latch/release action for ledges and steps
        bne direction
        lda action
        eor #$80
        sta action
direction:
        lda KBD_X
        ora KBD_Y
        beq held
        ldx KBD_X
        stx old_x
        ldx KBD_Y
        stx old_y
        lda #4
        sta ticks
        bra pads
held:   lda LASTKEY
        and #$DF
        cmp #$CD                ; M: stop
        bne decay
        stz ticks
decay:  lda ticks
        beq pads
        dec ticks
        ldx old_x
        stx KBD_X
        ldx old_y
        stx KBD_Y
pads:   lda buttons
        and #$F0
        beq pad_action
        stz ticks
        stz KBD_X
        stz KBD_Y
        asl a
        bcc left
        inc KBD_X
left:   asl a
        bcc down
        dec KBD_X
down:   asl a
        bcc up
        inc KBD_Y
up:     asl a
        bcc pad_action
        dec KBD_Y
pad_action:
        lda buttons
        ora extra
        and #3                  ; B/Y or A/X
        bne pressed
        lda LASTKEY
        and #$DF
        cmp #$C6                ; F: single action
        beq pressed
        lda action
        bra set_button
pressed:
        lda #$80
set_button:
        sta BUTTON
        stz BUTTON+1
        stz $020D
        rts

; VIA1 PB6 latch / PB7 clock. PB5 and PB4 are active-low serial inputs.
scan:   stz PORT
        lda #$40
        sta PORT
        ldx #16
        nop
scan_bit:
        stz PORT
        lda PORT
        and #$30
        cmp #$30
        ror extra
        ror buttons
        lda #$80
        sta PORT
        dex
        bne scan_bit
        stz PORT
        lda extra
        eor #$FF
        sta extra
        lda buttons
        eor #$FF
        sta buttons
        rts

; Replacement for the main-bank graphics gates. The art cache and drawing
; code are in LC bank 1. Only save-background exports $09-$0E (next buffer,
; rectangle pointer, left, bottom); dimensions returns width A / height X.
        .org $0A5F
clear:  ldx #0
        bra draw
sprite: ldx #2
        bra draw
tile:   ldx #4
        bra draw
save_bg:
        ldx #6
        bra draw
mask:   ldx #8
        bra draw
fill:   ldx #10
        bra draw
restore:
        ldx #12
        bra draw
dimensions:
        ldx #14
draw:   jsr elapsed
        bit $C08B
        bit $C08B
        lda targets,x
        sta render+1
        lda targets+1,x
        sta render+2
        ldy #$1D
save_zp:
        lda $0000,y
        sta ZPSAVE,y
        dey
        bpl save_zp
        ldy #12
save_hi:
        lda $00F0,y
        sta ZPSAVE+$20,y
        dey
        bpl save_hi
        lda #$20
        sta $00
        cpx #4
        beq terrain
        cpx #8
        bne render
terrain:
        lda #3
        sta $12
render: jsr $FFFF
        pha
        phx
        bit $C083
        bit $C083
        ldx #12
restore_hi:
        lda ZPSAVE+$20,x
        sta $F0,x
        dex
        bpl restore_hi
        ldx #$1D
restore_zp:
        lda ZPSAVE,x
        sta $00,x
        dex
        cpx #$0E
        bne keep_going
        ldx #8
keep_going:
        txa
        bpl restore_zp
        plx
        pla
        rts
targets:
        .word $D6AA,$D86E,$DE50,$D7E7,$DF1E,$DFA4,$DE47,$D6FB
reset_bg:
        stz $B115
        stz $09
        lda #$90
        sta $0A
        rts
text:   sta $031D
return: rts

; Read relative sector Y:A of PRINCE.DAT to page X. While calling SD_READ
; the ROM must be visible, with writes going to bank 1 for the sprite index.
read_data:
        sta rel_lo+1
        sty rel_hi+1
        stx dest+1
        jsr save_io
        clc
rel_lo: lda #0
        adc DATA_LBA
        sta LBA
rel_hi: lda #0
        adc DATA_LBA+1
        sta LBA+1
        lda #0
        adc DATA_LBA+2
        sta LBA+2
        lda #0
        adc DATA_LBA+3
        sta LBA+3
dest:   lda #0
        sta BUF+1
        jsr READ
        bit $C08B
        bit $C08B
        bra restore_io
save_io:
        stz remaining           ; a sector already costs more than a frame
        ldx #9
keep:   lda LBA,x
        sta IOSAVE,x
        dex
        bpl keep
        stz BUF
        bit $C089
        bit $C089
        rts
restore_io:
        ldx #9
put:    lda IOSAVE,x
        sta LBA,x
        dex
        bpl put
        rts

; A separate, pre-existing one-sector file; never extend it through OWRITE.
read_save:
        jsr save_io
        ldx #3
save_lba_loop:
        lda SAVE_LBA,x
        sta LBA,x
        dex
        bpl save_lba_loop
        lda #>BLOCK
        sta BUF+1
        jsr READ
        ldx #7
save_check:
        lda BLOCK,x
        cmp save_magic,x
        bne disk_error
        dex
        bpl save_check
        rts
save:   jsr read_save
        ldx #15
write_record:
        lda $B6F0,x
        sta BLOCK+16,x
        dex
        bpl write_record
        jsr WRITE
        jsr READ
        ldx #15
compare_record:
        lda $B6F0,x
        cmp BLOCK+16,x
        bne disk_error
        dex
        bpl compare_record
        bra game_bank
resume: jsr read_save
        ldx #15
read_record:
        lda BLOCK+16,x
        sta $B6F0,x
        dex
        bpl read_record
game_bank:
        bit $C083
        bit $C083
        jmp restore_io
save_magic: .text "POPSAVE1"
disk_error:
        ldx #0
report: lda problem,x
        beq stop
        ora #$80
        sta $0400,x
        inx
        bra report
stop:   bit $C054
        bit $C051
        bra stop
problem: .asciiz "PRINCE CARD ERROR - RESET"
buttons: .byte 0
extra:   .byte 0
ticks:   .byte 0
old_x:   .byte 0
old_y:   .byte 0
action:  .byte 0
previous: .byte 0
remaining: .byte 0

; Seven sectors per stage: index, 2,304 game bytes and a half-sector pad.
        .org $0D15
stage:  sta $0303
        stx $0304
        sty $0305
        stz playing
        stz action
        stz ticks
        lda LEVELNO
        beq bad_stage
        cmp #15
        bcs bad_stage
        asl a
        asl a
        asl a
        sec
        sbc LEVELNO
        clc
        adc #LEVEL-7
        sta sector
        stz page
stage_loop:
        ldy page
        ldx pages,y
        ldy #0
        lda sector
        jsr read_data
        inc sector
        inc page
        lda page
        cmp #7
        bne stage_loop
        bit $C083
        bit $C083
        ldx #0
last_page:
        lda BLOCK,x
        sta $BF00,x
        inx
        bne last_page
        rts
bad_stage:
        jmp disk_error
sector: .byte 0
page:   .byte 0
pages:  .byte $D0,$D2,$B7,$B9,$BB,$BD,>BLOCK

; Load Y contiguous sectors starting at A, to page X and up.
stream: sta sector
        stx page
        sty count
run:    ldy #0
        lda sector
        ldx page
        jsr read_data
        inc sector
        inc page
        inc page
        dec count
        bne run
        bit $C083
        bit $C083
        rts
count:  .byte 0
picture:
        ldx #$40
        ldy #16
        jmp stream
story:  stz playing
        stz $03F8
        lda #SCENE
        ldx $03F5
        cpx #$AD
        bne side_a
        lda #SCENE+2
side_a: ldx #$D0
        ldy #2
        jsr stream
        lda #CHAMBER
        jsr picture
        jmp $0427

; Only the renderer sees this bank. Replace its original ($07),Y sprite
; table lookup. Each index entry is a sector number and offset / 2.
        .org $D400
lookup: lda $08
        cmp #$08
        beq sheet_2
        cmp #$A8
        beq sheet_3
        cmp #$96
        beq sheet_6
        cmp #$9F
        beq sheet_7
        ldx #0
        ldy $12
        cpy #3
        bne primary
        ldx #8
primary:
        cmp #$60
        beq sheet
        cmp #$84
        bne bad_image
        inx
        inx
        bra sheet
bad_image:
        jmp disk_error
sheet_2:
        ldx #4
        bra sheet
sheet_3:
        ldx #6
        bra sheet
sheet_6:
        ldx #12
        bra sheet
sheet_7:
        ldx #14
sheet:  lda sheets,x
        sta $14
        lda sheets+1,x
        sta $15
        lda $04
        beq bad_image
        bmi bad_image
        asl a
        tay
        lda ($14),y
        cmp #IMAGES
        bcs bad_image
        sta tag
        iny
        lda ($14),y
        asl a
        sta $04
        lda #0
        rol a
        sta $05

; Most-recently used first. Move tags, not pixels; on a miss replace
; the oldest sector in-place. Keys are global across all fourteen stages.
        lda tag
        ldx #0
probe:  cmp tags,x
        beq found
        inx
        cpx #slots_end-slots
        bne probe
evict:  dex
        lda slots,x
        cmp #$9C
        bcc available
        cmp #$AC
        bcs available
        ldy playing
        bne evict
        stz loaded
available:
        phx
        tax
        lda tag
        clc
        adc #<ART
        ldy #>ART
        bcc low_sector
        iny
low_sector:
        jsr read_data
        plx
found:  lda slots,x
        pha
        cpx #0
        beq front
shift:  lda tags-1,x
        sta tags,x
        lda slots-1,x
        sta slots,x
        dex
        bne shift
front:  lda tag
        sta tags
        pla
        sta slots
        clc
        adc $05
        sta $05
        rts
reserve:
        ldx #slots_end-slots-1
discard:
        lda slots,x
        cmp #$9C
        bcc keep_slot
        cmp #$AC
        bcs keep_slot
        lda #$FF
        sta tags,x
keep_slot:
        dex
        bpl discard
        rts
sheets: .word SHEET0,SHEET1,SHEET2,SHEET3,SHEET4,SHEET5,SHEET6,SHEET7
tag:    .byte 0
slots:  .byte $3A,$3C,$3E,$98,$9A,$CC,$EC,$9C,$9E,$A0,$A2,$A4,$A6,$A8,$AA
slots_end:
tags:   .res slots_end-slots,$FF

; The title remains visible while the loader finishes. A new game enters
; the original $2000, and Ctrl-L uses its own saved-level entry at $2006.
        .org $EB30
title:  ldx #$FF
        txs
        lda #1
        jsr picture
        bit STROBE
enter:  ldx #$FF
        txs
        bit $C052
        bit $C055
        bit $C057
        bit $C050
        ldx #0
clean:  stz $00,x
        stz $0200,x
        stz $0300,x
        stz $AC00,x
        stz $AD00,x
        stz $AE00,x
        stz $AF00,x
        stz $B000,x
        stz $B100,x
        stz $B200,x
        stz $B300,x
        stz $B400,x
        stz $B500,x
        stz $B600,x
        inx
        bne clean
        stz action
        stz ticks
        lda #$A9
        sta $03F5
        lda #1
        sta $0203
        sta $031A
        jsr $20AD
        jsr clock_init
        lda #THEME
        sta score_id
        lda #3
        jsr cue
wait_key:
        jsr menu_buttons
        bne play
        lda KEY
        bmi keyed
        jsr tick
        bra wait_key
keyed:  bit STROBE
        and #$DF
        cmp #$D1
        bne not_quit
        jmp quit
not_quit:
        cmp #$C9
        bne play
        jsr story
        lda #0
        jsr $E02A
        jmp title
play:   stz playing
        ldx buttons
        stx previous
        ldx #SCORE
        stx score_id
        cmp #$8C
        beq load_game
        lda #1
        jmp $2000
load_game:
        jmp $2006

; The speaker driver occupies eight cache slots only during a cue. Its
; original entry/tick gates exchange $00-$1F with the player's private ZP.
        .org $FE30
cue:    pha
        lda $0203
        and $031A
        beq muted
        sta playing
        lda score_id
        cmp loaded
        beq ready
        bit $C08B
        bit $C08B
        jsr reserve
        lda score_id
        sta loaded
        ldx #$9C
        ldy #2
        jsr stream
        lda #SCORE+2
        ldx #$A0
        ldy #6
        jsr stream
ready:  pla
        jmp $0CA0
muted:  pla
        stz playing
        rts
tick:   lda playing
        beq idle
        jsr $0CAB
        sta playing
idle:   rts
playing:  .byte 0
loaded:   .byte 0
score_id: .byte 0

victory:
        lda #ENDING
        jsr picture
        lda #FINALE
        sta score_id
        lda #1
        jsr cue
        bit STROBE
end_wait:
        jsr tick
        jsr menu_buttons
        bne end_done
        lda KEY
        bpl end_wait
end_done:
        jmp title
menu_buttons:
        jsr scan
        lda extra
        and #3
        ora buttons
        and #$0B
        rts

; Read the keyboard first if both sources have a command. The original
; Escape handler polls separately until a second key resumes the game.
read_key:
        jsr scan
        eor previous
        and buttons
        ldx buttons
        stx previous
        bit KEY
        bmi typed
        bit #8
        bne pause
        and #4
        beq typed
        lda #$A0                ; Select: remaining time
        rts
pause:  lda #$9B
        rts
typed:  lda KEY
        rts
paused: jsr read_key
        cmp #$9B
        bne check_key
        lda #$8D
check_key:
        ora #0
        rts

; The countdown table advances five minutes per 3,625 frames. Count two
; 65,025-cycle intervals per frame on slot 4, including drawing time.
; Poll during blits too, since the T1 flag only remembers one underflow.
T1LO    = $C404
T1HI    = $C405
ACR     = $C40B
IFR     = $C40D
IER     = $C40E
clock_init:
        stz periods
        stz remaining
        lda #$40
        sta IER
        sta ACR
        stz T1LO
        lda #$FE
        sta T1HI
        lda T1LO
        ldx #16
probe_timer:
        dex
        bne probe_timer
        cmp T1LO
        beq no_timer
        lda #2
        sta periods
no_timer:
        rts
elapsed:
        lda remaining
        beq no_timer
        bit IFR
        bvc no_timer
        bit T1LO
        dec remaining
        rts
frame:  ldx #24
        ldy #0
wait:   jsr elapsed
        lda remaining
        beq begin_frame
        dey
        bne wait
        dex
        bne wait
        stz periods             ; no working timer: continue unpaced
begin_frame:
        lda periods
        sta remaining
        beq random
        lda #$FE
        sta T1HI
random: jmp $0436               ; displaced random-number update
periods: .byte 0
