// Gesellschaftsstrasse 6: the window grid of the long facades, shared by the facade shader (facade.js, style 4),
// the birdhouse placement (birdhouse.js) and the 3D office behind the birdhouse (office.js), so all three agree.
//
// Measured from the owner's photographs (docs/images/G6_*.JPG, g6_*.JPG) and the building model; the numbers are
// estimates good to a few centimetres, not survey data:
//   - three ribbon window rows over a lower-ground row (four storeys), the model's 15.04 m roof gives a storey pitch of ~3.76 m
//   - tall window panes in an aluminium ribbon, pitch ~1.05 m, narrow mullions between panes
//   - a wide light-grey post after every third pane (one office = three panes = ~3.2 m of facade)
//   - dark exposed-aggregate concrete between the window rows
//   - the box hangs on the mullion between the 11th and 12th pane counted from the right-hand (NW) end of the NE wall
//     (the owner's description "between the 11th and 12th window from the right"); the pin coordinates land 5 cm from it
// Wall coordinates: u runs along the wall from its RIGHT end seen from outside (the same u the pack bakes into aWall.x).
export const G6 = {
	KIND: 14,           // kind id of the landmark style (10 + style 4)
	PITCH: 1.0545,      // axis-to-axis distance of the panes (m)
	END: 0.55,          // closed concrete pier at the right end of the long walls (m)
	END_L: 0.55,        // minimum pier at the left end
	POST_NARROW: 0.05,  // mullion between two panes of one office
	POST_WIDE: 0.16,    // post between two offices
	FRAME: 0.045,       // aluminium frame around the glass
	SILL: 0.95,         // sill above the finished floor (upper floors)
	WIN_H: 2.05,        // height of the window opening (the window is a little over half of the storey height in the photographs)
	BOX_BELOW_HEAD: 0.2, // the box hangs with its centre this far under the window head
	// the office behind the birdhouse: panes 11..13 from the right, the box on the mullion between 11 and 12
	BOX_PANE: 11,       // the box is on the boundary after this pane (1-based, counted from the right)
	OFFICE_PANES: 3,
	OFFICE_DEPTH: 6.0,  // clear depth (m), as stated by the owner
	WALL_T: 0.30,       // thickness of the facade wall
	CEIL: 3.15,         // clear height of the room (suspended ceiling under the slab)
	STOREYS: 4,         // drawn storeys: lower ground floor + 3 ribbon rows (photographs); the model is 15.04 m tall
};

/** u (m from the right end) of the mullion the birdhouse hangs on */
export const boxU = () => G6.END + G6.BOX_PANE * G6.PITCH;
/** height of the box centre above the finished floor of the top storey */
export const boxAboveFloor = () => G6.SILL + G6.WIN_H - G6.BOX_BELOW_HEAD;
/** finished floor of the top storey (the box is on it), from the wall info of world._wallInfo(); the wall runs up to the flat roof */
export const topFloorY = wall => wall.baseY + wall.eave * ( 1 - 1 / G6.STOREYS );
