; Native 65C02 control loop for the WHCS archive. WIHICS.ML still runs the
; scene scripts, draws the original font, portraits and menus, and plays
; the score. Its Applesoft caller and BASIC.SYSTEM are not required.
        .org $9700
COL     = $24
ROW     = $25
PTR     = $80
STR     = $82
SCENE   = $6b00
TOTAL   = SCENE+1
TURNS   = SCENE+2
ITEMS   = SCENE+3
GAME    = SCENE+4
SOUND   = SCENE+5
; STORE integers are big endian pairs. Only the low byte is needed here.
GATE    = SCENE+167
LOOT    = SCENE+246
PLACE   = SCENE+325
BAG     = SCENE+346
WANT    = SCENE+389
ASKS    = SCENE+424
TITLES  = SCENE+444
DETAILS = SCENE+559
BLOCKED = SCENE+676
OBJECTS = SCENE+899
NAMES   = SCENE+957
GREETING= SCENE+987
HINTS   = SCENE+1038
REPLY   = SCENE+1215

start:
        bit $c082
        bit $c050
        bit $c057
        bit $c054
        bit $c052
        lda #11
        sta COUNT+1
        lda #<ML
        ldx #>ML
        ldy #$40
        jsr LOAD_PAGES
        ; WIHICS.ML unconditionally clears the pending-key flag after
        ; a staccato gap. Return that key instead of losing a menu step.
        lda #$4c
        sta $4301
        lda #<gap
        sta $4302
        lda #>gap
        sta $4303
        lda #$ff
        sta $32
choose:
        ldx #$ff
        txs
        jsr clear
        jsr say
        .asciiz "   Where in Hell is Carmen Santiago?"
        jsr newline
        jsr newline
        jsr say
        .asciiz "Choose a scenario:"
        jsr newline
        jsr newline
        lda #<scenarios
        ldx #>scenarios
        jsr print
        stz COL
        lda #21
        sta ROW
        jsr say
        .asciiz "Arrows: select   Return: choose"
        jsr newline
        jsr say
        .asciiz "Esc: back"
        lda #36
        jsr script
select_scenario:
        lda #4
        ldx #3
        jsr full_menu
        bcc select_scenario
        beq restore_game
        clc
        adc #39
        jsr load_game
        bra study
restore_game:
        lda #56
        jsr load_game
        jmp enter
load_game:
        ldx #0
        ldy #$6b
        jsr load
apply_sound:
        lda SOUND
        sta $fb
        jmp $401e
study:
        jsr clear
        jsr say
        .asciiz "Choose a dossier or start the game"
        jsr newline
        jsr newline
        jsr say
        .asciiz "Start game"
        jsr newline
        jsr people
        jsr newline
        lda GAME
        cmp #1
        bne second
        lda #<info1
        ldx #>info1
        bra describe
second: lda #<info2
        ldx #>info2
describe:
        jsr print
        lda #2
        ldx #8
        jsr full_menu
        bcs picked
        jmp choose
picked: bne read_book
        jmp enter
read_book:
        dec a
        jsr dossier
        bra study
dossier:
        sta person
        jsr portrait
        lda #$d0
        sta book
        lda #$12
        sta book+1
        bra sheet
portrait:
        lda person
        clc
        adc #42
        ldx GAME
        cpx #2
        bne first
        clc
        adc #7
first:  ldx #0
        ldy #$10
        jsr load
        ldx #0
copy_portrait:
        lda $1000,x
        sta $480c,x
        lda $1100,x
        sta $490c,x
        cpx #$d0
        bcs next_byte
        lda $1200,x
        sta $4a0c,x
next_byte:
        inx
        bne copy_portrait
        rts
sheet:
        jsr clear
        lda person
        jsr name
        jsr newline
        lda #0
        sta $fb
        lda #28
        sta $fc
        lda #8
        sta $fd
        jsr $4003
        lda book
        sta PTR
        lda book+1
        sta PTR+1
line:
        lda (PTR)
        beq wait_key
        cmp #'*'
        beq pause
        jsr putc
        jsr advance
        bra line
pause:  jsr advance
        lda (PTR)
        cmp #'*'
        beq wait_key
        jsr advance
        lda PTR
        sta book
        lda PTR+1
        sta book+1
        jsr wait_key
        cmp #27
        bne sheet
        rts
wait_key:
        lda $c000
        bpl wait_key
        bit $c010
        and #$7f
        rts

enter:
        ldx #$ff
        txs
        jsr clear
        lda SCENE
        jsr script
look:
        jsr bottom
        lda SCENE
        jsr title
        jsr newline
        lda SCENE
        ldx #<DETAILS
        ldy #>DETAILS
        jsr string
        lda SCENE
        beq end_game
        cmp #35
        bne commands
