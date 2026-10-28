# AE 26.5 matchname tables (measured by p06_matchnames.jsx)

app.version 26.5x89. Columns: matchName | display name | propertyValueType | default value | min | max. "cs" = typeof canSetValue readback. Groups are shown as **bold** rows with their children indented.

## ADBE Drop Shadow ("Drop Shadow")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Drop Shadow-0001` | Shadow Color | COLOR | [0,0,0,1] | -3921568.627 | 3921568.627 |
| `ADBE Drop Shadow-0002` | Opacity | OneD | 127.5 | 0 | 255 |
| `ADBE Drop Shadow-0003` | Direction | OneD | 135 |  |  |
| `ADBE Drop Shadow-0004` | Distance | OneD | 5 | 0 | 4000 |
| `ADBE Drop Shadow-0005` | Softness | OneD | 0 | 0 | 30000 |
| `ADBE Drop Shadow-0006` | Shadow Only | OneD | 0 | 0 | 1 |
| **ADBE Effect Built In Params** | Compositing Options | group(named) | | | |
|     **ADBE Effect Mask Parade** | Masks | group(indexed) | | | |
|     `ADBE Effect Mask Opacity` | Effect Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Force CPU GPU` | GPU Rendering | OneD | 1 | 1 | 3 |

## ADBE Gaussian Blur 2 ("Gaussian Blur")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Gaussian Blur 2-0001` | Blurriness | OneD | 25 | 0 | 30000 |
| `ADBE Gaussian Blur 2-0002` | Blur Dimensions | OneD | 1 | 1 | 3 |
| `ADBE Gaussian Blur 2-0003` | Repeat Edge Pixels | OneD | 1 | 0 | 1 |
| **ADBE Effect Built In Params** | Compositing Options | group(named) | | | |
|     **ADBE Effect Mask Parade** | Masks | group(indexed) | | | |
|     `ADBE Effect Mask Opacity` | Effect Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Force CPU GPU` | GPU Rendering | OneD | 1 | 1 | 3 |

## ADBE Fill ("Fill")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Fill-0001` | Fill Mask | MASK_INDEX | 0 |  |  |
| `ADBE Fill-0007` | All Masks | OneD | 0 | 0 | 1 |
| `ADBE Fill-0002` | Color | COLOR | [1,0,0,1] | -3921568.627 | 3921568.627 |
| `ADBE Fill-0006` | Invert | OneD | 0 | 0 | 1 |
| `ADBE Fill-0003` | Horizontal Feather | OneD | 0 | 0 | 999 |
| `ADBE Fill-0004` | Vertical Feather | OneD | 0 | 0 | 999 |
| `ADBE Fill-0005` | Opacity | OneD | 1 | 0 | 1 |
| **ADBE Effect Built In Params** | Compositing Options | group(named) | | | |
|     **ADBE Effect Mask Parade** | Masks | group(indexed) | | | |
|     `ADBE Effect Mask Opacity` | Effect Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Force CPU GPU` | GPU Rendering | OneD | 1 | 1 | 3 |

## ADBE Set Matte3 ("Set Matte")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Set Matte3-0001` | Take Matte From Layer | LAYER_INDEX | 1 |  |  |
| `ADBE Set Matte3-0002` | Use For Matte | OneD | 4 | 1 | 10 |
| `ADBE Set Matte3-0003` | Invert Matte | OneD | 0 | 0 | 1 |
| `ADBE Set Matte3-0004` | If Layer Sizes Differ | OneD | 1 | 0 | 1 |
| `ADBE Set Matte3-0005` | Composite Matte with Original | OneD | 1 | 0 | 1 |
| `ADBE Set Matte3-0006` | Premultiply Matte Layer | OneD | 1 | 0 | 1 |
| **ADBE Effect Built In Params** | Compositing Options | group(named) | | | |
|     **ADBE Effect Mask Parade** | Masks | group(indexed) | | | |
|     `ADBE Effect Mask Opacity` | Effect Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Force CPU GPU` | GPU Rendering | OneD | 1 | 1 | 3 |

## ADBE Tint ("Tint")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Tint-0001` | Map Black To | COLOR | [0,0,0,0] | -3921568.627 | 3921568.627 |
| `ADBE Tint-0002` | Map White To | COLOR | [1,1,1,0] | -3921568.627 | 3921568.627 |
| `ADBE Tint-0003` | Amount to Tint | OneD | 100 | 0 | 100 |
| `ADBE Tint-0004` |  | NO_VALUE | n/a |  |  |
| **ADBE Effect Built In Params** | Compositing Options | group(named) | | | |
|     **ADBE Effect Mask Parade** | Masks | group(indexed) | | | |
|     `ADBE Effect Mask Opacity` | Effect Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Force CPU GPU` | GPU Rendering | OneD | 1 | 1 | 3 |

## ADBE Ramp ("Gradient Ramp")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Ramp-0001` | Start of Ramp | TwoD_SPATIAL | [200,0] |  |  |
| `ADBE Ramp-0002` | Start Color | COLOR | [0,0,0,1] | -3921568.627 | 3921568.627 |
| `ADBE Ramp-0003` | End of Ramp | TwoD_SPATIAL | [200,300] |  |  |
| `ADBE Ramp-0004` | End Color | COLOR | [1,1,1,1] | -3921568.627 | 3921568.627 |
| `ADBE Ramp-0005` | Ramp Shape | OneD | 1 | 1 | 2 |
| `ADBE Ramp-0006` | Ramp Scatter | OneD | 0 | 0 | 512 |
| `ADBE Ramp-0007` | Blend With Original | OneD | 0 | 0 | 1 |
| `ADBE Ramp-0008` |  | NO_VALUE | n/a |  |  |
| **ADBE Effect Built In Params** | Compositing Options | group(named) | | | |
|     **ADBE Effect Mask Parade** | Masks | group(indexed) | | | |
|     `ADBE Effect Mask Opacity` | Effect Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Force CPU GPU` | GPU Rendering | OneD | 1 | 1 | 3 |

## ADBE 4ColorGradient ("4-Color Gradient")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE 4ColorGradient-0011` | Positions & Colors | NO_VALUE | n/a |  |  |
| `ADBE 4ColorGradient-0001` | Point 1 | TwoD_SPATIAL | [40,30] |  |  |
| `ADBE 4ColorGradient-0002` | Color 1 | COLOR | [1,1,0,1] | -3921568.627 | 3921568.627 |
| `ADBE 4ColorGradient-0003` | Point 2 | TwoD_SPATIAL | [360,30] |  |  |
| `ADBE 4ColorGradient-0004` | Color 2 | COLOR | [0,1,0,1] | -3921568.627 | 3921568.627 |
| `ADBE 4ColorGradient-0005` | Point 3 | TwoD_SPATIAL | [40,270] |  |  |
| `ADBE 4ColorGradient-0006` | Color 3 | COLOR | [1,0,1,1] | -3921568.627 | 3921568.627 |
| `ADBE 4ColorGradient-0007` | Point 4 | TwoD_SPATIAL | [360,270] |  |  |
| `ADBE 4ColorGradient-0008` | Color 4 | COLOR | [0,0,1,1] | -3921568.627 | 3921568.627 |
| `ADBE 4ColorGradient-0012` | Color 4 | NO_VALUE | n/a |  |  |
| `ADBE 4ColorGradient-0009` | Blend | OneD | 100 | 5 | 10000 |
| `ADBE 4ColorGradient-0010` | Jitter | OneD | 0 | 0 | 500 |
| `ADBE 4ColorGradient-0013` | Opacity | OneD | 100 | 0 | 100 |
| `ADBE 4ColorGradient-0014` | Blending Mode | OneD | 1 | 1 | 22 |
| **ADBE Effect Built In Params** | Compositing Options | group(named) | | | |
|     **ADBE Effect Mask Parade** | Masks | group(indexed) | | | |
|     `ADBE Effect Mask Opacity` | Effect Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Force CPU GPU` | GPU Rendering | OneD | 1 | 1 | 3 |

## ADBE Tile ("Motion Tile")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Tile-0001` | Tile Center | TwoD_SPATIAL | [200,150] |  |  |
| `ADBE Tile-0002` | Tile Width | OneD | 100 | 0 | 100 |
| `ADBE Tile-0003` | Tile Height | OneD | 100 | 0 | 100 |
| `ADBE Tile-0004` | Output Width | OneD | 100 | 0 | 30000 |
| `ADBE Tile-0005` | Output Height | OneD | 100 | 0 | 30000 |
| `ADBE Tile-0006` | Mirror Edges | OneD | 0 | 0 | 1 |
| `ADBE Tile-0007` | Phase | OneD | 0 |  |  |
| `ADBE Tile-0008` | Horizontal Phase Shift | OneD | 0 | 0 | 1 |
| **ADBE Effect Built In Params** | Compositing Options | group(named) | | | |
|     **ADBE Effect Mask Parade** | Masks | group(indexed) | | | |
|     `ADBE Effect Mask Opacity` | Effect Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Force CPU GPU` | GPU Rendering | OneD | 1 | 1 | 3 |

## ADBE Vector Shape - Rect ("Rectangle Path 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Shape Direction` | Shape Direction | OneD | 1 | 1 | 3 |
| `ADBE Vector Rect Size` | Size | TwoD | [100,100] | 0 |  |
| `ADBE Vector Rect Position` | Position | TwoD_SPATIAL | [0,0] |  |  |
| `ADBE Vector Rect Roundness` | Roundness | OneD | 0 | 0 |  |

