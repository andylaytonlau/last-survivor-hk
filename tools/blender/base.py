"""CC0 'Human Base Meshes' (Blender Studio, v1.4.1) fit helpers for the v06 hunter.

Fetch: https://download.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.4.1.zip
       -> tools/blender/cache/human_base_meshes_bundle.blend (git-ignored; see docs/asset-spec.md)
The realistic male body is decimated with a per-region density budget, a multires level-2 copy is kept as the normal-bake source.
All results are plain numpy arrays so they can be cached (cache/base_fit.npz).
"""
import numpy as np

CACHE_DIR = r"C:\Users\Andy\Downloads\GANTZ\tools\blender\cache"
BUNDLE = os.path.join(CACHE_DIR, "human_base_meshes_bundle.blend")
BUNDLE_URL = "https://download.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.4.1.zip"
BODY_NAME = "GEO-body_male_realistic"
BASE_SCALE = 1.04
BASE_SHIFT_Z = 0.0055
FOOT_CUT_Z = 0.092   # unscaled mesh units: everything below is replaced by the procedural boot
HEAD_Z = 1.43


def fetch_bundle():
    if os.path.exists(BUNDLE):
        return BUNDLE
    import subprocess
    import zipfile
    os.makedirs(CACHE_DIR, exist_ok=True)
    zp = os.path.join(CACHE_DIR, "bundle.zip")
    subprocess.check_call(["curl.exe", "-L", "-o", zp, BUNDLE_URL])
    with zipfile.ZipFile(zp) as z:
        for n in z.namelist():
            if n.lower().endswith(".blend"):
                with z.open(n) as src, open(BUNDLE, "wb") as dst:
                    dst.write(src.read())
                break
    os.remove(zp)
    return BUNDLE


def append_body():
    fetch_bundle()
    with bpy.data.libraries.load(BUNDLE, link=False) as (src, dst):
        want = [n for n in src.objects if n == BODY_NAME or n.startswith(BODY_NAME + ".eye")]
        dst.objects = want
    objs = {}
    for o in dst.objects:
        if o is not None:
            bpy.context.scene.collection.objects.link(o)
            objs[o.name] = o
    return objs


def mesh_arrays(me):
    me.calc_loop_triangles()
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    tr = np.empty(len(me.loop_triangles) * 3, dtype=np.int64)
    me.loop_triangles.foreach_get("vertices", tr)
    return co.reshape(-1, 3), tr.reshape(-1, 3)


def make_mesh_obj(name, co, tris, link=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(c) for c in co], [], [tuple(int(i) for i in t) for t in tris])
    me.update()
    ob = bpy.data.objects.new(name, me)
    if link:
        bpy.context.scene.collection.objects.link(ob)
    return ob


def _decimate(ob, protect, ratio):
    """protect: bool mask per vertex; protected vertices get a near-zero collapse weight (cost / w)."""
    co, _ = mesh_arrays(ob.data)
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)
    vg = ob.vertex_groups.new(name="dens")
    for i in range(len(co)):
        vg.add([i], 0.001 if protect[i] else 1.0, "REPLACE")
    md = ob.modifiers.new("dec", "DECIMATE")
    md.decimate_type = "COLLAPSE"
    md.ratio = ratio
    md.vertex_group = "dens"
    md.use_collapse_triangulate = True
    md.use_symmetry = True
    md.symmetry_axis = "X"
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier="dec")
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)


def _region_masks(co):
    z, x = co[:, 2], np.abs(co[:, 0])
    head = z > HEAD_Z
    hand = (x > 0.33) & (z < 0.97) & ~head
    return head, hand, ~(head | hand)