end_game:
        jsr right
        jsr say
        .asciiz "Key to restart"
        jsr key
        jmp choose
commands:
        jsr panel
        jsr say
        .asciiz "Move down"
        jsr next_line
        jsr say
        .asciiz "Move up"
        jsr next_line
        jsr say
        .asciiz "View map"
        jsr next_line
        jsr say
        .asciiz "Inventory"
        jsr next_line
        jsr say
        .asciiz "Call a name"
        jsr next_line
        jsr say
        .asciiz "Use an item"
        jsr next_line
        jsr say
        .asciiz "Look around"
        jsr next_line
        jsr say
        .asciiz "Search for items"
        jsr next_line
        jsr say
        .asciiz "Save"
        jsr next_line
        jsr say
        .asciiz "Restart"
        jsr next_line
        jsr say
        .asciiz "Quit"
        jsr next_line
        jsr say
        .asciiz "Sound: "
        lda SOUND
        beq off
        jsr say
        .asciiz "on"
        bra action
off:    jsr say
        .asciiz "off"
action:
        lda #3
        ldx #12
        jsr side_menu
        bcc action
        asl a
        tax
        jmp (actions,x)
actions:
        .word down,up,map,inventory,call_name,use,look,search,save,restart,quit,toggle

down:
        lda SCENE
        asl a
        tax
        lda GATE,x
        bne obstacle
        inc SCENE
travel: jsr spend
        jmp enter
up:     lda SCENE
        cmp #1
        beq action
        dec SCENE
        bra travel
obstacle:
        jsr bottom
        lda SCENE
        jsr gate_message
        bra action
spend:  dec TURNS
        beq lost
        rts
lost:   stz SCENE
        jmp enter
toggle: lda SOUND
        eor #1
        sta SOUND
        jsr apply_sound
        jmp commands
save:
        lda #56
        ldx #0
        ldy #$6b
        jsr setup
        jsr STORE
        jsr bottom
        jsr say
        .asciiz "Game saved."
        jmp action
restart:
        jsr confirm
        jmp choose
quit:   jsr confirm
        jmp ($fffc)
confirm:
        jsr bottom
        jsr say
        .asciiz "Are you sure? (Y/N)"
        jsr key
        and #$df
        cmp #'Y'
        beq yes
        pla
        pla
        jmp look
yes:    rts

map:
        lda SCENE
        sta location
        stz map_page
map_move:
        lda #37
        ldx location
        cpx #10
        bcc region
        inc a
        cpx #19
        bcc region
        inc a
region: cmp map_page
        beq label
        sta map_page
        jsr clear
        lda map_page
        jsr script
        jsr $4006
        stz playing
        jsr right
        jsr say
        .asciiz "Arrows: move"
        jsr next_line
        jsr say
        .asciiz "Esc: return"
label:  jsr bottom
        lda location
        jsr title
        lda location
        cmp SCENE
        bne mark
        jsr say
        .asciiz " [here]"
mark:   jsr marker
        jsr wait_key
        pha
        jsr marker
        pla
        cmp #27
        beq leave_map
        cmp #8
        beq previous
        cmp #11
        beq previous
        lda location
        cmp #34
        bcs redraw
        inc location
redraw: jmp map_move
previous:
        lda location
        beq redraw
        dec location
        bra redraw
leave_map:
        jmp enter
; The Applesoft shape-table routines aren't present; mark the same spot
; with a small XOR block using the original map coordinate tables.
marker:
        ldx location
        lda $4062,x
        ldy #0
divide: cmp #7
        bcc column
        sbc #7
        iny
        bra divide
column: sty $fc
        lda $4085,x
        sta $fd
        lda #1
        sta $fe
        lda #4
        sta $ff
        jmp $4000

search:
        jsr bottom
        lda SCENE
        asl a
        tax
        lda LOOT,x
        beq empty
        bmi empty
        stz LOOT,x
        jsr acquire
        jmp used
empty:  jsr say
        .asciiz "Nothing found."
        jmp used
acquire:
        pha
        asl a
        tax
        pla
        sta BAG,x
        pha
        jsr say
        .asciiz "You found: "
        pla
        jsr item
        jmp newline
inventory:
        jsr bottom
        jsr say
        .asciiz "Inventory"
        jsr goods
        jsr key
        jmp commands
use:    jsr bottom
        jsr say
        .asciiz "Use which item?"
        jsr goods
        beq cancel
        lda SCENE
        asl a
        tax
        lda chosen
        cmp GATE,x
        bne nothing
        stz GATE,x
        jsr consume
        jsr bottom
        lda SCENE
        clc
        adc #36
        jsr gate_message
        bra used
nothing:
        jsr bottom
        jsr say
        .asciiz "Nothing happens."