## ADBE Vector Shape - Ellipse ("Ellipse Path 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Shape Direction` | Shape Direction | OneD | 1 | 1 | 3 |
| `ADBE Vector Ellipse Size` | Size | TwoD | [100,100] | 0 |  |
| `ADBE Vector Ellipse Position` | Position | TwoD_SPATIAL | [0,0] |  |  |

## ADBE Vector Shape - Star ("Polystar Path 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Shape Direction` | Shape Direction | OneD | 1 | 1 | 3 |
| `ADBE Vector Star Type` | Type | OneD | 1 | 1 | 2 |
| `ADBE Vector Star Points` | Points | OneD | 5 | 3 |  |
| `ADBE Vector Star Position` | Position | TwoD_SPATIAL | [0,0] |  |  |
| `ADBE Vector Star Rotation` | Rotation | OneD | 0 |  |  |
| `ADBE Vector Star Inner Radius` | Inner Radius | OneD | 50 | 0 |  |
| `ADBE Vector Star Outer Radius` | Outer Radius | OneD | 100 | 0 |  |
| `ADBE Vector Star Inner Roundess` | Inner Roundness | OneD | 0 |  |  |
| `ADBE Vector Star Outer Roundess` | Outer Roundness | OneD | 0 |  |  |

## ADBE Vector Shape - Group ("Path 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Shape Direction` | Shape Direction | OneD | 1 | 1 | 3 |
| `ADBE Vector Shape` | Path | SHAPE | custom |  |  |

