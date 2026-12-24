; Math Blaster Plus 3.7 - native 3RIC adaptation. port-mathblaster.mjs
; supplies the worksheet, text and graphics addresses and scanline tables.
; $0800 code, $2000 title / playing surface, $4000+ read-only resources.

KBD     = $C000
STROBE  = $C010
SPEAKER = $C030
ROW1    = $0650
ROW2    = $06D0
ROW3    = $0750
ROW4    = $07D0

src     = $06
dst     = $08
ptr     = $0A
card    = $0C
top     = $0E
left    = $0F
width   = $10
height  = $11
repeat  = $12
count   = $13
mode    = $14           ; 0 study, 1 result, 2 missing, 3 mixed, 4 game
subject = $15
stage   = $16
seed    = $17
muted   = $18
total   = $19
pool    = $1A
current = $1B
score   = $1C
misses  = $1D
retry   = $1E
mask    = $1F

        .org $0800
        cld
        stz subject
        stz stage
        stz muted
        lda #1
        sta mode
        sta seed
        bit STROBE
        bit $C054
        bit $C057
        bit $C052
        bit $C050
        ldx #100
title:  jsr delay
        bit KBD
        bmi start
        dex
        bne title
start:  bit STROBE

menu:   ldx #$FF
        txs
        bit $C053
        jsr clear_text
        lda #<menu_pic
        ldy #>menu_pic
        jsr picture
settings:
        jsr clear_text
        jsr line1
        lda #<pick_subject
        ldy #>pick_subject
        jsr print
        lda subject
        asl a
        tax
        lda subjects,x
        ldy subjects+1,x
        jsr print
        lda #<(ROW1+20)
        sta dst
        lda #<pick_stage
        ldy #>pick_stage
        jsr print
        lda stage
        clc
        adc #$B1
        sta ROW1+34
        jsr line2
        lda #<pick_mode
        ldy #>pick_mode
        jsr print
        jsr line3
        lda #<pick_game
        ldy #>pick_game
        jsr print
        lda mode
        clc
        adc #$B1
        sta ROW3+36
        jsr line4
        lda #<pick_exit
        ldy #>pick_exit
        jsr print
        lda muted
        bne sound_off
        lda #<sound_on
        ldy #>sound_on
        jsr print
        bra menu_key
sound_off:
        lda #<off
        ldy #>off
        jsr print
menu_key:
        jsr key
        cmp #27
        beq quit
        cmp #'M'
        bne menu_arrows
        lda muted
        eor #1
        sta muted
        jmp settings
menu_arrows:
        ldx #subject
        cmp #'A'
        beq prior
        cmp #8
        beq prior
        cmp #'D'
        beq later
        cmp #21
        beq later
        ldx #stage
        cmp #'W'
        beq prior
        cmp #11
        beq prior
        cmp #'S'
        beq later
        cmp #10
        beq later
        cmp #13
        beq begin
        sec
        sbc #'1'
        cmp #5
        bcs menu_key
        sta mode
        bra begin
prior:  lda $00,x
        bne dec_choice
        lda #6
dec_choice:
        dec a
        bra set_choice
later:  lda $00,x
        inc a
        cmp #6
        bcc set_choice
        lda #0
set_choice:
        sta $00,x
        jmp settings

quit:   jsr $FE84       ; normal text, full window, DOS command collector
        jsr $FB2F
        jsr $03EA
        stz $CE09       ; the hook mutes DOS echo
        jmp $EDBC

; Index the chosen set once. The last pool entry can be a distractor only.
begin:  lda subject
        asl a
        adc subject
        asl a
        adc stage
        asl a
        asl a
        tax
        lda sets+2,x
        sta total
        lda sets+3,x
        sta pool
        lda sets,x
        sta ptr
        lda sets+1,x
        sta ptr+1
        ldx #0
