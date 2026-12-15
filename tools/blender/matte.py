"""Matte-rubber Gantz suit texture pipeline (concatenated between lib.py and gen_player.py).

Zones (per-face int attribute "zone"): 0 RUBBER, 1 PLATE (hard rubber), 2 SEAM (knurled strip), 3 METAL (small panels), 4 VISOR (dark glass / screen).
Procedural 3D (object-space) shaders are baked with Cycles into one 1024^2 UV atlas:
BaseColor (sRGB jpg), ORM (R=AO G=roughness B=metallic, jpg), Normal (jpg), Emissive (512 png, visor only).
glTF materials: M_*_suit (zones 0-2), M_*_metal (3), M_*_visor (4) - all three share the atlas.
"""
import numpy as np

Z_RUBBER, Z_PLATE, Z_SEAM, Z_METAL, Z_SCREEN, Z_SKIN, Z_HAIR, Z_EYE = range(8)
NZ = 8
ZONE_TO_SLOT = {Z_RUBBER: 0, Z_PLATE: 0, Z_SEAM: 0, Z_METAL: 1, Z_SCREEN: 2, Z_SKIN: 2, Z_HAIR: 2, Z_EYE: 2}
UV_ZONE_SCALE = {Z_RUBBER: 0.82, Z_SKIN: 2.65, Z_HAIR: 2.35, Z_EYE: 2.7}
TEX_DIR = r"C:\Users\Andy\Downloads\GANTZ\tools\blender\preview\tex"
ATLAS = 1024
# Round-2 bake: stronger microdetail + hi-poly transfer; keep atlas 1024 for ≤1.5 MB glb.


class NB:
    def __init__(self, material):
        material.use_nodes = True
        self.nt = material.node_tree
        self.nt.nodes.clear()

    def node(self, ntype, **attrs):
        n = self.nt.nodes.new(ntype)
        for k, v in attrs.items():
            setattr(n, k, v)
        return n

    def link(self, out, inp):
        self.nt.links.new(out, inp)

    def val(self, sock_or_val, target):
        if isinstance(sock_or_val, (int, float)):
            target.default_value = sock_or_val
        else:
            self.link(sock_or_val, target)

    def noise(self, vec, scale, detail=4.0, rough=0.55, distortion=0.0):
        n = self.node("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        n.inputs["Distortion"].default_value = distortion
        self.link(vec, n.inputs["Vector"])
        return n.outputs["Fac"]

    def math(self, op, a, b=None, clamp=False):
        m = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.val(a, m.inputs[0])
        if b is not None:
            self.val(b, m.inputs[1])
        return m.outputs[0]

    def maprange(self, v, a0, a1, b0, b1, clamp=True):
        m = self.node("ShaderNodeMapRange", clamp=clamp)
        self.val(v, m.inputs["Value"])
        m.inputs["From Min"].default_value = a0
        m.inputs["From Max"].default_value = a1
        m.inputs["To Min"].default_value = b0
        m.inputs["To Max"].default_value = b1
        return m.outputs["Result"]

    def ramp(self, fac, stops):
        r = self.node("ShaderNodeValToRGB")
        els = r.color_ramp.elements
        els[0].position, els[0].color = stops[0][0], (*stops[0][1], 1)
        els[1].position, els[1].color = stops[-1][0], (*stops[-1][1], 1)
        for pos, col in stops[1:-1]:
            e = els.new(pos)
            e.color = (*col, 1)
        self.link(fac, r.inputs["Fac"])
        return r.outputs["Color"]

    def scaled(self, vec, sx, sy, sz):
        m = self.node("ShaderNodeMapping")
        self.link(vec, m.inputs["Vector"])
        m.inputs["Scale"].default_value = (sx, sy, sz)
        return m.outputs["Vector"]

    def bump(self, height, strength, distance):
        b = self.node("ShaderNodeBump")
        b.inputs["Strength"].default_value = strength
        b.inputs["Distance"].default_value = distance
        self.link(height, b.inputs["Height"])
        return b.outputs["Normal"]

    def gauss(self, terms):
        """exp(-sum(((s - c) / sigma)^2)) for (socket, centre, sigma) terms."""
        acc = None
        for s, c, sg in terms:
            d = self.math("DIVIDE", self.math("SUBTRACT", s, c), sg)
            sq = self.math("MULTIPLY", d, d)
            acc = sq if acc is None else self.math("ADD", acc, sq)
        return self.math("EXPONENT", self.math("MULTIPLY", acc, -1.0))

    def mixc(self, fac, a, b):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type="MIX")
        self.val(fac, n.inputs[0])
        for sock, v in ((n.inputs[6], a), (n.inputs[7], b)):
            if isinstance(v, tuple):
                sock.default_value = (*v, 1.0)
            else:
                self.link(v, sock)
        return n.outputs[2]

    def mixf(self, fac, a, b):
        n = self.node("ShaderNodeMix", data_type="FLOAT")
        self.val(fac, n.inputs[0])
        self.val(a, n.inputs[2])
        self.val(b, n.inputs[3])
        return n.outputs[0]

    def xyz(self, vec):
        s = self.node("ShaderNodeSeparateXYZ")
        self.link(vec, s.inputs["Vector"])
        return s.outputs["X"], s.outputs["Y"], s.outputs["Z"]

    def principled(self, base, rough, metal=0.0, normal=None):
        out = self.node("ShaderNodeOutputMaterial")
        bsdf = self.node("ShaderNodeBsdfPrincipled")
        self.link(bsdf.outputs[0], out.inputs["Surface"])
        self.val(base, bsdf.inputs["Base Color"])
        self.val(rough, bsdf.inputs["Roughness"])
        bsdf.inputs["Metallic"].default_value = metal
        if normal is not None:
            self.link(normal, bsdf.inputs["Normal"])
        return bsdf


