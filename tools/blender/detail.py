"""Raised suit detail that follows the loft surfaces: ridge seams, lamella arcs and circular nodes (needs lib.py, run before gen_player.py)."""


def make_L(rings, u, v, n, power=2.0):
    return dict(rings=rings, u=Vector(u), v=Vector(v), n=n, power=power, ax=Vector(u).cross(Vector(v)).normalized())


def _sp(L, q):
    """Surface points of loft L at axial coordinate q (linear blend of the two bracketing rings: exactly on the mesh)."""
    rs, ax = L["rings"], L["ax"]
    qs = [Vector(c).dot(ax) for (c, _, _) in rs]
    i = 0
    t = 0.0
    for k in range(len(rs) - 1):
        a, b = qs[k], qs[k + 1]
        if min(a, b) - 1e-9 <= q <= max(a, b) + 1e-9:
            i = k
            t = (q - a) / (b - a) if b != a else 0.0
            break
    else:
        i = 0 if abs(q - qs[0]) < abs(q - qs[-1]) else len(rs) - 2
        t = 0.0 if i == 0 else 1.0
    p0 = ring_pts(Vector(rs[i][0]), L["u"], L["v"], rs[i][1], rs[i][2], L["n"], L["power"])
    p1 = ring_pts(Vector(rs[i + 1][0]), L["u"], L["v"], rs[i + 1][1], rs[i + 1][2], L["n"], L["power"])
    c = Vector(rs[i][0]).lerp(Vector(rs[i + 1][0]), t)
    return [a.lerp(b, t) for a, b in zip(p0, p1)], c


def _frame(L, P, c):
    ax = L["ax"]
    d = P - c
    N = (d - ax * d.dot(ax)).normalized()
    return N, ax.cross(N).normalized()


def _sweep(bm, profs):
    """profs: list of vertex lists (all same length, closed polygon profile). Builds a closed prism."""
    rows = [[bm.verts.new(p) for p in pr] for pr in profs]
    m = len(rows[0])
    for r in range(len(rows) - 1):
        for k in range(m):
            bm.faces.new([rows[r][k], rows[r][(k + 1) % m], rows[r + 1][(k + 1) % m], rows[r + 1][k]])
    bm.faces.new(rows[0][::-1])
    bm.faces.new(rows[-1])
    return bm


def ridge(L, idx, qs, w=0.004, h=0.0035):
    """Raised triangular-section seam along the loft at vertex line idx through the axial positions qs."""
    bm = bmesh.new()
    profs = []
    for q in qs:
        pts, c = _sp(L, q)
        P = pts[idx % L["n"]]
        N, T = _frame(L, P, c)
        profs.append([P - T * w - N * 0.002, P + N * h, P + T * w - N * 0.002])
    return _sweep(bm, profs)


def arc(L, q, idxs, hw=0.008, h=0.0045):
    """Lamella plate: raised flat-top strip wrapping the loft surface over vertex indices idxs at axial position q."""
    bm = bmesh.new()
    pts, c = _sp(L, q)
    ax = L["ax"]
    profs = []
    for i in idxs:
        P = pts[i % L["n"]]
        N, _ = _frame(L, P, c)
        profs.append([P - ax * hw - N * 0.002, P - ax * (hw - 0.0025) + N * h, P + ax * hw + N * 0.0 + N * (h * 0.35), P + ax * hw - N * 0.002])
    return _sweep(bm, profs)


def node(L, q, idx, r=0.026, mat_ring=3, h=0.0075):
    """Circular node: metal ring + recessed plate disc standing on the surface (returns (ring_bm, plate_bm))."""
    pts, c = _sp(L, q)
    P = pts[idx % L["n"]]
    N, _ = _frame(L, P, c)
    ring = cyl(P + N * (h * 0.5 - 0.001), N, r, h, 8, mat=0)
    disc = cyl(P + N * (h + 0.0006), N, r * 0.62, 0.0022, 8, mat=0)
    return ring, disc