def build_base(budget=None, hi_level=2):
    """Returns dict(lo_co, lo_tris, hi_co, hi_tris, eyes=[(centre, radius)]) in rig metres (A-pose, front -Y)."""
    budget = budget or dict(body=3000, head=2900, hands=1300)
    objs = append_body()
    body = objs[BODY_NAME]
    eyes = []
    for n, o in objs.items():
        if n != BODY_NAME:
            eyes.append((n, np.array(o.location) - np.array(body.location)))
    # high poly (multires evaluated) before any edit
    for m in body.modifiers:
        if m.type == "MULTIRES":
            m.levels = hi_level
    ev = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    hme = ev.to_mesh()
    hi_co, hi_tris = mesh_arrays(hme)
    hi_co = hi_co.copy()
    hi_tris = hi_tris.copy()
    ev.to_mesh_clear()
    lo_co, lo_tris = mesh_arrays(body.data)
    lo_co, lo_tris = lo_co.copy(), lo_tris.copy()
    # drop the feet from the low poly
    cen = lo_co[lo_tris].mean(1)
    keep = cen[:, 2] > FOOT_CUT_Z
    lo_tris = lo_tris[keep]
    used = np.unique(lo_tris)
    remap = -np.ones(len(lo_co), dtype=np.int64)
    remap[used] = np.arange(len(used))
    lo_co, lo_tris = lo_co[used], remap[lo_tris]
    ob = make_mesh_obj("BASE_lo", lo_co, lo_tris)
    cur = lambda: len(ob.data.polygons)  # noqa: E731
    hm, dm, rm = _region_masks(lo_co)
    # pass 1: shrink the body, head and hands protected
    n0 = cur()
    h_n = int((_region_masks(lo_co[lo_tris].mean(1))[0]).sum())
    d_n = int((_region_masks(lo_co[lo_tris].mean(1))[1]).sum())
    body_n = n0 - h_n - d_n
    _decimate(ob, hm | dm, max(0.02, (n0 - (body_n - budget["body"])) / n0))
    # pass 2: head, body and hands protected -> hands
    for tag, idx, tgt in (("head", 0, budget["head"]), ("hands", 1, budget["hands"])):
        c2, t2 = mesh_arrays(ob.data)
        masks = _region_masks(c2)
        sel = masks[idx]
        trc = _region_masks(c2[t2].mean(1))[idx]
        have = int(trc.sum())
        if have > tgt:
            _decimate(ob, ~sel, (len(t2) - (have - tgt)) / len(t2))
    lo_co, lo_tris = mesh_arrays(ob.data)
    out = dict(lo_co=lo_co.copy() * BASE_SCALE, lo_tris=lo_tris.copy(), hi_co=hi_co * BASE_SCALE, hi_tris=hi_tris,
               eyes=[(n, c * BASE_SCALE) for n, c in eyes])
    for a in (out["lo_co"], out["hi_co"]):
        a[:, 2] += BASE_SHIFT_Z
    out["eyes"] = [(n, c + np.array([0, 0, BASE_SHIFT_Z])) for n, c in out["eyes"]]
    bpy.data.objects.remove(ob, do_unlink=True)
    return out


def save_base(d, path=None):
    path = path or os.path.join(CACHE_DIR, "base_fit.npz")
    np.savez_compressed(path, lo_co=d["lo_co"], lo_tris=d["lo_tris"], hi_co=d["hi_co"], hi_tris=d["hi_tris"],
                        eye_names=np.array([n for n, _ in d["eyes"]]), eye_pos=np.array([c for _, c in d["eyes"]]))
    return path


def load_base(path=None):
    path = path or os.path.join(CACHE_DIR, "base_fit.npz")
    z = np.load(path)
    return dict(lo_co=z["lo_co"], lo_tris=z["lo_tris"], hi_co=z["hi_co"], hi_tris=z["hi_tris"],
                eyes=list(zip([str(n) for n in z["eye_names"]], z["eye_pos"])))