def _obj_coords(nb):
    return nb.node("ShaderNodeTexCoord").outputs["Object"]


def _knurl(nb, vec, scale):
    """Diamond knurling from two crossed diagonal wave bands."""
    waves = []
    for flip in (1.0, -1.0):
        v = nb.scaled(vec, flip, 1.0, 1.0)
        w = nb.node("ShaderNodeTexWave", wave_type="BANDS", bands_direction="DIAGONAL", wave_profile="TRI")
        w.inputs["Scale"].default_value = scale
        w.inputs["Distortion"].default_value = 0.6
        w.inputs["Detail"].default_value = 1.0
        nb.link(v, w.inputs["Vector"])
        waves.append(w.outputs["Fac"])
    return nb.math("ADD", waves[0], waves[1])


def make_zone_bake_mat(prefix, zone):
    m = bpy.data.materials.new("%s_bake%d" % (prefix, zone))
    nb = NB(m)
    obj = _obj_coords(nb)
    fine = nb.noise(obj, 140, 2.0, 0.55)
    mid = nb.noise(obj, 16, 3.0, 0.5)
    if zone == Z_RUBBER:
        # Multi-scale matte rubber: micro grain + meso peel + stretched wrinkles (readable under side light).
        grain = nb.noise(obj, 120, 4.0, 0.58)
        meso = nb.noise(obj, 42, 3.0, 0.52)
        wr_vec = nb.scaled(obj, 1.0, 1.0, 3.6)
        wrinkle = nb.noise(wr_vec, 14, 5.0, 0.58, 0.35)
        height = nb.math(
            "ADD",
            nb.math("ADD", nb.math("MULTIPLY", grain, 0.48), nb.math("MULTIPLY", meso, 0.32)),
            nb.math("MULTIPLY", wrinkle, 0.78),
        )
        # Near-black, slight warm charcoal — avoid navy under ACES.
        base = nb.ramp(mid, [(0.28, (0.0010, 0.0010, 0.0011)), (0.55, (0.0017, 0.0017, 0.0019)), (0.80, (0.0028, 0.0029, 0.0031))])
        rough = nb.maprange(nb.math("ADD", fine, nb.math("MULTIPLY", grain, 0.35)), 0.25, 0.78, 0.76, 0.93)
        nb.principled(base, rough, 0.0, nb.bump(height, 0.72, 0.0036))
    elif zone == Z_PLATE:
        peel = nb.noise(obj, 40, 3.0, 0.5)
        height = nb.math("ADD", nb.math("MULTIPLY", peel, 0.5), nb.math("MULTIPLY", fine, 0.35))
        base = nb.ramp(mid, [(0.30, (0.0024, 0.0025, 0.0030)), (0.60, (0.0040, 0.0042, 0.0050)), (0.80, (0.0060, 0.0063, 0.0073))])
        rough = nb.maprange(peel, 0.3, 0.7, 0.50, 0.70)
        nb.principled(base, rough, 0.05, nb.bump(height, 0.35, 0.003))
    elif zone == Z_SEAM:
        knurl = _knurl(nb, obj, 38.0)
        height = nb.math("ADD", nb.math("MULTIPLY", knurl, 0.6), nb.math("MULTIPLY", fine, 0.25))
        base = nb.ramp(mid, [(0.30, (0.0009, 0.0009, 0.0011)), (0.60, (0.0014, 0.0015, 0.0018)), (0.80, (0.0021, 0.0022, 0.0026))])
        rough = nb.maprange(knurl, 0.0, 1.0, 0.88, 0.80)
        nb.principled(base, rough, 0.0, nb.bump(height, 0.9, 0.0035))
    elif zone == Z_METAL:
        streak = nb.noise(nb.scaled(obj, 1.0, 1.0, 6.0), 40, 2.0, 0.5)
        scratch = nb.noise(nb.scaled(obj, 6.0, 1.0, 1.0), 70, 2.0, 0.5)
        height = nb.math("ADD", nb.math("MULTIPLY", streak, 0.5), nb.math("MULTIPLY", scratch, 0.4))
        base = nb.ramp(mid, [(0.30, (0.15, 0.155, 0.165)), (0.60, (0.24, 0.245, 0.26)), (0.85, (0.34, 0.345, 0.36))])
        rough = nb.maprange(streak, 0.3, 0.7, 0.34, 0.52)
        nb.principled(base, rough, 0.75, nb.bump(height, 0.3, 0.0015))
    elif zone == Z_SCREEN:
        base = nb.ramp(mid, [(0.30, (0.0035, 0.0040, 0.0050)), (0.80, (0.0090, 0.0100, 0.0125))])
        rough = nb.maprange(fine, 0.3, 0.7, 0.08, 0.16)
        nb.principled(base, rough, 0.0, None)
    elif zone == Z_SKIN:
        _skin_shader(nb, obj, fine, mid)
    elif zone == Z_HAIR:
        # Dark even crown under cards — avoid tiled buzz-cut grid on scalp bake
        stretch = nb.scaled(obj, 1.0, 1.0, 0.22)
        strand = nb.noise(stretch, 180, 2.0, 0.45)
        clump = nb.noise(nb.scaled(obj, 1.0, 1.0, 0.55), 40, 2.5, 0.4)
        mix = nb.math("ADD", nb.math("MULTIPLY", strand, 0.45), nb.math("MULTIPLY", clump, 0.55))
        base = nb.ramp(mix, [(0.25, (0.0035, 0.0028, 0.0024)), (0.55, (0.0065, 0.0050, 0.0042)), (0.85, (0.0120, 0.0090, 0.0075))])
        rough = nb.maprange(strand, 0.3, 0.7, 0.48, 0.68)
        height = nb.math("ADD", nb.math("MULTIPLY", strand, 0.5), nb.math("MULTIPLY", clump, 0.3))
        nb.principled(base, rough, 0.0, nb.bump(height, 0.28, 0.0012))
    else:
        _eye_shader(nb, obj)
    return m