## ADBE Vector Graphic - Fill ("Fill 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Blend Mode` | Blend Mode | OneD | 1 | 1 | 29 |
| `ADBE Vector Composite Order` | Composite | OneD | 1 | 1 | 2 |
| `ADBE Vector Fill Rule` | Fill Rule | OneD | 1 | 1 | 2 |
| `ADBE Vector Fill Color` | Color | COLOR | [1,0,0,1] | -3921568.627 | 3921568.627 |
| `ADBE Vector Fill Opacity` | Opacity | OneD | 100 | 0 | 100 |

## ADBE Vector Graphic - Stroke ("Stroke 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Blend Mode` | Blend Mode | OneD | 1 | 1 | 29 |
| `ADBE Vector Composite Order` | Composite | OneD | 1 | 1 | 2 |
| `ADBE Vector Stroke Color` | Color | COLOR | [1,1,1,1] | -3921568.627 | 3921568.627 |
| `ADBE Vector Stroke Opacity` | Opacity | OneD | 100 | 0 | 100 |
| `ADBE Vector Stroke Width` | Stroke Width | OneD | 2 | 0 |  |
| `ADBE Vector Stroke Line Cap` | Line Cap | OneD | 1 | 1 | 3 |
| `ADBE Vector Stroke Line Join` | Line Join | OneD | 1 | 1 | 3 |
| `ADBE Vector Stroke Miter Limit` | Miter Limit | OneD | 4 | 1 |  |
| **ADBE Vector Stroke Dashes** | Dashes | group(named) | | | |
|     `ADBE Vector Stroke Dash 1` | Dash | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Gap 1` | Gap | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Dash 2` | Dash 2 | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Gap 2` | Gap 2 | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Dash 3` | Dash 3 | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Gap 3` | Gap 3 | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Offset` | Offset | OneD | 0 |  |  |
| **ADBE Vector Stroke Taper** | Taper | group(named) | | | |
|     `ADBE Vector Taper Length Units` | Length Units | OneD | 1 | 1 | 2 |
|     `ADBE Vector Taper Start Length` | Start Length | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper End Length` | End Length | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper StartWidthPx` | Start Length | OneD | 0 | 0 |  |
|     `ADBE Vector Taper EndWidthPx` | End Length | OneD | 0 | 0 |  |
|     `ADBE Vector Taper Start Width` | Start Width | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper End Width` | End Width | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper Start Ease` | Start Ease | OneD | 0 | -100 | 100 |
|     `ADBE Vector Taper End Ease` | End Ease | OneD | 0 | -100 | 100 |
| **ADBE Vector Stroke Wave** | Wave | group(named) | | | |
|     `ADBE Vector Taper Wave Amount` | Amount | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper Wave Units` | Units | OneD | 1 | 1 | 2 |
|     `ADBE Vector Taper Wavelength` | Wavelength | OneD | 100 | 0 |  |
|     `ADBE Vector Taper Wave Cycles` | Cycles | OneD | 10 | 0 |  |
|     `ADBE Vector Taper Wave Phase` | Phase | OneD | 0 |  |  |

## ADBE Vector Graphic - G-Fill ("Gradient Fill 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Blend Mode` | Blend Mode | OneD | 1 | 1 | 29 |
| `ADBE Vector Composite Order` | Composite | OneD | 1 | 1 | 2 |
| `ADBE Vector Fill Rule` | Fill Rule | OneD | 1 | 1 | 2 |
| `ADBE Vector Grad Type` | Type | OneD | 1 | 1 | 2 |
| `ADBE Vector Grad Start Pt` | Start Point | TwoD_SPATIAL | [0,0] |  |  |
| `ADBE Vector Grad End Pt` | End Point | TwoD_SPATIAL | [100,0] |  |  |
| `ADBE Vector Grad HiLite Length` | Highlight Length | OneD | 0 | -100 | 100 |
| `ADBE Vector Grad HiLite Angle` | Highlight Angle | OneD | 0 |  |  |
| `ADBE Vector Grad Scale` | Scale | TwoD | [100,100] |  |  |
| `ADBE Vector Grad Rotation` | Rotation | OneD | 0 |  |  |
| `ADBE Vector Grad Colors` | Colors | NO_VALUE | n/a |  |  |
| `ADBE Vector Fill Opacity` | Opacity | OneD | 100 | 0 | 100 |

