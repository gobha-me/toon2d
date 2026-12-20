# When to choose frame-by-frame or pre-rendered 3D instead

Rigging is not always right. Choose:

**Frame-by-frame (hand-drawn)** when:
- the move is a signature action whose silhouette must change shape (attacks, supers, transformations): use
  smears, multiples and hit-stop (SoR4). **Smears belong on attacks and dashes, not runs.**
- the art style is too painterly to rotate (baked light) and the moveset is small;
- the camera is close and the character turns a lot (rigs from one view look flat when turning).
Keep it reactive anyway: drive frame-by-frame actions from the same state machine, add a parameter face on top,
use IK only for foot plant correction, and scale playback by gameplay (speed, charge).

### Hand-drawn pixels in a live game

Block the silhouette in [the art guide](our-style.md) at the actual play size. Draw contact, compression,
passing and flight for each lead leg on one grid. Mark the ground line and ankle in each key. Keep the
near leg identifiable when it crosses the far leg. Choose the run phase by distance travelled so a
speed change preserves the planted foot. Choose jump, fall, hit and recovery keys from gameplay events.
Check the first moving frame, a mid-stride reversal and a landing before adding effects. Swap in hand-drawn
keys only for the actions that benefit if the rest of the character uses a rig.

**Pre-rendered 3D → sprites** when:
- the moveset is large (dozens of moves) or needs 4-8 directions (Hades);
- you need lifelike fidelity in gameplay. Paint over or use toon shading so it doesn't read as plastic;
- consistent volumes in every direction matter more than reactivity.

**Never: AI-generated frame flipbooks for gameplay locomotion.** Measured: 6 frames per cycle (~6 fps), head bob
~10% of height (real walking ~2-3%), scale drift between frames, near and far legs swap identity ("4 legs"),
crossfading doubles legs, every new move is another batch that won't match the character. AI art is fine as source
for parts, keys to redraw, faces and busts.

**Hybrid (usually best)**: rigged locomotion + idle + face (reactive, cheap), hand-drawn or 3D-rendered frames for
attacks and special moves, sharing one state machine and one palette.