def _skin_shader(nb, obj, fine, mid):
    """MetaHuman-inspired youthful East-Asian skin: clear pores, lids, brows, lips; no stubble."""
    X, Y, Z = nb.xyz(obj)
    ax = nb.math("ABSOLUTE", X)
    front = nb.maprange(Y, -0.100, -0.125, 0.0, 1.0)
    pore = nb.noise(obj, 520, 2.6, 0.55)
    pore2 = nb.noise(obj, 960, 2.1, 0.52)
    pore3 = nb.noise(obj, 1600, 1.8, 0.48)
    mott = nb.noise(obj, 22, 2.3, 0.42)
    # Clear warm youthful East-Asian base — even, not chalky / gray / oily
    col = nb.ramp(mott, [(0.28, (0.485, 0.340, 0.262)), (0.52, (0.538, 0.380, 0.295)), (0.78, (0.575, 0.415, 0.328))])
    rough = nb.maprange(
        nb.math("ADD", pore, nb.math("ADD", nb.math("MULTIPLY", pore2, 0.45), nb.math("MULTIPLY", pore3, 0.22))),
        0.26, 0.74, 0.34, 0.50,
    )
    blush = nb.math("MULTIPLY", nb.gauss([(ax, 0.050, 0.024), (Z, 1.624, 0.026)]), front)
    col = nb.mixc(nb.math("MULTIPLY", blush, 0.34), col, (0.66, 0.32, 0.26))
    tip = nb.math("MULTIPLY", nb.gauss([(X, 0.0, 0.0090), (Z, 1.6035, 0.0080)]), front)
    col = nb.mixc(nb.math("MULTIPLY", tip, 0.20), col, (0.60, 0.30, 0.24))
    ear = nb.gauss([(ax, 0.078, 0.014), (Z, 1.640, 0.026)])
    col = nb.mixc(nb.math("MULTIPLY", ear, 0.22), col, (0.56, 0.28, 0.22))
    neck = nb.maprange(Z, 1.585, 1.52, 0.0, 1.0)
    col = nb.mixc(nb.math("MULTIPLY", neck, 0.26), col, (0.33, 0.200, 0.150))
    # lips: soft rose, clear border, closed seam
    ux = nb.math("DIVIDE", X, 0.0175)
    zu = nb.math("SUBTRACT", Z, nb.math("SUBTRACT", 1.5758, nb.math("MULTIPLY", nb.math("MULTIPLY", ux, ux), 0.0018)))
    du = nb.math("SQRT", nb.math("ADD", nb.math("MULTIPLY", ux, ux), nb.math("MULTIPLY", nb.math("DIVIDE", zu, 0.0048), nb.math("DIVIDE", zu, 0.0048))))
    zl = nb.math("SUBTRACT", Z, 1.5618)
    lx = nb.math("DIVIDE", X, 0.0155)
    dl = nb.math("SQRT", nb.math("ADD", nb.math("MULTIPLY", lx, lx), nb.math("MULTIPLY", nb.math("DIVIDE", zl, 0.0044), nb.math("DIVIDE", zl, 0.0044))))
    lip_u = nb.maprange(du, 1.0, 0.82, 0.0, 1.0)
    lip_l = nb.maprange(dl, 1.0, 0.80, 0.0, 1.0)
    lips = nb.math("MULTIPLY", nb.math("MAXIMUM", lip_u, lip_l), front)
    col = nb.mixc(nb.math("MULTIPLY", lips, 0.90), col, (0.50, 0.230, 0.205))
    rough = nb.mixf(nb.math("MULTIPLY", lips, 0.75), rough, 0.32)
    mouth = nb.math("MULTIPLY", nb.gauss([(Z, 1.5675, 0.00065), (X, 0.0, 0.0098)]), nb.maprange(Y, -0.092, -0.110, 0.0, 1.0))
    col = nb.mixc(nb.math("MULTIPLY", mouth, 0.32), col, (0.27, 0.135, 0.115))
    mouth_w = nb.math("MULTIPLY", nb.gauss([(Z, 1.5672, 0.0020), (X, 0.0, 0.0120)]), nb.maprange(Y, -0.092, -0.110, 0.0, 1.0))
    rough = nb.mixf(nb.math("MULTIPLY", mouth_w, 0.55), rough, 0.68)
    # brows: neat dark arch with fine strand noise
    brow_z = nb.math("SUBTRACT", 1.6720, nb.math("MULTIPLY", nb.math("SUBTRACT", ax, 0.024), 0.22))
    brow_dz = nb.math("SUBTRACT", Z, brow_z)
    brow_sig = nb.math("MAXIMUM", nb.math("SUBTRACT", 0.0052, nb.math("MULTIPLY", nb.math("SUBTRACT", ax, 0.014), 0.032)), 0.0020)
    brow_dx = nb.math("MAXIMUM", nb.math("SUBTRACT", nb.math("ABSOLUTE", nb.math("SUBTRACT", ax, 0.0360)), 0.0150), 0.0)
    brow_g = nb.math("EXPONENT", nb.math("MULTIPLY", nb.math("ADD", nb.math("MULTIPLY", nb.math("DIVIDE", brow_dz, brow_sig), nb.math("DIVIDE", brow_dz, brow_sig)),
                                                              nb.math("MULTIPLY", nb.math("DIVIDE", brow_dx, 0.0038), nb.math("DIVIDE", brow_dx, 0.0038))), -1.0))
    hairy = nb.maprange(pore2, 0.22, 0.78, 0.50, 1.0)
    brow = nb.math("MULTIPLY", nb.math("MULTIPLY", brow_g, hairy), front)
    col = nb.mixc(nb.math("MULTIPLY", brow, 0.98), col, (0.0038, 0.0030, 0.0026))
    rough = nb.mixf(brow, rough, 0.80)
    # lash + double-lid crease cue
    ex = nb.math("DIVIDE", nb.math("SUBTRACT", ax, 0.0358), 0.0140)
    ez = nb.math("DIVIDE", nb.math("SUBTRACT", Z, 1.6448), 0.0080)
    ed = nb.math("SQRT", nb.math("ADD", nb.math("MULTIPLY", ex, ex), nb.math("MULTIPLY", ez, ez)))
    lash = nb.math("MULTIPLY", nb.gauss([(ed, 1.00, 0.080)]), front)
    col = nb.mixc(nb.math("MULTIPLY", lash, 0.90), col, (0.010, 0.007, 0.006))
    lid = nb.math("MULTIPLY", nb.maprange(ed, 1.70, 0.88, 0.0, 1.0), front)
    col = nb.mixc(nb.math("MULTIPLY", lid, 0.26), col, (0.42, 0.275, 0.230))
    crease = nb.math("MULTIPLY", nb.gauss([(ax, 0.0355, 0.013), (Z, 1.6555, 0.0032)]), front)
    col = nb.mixc(nb.math("MULTIPLY", crease, 0.28), col, (0.36, 0.230, 0.195))
    undereye = nb.math("MULTIPLY", nb.gauss([(ax, 0.0350, 0.012), (Z, 1.629, 0.0075)]), front)
    col = nb.mixc(nb.math("MULTIPLY", undereye, 0.18), col, (0.54, 0.38, 0.30))
    nost = nb.math("MULTIPLY", nb.gauss([(ax, 0.0082, 0.0028), (Z, 1.5975, 0.0026)]), nb.maprange(Y, -0.140, -0.158, 0.0, 1.0))
    col = nb.mixc(nb.math("MULTIPLY", nost, 0.40), col, (0.060, 0.026, 0.020))
    phil = nb.math("MULTIPLY", nb.gauss([(X, 0.0, 0.0032), (Z, 1.5855, 0.0075)]), front)
    col = nb.mixc(nb.math("MULTIPLY", phil, 0.14), col, (0.43, 0.285, 0.225))
    # NO stubble — MetaHuman-clean youth face
    height = nb.math(
        "ADD",
        nb.math("ADD", nb.math("MULTIPLY", pore, 0.38), nb.math("MULTIPLY", pore2, 0.30)),
        nb.math("MULTIPLY", pore3, 0.18),
    )
    nb.principled(col, rough, 0.0, nb.bump(height, 0.34, 0.00026))