## ADBE Vector Graphic - G-Stroke ("Gradient Stroke 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Blend Mode` | Blend Mode | OneD | 1 | 1 | 29 |
| `ADBE Vector Composite Order` | Composite | OneD | 1 | 1 | 2 |
| `ADBE Vector Grad Type` | Type | OneD | 1 | 1 | 2 |
| `ADBE Vector Grad Start Pt` | Start Point | TwoD_SPATIAL | [0,0] |  |  |
| `ADBE Vector Grad End Pt` | End Point | TwoD_SPATIAL | [100,0] |  |  |
| `ADBE Vector Grad HiLite Length` | Highlight Length | OneD | 0 | -100 | 100 |
| `ADBE Vector Grad HiLite Angle` | Highlight Angle | OneD | 0 |  |  |
| `ADBE Vector Grad Scale` | Scale | TwoD | [100,100] |  |  |
| `ADBE Vector Grad Rotation` | Rotation | OneD | 0 |  |  |
| `ADBE Vector Grad Colors` | Colors | NO_VALUE | n/a |  |  |
| `ADBE Vector Stroke Opacity` | Opacity | OneD | 100 | 0 | 100 |
| `ADBE Vector Stroke Width` | Stroke Width | OneD | 2 | 0 |  |
| `ADBE Vector Stroke Line Cap` | Line Cap | OneD | 1 | 1 | 3 |
| `ADBE Vector Stroke Line Join` | Line Join | OneD | 1 | 1 | 3 |
| `ADBE Vector Stroke Miter Limit` | Miter Limit | OneD | 4 | 1 |  |
| **ADBE Vector Stroke Dashes** | Dashes | group(named) | | | |
|     `ADBE Vector Stroke Dash 1` | Dash | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Gap 1` | Gap | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Dash 2` | Dash 2 | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Gap 2` | Gap 2 | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Dash 3` | Dash 3 | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Gap 3` | Gap 3 | OneD | 10 | 0 |  |
|     `ADBE Vector Stroke Offset` | Offset | OneD | 0 |  |  |
| **ADBE Vector Stroke Taper** | Taper | group(named) | | | |
|     `ADBE Vector Taper Length Units` | Length Units | OneD | 1 | 1 | 2 |
|     `ADBE Vector Taper Start Length` | Start Length | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper End Length` | End Length | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper StartWidthPx` | Start Length | OneD | 0 | 0 |  |
|     `ADBE Vector Taper EndWidthPx` | End Length | OneD | 0 | 0 |  |
|     `ADBE Vector Taper Start Width` | Start Width | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper End Width` | End Width | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper Start Ease` | Start Ease | OneD | 0 | -100 | 100 |
|     `ADBE Vector Taper End Ease` | End Ease | OneD | 0 | -100 | 100 |
| **ADBE Vector Stroke Wave** | Wave | group(named) | | | |
|     `ADBE Vector Taper Wave Amount` | Amount | OneD | 0 | 0 | 100 |
|     `ADBE Vector Taper Wave Units` | Units | OneD | 1 | 1 | 2 |
|     `ADBE Vector Taper Wavelength` | Wavelength | OneD | 100 | 0 |  |
|     `ADBE Vector Taper Wave Cycles` | Cycles | OneD | 10 | 0 |  |
|     `ADBE Vector Taper Wave Phase` | Phase | OneD | 0 |  |  |

## ADBE Vector Filter - Merge ("Merge Paths 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Merge Type` | Mode | OneD | 1 | 1 | 5 |

