# G0700 — Luthier Centrifuge

Original single-screen 2D Canvas game (`960 × 540` logical canvas) where players operate three soundboard-fret centrifuge rigs across acoustic workshop benches, spinning density drums to separate mixed ores into matching outer collector rings as ambient temperature cycles between **Expansion** and **Contraction**.

## Controls
- **Click / Hold** a rig to spin its density drum and send ores outward by density
- **Keys `1` / `2` / `3`** to pulse/spin individual rigs
- **`Space`** to pulse/spin all three rigs
- **`R` key** or **RETRY** button for a clean reset

## Level 1 Verification (Fresh Load)

| Test Case | Input / Action | Expected | Result |
| --- | --- | --- | --- |
| Opening hint | Start from fresh load | `firstHintActive: true` (`HOLD [2] OR CLICK TO SPIN`) | `true` — PASS |
| Incorrect action | Quartz ore (`id: 1`) hits Amber collector band (`id: 0`) | Ore bounces back inside drum; no score credit; no tension spike in Level 1 | `BOUNCED`, `score: 0`, `tension: 0`, `hint: true` — PASS |
| First valid separation | Amber ore (`id: 0`) hits open Amber band (`id: 0`) at sprite bound | Score credited (`+15`); hint cleared | `CREDITED`, `score: 15`, `hint: false` — PASS |
| Winning sequence | 6/6 ores separated into matching open bands | Level 1 completes; HUD freezes with snapshot | `completed: true`, `snapshot: { progress: "6/6", score: 90, time: "5.5" }` — PASS |
| Restart (`R` / RETRY) | Reset after completion | Restores opening arrangement and clears frozen state | `score: 0`, `separatedTotal: 0`, `hint: true`, `completed: false` — PASS |

No blocking issues found before Level 2. `node --check "G0700/game.js"` passed cleanly.
