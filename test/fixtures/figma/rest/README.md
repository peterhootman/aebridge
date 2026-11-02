# Figma REST fixtures

`GET /v1/files/:key/nodes?geometry=paths` responses collected by the research on 2026-10-27 from public
repositories (Figma API example responses committed by their authors). They are used to test REST
normalization, the direct-parent transform chaining rule (followup-5: every node's absoluteBoundingBox is
reconstructed from the relativeTransform chain within 0.0016 px) and the importer. `waha3_nodes.json` node
0:1355 is the saturated corner-smoothing golden (135x5 rectangle, radius 10, smoothing 0.6).

They are third-party API output kept for testing only; the repository is private.

`search-icon-open-tail.nodes.json` is the exception: a stub written here, not API output. One unrotated VECTOR, stroke only, whose
fillGeometry holds a closed circle and whose open handle reaches the box corner, so what REST lets the importer draw covers part of the
node's box (L-99, which withdrew L-91).