def _eye_shader(nb, obj):
    X, Y, Z = nb.xyz(obj)
    ax = nb.math("ABSOLUTE", X)
    dx = nb.math("SUBTRACT", ax, 0.0358)
    dz = nb.math("SUBTRACT", Z, 1.6448)
    d = nb.math("SQRT", nb.math("ADD", nb.math("MULTIPLY", dx, dx), nb.math("MULTIPLY", dz, dz)))
    # Clear dark iris / pupil — youthful East-Asian read under short fringe
    iris = nb.maprange(d, 0.0072, 0.0055, 0.0, 1.0)
    pupil = nb.maprange(d, 0.0027, 0.0017, 0.0, 1.0)
    ring = nb.maprange(d, 0.0015, 0.0050, 0.0, 1.0)
    iris_col = nb.mixc(ring, (0.022, 0.012, 0.007), (0.095, 0.052, 0.030))
    limb = nb.maprange(d, 0.0050, 0.0072, 0.0, 1.0)
    iris_col = nb.mixc(limb, iris_col, (0.008, 0.005, 0.003))
    sclera = nb.mixc(nb.maprange(d, 0.0074, 0.0118, 0.0, 1.0), (0.58, 0.54, 0.51), (0.40, 0.34, 0.32))
    col = nb.mixc(iris, sclera, iris_col)
    col = nb.mixc(pupil, col, (0.0006, 0.0005, 0.0005))
    hl = nb.maprange(nb.math("SQRT", nb.math("ADD", nb.math("MULTIPLY", nb.math("ADD", dx, 0.0017), nb.math("ADD", dx, 0.0017)),
                                             nb.math("MULTIPLY", nb.math("SUBTRACT", dz, 0.0014), nb.math("SUBTRACT", dz, 0.0014)))), 0.0011, 0.00035, 0.0, 1.0)
    col = nb.mixc(nb.math("MULTIPLY", hl, 0.95), col, (0.88, 0.88, 0.90))
    rough = nb.mixf(iris, 0.10, 0.038)
    nb.principled(col, rough, 0.0, None)


