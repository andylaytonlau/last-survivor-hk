"""Head extras for the base-mesh character: low-poly eyeballs (built before the bake) and hair cards (added after the bake).

Concatenated after surf.py. Needs matte.py (Z_* zones) and base.py (np, make_mesh_obj).
MetaHuman-inspired OC pass (no MetaHuman install): clean stylish East-Asian young-male proportions + modern short cut.
Original face — not Kurono / Kato / Takeshi Kaneshiro likenesses.
"""

EYE_R = 0.0118
EYE_RECESS = 0.00085
HAIR_SEED = 61
HAIR_CARDS = 445
HAIR_TEX = 512


def head_center(co):
    sel = (co[:, 2] > 1.56) & (co[:, 2] < 1.74) & (np.abs(co[:, 0]) < 0.09)
    c = co[sel].mean(0)
    return np.array([0.0, c[1], 1.645])


def _smooth01(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3.0 - 2.0 * x)


def refine_face(co, eyes=None):
    """MetaHuman-inspired youthful East-Asian male sculpt (mutates co; nudges eyes).

    Goals: soft V-line, clear double-lid crease, narrow nose tip, fuller mid-cheek,
    closed natural lips, clean brow — OC youth read, not a celebrity / Gantz protagonist.
    """
    x, y, z = co[:, 0], co[:, 1], co[:, 2]
    ax = np.abs(x)
    head = _smooth01((z - 1.500) / 0.035)
    face = head * _smooth01((-y - 0.02) / 0.08)
    # Soft youthful V-line (narrow lower third without harsh adult jaw)
    jaw = face * _smooth01((1.622 - z) / 0.064) * _smooth01((ax - 0.020) / 0.044)
    co[:, 0] *= 1.0 - 0.175 * jaw
    chin = face * _smooth01((1.584 - z) / 0.048) * _smooth01((0.036 - ax) / 0.036)
    co[:, 1] += 0.0070 * chin
    co[:, 2] += 0.0016 * chin
    jawline = face * _smooth01((1.596 - z) / 0.044) * _smooth01((ax - 0.032) / 0.034) * _smooth01((0.086 - ax) / 0.034)
    co[:, 1] -= 0.0060 * jawline
    co[:, 0] *= 1.0 - 0.068 * jawline
    # Smooth youthful forehead plane
    brow_plane = face * _smooth01((z - 1.658) / 0.014) * _smooth01((1.708 - z) / 0.018) * _smooth01((0.064 - ax) / 0.038)
    co[:, 1] -= 0.0058 * brow_plane
    co[:, 2] += 0.0028 * brow_plane
    # Fuller mid-cheek apple (youth), slight lift
    cheek = face * _smooth01((z - 1.598) / 0.024) * _smooth01((1.660 - z) / 0.030) * _smooth01((ax - 0.016) / 0.034) * _smooth01((0.084 - ax) / 0.038)
    co[:, 1] -= 0.0048 * cheek
    co[:, 2] += 0.0050 * cheek
    # Narrower bridge + refined tip (East-Asian clean read)
    nose = face * _smooth01(1.0 - np.abs(z - 1.607) / 0.030) * _smooth01((0.0135 - ax) / 0.0135) * _smooth01((-y - 0.12) / 0.04)
    co[:, 0] *= 1.0 - 0.105 * nose
    co[:, 1] += 0.0026 * nose
    tip = face * _smooth01(1.0 - np.abs(z - 1.598) / 0.012) * _smooth01((0.0095 - ax) / 0.0095) * _smooth01((-y - 0.13) / 0.04)
    co[:, 1] += 0.0022 * tip
    co[:, 0] *= 1.0 - 0.050 * tip
    # Compact mouth width + Cupid pad
    mouth = face * _smooth01((z - 1.550) / 0.016) * _smooth01((1.586 - z) / 0.020) * _smooth01((ax - 0.004) / 0.018)
    co[:, 0] *= 1.0 - 0.090 * mouth
    lip_pad = face * _smooth01(1.0 - np.abs(z - 1.567) / 0.013) * _smooth01((0.022 - ax) / 0.022)
    co[:, 1] += 0.0064 * lip_pad
    lips_gap = face * _smooth01(1.0 - np.abs(z - 1.567) / 0.010) * _smooth01((0.018 - ax) / 0.018)
    co[:, 2] += np.where(z >= 1.567, -0.0065, 0.0065) * lips_gap
    co[:, 1] += 0.0036 * lips_gap
    # Open orbit + double-lid shelf (crease ridge above iris)
    eye_z = _smooth01(1.0 - np.abs(z - 1.6448) / 0.0155)
    eye_x = _smooth01(1.0 - np.abs(ax - 0.0362) / 0.015)
    eye = face * eye_z * eye_x
    co[:, 1] -= 0.0044 * eye
    co[:, 2] += np.where(z >= 1.6448, 0.0018, -0.0014) * eye
    lid_crease = face * _smooth01(1.0 - np.abs(z - 1.6560) / 0.0070) * _smooth01(1.0 - np.abs(ax - 0.0358) / 0.015)
    co[:, 1] -= 0.0030 * lid_crease
    co[:, 2] += 0.0012 * lid_crease
    # Soft temple taper (youthful oval, not square adult)
    temple = head * _smooth01((z - 1.636) / 0.034) * _smooth01((1.724 - z) / 0.044) * _smooth01((ax - 0.050) / 0.034)
    co[:, 0] *= 1.0 - 0.048 * temple
    # Slight mid-face length compress for youthful proportions
    mid = face * _smooth01((z - 1.588) / 0.032) * _smooth01((1.652 - z) / 0.032)
    co[:, 2] += 0.0014 * mid
    if eyes is not None:
        out = []
        for n, c in eyes:
            c = np.array(c, dtype=float)
            c[0] = np.sign(c[0]) * (abs(c[0]) + 0.0022) if abs(c[0]) > 1e-6 else c[0]
            c[2] += 0.0020
            c[1] -= 0.0003
            out.append((n, c))
        return co, out
    return co


