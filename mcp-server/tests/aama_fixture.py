"""A small hand-written DXF-AAMA file (two jeans pieces) for tests.

"Units: METRIC" AAMA files are drawn in millimetres (as Optitex 25 exports them), so the
sizes below are given in cm and written x10."""
MM = 10


def _poly(layer, pts, closed=True):
    out = ["0", "POLYLINE", "8", layer, "66", "1", "70", "1" if closed else "0"]
    for x, y in pts:
        out += ["0", "VERTEX", "8", layer, "10", f"{x * MM}", "20", f"{y * MM}", "30", "0.0"]
    return out + ["0", "SEQEND", "8", layer]


def _block(name, boundary):
    return (["0", "BLOCK", "8", "0", "2", name, "70", "0", "10", "0.0", "20", "0.0", "30", "0.0"]
            + _poly("1", boundary)
            + _poly("7", [(boundary[0][0] + 2, 2), (boundary[0][0] + 2, 10)], closed=False)
            + ["0", "TEXT", "8", "1", "10", "0", "20", "0", "40", "1", "1", f"Piece Name: {name}"]
            + ["0", "ENDBLK", "8", "0"])


# Back pocket: 14 cm wide, 15 cm tall with a pointed bottom, placed away from the origin.
POCKET = [(100, 103), (107, 100), (114, 103), (114, 115), (100, 115)]
FRONT = [(0, 0), (30, 0), (30, 100), (0, 100)]


def aama_text():
    lines = ["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009", "0", "ENDSEC",
             "0", "SECTION", "2", "BLOCKS"]
    lines += _block("BACK POCKET", POCKET) + _block("FRONT", FRONT)
    lines += ["0", "ENDSEC", "0", "SECTION", "2", "ENTITIES",
              "0", "TEXT", "8", "1", "10", "0", "20", "0", "40", "1", "1", "UNITS: METRIC",
              "0", "INSERT", "8", "0", "2", "BACK POCKET", "10", "0", "20", "0",
              "0", "INSERT", "8", "0", "2", "FRONT", "10", "0", "20", "0",
              "0", "ENDSEC", "0", "EOF"]
    return "\r\n".join(lines) + "\r\n"