## ADBE Vector Filter - Offset ("Offset Paths 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Offset Amount` | Amount | OneD | 10 |  |  |
| `ADBE Vector Offset Line Join` | Line Join | OneD | 1 | 1 | 3 |
| `ADBE Vector Offset Miter Limit` | Miter Limit | OneD | 4 | 1 |  |
| `ADBE Vector Offset Copies` | Copies | OneD | 1 | 0 |  |
| `ADBE Vector Offset Copy Offset` | Copy Offset | OneD | 1 |  |  |

## ADBE Vector Filter - Trim ("Trim Paths 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Trim Start` | Start | OneD | 0 | 0 | 100 |
| `ADBE Vector Trim End` | End | OneD | 100 | 0 | 100 |
| `ADBE Vector Trim Offset` | Offset | OneD | 0 |  |  |
| `ADBE Vector Trim Type` | Trim Multiple Shapes | OneD | 1 | 1 | 2 |

## ADBE Vector Filter - RC ("Round Corners 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector RoundCorner Radius` | Radius | OneD | 10 | 0 |  |

## ADBE Vector Filter - Repeater ("Repeater 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Repeater Copies` | Copies | OneD | 1 | 0 |  |
| `ADBE Vector Repeater Offset` | Offset | OneD | 0 |  |  |
| `ADBE Vector Repeater Order` | Composite | OneD | 1 | 1 | 2 |
| **ADBE Vector Repeater Transform** | Transform | group(named) | | | |
|     `ADBE Vector Repeater Anchor` | Anchor Point | TwoD_SPATIAL | [0,0] |  |  |
|     `ADBE Vector Repeater Position` | Position | TwoD_SPATIAL | [0,0] |  |  |
|     `ADBE Vector Repeater Scale` | Scale | TwoD | [100,100] |  |  |
|     `ADBE Vector Repeater Rotation` | Rotation | OneD | 0 |  |  |
|     `ADBE Vector Repeater Opacity 1` | Start Opacity | OneD | 100 | 0 | 100 |
|     `ADBE Vector Repeater Opacity 2` | End Opacity | OneD | 100 | 0 | 100 |