index:  txa
        sta deck,x
        lda ptr
        sta cards_lo,x
        lda ptr+1
        sta cards_hi,x
        clc
        lda ptr
        adc #14
        sta ptr
        bcc index_next
        inc ptr+1
index_next:
        inx
        cpx pool
        bne index
        lda mode
        beq round
        ldx total
shuffle:
        stx count
        jsr random_index
        tay
        dex
        lda deck,x
        pha
        lda deck,y
        sta deck,x
        pla
        sta deck,y
        cpx #1
        bne shuffle
round:  stz score
        stz misses
        stz current
next:   stz retry
        jsr clear_text
        jsr sky
        lda mode
        cmp #3
        bne single
        jsr orbit
        bra ready
single: ldx current
        jsr select_card
        lda #42
        ldx mode
        cpx #4
        bne place
        lda #14
place:  sta eq_y
        jsr equation
ready:  jsr status
        lda mode
        beq study
        cmp #4
        beq game
        jsr track
        jmp typing
game:   jsr prepare_game
        jmp choose
study:  jsr track
        jsr line1
        lda #<study_keys
        ldy #>study_keys
        jsr print
study_key:
        jsr play_key
        cmp #8
        beq back
        cmp #11
        beq back
        cmp #'A'
        beq back
        cmp #' '
        beq forward
        cmp #13
        beq forward
        cmp #21
        beq forward
        cmp #10
        beq forward
        cmp #'D'
        bne study_key
forward:
        inc current
        lda current
        cmp total
        bcc study_show
        stz current
study_show:
        jmp next
back:   lda current
        bne study_dec
        lda total
        sta current
study_dec:
        dec current
        bra study_show

; Orbit keeps a group of three problems in view. Previous answers are
; uncovered, the active row is underlined, and later blanks stay hidden.
orbit:  lda current
group:  cmp #3
        bcc group_start
        sbc #3
        bra group
group_start:
        sta group_row
        lda current
        sec
        sbc group_row
        sta slot
        lda #10
        sta eq_y
orbit_row:
        ldx slot
        cpx current
        beq orbit_skip
        jsr select_card
        lda slot
        cmp current
        bcs orbit_draw
        stz mask
orbit_draw:
        jsr equation
orbit_skip:
        inc slot
        lda slot
        cmp total
        beq active
        lda eq_y
        clc
        adc #40
        sta eq_y
        cmp #130
        bcc orbit_row
active: ldx group_row
        lda positions,x
        sta eq_y
        clc
        adc #21
        tax
        jsr stripe
        ldx current
        jsr select_card
        jmp equation

select_card:
        lda deck,x
        tax
        lda cards_lo,x
        sta card
        lda cards_hi,x
        sta card+1
        lda mode
        cmp #3
        bne field
        txa
        and #1
        inc a
field:  tay
        lda fields,y
        sta mask
        rts

; Render the worksheet's own digits and operators. Build the ASCII answer
; from exactly the symbols hidden on screen, including mixed-number spaces.
equation:
        ldy #2
eq_len: lda (card),y
        cmp #255
        beq eq_start
        iny
        bra eq_len
eq_start:
        lda center
        clc
        adc #2
        sec
        sty count
        sbc count
        sta left
        stz length
        ldy #2
eq_loop:
        lda (card),y
        cmp #255
        beq eq_done
        tax
        and mask
        beq visible
        txa
        and #31
        tax
        lda ascii,x
        ldx length
        sta answer,x
        inc length
        lda #17
        bra glyph
visible:
        txa
        and #31
glyph:  phy
        asl a
        tax
        lda glyphs,x
        sta src
        lda glyphs+1,x
        sta src+1
        lda eq_y
        sta top
        lda #2
        ldy #18
        jsr blit
        ply
        inc left
        inc left
        iny
        bra eq_loop
eq_done:
        rts

typing: jsr line1
        ldy #0
        bit mask
        bpl prompt
        iny