def scalp_threshold(az_cos):
    if az_cos >= 0.0:
        return 0.44 + 0.52 * az_cos
    return 0.34 + 0.48 * az_cos


def scalp_mask(pts, HC):
    """Crown/back scalp for Z_HAIR bake — large forehead SKIN (clean crop hairline)."""
    v = pts - HC
    r = np.linalg.norm(v, axis=1) + 1e-9
    el = np.arcsin(np.clip(v[:, 2] / r, -1, 1))
    hxy = np.linalg.norm(v[:, :2], axis=1) + 1e-9
    az_cos = -v[:, 1] / hxy
    thr = np.where(az_cos >= 0.0, 0.66 + 0.34 * az_cos, 0.36 + 0.42 * az_cos)
    side = np.abs(v[:, 0]) / hxy
    return (el > thr) & (pts[:, 2] > 1.628) & ~((az_cos > 0.35) & (pts[:, 2] < 1.708) & (side < 0.70))


def hair_card_mask(pts, HC):
    """Card spawn: crown / temples / back only — no forehead overhang cards (kills CLIP stairs)."""
    v = pts - HC
    r = np.linalg.norm(v, axis=1) + 1e-9
    el = np.arcsin(np.clip(v[:, 2] / r, -1, 1))
    hxy = np.linalg.norm(v[:, :2], axis=1) + 1e-9
    az_cos = -v[:, 1] / hxy
    thr = np.where(az_cos >= 0.0, 0.52 + 0.40 * az_cos, 0.34 + 0.42 * az_cos)
    # Keep frontal cards above hairline only (no bangs hanging on forehead skin)
    front_ok = ~((az_cos > 0.55) & (pts[:, 2] < 1.710))
    return (el > thr) & (pts[:, 2] > 1.620) & front_ok