## ADBE Vector Transform Group ("Transform")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Vector Anchor` | Anchor Point | TwoD_SPATIAL | [0,0] |  |  |
| `ADBE Vector Position` | Position | TwoD_SPATIAL | [0,0] |  |  |
| `ADBE Vector Scale` | Scale | TwoD | [100,100] |  |  |
| `ADBE Vector Skew` | Skew | OneD | 0 | -85 | 85 |
| `ADBE Vector Skew Axis` | Skew Axis | OneD | 0 |  |  |
| `ADBE Vector Rotation` | Rotation | OneD | 0 |  |  |
| `ADBE Vector Group Opacity` | Opacity | OneD | 100 | 0 | 100 |

## ADBE Text Selector ("Range Selector 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Text Percent Start` | Start | OneD | 0 | -100 | 100 |
| `ADBE Text Percent End` | End | OneD | 100 | -100 | 100 |
| `ADBE Text Percent Offset` | Offset | OneD | 0 | -100 | 100 |
| `ADBE Text Index Start` | Start | OneD | 0 | -99999 | 99999 |
| `ADBE Text Index End` | End | OneD | 0 | -99999 | 99999 |
| `ADBE Text Index Offset` | Offset | OneD | 0 | -99999 | 99999 |
| **ADBE Text Range Advanced** | Advanced | group(named) | | | |
|     `ADBE Text Range Units` | Units | OneD | 1 | 1 | 2 |
|     `ADBE Text Range Type2` | Based On | OneD | 1 | 1 | 4 |
|     `ADBE Text Selector Mode` | Mode | OneD | 1 | 1 | 6 |
|     `ADBE Text Selector Max Amount` | Amount | OneD | 100 | -100 | 100 |
|     `ADBE Text Range Shape` | Shape | OneD | 1 | 1 | 6 |
|     `ADBE Text Selector Smoothness` | Smoothness | OneD | 100 | 0 | 100 |
|     `ADBE Text Levels Max Ease` | Ease High | OneD | 0 | -100 | 100 |
|     `ADBE Text Levels Min Ease` | Ease Low | OneD | 0 | -100 | 100 |
|     `ADBE Text Randomize Order` | Randomize Order | OneD | 0 |  |  |
|     `ADBE Text Random Seed` | Random Seed | OneD | 0 | 0 | 10000 |