prompt: lda (card),y
        asl a
        tax
        lda prompts,x
        ldy prompts+1,x
        jsr print
        jsr line4
        lda #<type_keys
        ldy #>type_keys
        jsr print
        lda subject
        cmp #4
        bcc edit
        jsr line4
        lda #<fraction_keys
        ldy #>fraction_keys
        jsr print
edit:   jsr line2
        lda #<type_here
        ldy #>type_here
        jsr print
        stz typed
cursor: ldx typed
        lda #$BF
        sta ROW2+9,x
type_key:
        jsr play_key
        cmp #13
        beq submit
        cmp #8
        beq erase
        cmp #127
        beq erase
        cmp #' '
        beq accept
        cmp #'%'
        beq accept
        cmp #'.'
        bcc type_key
        cmp #':'
        bcs type_key
accept: ldx typed
        cpx #12
        bcs type_key
        sta input,x
        ora #128
        sta ROW2+9,x
        inc typed
        bra cursor
erase:  ldx typed
        beq type_key
        lda #$A0
        sta ROW2+9,x
        dec typed
        bra cursor
submit: ldx typed
        beq type_key
        lda #$A0
        sta ROW2+9,x
        ldx #0
        ldy #0
        lda answer
        cmp #'.'
        bne compare
        lda input
        cmp #'0'
        bne compare
        inx                     ; 0.5 and .5 are the same answer
compare:
        cpy length
        beq compared
        cpx typed
        bcc compare_char
        lda answer,y            ; accept an implicit final percent sign
        cmp #'%'
        bne wrong
        iny
        bra compare
compare_char:
        lda input,x
        cmp answer,y
        bne wrong
        inx
        iny
        bra compare
compared:
        cpx typed
        bne wrong
        bra correct

wrong:  ldx #165
        jsr tone
        lda retry
        bne show_answer
        inc retry
        ldx misses
        lda current
        tay
        lda deck,y
        sta missed,x
        inc misses
        lda mode
        cmp #4
        beq choose_again
        jsr line1
        lda #<TRY_AGAIN
        ldy #>TRY_AGAIN
        jsr print
        jmp edit
choose_again:
        jsr line2
        lda #<TRY_AGAIN
        ldy #>TRY_AGAIN
        jsr print
        jmp choose
show_answer:
        lda #<REVEAL
        ldy #>REVEAL
        bra feedback
correct:
        lda retry
        bne praise_it
        inc score
praise_it:
        ldx #68
        jsr tone
        ldx #47
        jsr tone
        jsr random
        and #7
        asl a
        tax
        lda praise,x
        ldy praise+1,x
feedback:
        pha
        phy
        lda mode
        cmp #4
        beq feedback_line
        jsr line1
        lda #<solved
        ldy #>solved
        jsr print
feedback_line:
        jsr line2
        ply
        pla
        jsr print
        stz mask
        jsr equation
        jsr status
        jsr line4
        lda #<continue_keys
        ldy #>continue_keys
        jsr print
continue:
        jsr play_key
        cmp #' '
        beq advance
        cmp #13
        bne continue
advance:
        inc current
        lda current
        cmp total
        beq finish
        jmp next

finish: jsr clear_text
        lda misses
        bne report
        lda #<certificate
        ldy #>certificate
        jsr picture
        lda #106
        sta eq_y
        lda #27
        sta center
        jsr line1
        lda #<perfect
        ldy #>perfect
        jsr print
        bra totals
report: jsr sky
        lda #57
        sta eq_y
        lda #20
        sta center
        jsr line1
        lda #<review_keys
        ldy #>review_keys
        jsr print
totals: lda #<summary
        sta card
        lda #>summary
        sta card+1
        ldy #2
        lda score
        jsr digits
        iny
        lda total
        jsr digits
        jsr equation
        lda #20
        sta center
        jsr line2
        lda #<points
        ldy #>points
        jsr print
        lda score
        jsr number
        lda #'/'
        jsr putc
        lda total
        jsr number
        jsr line4
        lda #<end_keys
        ldy #>end_keys
        jsr print
