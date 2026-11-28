"""Build Rook-deck.pptx from the exported slide PNGs (one full-bleed image per 16:9 slide, with speaker notes)."""
import sys
from pathlib import Path

from pptx import Presentation
from pptx.util import Emu

NOTES = [
    "Rook finds business-logic bugs by running them on the real app, shrinks them to the smallest proof, and only calls a fix done when a deterministic engine verifies it.",
    "Each request is valid on its own. The bug only exists in the sequence: a cancelled order refunded again. Every unit test still passes.",
    "An AI reviewer can only say 'this might be wrong'. Rook gives a replayable counterexample, judged by code, not by the model.",
    "IBM Bob understands and proposes; the engine runs, judges, shrinks, replays and verifies. Only the engine can say 'rule broken' or 'verified'.",
    "One command runs six stages. Bob does the thinking, you approve the rules, the engine does all judging.",
    "Thirteen agents, each a Bob Shell custom mode with its own tool rights, called with bob run --mode.",
    "The CLI is the main product: agents appear live in the terminal, and nothing runs until you approve the rules.",
    "The shop-app refund bug end to end: 4-step counterexample replayed 10/10, root cause at orders.js line 264, a one-line fix, and four engine checks before the PR.",
    "The same agents and event stream run in the browser. Demo runs replay recorded Bob output, so they cost nothing.",
    "Rook runs other people's code, so it is sandboxed, never executes model output, keeps humans in the loop and never pushes to the default branch.",
    "Thirteen agents, ten-out-of-ten replays, four verify checks, and about 14 of 40 Bobcoins for the whole build thanks to record and replay.",
    "Next: Rook on every pull request and as a CI gate. Don't ask AI if your code is correct. Make the code prove it.",
]

src, out = Path(sys.argv[1]), Path(sys.argv[2])
prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)  # 16:9, 13.333 x 7.5 in
blank = prs.slide_layouts[6]
for i, png in enumerate(sorted(src.glob("rook-*.png"))):
    slide = prs.slides.add_slide(blank)
    slide.shapes.add_picture(str(png), 0, 0, prs.slide_width, prs.slide_height)
    if i < len(NOTES):
        slide.notes_slide.notes_text_frame.text = NOTES[i]
prs.save(out)
print("saved", out, len(prs.slides), "slides")