used:   jsr spend
cancel: jmp commands
consume:
        lda chosen
        asl a
        tax
        stz BAG,x
        rts
goods:  jsr right
        jsr say
        .asciiz "Nothing"
        stz goods_list
        lda #1
        sta entries
        sta index
goods_loop:
        lda index
        asl a
        tax
        lda BAG,x
        beq skip_item
        ldx entries
        sta goods_list,x
        inc entries
        jsr next_line
        lda index
        jsr item
skip_item:
        inc index
        lda ITEMS
        cmp index
        bcs goods_loop
        lda #0
        ldx entries
        jsr side_menu
        tax
        lda goods_list,x
        sta chosen
        rts

call_name:
        jsr bottom
        jsr say
        .asciiz "Which shade?"
        jsr list
        ldx #8
        lda #0
        jsr side_menu
        bne calling
        jmp commands
calling:
        dec a
        sta person
        jsr spend
        jsr bottom
        lda person
        asl a
        tax
        stx who
        lda PLACE,x
        cmp SCENE
        beq present
        cpx #0
        bne absent
        jmp lost
absent: jsr say
        .asciiz "No answer."
        jmp commands
present:
        lda ASKS,x
        bne speaks
        lda WANT,x
        jsr have
        bne speaks
        ldx who
        lda WANT+14,x
        jsr have
        bne speaks
        lda person
        jsr greet
        jmp commands
have:   cmp #17
        bcc in_range
        lda #0
        rts
in_range:
        asl a
        tax
        lda BAG,x
        rts
speaks: lda person
        clc
        adc #7
        jsr greet
        jsr portrait
talk:
        jsr panel
        jsr say
        .asciiz "Leave"
        jsr next_line
        jsr say
        .asciiz "Ask about..."
        jsr next_line
        jsr say
        .asciiz "Bribe the shade"
        jsr next_line
        jsr next_line
        ldx who
        lda ASKS,x
        jsr number
        jsr say
        .asciiz " questions"
        stz $fb
        lda #24
        sta $fc
        lda #90
        sta $fd
        jsr $4003
talk_choice:
        lda #3
        ldx #3
        jsr side_menu
        beq leave
        cmp #2
        beq bribe
        ldx who
        lda ASKS,x
        beq talk_choice
        jsr list
        jsr say
        .asciiz "Items"
        lda #0
        ldx #9
        jsr side_menu
        beq resume
        dec a
        sta topic
        jsr spend
        ldx who
        dec ASKS,x
        jsr bottom
        lda topic
        asl a
        asl a
        asl a
        sec
        sbc topic
        clc
        adc person
        ldx #<HINTS
        ldy #>HINTS
        jsr descriptor
        jsr reward
        jsr show_string
resume: jmp talk
leave:  jmp commands
bribe:
        jsr bottom
        jsr say
        .asciiz "Offer which item?"
        jsr goods
        beq resume
        jsr spend
        jsr bottom
        ldx who
        lda chosen
        ldy #0
        cmp WANT,x
        beq accept
        ldy #7
        cmp WANT+14,x
        beq accept
        ldy #14
        bra respond
accept: lda ASKS,x
        clc
        adc #3
        sta ASKS,x
        jsr consume
respond:
        tya
        clc
        adc person
        ldx #<REPLY
        ldy #>REPLY
        jsr string
        jmp talk

; Two leading digits grant an item once. Advance the saved descriptor
; past the digits so subsequent questions still display the clue.
reward:
        lda (STR)
        cmp #2
        bcc no_reward
        lda (PTR)
        cmp #'0'
        bcc no_reward
        cmp #'2'
        bcs no_reward
        and #1
        beq units
        lda #10
units:  ldy #1
        clc
        adc (PTR),y
        sec
        sbc #'0'
        pha
        lda (STR)
        dec a
        dec a
        sta (STR)
        jsr advance
        jsr advance
        lda PTR
        sta (STR),y
        iny
        lda PTR+1
        sta (STR),y
        pla
        ldx STR
        phx
        ldx STR+1
        phx
        jsr acquire
        plx
        stx STR+1
        plx
        stx STR
        jsr get_pointer
no_reward:
        rts

list:
        jsr right
        jsr say
        .asciiz "Nobody"
        jsr next_line
people: lda COL
        sta indent
        stz index
person_loop:
        lda index
        jsr name
        jsr newline
        lda indent
        sta COL
        inc index
        lda index
        cmp #7
        bne person_loop
        rts
panel:  jsr right
        lda TURNS
        jsr number
        jsr say
        .asciiz "/"
        lda TOTAL
        jsr number
        jsr say
        .asciiz " turns left"
        lda #3
        sta ROW
        lda #20
        sta COL
        rts