end_key:
        jsr play_key
        cmp #13
        bne not_again
        jmp begin
not_again:
        cmp #'R'
        bne end_key
        ldx misses
        beq end_key
        stx total
copy_missed:
        dex
        lda missed,x
        sta deck,x
        cpx #0
        bne copy_missed
        jmp round

digits: ldx #0
tenth:  cmp #10
        bcc units
        sbc #10
        inx
        bra tenth
units:  sta summary+1,y
        txa
        sta summary,y
        iny
        iny
        rts

; Blasternaut: put the result in a random lane, then fill the other
; lanes with distinct results from this worksheet, not random digits.
prepare_game:
        jsr random
        and #3
        sta target
        sta lane
        ldx #0
        jsr save_choice
        lda pool
        sta count
        lda #1
        sta chosen
; Start each distractor at a fresh random card. Scan forward on duplicate
; results so a set with only four different values still always terminates.
new_candidate:
        jsr random_index
        sta candidate
        bra fetch
find_choice:
        inc candidate
        lda candidate
        cmp pool
        bcc fetch
        stz candidate
fetch:  ldx candidate
        lda cards_lo,x
        sta ptr
        lda cards_hi,x
        sta ptr+1
        ldx #0
        ldy #2
read_result:
        lda (ptr),y
        cmp #255
        beq check_choice
        iny
        bit result_bit
        beq read_result
        and #31
        phx
        tax
        lda ascii,x
        plx
        sta answer,x
        inx
        bra read_result
check_choice:
        stx length
        stz answer,x
        ldx #0
check_next:
        ldy #0
same:   lda answer,y
        cmp choices,x
        bne different
        cmp #0
        beq find_choice
        inx
        iny
        bra same
different:
        txa
        and #$F8
        clc
        adc #8
        tax
        cmp choice_end
        bcc check_next
        inc lane
        lda lane
        and #3
        sta lane
        jsr save_choice
        inc chosen
        lda chosen
        cmp #4
        bne new_candidate
        ldx #0
launchpad:
        stx lane
        lda #62
        sta top
        jsr rocket
        ldx lane
        inx
        cpx #4
        bne launchpad
        stz lane
        jsr astronaut
        jsr line4
        lda #<game_keys
        ldy #>game_keys
        jmp print

save_choice:
        ldy lane
        lda length
        lsr a
        sta column
        lda centers,y
        sec
        sbc column
        sta column
        ldy #0
copy_choice:
        lda answer,y
        sta choices,x
        ora #128
        phx
        ldx column
        sta ROW1,x
        plx
        inc column
        inx
        iny
        cpy length
        bcc copy_choice
        stz choices,x
        txa
        and #$F8
        clc
        adc #8
        sta choice_end
        rts

choose: jsr play_key
        cmp #' '
        beq jump
        cmp #13
        beq jump
        cmp #'A'
        beq go_left
        cmp #8
        beq go_left
        cmp #'D'
        beq go_right
        cmp #21
        bne choose
go_right:
        jsr astronaut
        inc lane
        bra moved
go_left:
        jsr astronaut
        dec lane
moved:  lda lane
        and #3
        sta lane
        jsr astronaut
        bra choose
jump:   jsr astronaut
        jsr airborne
        ldx #7
hover:  jsr delay
        dex
        bne hover
        jsr airborne
        jsr astronaut
        lda lane
        cmp target
        beq blast
        jmp wrong
blast:  lda #62
        sta altitude
rise:   lda altitude
        sta top
        jsr rocket
        dec altitude
        dec altitude
        lda altitude
        sta top
        jsr rocket
        jsr delay
        lda altitude
        cmp #36
        bne rise
        jmp correct

rocket: ldx lane
        lda centers,x
        sec
        sbc #2
        sta left
        txa
        asl a
        tax
        lda rockets,x
        sta src
        lda rockets+1,x
        sta src+1
        lda #5
        ldy #46
        jmp blit