## ADBE Text Wiggly Selector ("Wiggly Selector 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Text Selector Mode` | Mode | OneD | 1 | 1 | 6 |
| `ADBE Text Wiggly Max Amount` | Max Amount | OneD | 100 | -100 | 100 |
| `ADBE Text Wiggly Min Amount` | Min Amount | OneD | -100 | -100 | 100 |
| `ADBE Text Range Type2` | Based On | OneD | 1 | 1 | 4 |
| `ADBE Text Temporal Freq` | Wiggles/Second | OneD | 2 |  |  |
| `ADBE Text Character Correlation` | Correlation | OneD | 50 | 0 | 100 |
| `ADBE Text Temporal Phase` | Temporal Phase | OneD | 0 |  |  |
| `ADBE Text Spatial Phase` | Spatial Phase | OneD | 0 |  |  |
| `ADBE Text Wiggly Lock Dim` | Lock Dimensions | OneD | 0 |  |  |
| `ADBE Text Wiggly Random Seed` | Random Seed | OneD | 0 | 0 | 10000 |

## ADBE Text Expressible Selector ("Expression Selector 1")

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Text Range Type2` | Based On | OneD | 1 | 1 | 4 |
| `ADBE Text Expressible Amount` | Amount | ThreeD | [100,100,100] | -100 | 100 |

## ADBE Text Animator Properties

| matchName | canAddProperty | display name | type | default | min | max |
|---|---|---|---|---|---|---|
| `ADBE Text Anchor Point 3D` | true | Anchor Point | ThreeD_SPATIAL | [0,0,0] |  |  |
| `ADBE Text Position 3D` | true | Position | ThreeD_SPATIAL | [0,0,0] |  |  |
| `ADBE Text Scale 3D` | true | Scale | ThreeD | [100,100,100] |  |  |
| `ADBE Text Skew` | true | Skew | OneD | 0 | -70 | 70 |
| `ADBE Text Skew Axis` | true | Skew Axis | OneD | 0 |  |  |
| `ADBE Text Rotation X` | true | X Rotation | OneD | 0 |  |  |
| `ADBE Text Rotation Y` | true | Y Rotation | OneD | 0 |  |  |
| `ADBE Text Rotation` | true | Rotation | OneD | 0 |  |  |
| `ADBE Text Opacity` | true | Opacity | OneD | 100 | 0 | 100 |
| `ADBE Text Fill Color` | true | Fill Color | COLOR | [1,0,0,1] | -3921568.627 | 3921568.627 |
| `ADBE Text Fill Opacity` | true | Fill Opacity | OneD | 100 | 0 | 100 |
| `ADBE Text Fill Hue` | true | Fill Hue | OneD | 0 |  |  |
| `ADBE Text Fill Saturation` | true | Fill Saturation | OneD | 0 | -100 | 100 |
| `ADBE Text Fill Brightness` | true | Fill Brightness | OneD | 0 | -100 | 100 |
| `ADBE Text Stroke Color` | true | Stroke Color | COLOR | [1,0,0,1] | -3921568.627 | 3921568.627 |
| `ADBE Text Stroke Opacity` | true | Stroke Opacity | OneD | 100 | 0 | 100 |
| `ADBE Text Stroke Width` | true | Stroke Width | OneD | 0 | -1000 | 1000 |
| `ADBE Text Tracking Type` | false |  |  |  |  |  |
| `ADBE Text Tracking Amount` | true | Tracking Amount | OneD | 0 |  |  |
| `ADBE Text Line Anchor` | true | Line Anchor | OneD | 50 | 0 | 100 |
| `ADBE Text Line Spacing` | true | Line Spacing | TwoD | [0,0] |  |  |
| `ADBE Text Character Change Type` | true | Character Alignment | OneD | 1 | 1 | 4 |
| `ADBE Text Character Range` | true | Character Range | OneD | 1 | 1 | 2 |
| `ADBE Text Character Replace` | true | Character Value | OneD | 0 | 0 | 65535 |
| `ADBE Text Character Offset` | true | Character Offset | OneD | 0 | -65535 | 65535 |
| `ADBE Text Blur` | true | Blur | TwoD | [0,0] | 0 | 10000 |

## ADBE Transform Group

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Anchor Point` | Anchor Point | ThreeD_SPATIAL | [0,0,0] |  |  |
| `ADBE Position` | Position | ThreeD_SPATIAL | [200,150,0] |  |  |
| `ADBE Position_0` | X Position | OneD | 0 |  |  |
| `ADBE Position_1` | Y Position | OneD | 0 |  |  |
| `ADBE Position_2` | Z Position | OneD | 0 |  |  |
| `ADBE Scale` | Scale | ThreeD | [100,100,100] |  |  |
| `ADBE Orientation` | Orientation | ThreeD_SPATIAL | [0,0,0] |  |  |
| `ADBE Rotate X` | X Rotation | OneD | 0 |  |  |
| `ADBE Rotate Y` | Y Rotation | OneD | 0 |  |  |
| `ADBE Rotate Z` | Rotation | OneD | 0 |  |  |
| `ADBE Opacity` | Opacity | OneD | 100 | 0 | 100 |
| `ADBE Envir Appear in Reflect` | Appears in Reflections | OneD | 1 |  |  |