def _smooth(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


HAND_CURL = ((0.0, 0.016, 1.15), (0.034, 0.018, 1.50), (0.058, 0.016, 0.85))   # (t_joint, ramp, radians) MCP / PIP / DIP
THUMB_CURL = 0.75


def hand_frame(lo_co):
    """Left-hand (+x) frame from the relaxed A-pose hand: origin, ax (wrist->fingertips), lat (pinky->thumb), nrm (palm normal)."""
    m = (lo_co[:, 0] > 0.36) & (lo_co[:, 2] < 0.95)
    H = lo_co[m]
    c = H.mean(0)
    _, _, vt = np.linalg.svd(H - c, full_matrices=False)
    ax = vt[0] if vt[0][2] < 0 else -vt[0]
    lat = vt[1] if vt[1][1] < 0 else -vt[1]
    lat = lat - ax * lat.dot(ax)
    lat /= np.linalg.norm(lat)
    nrm = np.cross(ax, lat)
    return dict(c=c, ax=ax, lat=lat, nrm=nrm)


def curl_hand(co, fr, curl=1.0):
    """Bend every finger (t>0 beyond the knuckle plane) toward the palm as one bundle -> relaxed fist (applied to +x hand, caller mirrors)."""
    co = co.copy()
    c, ax, lat, nrm = fr["c"], fr["ax"], fr["lat"], fr["nrm"]
    rel = co - c
    t = rel @ ax
    inhand = (co[:, 0] > 0.34) & (co[:, 2] < 0.95) & (t > 0.0)
    ts = np.linspace(0, 0.12, 241)
    th = np.zeros_like(ts)
    for (tj, w, a) in HAND_CURL:
        th += a * curl * _smooth((ts - tj) / w + 0.5)
    th *= _smooth(ts / 0.004)
    dth = ts[1] - ts[0]
    Cax = np.concatenate([[0], np.cumsum(np.cos(th[:-1]) * dth)])
    Cp = np.concatenate([[0], np.cumsum(np.sin(th[:-1]) * dth)])
    idx = np.where(inhand)[0]
    tv = np.clip(t[idx], 0, ts[-1])
    T = np.interp(tv, ts, th)
    Ca = np.interp(tv, ts, Cax)
    Cp_ = np.interp(tv, ts, Cp)
    off = rel[idx] - np.outer(t[idx], ax)
    b = off @ nrm
    l = off @ lat
    # components of the old axis-aligned frame beyond ts[-1] are carried straight
    extra = np.maximum(t[idx] - ts[-1], 0.0)
    da = np.cos(T)[:, None] * ax[None] + np.sin(T)[:, None] * nrm[None]
    dp = -np.sin(T)[:, None] * ax[None] + np.cos(T)[:, None] * nrm[None]
    new = c + Ca[:, None] * ax[None] + Cp_[:, None] * nrm[None] + extra[:, None] * da + l[:, None] * lat[None] + b[:, None] * dp
    co[idx] = new
    # thumb: capsule CMC->tip rotated toward the palm about a point 40% along it
    P0 = np.array([0.392, -0.138, 0.885])
    P1 = np.array([0.382, -0.186, 0.842])
    seg = P1 - P0
    L2 = seg.dot(seg)
    u = ((co - P0) @ seg) / L2
    dist = np.linalg.norm(co - (P0 + np.outer(np.clip(u, 0, 1.2), seg)), axis=1)
    sel = (u > 0.25) & (dist < 0.03) & (co[:, 0] > 0.34) & (co[:, 2] < 0.93) & (t >= -0.02) & (t < 0.02)
    k = np.cross(seg / np.sqrt(L2), nrm)
    k /= np.linalg.norm(k)
    piv = P0 + 0.4 * seg
    ang = THUMB_CURL * curl * _smooth((u[sel] - 0.25) / 0.45)
    v = co[sel] - piv
    ca, sa = np.cos(ang)[:, None], np.sin(ang)[:, None]
    co[sel] = piv + v * ca + np.cross(k, v) * sa + np.outer(v @ k, k) * (1 - ca)
    return co