def make_flat_emit_mat(name, color, zone_fn=None):
    m = bpy.data.materials.new(name)
    nb = NB(m)
    out = nb.node("ShaderNodeOutputMaterial")
    em = nb.node("ShaderNodeEmission")
    em.inputs["Strength"].default_value = 1.0
    if zone_fn is None:
        em.inputs["Color"].default_value = (color[0], color[1], color[2], 1.0)
    else:
        nb.link(zone_fn(nb), em.inputs["Color"])
    nb.link(em.outputs[0], out.inputs["Surface"])
    return m


def _screen_emit(nb):
    """Weak cyan glow for the forearm controller screen only (ACES-safe; face has no emissive)."""
    comb = nb.node("ShaderNodeCombineColor")
    # Peak ~0.32 linear → stays under runtime clampEmissive(0.45) after ACES.
    comb.inputs[0].default_value = 0.0
    comb.inputs[1].default_value = 0.78 * 0.32
    comb.inputs[2].default_value = 1.0 * 0.32
    return comb.outputs[0]


def _attach_bake_target(mats, img):
    for m in mats:
        nt = m.node_tree
        for n in [n for n in nt.nodes if n.type == "TEX_IMAGE" and n.name == "BAKE_TARGET"]:
            nt.nodes.remove(n)
        t = nt.nodes.new("ShaderNodeTexImage")
        t.name = "BAKE_TARGET"
        t.image = img
        for n in nt.nodes:
            n.select = False
        t.select = True
        nt.nodes.active = t


def set_slots(mesh, mats):
    for i, m in enumerate(mats):
        mesh.materials[i] = m