astronaut:
        lda #139
        sta top
        lda #<walker
        ldy #>walker
        jsr actor
        ldy #18
        lda #3
        jmp blit
airborne:
        lda #109
        sta top
        lda #<jumper
        ldy #>jumper
        jsr actor
        ldy #22
        lda #3
        jmp blit
actor:  sta src
        sty src+1
        ldx lane
        lda centers,x
        dec a
        sta left
        rts

; Status line and a runner tracking the progress of the round.
status: jsr line3
        lda mode
        asl a
        tax
        lda activities,x
        ldy activities+1,x
        jsr print
        lda #<(ROW3+12)
        sta dst
        lda current
        inc a
        jsr number
        lda #'/'
        jsr putc
        lda total
        jsr number
        lda mode
        beq status_done
        lda #<(ROW3+23)
        sta dst
        lda #<points
        ldy #>points
        jsr print
        lda score
        jsr number
status_done:
        rts
track:  lda mode
        cmp #3
        beq runner
        lda #<ship
        sta src
        lda #>ship
        sta src+1
        lda #84
        sta top
        lda #17
        sta left
        lda #6
        ldy #15
        jsr blit
runner: lda #<walker
        sta src
        lda #>walker
        sta src+1
        lda #129
        sta top
        lda #3
        sta left
        lda #0
        ldx #34
progress:
        clc
        adc current
        cmp total
        bcc progress_next
        sbc total
        inc left
progress_next:
        dex
        bne progress
        ldy #18
        lda #3
        jsr blit
        ldx #148
stripe: lda row_lo,x
        sta dst
        lda row_hi,x
        sta dst+1
        ldy #36
bar:    lda #$55
        sta (dst),y
        dey
        lda #$2A
        sta (dst),y
        dey
        cpy #2
        bne bar
        rts

; Clear only the drawing surface. Stars stay off the equation rows.
sky:    stz dst
        lda #$20
        sta dst+1
        ldy #0
        tya
clear:  sta (dst),y
        iny
        bne clear
        inc dst+1
        ldx dst+1
        cpx #$40
        bne clear
        ldx #159
stars:  lda row_lo,x
        sta dst
        lda row_hi,x
        sta dst+1
        jsr random
        and #7
        tay
        txa
        and #1
        beq star
        tya
        ora #32
        tay
star:   lda #$88
        sta (dst),y
        txa
        sec
        sbc #5
        tax
        bcs stars
        rts

; A x Y byte rectangle from src to (left,top). Sprites XOR for erase;
; equations overwrite so revealing a blank removes its underline.
blit:   sta width
        sty height
        ldx top
blit_row:
        clc
        lda row_lo,x
        adc left
        sta dst
        lda row_hi,x
        sta dst+1
        ldy width
blit_byte:
        dey
        lda width
        cmp #3
        lda (src),y
        bcc store
        eor (dst),y
store:  sta (dst),y
        cpy #0
        bne blit_byte
        clc
        lda src
        adc width
        sta src
        bcc blit_next
        inc src+1
blit_next:
        inx
        dec height
        bne blit_row
        rts

picture:
        sta src
        sty src+1
        ldy #0
pic_col:
        ldx #0
pic_run:
        jsr read_byte
        bmi run
        stz repeat
        inc repeat
        bra paint
run:    and #127
        sta repeat
        jsr read_byte
paint:  pha
        lda row_lo,x
        sta dst
        lda row_hi,x
        sta dst+1
        pla
        ora #128
        sta (dst),y
        inx
        dec repeat
        bne paint
        cpx #160
        bne pic_run
        iny
        cpy #40
        bne pic_col
        rts
read_byte:
        lda (src)
        inc src
        bne read_done
        inc src+1
read_done:
        ora #0
        rts

clear_text:
        jsr line1
        jsr line2
        jsr line3
line4:  lda #<ROW4
        ldy #>ROW4
        bra blank