number: ldx #'0'
hundreds:
        cmp #100
        bcc h_done
        sbc #100
        inx
        bra hundreds
h_done: pha
        txa
        jsr putc
        pla
        ldx #'0'
tens:   cmp #10
        bcc t_done
        sbc #10
        inx
        bra tens
t_done: pha
        txa
        jsr putc
        pla
        ora #'0'
        jmp putc

; Menus return a zero-based choice (carry clear on Escape).
full_menu:
        stz left
        ldy #40
        bra menu
side_menu:
        ldy #20
        sty left
menu:   sty width
        sta top
        stx entries
        stz choice
select:
        jsr highlight
        jsr key
        pha
        jsr highlight
        pla
        cmp #13
        beq selected
        cmp #27
        beq escape
        cmp #8
        beq prev
        cmp #11
        beq prev
        cmp #10
        beq forward
        cmp #21
        bne select
forward:
        inc choice
        lda choice
        cmp entries
        bcc select
        stz choice
        bra select
prev:   lda choice
        bne decrement
        lda entries
        sta choice
decrement:
        dec choice
        bra select
selected:
        sec
        lda choice
        rts
escape: clc
        lda #0
        rts
highlight:
        lda left
        sta $fc
        lda width
        sta $fe
        clc
        lda top
        adc choice
        asl a
        asl a
        asl a
        sta $fd
        lda #8
        sta $ff
        jmp $4000
key:    lda playing
        beq raw
        jsr $4006
        lda $fa
        bne pressed
        stz playing
raw:    jmp wait_key
pressed:rts
gap:    jsr $41e4
        lda $4aff
        beq keep_playing
        stz $4aff
        rts
keep_playing:
        jmp $4310
script: ldx #$e0
        ldy #$4a
        jsr load
        stz $19
        lda #$4b
        sta $1a
        sta playing
        rts
load:   jsr setup
        jmp READ
setup:  stx ADDR
        sty ADDR+1
        asl a
        asl a
        tax
        stz POS
        lda records,x
        sta POS+1
        lda records+1,x
        sta POS+2
        lda records+2,x
        sta COUNT
        lda records+3,x
        sta COUNT+1
        rts

clear:  stz playing
        stz COL
        stz ROW
        stz $fb
        jmp $400f
bottom: stz COL
        stz $fc
        stz $fb
        lda #20
        sta ROW
        lda #160
        sta $fd
        lda #40
        sta $fe
        lda #32
        sta $ff
        jmp $400c
right:  stz $fb
        stz $fd
        stz ROW
        lda #20
        sta COL
        sta $fc
        sta $fe
        lda #80
        sta $ff
        jsr $400c
        lda #80
        sta $fd
        jmp $400c
next_line:
        inc ROW
        lda #20
        sta COL
        rts
newline:
        inc ROW
        stz COL
        rts
putc:   cmp #13
        beq newline
        ldx COL
        cpx #40
        bcc draw
        jsr newline
draw:   ldx ROW
        cpx #24
        bcs clipped
        jsr $4177
        inc COL
clipped:rts

say:    pla
        sta PTR
        pla
        sta PTR+1
        jsr advance
        jsr print_loop
        jsr advance
        jmp (PTR)
print:  sta PTR
        stx PTR+1
print_loop:
        lda (PTR)
        beq printed
        jsr putc
        jsr advance
        bra print_loop
advance:inc PTR
        bne printed
        inc PTR+1
printed:rts
name:   ldx #<NAMES
        ldy #>NAMES
        bra string
title:  ldx #<TITLES
        ldy #>TITLES
        bra string
item:   ldx #<OBJECTS
        ldy #>OBJECTS
        bra string
greet:  ldx #<GREETING
        ldy #>GREETING
        bra string
gate_message:
        ldx #<BLOCKED
        ldy #>BLOCKED
string:
        jsr descriptor
show_string:
        lda (STR)
        sta chars
        ldy #0
char_loop:
        cpy chars
        beq printed
        lda (PTR),y
        jsr putc
        iny
        bra char_loop
descriptor:
        stx STR
        sty STR+1
        sta chars
        asl a
        clc
        adc chars
        clc
        adc STR
        sta STR
        bcc get_pointer
        inc STR+1
get_pointer:
        ldy #1
        lda (STR),y
        sta PTR
        iny
        lda (STR),y
        sta PTR+1
        rts
book:   .word 0
chars:  .byte 0
location:.byte 0
map_page:.byte 0
person: .byte 0
who:    .byte 0
chosen: .byte 0
topic:  .byte 0
index:  .byte 0
indent: .byte 0
playing:.byte 0
top:    .byte 0
left:   .byte 0
width:  .byte 0
entries:.byte 0
choice: .byte 0
goods_list: .res 17