def bake(mesh_obj, mesh, mats, kind, name, size, samples=1, extra_select=None, **kw):
    img = bpy.data.images.new(name, size, size, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    _attach_bake_target(mats, img)
    set_slots(mesh, mats)
    sc = bpy.context.scene
    sc.cycles.samples = samples
    bpy.ops.object.select_all(action="DESELECT")
    if extra_select is not None:
        extra_select.select_set(True)
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_obj
    bpy.ops.object.bake(type=kind, margin=10, margin_type="EXTEND", use_clear=True, **kw)
    arr = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    return arr.reshape(size, size, 4)[..., :3].copy(), img


def unwrap(mesh_obj, n_body_faces=0, n_body_verts=0):
    bpy.ops.object.select_all(action="DESELECT")
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_obj
    if not mesh_obj.data.uv_layers:
        mesh_obj.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    if n_body_faces:
        unwrap_body(mesh_obj, n_body_faces, n_body_verts, globals()["BODY_W"])
    else:
        ebm = bmesh.from_edit_mesh(mesh_obj.data)
        keep = ebm.faces.layers.int.get("keepuv")
        for f in ebm.faces:
            f.select = (keep is None) or f[keep] == 0
        ebm.select_flush(True)
        bmesh.update_edit_mesh(mesh_obj.data)
        bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.004, area_weight=0.7, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    scale_zone_islands(mesh_obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=0.004, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def scale_zone_islands(mesh_obj):
    """Give face/hair/eye UV islands extra texel density (UV_ZONE_SCALE) before packing."""
    me = mesh_obj.data
    uv = me.uv_layers.active.data
    zones = [d.value for d in me.attributes["zone"].data]
    parent = list(range(len(me.polygons)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    seen = {}
    for p in me.polygons:
        for k in range(p.loop_total):
            li = p.loop_start + k
            lj = p.loop_start + (k + 1) % p.loop_total
            v0, v1 = me.loops[li].vertex_index, me.loops[lj].vertex_index
            u0, u1 = uv[li].uv, uv[lj].uv
            if v0 > v1:
                v0, v1, u0, u1 = v1, v0, u1, u0
            key = (v0, v1, round(u0.x, 5), round(u0.y, 5), round(u1.x, 5), round(u1.y, 5))
            if key in seen:
                parent[find(p.index)] = find(seen[key])
            else:
                seen[key] = p.index
    hidden = globals().get("HIDDEN_FACES") or ()
    islands = {}
    for p in me.polygons:
        islands.setdefault(find(p.index), []).append(p)
    for polys in islands.values():
        f = max(UV_ZONE_SCALE.get(zones[p.index], 1.0) for p in polys)
        if hidden and all(p.index in hidden for p in polys):
            f = 0.5
        if f == 1.0:
            continue
        loops = [p.loop_start + k for p in polys for k in range(p.loop_total)]
        us = [uv[i].uv.x for i in loops]
        vs = [uv[i].uv.y for i in loops]
        cu, cv = (min(us) + max(us)) * 0.5, (min(vs) + max(vs)) * 0.5
        for i in loops:
            uv[i].uv.x = cu + (uv[i].uv.x - cu) * f
            uv[i].uv.y = cv + (uv[i].uv.y - cv) * f


def _lin_to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1.0 / 2.4) - 0.055)


def _write_tex(name, rgb, fmt, srgb_colour, quality=80):
    """Write numpy RGB (0..1, already display-encoded) to a file, reload as file-backed image."""
    os.makedirs(TEX_DIR, exist_ok=True)
    size = rgb.shape[0]
    tmp = bpy.data.images.new(name + "_tmp", size, size, alpha=False)
    tmp.colorspace_settings.name = "sRGB" if srgb_colour else "Non-Color"
    px = np.ones((size, size, 4), dtype=np.float32)
    px[..., :3] = np.clip(rgb, 0.0, 1.0)
    tmp.pixels.foreach_set(px.ravel())
    ext = "jpg" if fmt == "JPEG" else "png"
    path = os.path.join(TEX_DIR, "%s.%s" % (name, ext))
    sc = bpy.context.scene
    sc.render.image_settings.file_format = fmt
    sc.render.image_settings.color_mode = "RGB"
    if fmt == "JPEG":
        sc.render.image_settings.quality = quality
    tmp.save_render(path, scene=sc)
    bpy.data.images.remove(tmp)
    img = bpy.data.images.load(path)
    img.name = name
    img.colorspace_settings.name = "sRGB" if srgb_colour else "Non-Color"
    img.pack()
    return img, os.path.getsize(path)


def _glb_occlusion_group():
    g = bpy.data.node_groups.get("glTF Material Output")
    if g is None:
        g = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        g.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return g


def final_material(name, base_img, orm_img, nrm_img, emit_img=None):
    m = bpy.data.materials.new(name)
    m.use_backface_culling = True
    nb = NB(m)
    out = nb.node("ShaderNodeOutputMaterial")
    bsdf = nb.node("ShaderNodeBsdfPrincipled")
    nb.link(bsdf.outputs[0], out.inputs["Surface"])
    uv = nb.node("ShaderNodeUVMap")
    uv.uv_map = "UVMap"

    def tex(img, label):
        t = nb.node("ShaderNodeTexImage", image=img, label=label)
        t.interpolation = "Linear"
        nb.link(uv.outputs["UV"], t.inputs["Vector"])
        return t

    tb = tex(base_img, "BaseColor")
    nb.link(tb.outputs["Color"], bsdf.inputs["Base Color"])
    to = tex(orm_img, "ORM")
    sep = nb.node("ShaderNodeSeparateColor")
    nb.link(to.outputs["Color"], sep.inputs["Color"])
    nb.link(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nb.link(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    grp = nb.node("ShaderNodeGroup")
    grp.node_tree = _glb_occlusion_group()
    nb.link(sep.outputs["Red"], grp.inputs["Occlusion"])
    tn = tex(nrm_img, "Normal")
    nmap = nb.node("ShaderNodeNormalMap")
    nmap.uv_map = "UVMap"
    nb.link(tn.outputs["Color"], nmap.inputs["Color"])
    nb.link(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    if emit_img is not None:
        te = tex(emit_img, "Emissive")
        nb.link(te.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0
    else:
        bsdf.inputs["Emission Color"].default_value = (0, 0, 0, 1)
        bsdf.inputs["Emission Strength"].default_value = 0.0
    return m


def _udn_blend(geo, proc):
    """Whiteout/UDN blend of two tangent-space normal maps (0..1 encoded)."""
    g = geo * 2.0 - 1.0
    p = proc * 2.0 - 1.0
    n = np.stack([g[..., 0] + p[..., 0], g[..., 1] + p[..., 1], g[..., 2] * np.maximum(p[..., 2], 0.2)], axis=-1)
    n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
    return n * 0.5 + 0.5


def bake_matte_suit(mesh_obj, arm_obj, prefix, hi_data=None, n_body_faces=0):
    """Unwrap, bake all maps, swap in final 3-slot glTF materials. Returns dict of stats."""
    mesh = mesh_obj.data
    sc = bpy.context.scene
    zones = np.array([d.value for d in mesh.attributes["zone"].data], dtype=np.int32)
    for p, z in zip(mesh.polygons, zones):
        p.material_index = int(z)
    unwrap(mesh_obj, n_body_faces, globals().get("N_BODY", 0))

    old_engine = sc.render.engine
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.use_denoising = False
    try:
        sc.world.light_settings.distance = 0.3
    except Exception as e:  # noqa: BLE001
        print("ao distance:", e)
    arm_obj.data.pose_position = "REST"
    bpy.context.view_layer.update()

    bake_mats = [make_zone_bake_mat(prefix, z) for z in range(NZ)]
    mats_state = bake_mats
    base, _ = bake(mesh_obj, mesh, mats_state, "DIFFUSE", "bk_base", ATLAS, 1, pass_filter={"COLOR"})
    rough, _ = bake(mesh_obj, mesh, mats_state, "ROUGHNESS", "bk_rough", ATLAS, 1)
    nrm, _ = bake(mesh_obj, mesh, mats_state, "NORMAL", "bk_nrm", ATLAS, 1, normal_space="TANGENT")
    ao_mats = [make_flat_emit_mat("ao_dummy%d" % i, (1, 1, 1)) for i in range(NZ)]
    ao, _ = bake(mesh_obj, mesh, ao_mats, "AO", "bk_ao", ATLAS, 128)
    metal_vals = {Z_RUBBER: 0.0, Z_PLATE: 0.04, Z_SEAM: 0.0, Z_METAL: 0.78, Z_SCREEN: 0.0, Z_SKIN: 0.0, Z_HAIR: 0.0, Z_EYE: 0.0}
    metal_mats = [make_flat_emit_mat("metal%d" % z, (metal_vals[z],) * 3) for z in range(NZ)]
    metal, _ = bake(mesh_obj, mesh, metal_mats, "EMIT", "bk_metal", ATLAS, 1)
    emit_mats = [make_flat_emit_mat("em%d" % z, (0, 0, 0), _screen_emit if z == Z_SCREEN else None) for z in range(NZ)]
    emit, _ = bake(mesh_obj, mesh, emit_mats, "EMIT", "bk_emit", ATLAS, 1)
    zmap_mats = [make_flat_emit_mat("zm%d" % z, (z / 10.0,) * 3) for z in range(NZ)]
    zmap, _ = bake(mesh_obj, mesh, zmap_mats, "EMIT", "bk_zone", ATLAS, 1)
    zid = np.rint(zmap[..., 0] * 10.0).astype(np.int32)
    organic = (zid >= Z_SKIN)
    ao_hi_stat = None
    if hi_data is not None:
        mask_mats = [make_flat_emit_mat("bm0", (0, 0, 0)), make_flat_emit_mat("bm1", (1, 1, 1))]
        body_idx = np.zeros(len(mesh.polygons), dtype=np.int32)
        body_idx[:n_body_faces] = 1
        for p, bi in zip(mesh.polygons, body_idx):
            p.material_index = int(bi)
        bmask, _ = bake(mesh_obj, mesh, mask_mats, "EMIT", "bk_bmask", ATLAS, 1)
        for p, z in zip(mesh.polygons, zones):
            p.material_index = int(z)
        bmask = bmask[..., 0] > 0.5
        hi_obj = make_mesh_obj("HI_body", hi_data[0], hi_data[1])
        for p in hi_obj.data.polygons:
            p.use_smooth = True
        geo, _ = bake(mesh_obj, mesh, mats_state, "NORMAL", "bk_gnrm", ATLAS, 1, extra_select=hi_obj, normal_space="TANGENT",
                      use_selected_to_active=True, cage_extrusion=0.016, max_ray_distance=0.045)
        ao_hi, _ = bake(mesh_obj, mesh, ao_mats, "AO", "bk_aohi", ATLAS, 96, extra_select=hi_obj,
                        use_selected_to_active=True, cage_extrusion=0.016, max_ray_distance=0.045)
        bpy.data.objects.remove(hi_obj, do_unlink=True)
        flat = np.zeros_like(geo)
        flat[..., 0] = flat[..., 1] = 0.5
        flat[..., 2] = 1.0
        geo = np.where(bmask[..., None], geo, flat)
        nrm = np.where(bmask[..., None], _udn_blend(geo, nrm), nrm)
        ao_hi_arr = np.clip(ao_hi[..., 0], 0.0, 1.0)
        ao = np.where(bmask[..., None], np.minimum(ao, 0.5 + 0.5 * ao_hi_arr[..., None]), ao)
        ao_hi_stat = float(ao_hi_arr[bmask].mean())
        for m in mask_mats:
            bpy.data.materials.remove(m)
    sc.render.engine = old_engine
    arm_obj.data.pose_position = "POSE"
    ao_raw = np.clip(ao[..., 0], 0.0, 1.0)
    # Lift organic AO — less tired eye-socket / cheek hollow while keeping lip cavities
    ao_c = np.where(organic, 0.62 + 0.38 * ao_raw, ao_raw)
    shade = np.where(organic, 0.64 + 0.36 * ao_raw, 0.28 + 0.72 * ao_raw)
    base_lin = base * shade[..., None]
    base_srgb = _lin_to_srgb(base_lin)
    orm = np.stack([ao_c, np.clip(rough[..., 0], 0.04, 1.0), np.clip(metal[..., 0], 0.0, 1.0)], axis=-1)
    # Slightly boost rubber/plate normal contrast (non-organic) for matte layering under ACES.
    nrm_c = nrm.copy()
    rubberish = ~organic
    mid = 0.5
    nrm_c[..., 0] = np.where(rubberish, mid + (nrm[..., 0] - mid) * 1.18, nrm[..., 0])
    nrm_c[..., 1] = np.where(rubberish, mid + (nrm[..., 1] - mid) * 1.18, nrm[..., 1])
    nrm_img_arr = np.clip(nrm_c, 0.0, 1.0)
    emit_srgb = np.minimum(_lin_to_srgb(emit), 0.42)
    half = ATLAS // 2
    emit_small = emit_srgb.reshape(half, 2, half, 2, 3).mean(axis=(1, 3))

    sizes = {}
    base_img, sizes["base"] = _write_tex("T_gantz_player_BaseColor", base_srgb, "JPEG", True, 80)
    orm_img, sizes["orm"] = _write_tex("T_gantz_player_ORM", orm, "JPEG", False, 78)
    nrm_img, sizes["normal"] = _write_tex("T_gantz_player_Normal", nrm_img_arr, "JPEG", False, 82)
    emit_img, sizes["emissive"] = _write_tex("T_gantz_player_Emissive", emit_small, "PNG", True)

    finals = [
        final_material(prefix + "_suit", base_img, orm_img, nrm_img),
        final_material(prefix + "_metal", base_img, orm_img, nrm_img),
        final_material(prefix + "_skin", base_img, orm_img, nrm_img, emit_img),
    ]
    while len(mesh.materials) > 0:
        mesh.materials.pop(index=len(mesh.materials) - 1)
    for m in finals:
        mesh.materials.append(m)
    for p, z in zip(mesh.polygons, zones):
        p.material_index = ZONE_TO_SLOT[int(z)]
    for m in bake_mats + ao_mats + metal_mats + emit_mats + zmap_mats:
        bpy.data.materials.remove(m)
    for im in [i for i in bpy.data.images if i.name.startswith("bk_")]:
        bpy.data.images.remove(im)
    return {"sizes": sizes, "base_mean": float(base_srgb.mean()), "ao_mean": float(ao_c.mean()), "ao_hi_mean": ao_hi_stat}


def preview_matte(path, target=(0, 0, 1.0), cam=(2.4, -3.0, 1.4), lens=45, res=(900, 1100), key=3.2, world=0.04):
    """Moody side-lit preview: warm-white side key, cool back rim, dark world (shows black layering).

    Face shots use stronger front fill / softer top so sockets don't go raccoon.
    """
    sc = bpy.context.scene
    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(o, do_unlink=True)
    cd = bpy.data.cameras.new("pv_cam")
    cd.lens = lens
    co = bpy.data.objects.new("pv_cam", cd)
    sc.collection.objects.link(co)
    co.location = cam
    co.rotation_euler = (Vector(target) - Vector(cam)).to_track_quat("-Z", "Y").to_euler()
    sc.camera = co
    face_ish = float(target[2]) > 1.55 and float(lens) >= 70
    aim_z = 1.62 if face_ish else 0.9
    lights = (
        ("key", (3.2, -2.0, 1.85 if face_ish else 2.2), key * (0.85 if face_ish else 1.0), (1.0, 0.97, 0.92)),
        ("fill", (-2.4, -2.8, 1.55), key * (0.42 if face_ish else 0.25), (0.78, 0.85, 1.0)),
        ("rim", (-2.0, 3.0, 2.4), key * (0.70 if face_ish else 0.9), (0.55, 0.75, 1.0)),
        ("front", (0.35, -3.6, 1.70 if face_ish else 2.2), key * (0.95 if face_ish else 0.55), (1.0, 0.96, 0.92)),
    )
    for nm, loc, energy, col in lights:
        ld = bpy.data.lights.new("pv_" + nm, "SUN")
        ld.energy = energy
        ld.color = col
        lo = bpy.data.objects.new("pv_" + nm, ld)
        lo.rotation_euler = (Vector((0, 0, aim_z)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(lo)
    w = sc.world or bpy.data.worlds.new("W")
    sc.world = w
    w.use_nodes = True
    bgn = w.node_tree.nodes.get("Background")
    if bgn:
        bgn.inputs[0].default_value = (0.02, 0.025, 0.04, 1)
        bgn.inputs[1].default_value = world * 8.0
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            continue
    try:
        sc.view_settings.view_transform = "Standard"
        sc.view_settings.exposure = -0.2
    except TypeError:
        pass
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    for o in list(bpy.data.objects):
        if o.name.startswith("pv_"):
            bpy.data.objects.remove(o, do_unlink=True)
    return path