line3:  lda #<ROW3
        ldy #>ROW3
        bra blank
line2:  lda #<ROW2
        ldy #>ROW2
        bra blank
line1:  lda #<ROW1
        ldy #>ROW1
blank:  sta dst
        sty dst+1
        ldy #39
        lda #$A0
spaces: sta (dst),y
        dey
        bpl spaces
        rts
print:  sta src
        sty src+1
        ldy #0
string: lda (src),y
        beq printed
        jsr putc
        iny
        bra string
printed:
        rts
number: ldx #'0'
tens:   cmp #10
        bcc digit
        sbc #10
        inx
        bra tens
digit:  pha
        txa
        jsr putc
        pla
        ora #'0'
putc:   ora #128
        sta (dst)
        inc dst
        rts

play_key:
        jsr key
        cmp #27
        bne keep
        jmp menu
key:    inc seed
        lda KBD
        bpl key
        bit STROBE
        and #127
        cmp #'a'
        bcc keep
        cmp #'z'+1
        bcs keep
        and #$DF
keep:   rts
random_index:
        jsr random
modulo: cmp count
        bcc keep
        sbc count
        bra modulo
random: lda seed
        asl a
        bcc nonzero
        eor #$1D
nonzero:
        bne random_ok
        lda #1
random_ok:
        sta seed
        rts
tone:   lda muted
        bne quiet
        lda #60
note:   bit SPEAKER
        phx
pitch:  dex
        bne pitch
        plx
        dec a
        bne note
quiet:  rts
delay:  phy
        phx
        ldx #20
outer:  ldy #0
inner:  dey
        bne inner
        dex
        bne outer
        plx
        ply
        rts

pick_subject: .asciiz "A/D: "
pick_stage:   .asciiz "   W/S: STAGE"
pick_mode:    .asciiz "1 COUNTDOWN   2 IGNITION   3 LIFT-OFF"
pick_game:    .asciiz "4 ORBIT   5 BLASTERNAUT    RETURN: "
pick_exit:    .asciiz "ESC: DOS                   M: SOUND "
off:          .asciiz "OFF"
sound_on:     .asciiz "ON"
study_keys:   .asciiz "ARROWS: CARDS   SPACE: NEXT   ESC: MENU"
type_keys:    .asciiz "RETURN: ENTER  BACKSPACE: FIX  ESC: MENU"
fraction_keys:.asciiz "E.G. 1 1/2 OR .25   RETURN: OK  ESC:MENU"
type_here:    .asciiz "ANSWER:  "
game_keys:    .asciiz "LEFT/RIGHT: MOVE  SPACE: JUMP  ESC:MENU"
continue_keys:.asciiz "SPACE: CONTINUE                ESC: MENU"
solved:       .asciiz "CHECK THE EQUATION ABOVE."
points:       .asciiz "SCORE: "
review_keys:  .asciiz "R: REVIEW THE ONES YOU MISSED"
perfect:      .asciiz "100%   CONGRATULATIONS!"
end_keys:     .asciiz "RETURN: PLAY AGAIN             ESC: MENU"
ascii:        .text "0123456789=.%+-/x_: "
fields:       .byte 0,64,128,0,64
positions:    .byte 10,50,90
centers:      .byte 5,15,25,35
result_bit:   .byte 64
center:       .byte 20
summary:      .byte 0,0,0,0,15,0,0,255
eq_y:         .byte 0
group_row:    .byte 0
slot:         .byte 0
target:       .byte 0
lane:         .byte 0
altitude:     .byte 0
choice_end:   .byte 0
column:       .byte 0
chosen:       .byte 0
candidate:    .byte 0
typed:        .byte 0
length:       .byte 0
answer:       .res 12
input:        .res 12
choices:      .res 32
cards_lo:     .res 41
cards_hi:     .res 41
deck:         .res 41           ; up to 40 cards plus the ADD.6 distractor
missed:       .res 40