def build_head_parts(addz, S, D):
    for name, pos in D["eyes"]:
        c = np.array(pos, dtype=float)
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=EYE_R)
        bmesh.ops.rotate(bm, verts=bm.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "X"))
        ctr = Vector((c[0], c[1] + EYE_RECESS, c[2]))
        dead = [f for f in bm.faces if f.calc_center_median().y > 0.002]
        bmesh.ops.delete(bm, geom=dead, context="FACES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        for v in bm.verts:
            v.co += ctr
        for f in bm.faces:
            f.material_index = Z_EYE
        addz(bm, ["Head"], None, fixed=True, tag="eye")


def _hair_card_tex(size=HAIR_TEX):
    """RGBA strand card: wider feather + tip dissolve to cut forehead stair silhouette."""
    rng = np.random.default_rng(HAIR_SEED)
    w, h = size, size * 2
    u = (np.arange(w) + 0.5) / w
    v = (np.arange(h) + 0.5) / h
    uu, vv = np.meshgrid(u, v)
    n_str = 52
    cen = (np.arange(n_str) + 0.22 * rng.random(n_str)) / n_str
    length = 0.78 + 0.16 * rng.random(n_str)
    width = 0.38 / n_str + 0.12 / n_str * rng.random(n_str)
    alpha = np.zeros((h, w), dtype=np.float32)
    tone = np.zeros((h, w), dtype=np.float32)
    feather = 4.6 / w
    for c, L, wd in zip(cen, length, width):
        taper = np.clip(1.0 - vv / L, 0.0, 1.0) ** 1.05
        sway = 0.10 / n_str * np.sin(vv * 3.1 + c * 20.0)
        d = np.abs(uu - c - sway)
        half = wd * taper * 1.05
        a = np.clip((half - d) / feather, 0.0, 1.0)
        a *= np.clip((L - vv) / 0.10, 0.0, 1.0) ** 1.25
        a *= np.clip(1.0 - 0.55 * np.abs(uu - 0.5) / 0.50, 0.22, 1.0)
        alpha = np.maximum(alpha, a.astype(np.float32))
        tone = np.where(a > 0.45, 0.28 + 0.42 * rng.random(), tone)
    root = np.clip((0.18 - vv) / 0.07, 0.0, 1.0) * np.clip((0.42 - np.abs(uu - 0.5)) / (feather * 2.2), 0.0, 1.0)
    alpha = np.maximum(alpha, (root * 0.90).astype(np.float32))
    tip_soft = np.clip((0.82 - vv) / 0.18, 0.0, 1.0) ** 1.45
    side_soft = np.clip(1.0 - np.abs(uu - 0.5) / 0.48, 0.0, 1.0) ** 0.85
    alpha *= (tip_soft * side_soft).astype(np.float32)
    # Soft gaussian blur-ish via box downsample+upsample to kill hard CLIP stairs
    k = 3
    pad = np.pad(alpha, ((k, k), (k, k)), mode="edge")
    acc = np.zeros_like(alpha)
    for dy in range(-k, k + 1):
        for dx in range(-k, k + 1):
            acc += pad[k + dy : k + dy + h, k + dx : k + dx + w]
    alpha = (acc / float((2 * k + 1) ** 2)).astype(np.float32)
    shade = 0.52 + 0.48 * tone
    rgb = np.empty((h, w, 3), dtype=np.float32)
    base = np.array([0.0055, 0.0042, 0.0035])
    hi = np.array([0.036, 0.027, 0.022])
    t = (shade ** 2.3 * (0.22 + 0.58 * vv))[..., None]
    rgb[:] = base + (hi - base) * t
    rgb = np.where(vv[..., None] < 0.12, rgb * 0.38, rgb)
    return rgb, alpha


def _fringe_tip_z(x):
    t = np.clip(abs(x) / 0.068, 0.0, 1.0)
    return 1.652 + 0.016 * t * t  # longer stylish bangs cover card roots


def add_hair_cards(mesh_obj, S, LO_CO, LO_TRIS, arm_obj):
    """Append hair cards (2 tris each) as material slot 3; rigid to Head.

    Modern short cut: forehead skin + tip-aligned fringe cards + soft alpha.
    """
    rng = np.random.default_rng(HAIR_SEED)
    HC = head_center(LO_CO)
    tri_c = LO_CO[LO_TRIS].mean(1)
    sel = np.where(hair_card_mask(tri_c, HC))[0]
    p0, p1, p2 = (LO_CO[LO_TRIS[sel, k]] for k in range(3))
    area = np.linalg.norm(np.cross(p1 - p0, p2 - p0), axis=1) * 0.5
    vsel = tri_c[sel] - HC
    hxy = np.linalg.norm(vsel[:, :2], axis=1) + 1e-9
    az_cos = -vsel[:, 1] / hxy
    # Bias density toward crown / temples — clean textured crop, no bang stairs
    side_w = 1.0 + 1.4 * np.clip((np.abs(vsel[:, 0]) / hxy - 0.25) / 0.45, 0.0, 1.0)
    crown_w = 1.0 + 1.2 * np.clip((tri_c[sel, 2] - 1.700) / 0.040, 0.0, 1.0)
    w = area * side_w * crown_w
    w = w / w.sum()
    pick = rng.choice(len(sel), size=HAIR_CARDS, p=w)
    verts, faces, uvs = [], [], []
    crown = HC + np.array([0.0, 0.038, 0.092])
    up = np.array([0.0, 0.0, 1.0])
    for k, ti in enumerate(pick):
        a, b = rng.random(2)
        if a + b > 1.0:
            a, b = 1.0 - a, 1.0 - b
        i0, i1, i2 = LO_TRIS[sel[ti]]
        P = LO_CO[i0] + (LO_CO[i1] - LO_CO[i0]) * a + (LO_CO[i2] - LO_CO[i0]) * b
        hit = S.nearest(P)
        if hit is None:
            continue
        loc, n = hit
        P = np.array(loc, dtype=float)
        n = np.array(n, dtype=float)
        if np.dot(n, P - HC) < 0:
            n = -n
        v = P - HC
        hxy = np.linalg.norm(v[:2]) + 1e-9
        az_cos = -v[1] / hxy
        away = P - crown
        away -= n * np.dot(away, n)
        grav = -up - n * np.dot(-up, n)
        tang = away / (np.linalg.norm(away) + 1e-9) * 0.70 + grav / (np.linalg.norm(grav) + 1e-9) * 0.30
        if abs(v[0]) > 0.055 and P[2] < 1.70:
            L = rng.uniform(0.012, 0.020)
            wd = rng.uniform(0.0060, 0.0095)
        elif az_cos < -0.25:
            L = rng.uniform(0.018, 0.030)
            wd = rng.uniform(0.0070, 0.011)
        else:
            L = rng.uniform(0.014, 0.026)
            wd = rng.uniform(0.0065, 0.0105)
        wvec = np.cross(tang, n)
        wvec /= np.linalg.norm(wvec) + 1e-9
        lift = rng.uniform(0.0007, 0.0018)
        r0 = P + n * lift
        d = tang * 0.90 + (-up) * 0.16 + n * 0.04
        d /= np.linalg.norm(d)
        tip = r0 + d * L
        base = len(verts)
        tip_w = 0.22
        verts += [r0 - wvec * wd * 0.5, r0 + wvec * wd * 0.5, tip + wvec * wd * tip_w, tip - wvec * wd * tip_w]
        uvs += [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
        faces += [(base, base + 1, base + 2), (base, base + 2, base + 3)]
    me = mesh_obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uvl = bm.loops.layers.uv.verify()
    bv = [bm.verts.new(tuple(p)) for p in verts]
    for fi, f in enumerate(faces):
        face = bm.faces.new([bv[i] for i in f])
        face.material_index = 3
        face.smooth = True
        for lp, i in zip(face.loops, f):
            lp[uvl].uv = uvs[i]
    new_idx = list(range(len(me.vertices), len(me.vertices) + len(bv)))
    bm.to_mesh(me)
    bm.free()
    rgb, alpha = _hair_card_tex()
    h, w = alpha.shape
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = _lin_to_srgb_arr(rgb)
    px[..., 3] = alpha
    img = bpy.data.images.new("T_gantz_player_Hair", w, h, alpha=True)
    img.alpha_mode = "STRAIGHT"
    img.colorspace_settings.name = "sRGB"
    img.pixels.foreach_set(px.ravel())
    sc = bpy.context.scene
    path = os.path.join(TEX_DIR, "T_gantz_player_Hair.png")
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.image_settings.compression = 90
    img.save_render(path, scene=sc)
    bpy.data.images.remove(img)
    img = bpy.data.images.load(path)
    img.name = "T_gantz_player_Hair"
    img.alpha_mode = "STRAIGHT"
    img.pack()
    m = bpy.data.materials.new(CFG["pre"] + "_hair")
    m.use_backface_culling = False
    try:
        m.blend_method = "CLIP"
        m.alpha_threshold = 0.22
    except Exception as e:  # noqa: BLE001
        print("blend_method:", e)
    nb = NB(m)
    out = nb.node("ShaderNodeOutputMaterial")
    bsdf = nb.node("ShaderNodeBsdfPrincipled")
    nb.link(bsdf.outputs[0], out.inputs["Surface"])
    t = nb.node("ShaderNodeTexImage", image=img)
    uvn = nb.node("ShaderNodeUVMap")
    uvn.uv_map = "UVMap"
    nb.link(uvn.outputs["UV"], t.inputs["Vector"])
    nb.link(t.outputs["Color"], bsdf.inputs["Base Color"])
    nb.link(t.outputs["Alpha"], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.60
    bsdf.inputs["Metallic"].default_value = 0.0
    me.materials.append(m)
    vg = mesh_obj.vertex_groups.get("Head") or mesh_obj.vertex_groups.new(name="Head")
    vg.add(new_idx, 1.0, "REPLACE")
    return len(faces), os.path.getsize(path)


def _lin_to_srgb_arr(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1.0 / 2.4) - 0.055)
