# Draw the character before fitting the rig

Start with the artist's strongest drawing. Keep the user's chosen proportions, outfit and mood. If you have a blank brief, invent a character with a job, an attitude and a shape the player can spot during a crowded exchange.

## Make one small art decision before coding movement

Sketch the character in the native playfield alongside the nearest threat. Use the actual camera and a busy patch of scenery. Draw a relaxed pose, a stride with opposing arms and legs, and the instant of contact or landing. Code-drawn shapes or a hand-pixeled grid work. Save this first pass for comparison. Use it as the standard for the moving character.

Pick the height from the scene. A platformer needs to show the next landing. A fighter needs room to see the fist crossing the opponent's guard. A tiny body in a large arena can pass every joint check while hiding the action. If the subject already has a strong design, skip straight to testing it at play size.

## Two ways to draw the same courier

These examples illustrate decisions you can transfer to another brief. Make your own choices about costume, proportions, palette and light.

| Decision | Graphic silhouette | Directional light |
|---|---|---|
| Profile | Flat cap, projecting brim, a step for the nose and one eye under a low brow | Swept hair with two distinct tufts, a cut-in at the temple, a light cheek under a dark brow |
| Torso | A short jacket tapering to a belt. A diagonal strap breaks up the broad chest. | A dark rib plane, a bright near shoulder and one lit fold over the elbow. Keep the torso shadow continuous. |
| Limb separation | A dark far glove and a squared near cuff. Leave a wedge of sky between forearm and coat. | Cool far limbs, a warm leading knuckle, and a short edge light on the leading boot. Preserve a dark outline at contact. |
| Palette example | Ink `#17212c`, shadow `#804229`, coat `#ef9934`, lit cloth `#ffd684`, scarf `#c33c36` | Ink `#19152f`, cool shade `#493760`, coat `#ea722b`, lit cloth `#ffcf65`, rim `#a3bbdb` |
| Secondary shape | A single folded scarf tail. Retain the knot in silhouette. | Two staggered tails with lit top edges. Keep the free ends clear of the striking hand. |

For a small pixel face, draw the **outside edge** first. Establish the forehead, nose, chin and the leading side of the collar before placing a single eye. Hide the far eye in a true side view. Give a blink a dark closed lid. Check the other facing and the passing three-quarter view. A moving catchlight alone rarely communicates a turn.

## Attach the drawing to movement

- **Drawn pixels.** Keep your own keys and timing where a changing contour matters. Use the live state, facing, distance and contact events to select the drawing. Keep the planted sole at its world contact as weight moves over it. A hand-drawn smear can replace the attack silhouette for a frame.
- **Rigged pixels or cutouts.** Use the joint locations as pivots. In the starter, `drawBody` in `engine/render.js` gets local bones in `ch.local`. Each bone runs from `(x, y)` to `(ex, ey)`. Draw tapered panels along that segment. Widen a cuff at the wrist, cut a notch at the back of the knee and give the boot a heel and toe. Overlap elbow and knee joins inside the contour. Use the supplied `upper` transform for upper parts and the existing far-to-near order. The canvas already mirrors the body once.
- **Light and face.** Cluster shadows into readable shapes. If the light is fixed in the scene, check the lit edge after a turn. Add your ramp to the palette before quantization. Keep the pixel face pass after it. Align `rig.draw.face` with the new skin area and preserve blink, gaze and the profile turn. Avoid a second set of eyes painted into the head.
- **Portrait or mesh.** Recheck the intended volume under the strongest expression and turn. Preserve the design's asymmetry and large shadow groups. Small-sprite eye and outline conventions do not transfer to close-ups.

## Compare in motion

Replay both drawings over the same background with identical inputs, seed, camera, scale and timing. Start with effects off. Inspect the first few steps, full stride, reversal, airborne apex and contact at real speed. Then view the [native poses and motion strip](self-review.md). Use the enlarged view to locate broken pixels.

Can you tell the travel direction from the head alone? Can you find the near hand, the support foot and the point of contact when bodies overlap? Does the scarf stay behind the action? Are the three original poses still recognizable? Fix the contour, draw order or light at the first unreadable frame. Replay with effects restored and keep the earlier drawing when a revision loses clarity. Let an independent viewer compare the results with the labels hidden.