## ADBE Mask Atom

| matchName | display name | type | default | min | max |
|---|---|---|---|---|---|
| `ADBE Mask Shape` | Mask Path | SHAPE | custom |  |  |
| `ADBE Mask Feather` | Mask Feather | TwoD | [0,0] | 0 | 32000 |
| `ADBE Mask Opacity` | Mask Opacity | OneD | 100 | 0 | 100 |
| `ADBE Mask Offset` | Mask Expansion | OneD | 0 | -32000 | 32000 |

## Misc listings

- **effects_canAddProperty**: `{"ADBE Drop Shadow":true,"ADBE Gaussian Blur 2":true,"ADBE Fill":true,"ADBE Set Matte":false,"ADBE Set Matte3":true,"ADBE Set Matte2":true,"ADBE Tint":true,"ADBE Ramp":true,"ADBE 4ColorGradient":true,"ADBE Tile":true,"ADBE Motion Tile":false}`
- **dropShadow_opacity_scale**: `{"name":"Opacity","pvt":"OneD","def":127.5,"hasMin":true,"hasMax":true,"min":0,"max":255,"set50_read":50,"set255_read":255,"set1_read":1,"set128_read":128,"expr_value":128}`
- **stroke_dashes_info**: `{"numBefore":7,"can":{"ADBE Vector Stroke Dash 1":true,"ADBE Vector Stroke Gap 1":true,"ADBE Vector Stroke Dash 2":true,"ADBE Vector Stroke Gap 2":true,"ADBE Vector Stroke Dash 3":true,"ADBE Vector Stroke Gap 3":true,"ADBE Vector Stroke Offset":true},"numAfter":7}`
- **vectorGroup_children**: `["ADBE Vector Blend Mode | Blend Mode","ADBE Vectors Group | Contents","ADBE Vector Transform Group | Transform","ADBE Vector Materials Group | Material Options"]`
- **rootVectors_children**: `["ADBE Vector Group"]`
- **shapeLayer_topLevel**: `["ADBE Marker | Marker","ADBE Root Vectors Group | Contents","ADBE Mask Parade | Masks","ADBE Effect Parade | Effects","ADBE Transform Group | Transform","ADBE Layer Styles | Layer Styles","ADBE Extrsn Options Group | Geometry Options","ADBE Material Options Group | Material Options","ADBE Audio Group | Audio","ADBE Layer Sets | Sets","ADBE Layer Credential ID | "]`
- **textProperties_children**: `["ADBE Text Document | Source Text","ADBE Text Path Options | Path Options","ADBE Text More Options | More Options","ADBE Text Animators | Animators"]`
- **textAnimator_children**: `["ADBE Text Selectors | Selectors","ADBE Text Animator Properties | Properties"]`
- **selectors_canAdd**: `{"ADBE Text Selector":true,"ADBE Text Wiggly Selector":true,"ADBE Text Expressible Selector":true}`