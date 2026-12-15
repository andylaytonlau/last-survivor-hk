"""Suit details for the v06 hunter, raycast onto the fitted base body (see surf.py).  Zones come from matte.py (Z_*).

build_suit(addz, S, JT, BONE_DEF, VARIANT) appends collar, belt + buckle, panel ridges, lamella arcs, nodes, shoulder/knee plates,
limb bands, wrist cuffs, backpack, forearm controller and boots.  Multi-bone parts copy the nearest body vertex weights (no popping),
single-bone parts are rigid.
"""


def _orient_out(bm, S):
    for f in bm.faces:
        h = S.nearest(f.calc_center_median())
        if h is not None and f.normal.dot(h[1]) < 0:
            f.normal_flip()
    return bm


def _torso_c(S, z):
    cy = S.center_xy(z)
    return Vector((0.0, 0.0 if cy is None else cy, z))


def _rows_bm(rows, mat, S, close=True, mat_rows=None):
    bm = loft_rows(rows, mat, close)
    if mat_rows:
        for i, f in enumerate(bm.faces):
            f.material_index = mat_rows[i // (len(rows[0]) if close else len(rows[0]) - 1)]
    return _orient_out(bm, S)


def _ring(S, c, axis, offs, n, ref=None):
    pts = section(S, c, axis, n, 0.0, ref)
    return [p + nn * offs for p, nn in pts]


def _strip_pts(S, origins, dirs, dist=3.0, off=0.0):
    return path(S, origins, dirs, dist, off)


def build_suit(addz, S, JT, BONE_DEF, VARIANT):
    hard = VARIANT == "hard"
    pk = 1.35 if hard else 1.0
    V = Vector
    up = V((0, 0, 1))
    tris0 = 0

    def torso_band(specs, n, mat, bones, tag):
        rows = [_ring(S, _torso_c(S, z), up, off, n) for z, off in specs]
        addz(_rows_bm(rows, mat, S), bones, None, fixed=True, tag=tag)

    # collar (high rubber collar; neck stays bare above it)
    torso_band([(1.447, 0.003), (1.457, 0.010), (1.498, 0.009), (1.508, 0.003)], 16, Z_PLATE, ["Neck", "Chest"], "collar")
    # belt + waist seam
    torso_band([(0.972, 0.002), (0.983, 0.012 * pk), (1.036, 0.012 * pk), (1.047, 0.002)], 20, Z_PLATE, ["Hips", "Spine"], "belt")
    torso_band([(1.162, 0.002), (1.170, 0.008), (1.188, 0.008), (1.196, 0.002)], 20, Z_SEAM, ["Spine", "Chest"], "waist")
    h = S.cast((0, -1.0, 1.01), (0, 1, 0), 3.0)
    if h is not None:
        P, N = h
        bm = rbox((0, 0, 0), (0.056, 0.050, 0.016), 0.004, mat=Z_METAL)
        place(bm, P, V((1, 0, 0)), N, -0.010)
        addz(bm, ["Hips"], None, tag="buckle")
        bm = rbox((0, 0, 0), (0.022, 0.022, 0.004), 0.001, mat=Z_PLATE)
        place(bm, P, V((1, 0, 0)), N, -0.019)
        addz(bm, ["Hips"], None, tag="buckle2")

    # panel ridges
    zs = np.linspace(1.15, 1.36, 6)
    for sx in (-1, 1):
        pts = _strip_pts(S, [(sx * 0.030, -1.0, z) for z in zs], [(0, 1, 0)] * len(zs))
        if len(pts) > 2:
            addz(_orient_out(strip(pts, 0.0034, 0.0032, Z_PLATE), S), ["Chest", "Spine"], None, fixed=True, tag="sternum")
    zs = np.linspace(1.06, 1.36, 7)
    for sx in (-1, 1):
        pts = _strip_pts(S, [(sx * 0.026, 1.0, z) for z in zs], [(0, -1, 0)] * len(zs))
        if len(pts) > 2:
            addz(_orient_out(strip(pts, 0.0034, 0.0030, Z_SEAM), S), ["Chest", "Spine"], None, fixed=True, tag="spine")
    zs = np.linspace(1.03, 1.15, 5)
    for sgn in (-1, 1):
        for az in (68.0,):
            a = math.radians(az)
            o = [_torso_c(S, z) for z in zs]
            d = [V((sgn * math.sin(a), -math.cos(a), 0)) for _ in zs]
            pts = _strip_pts(S, o, d, 0.5)
            if len(pts) > 2:
                addz(_orient_out(strip(pts, 0.0034, 0.0030, Z_SEAM), S), ["Spine", "Hips"], None, fixed=True, tag="flank")
    for z, a0, a1 in ((1.232, 7.0, 56.0), (1.158, 7.0, 54.0), (1.086, 7.0, 50.0)):
        for sgn in (-1, 1):
            angs = np.linspace(a0, a1, 6)
            o = [_torso_c(S, z)] * len(angs)
            d = [V((sgn * math.sin(math.radians(a)), -math.cos(math.radians(a)), 0)) for a in angs]
            pts = _strip_pts(S, o, d, 0.5)
            if len(pts) > 2:
                addz(_orient_out(strip(pts, 0.0050, 0.0036, Z_PLATE, w_end=0.7), S), ["Spine", "Chest"], None, fixed=True, tag="lamella")
    # circular nodes (Gantz suit ports): 16-gon housing, recessed ring, centre stud
    for z, x in ((1.305, 0.092), (1.218, 0.084), (1.140, 0.078), (1.075, 0.074), (0.925, 0.108), (0.800, 0.118)):
        for sx in (-1, 1):
            h = S.cast((sx * x, -1.0, z), (0, 1, 0), 3.0)
            if h is None:
                continue
            P, N = h
            bn = ["Chest" if z > 1.2 else "Spine" if z > 1.0 else "Hips"]
            for r_, hh_, off_, mt_ in ((0.021, 0.007, -0.002, Z_METAL), (0.0148, 0.009, -0.0034, Z_PLATE), (0.0075, 0.011, -0.0052, Z_METAL)):
                bm = cyl((0, 0, 0), (0, 0, 1), r_, hh_, 16, mat=mt_)
                place(bm, P, V((1, 0, 0)), N, off_)
                addz(bm, bn, None, tag="node")
    # shoulder plates, knee plates (open arcs hugging the limb)
    def limb_arc(c0, axis, ts, offs, ref, k0, k1, n, mat, bones, tag):
        rows = []
        for t, off in zip(ts, offs):
            pts = section(S, c0 + axis * t, axis, n, 0.0, ref)
            rows.append([pts[k % n][0] + pts[k % n][1] * off for k in range(k0, k1)])
        addz(_rows_bm(rows, mat, S, close=False), bones, None, fixed=True, tag=tag)

    for Sd, s in (("L", 1), ("R", -1)):
        sho = V((s * JT["sho"][0], JT["sho"][1], JT["sho"][2]))
        elb = V((s * JT["elbow"][0], JT["elbow"][1], JT["elbow"][2]))
        wri = V((s * JT["wrist"][0], JT["wrist"][1], JT["wrist"][2]))
        hip = V((s * JT["hip"][0], JT["hip"][1], JT["hip"][2]))
        kn = V((s * JT["knee"][0], JT["knee"][1], JT["knee"][2]))
        an = V((s * JT["ankle"][0], JT["ankle"][1], JT["ankle"][2]))
        a_up = (elb - sho).normalized()
        a_lo = (wri - elb).normalized()
        a_th = (kn - hip).normalized()
        a_sh = (an - kn).normalized()
        ua = f"upperArm.{Sd}"
        la = f"lowerArm.{Sd}"
        limb_arc(sho, a_up, (-0.012, 0.045, 0.100, 0.150), (0.003 * pk, 0.011 * pk, 0.011 * pk, 0.004), V((0, 0, 1)), -4, 5, 16, Z_PLATE,
                 ["Chest", f"shoulder.{Sd}", ua], "pad")
        limb_arc(kn, a_sh, (-0.050, -0.016, 0.034, 0.070), (0.004, 0.012 * pk, 0.012 * pk, 0.004), V((0, -1, 0)), -4, 5, 16, Z_PLATE,
                 [f"upperLeg.{Sd}", f"lowerLeg.{Sd}"], "knee")

        def ring_band(a0, a1, t, hw, hgt, n, mat, bones, tag, prof=(0.15, 1.0, 0.15)):
            c = a0 + (a1 - a0) * t
            ax = (a1 - a0).normalized()
            addz(_orient_out(band(S, c, ax, hw, hgt, n, mat, prof), S), bones, None, fixed=True, tag=tag)

        ring_band(sho, elb, 0.50, 0.011, 0.006, 12, Z_SEAM, [ua], "armband")
        ring_band(elb, wri, 0.34, 0.010, 0.006, 12, Z_PLATE, [la], "armband2")
        ring_band(elb, wri, 0.90, 0.015, 0.009, 12, Z_METAL, [la, f"hand.{Sd}"], "cuff", (0.45, 1.0, 0.45))
        ring_band(hip, kn, 0.55, 0.011, 0.006, 12, Z_PLATE, [f"upperLeg.{Sd}"], "thighband")
        ring_band(kn, an, 0.50, 0.011, 0.006, 12, Z_SEAM, [f"lowerLeg.{Sd}"], "calfband")

        # boot: shaft hugs the leg, foot is a rigid loft along the foot bone
        zs_off = [(0.262, 0.003), (0.215, 0.011), (0.150, 0.013), (0.108, 0.008)]
        rows = []
        for z, off in zs_off:
            t = (kn.z - z) / (kn.z - an.z)
            c = kn + (an - kn) * t
            c.z = z
            rows.append(_ring(S, c, up, off, 12))
        addz(_rows_bm(rows, Z_RUBBER, S, True, [Z_RUBBER, Z_PLATE, Z_RUBBER]), [f"lowerLeg.{Sd}", f"foot.{Sd}"], None, fixed=True, tag="shaft")
        FR_ = [(0.122, 0.036, 0.020, 0.095), (0.085, 0.050, 0.008, 0.118), (0.040, 0.054, 0.005, 0.118), (-0.010, 0.052, 0.005, 0.098),
               (-0.065, 0.051, 0.005, 0.084), (-0.120, 0.048, 0.005, 0.074), (-0.170, 0.042, 0.006, 0.064), (-0.208, 0.032, 0.008, 0.050),
               (-0.232, 0.018, 0.012, 0.036)]
        rings = [(V((s * JT["ankle"][0], y, (zb + zt) * 0.5)), hw, (zt - zb) * 0.5) for (y, hw, zb, zt) in FR_]
        addz(loft(rings, V((1, 0, 0)), V((0, 0, 1)), n=10, power=2.2, mat_fn=lambda r, sg: Z_PLATE if r in (0, 5, 6, 7) else Z_RUBBER), [f"foot.{Sd}"], None, tag="foot")

    # backpack (battery) + controller
    h = S.cast((0, 1.0, 1.30), (0, -1, 0), 3.0)
    by = h[0].y if h else 0.09
    addz(rbox((0, by + 0.034, 1.30), (0.17 * pk, 0.062, 0.21), 0.012, mat=Z_PLATE), ["Chest"], None, tag="pack")
    addz(rbox((0, by + 0.066, 1.28), (0.10, 0.006, 0.14), 0.002, mat=Z_METAL), ["Chest"], None, tag="packplate")
    addz(rbox((0, by + 0.034, 1.415), (0.10, 0.044, 0.034), 0.008, mat=Z_PLATE), ["Chest"], None, tag="packtop")
    for sx in (-1, 1):
        addz(cyl((sx * 0.060, by + 0.040, 1.442), (0, 0, 1), 0.013, 0.05, 8, mat=Z_METAL), ["Chest"], None, tag="packcyl")
    # left forearm controller
    sho = V(JT["sho"])
    elb = V(JT["elbow"])
    wri = V(JT["wrist"])
    ax = (wri - elb).normalized()
    c = elb + (wri - elb) * 0.52
    best = None
    for ang in np.linspace(0, 2 * math.pi, 24, endpoint=False):
        _, u_, v_ = basis(ax)
        d = u_ * math.cos(ang) + v_ * math.sin(ang)
        if d.dot(V((0.55, 0.15, 0.82)).normalized()) > 0.9:
            best = d
    if best is None:
        best = V((0.55, 0.15, 0.82)).normalized()
    hh = S.cast(c, best, 0.3)
    if hh is not None:
        P, N = hh
        T = (ax - N * ax.dot(N)).normalized()
        bm = rbox((0, 0, 0), (0.140, 0.062, 0.016), 0.004, mat=Z_METAL)
        place(bm, P, T, N, -0.0085)
        addz(bm, ["lowerArm.L"], None, tag="ctrl")
        bm = rbox((0, 0, 0), (0.092, 0.040, 0.004), 0.001, mat=Z_SCREEN)
        place(bm, P, T, N, -0.0175)
        addz(bm, ["lowerArm.L"], None, tag="screen")
        for k in range(2):
            bm = cyl((0, 0, 0), (0, 0, 1), 0.0065, 0.008, 6, mat=Z_PLATE)
            Pk = P + T * (0.056 - 0.0) + (N.cross(T)) * (-0.014 + 0.028 * k)
            place(bm, Pk, T, N, -0.014)
            addz(bm, ["lowerArm.L"], None, tag="btn")
    if hard:
        h = S.cast((0, -1.0, 1.26), (0, 1, 0), 3.0)
        if h is not None:
            P, N = h
            bm = rbox((0, 0, 0), (0.22, 0.14, 0.03), 0.01, mat=Z_PLATE)
            place(bm, P, V((1, 0, 0)), N, -0.014)
            addz(bm, ["Chest"], None, tag="chestplate")
