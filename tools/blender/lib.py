"""Shared Blender helpers for GANTZ asset scripts (concatenated in front of gen_*.py by mcp_run.py)."""
import math
import os

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

MODELS_DIR = r"C:\Users\Andy\Downloads\GANTZ\client\assets\models"
PREVIEW_DIR = r"C:\Users\Andy\Downloads\GANTZ\tools\blender\preview"


def clean_scene():
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.actions, bpy.data.images, bpy.data.cameras, bpy.data.lights):
        for d in list(coll):
            coll.remove(d)
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0
    sc.unit_settings.length_unit = "METERS"
    sc.render.fps = 30


def mat(name, color, metallic=0.0, rough=0.5, emit=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1.0)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = (emit[0], emit[1], emit[2], 1.0)
        b.inputs["Emission Strength"].default_value = strength
    return m


def hexc(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    lin = [(x / 12.92) if x <= 0.04045 else (((x + 0.055) / 1.055) ** 2.4) for x in c]
    return tuple(lin)


# ---------------------------------------------------------------- primitives (each returns a standalone bmesh)

def ring_pts(c, u, v, ru, rv, n, power=2.0, off=0.5):
    pts = []
    for i in range(n):
        a = 2 * math.pi * (i + off) / n
        ca, sa = math.cos(a), math.sin(a)
        if power != 2.0:
            ca = math.copysign(abs(ca) ** (2.0 / power), ca)
            sa = math.copysign(abs(sa) ** (2.0 / power), sa)
        pts.append(c + u * (ru * ca) + v * (rv * sa))
    return pts


def seg_for_angle(deg, n):
    """Face index (between verts s and s+1) whose centre sits at angle `deg` (verts are offset half a step)."""
    step = 360.0 / n
    return int(round(deg / step) - 1) % n


def loft(rings, u, v, n=16, power=2.0, mat_fn=None, cap_mat=0, caps=(True, True)):
    """rings: [(centre Vector, ru, rv)]. u/v: ring plane axes. mat_fn(ring_i, seg_i) -> material index."""
    bm = bmesh.new()
    rows = []
    for (c, ru, rv) in rings:
        rows.append([bm.verts.new(p) for p in ring_pts(Vector(c), u, v, ru, rv, n, power)])
    for r in range(len(rows) - 1):
        for s in range(n):
            f = bm.faces.new([rows[r][s], rows[r][(s + 1) % n], rows[r + 1][(s + 1) % n], rows[r + 1][s]])
            f.material_index = mat_fn(r, s) if mat_fn else 0
    if caps[0]:
        f = bm.faces.new(rows[0][::-1])
        f.material_index = cap_mat
    if caps[1]:
        f = bm.faces.new(rows[-1])
        f.material_index = cap_mat
    return bm


def rbox(center, size, bevel=0.006, rot=(0, 0, 0), taper=(1.0, 1.0), mat=0, segs=1):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for vt in bm.verts:
        s = taper[0] if vt.co.z > 0 else taper[1]
        vt.co.x *= size[0] * s
        vt.co.y *= size[1] * s
        vt.co.z *= size[2]
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, offset_type="OFFSET", segments=segs, profile=0.5, affect="EDGES")
    rm = Euler(rot).to_matrix()
    for vt in bm.verts:
        vt.co = rm @ vt.co + Vector(center)
    for f in bm.faces:
        f.material_index = mat
    return bm


def cyl(center, axis, radius, length, segs=12, mat=0, radius2=None, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=radius, radius2=radius if radius2 is None else radius2, depth=length)
    q = Vector((0, 0, 1)).rotation_difference(Vector(axis).normalized())
    rm = q.to_matrix()
    for vt in bm.verts:
        vt.co = rm @ vt.co + Vector(center)
    for f in bm.faces:
        f.material_index = mat
    return bm


def sphere(center, radius, segs=10, rings=7, scale=(1, 1, 1), mat=0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    for vt in bm.verts:
        vt.co = Vector((vt.co.x * scale[0], vt.co.y * scale[1], vt.co.z * scale[2])) + Vector(center)
    for f in bm.faces:
        f.material_index = mat
    return bm


def prism(pts, x0, x1, bevel=0.003, mat=0, axis="X"):
    """Extrude a 2D profile. axis X: profile in (y, z), extruded between x0..x1. axis Z: profile in (x, y), extruded z0..z1."""
    bm = bmesh.new()
    a, b = [], []
    for (p, q) in pts:
        if axis == "X":
            a.append(bm.verts.new((x0, p, q)))
            b.append(bm.verts.new((x1, p, q)))
        else:
            a.append(bm.verts.new((p, q, x0)))
            b.append(bm.verts.new((p, q, x1)))
    n = len(pts)
    bm.faces.new(a[::-1])
    bm.faces.new(b)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([a[i], a[j], b[j], b[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, offset_type="OFFSET", segments=1, profile=0.5, affect="EDGES")
    for f in bm.faces:
        f.material_index = mat
    return bm


def transform(bm, rot=(0, 0, 0), loc=(0, 0, 0), scale=(1, 1, 1)):
    rm = Euler(rot).to_matrix()
    for vt in bm.verts:
        vt.co = rm @ Vector((vt.co.x * scale[0], vt.co.y * scale[1], vt.co.z * scale[2])) + Vector(loc)
    return bm


def mirror_x(bm):
    out = bmesh.new()
    vm = {}
    for vt in bm.verts:
        vm[vt] = out.verts.new((-vt.co.x, vt.co.y, vt.co.z))
    for f in bm.faces:
        nf = out.faces.new([vm[vt] for vt in f.verts])
        nf.material_index = f.material_index
    return out


# ---------------------------------------------------------------- accumulation

class Builder:
    def __init__(self):
        self.bm = bmesh.new()
        self.grp = self.bm.verts.layers.int.new("grp")
        self.zone = self.bm.faces.layers.int.new("zone")
        self.keepuv = self.bm.faces.layers.int.new("keepuv")
        self.fixn = self.bm.faces.layers.int.new("fixn")
        self.uvl = self.bm.loops.layers.uv.new("UVMap")
        self.groups = {}

    def add(self, src, bones=None, zm=None, fixed=False):
        """zm: {material_index: zone id} remap stored in the per-face "zone" attribute (matte pipeline)."""
        gid = 0
        if bones:
            key = tuple(bones)
            gid = self.groups.setdefault(key, len(self.groups) + 1)
        vm = {}
        for vt in src.verts:
            nv = self.bm.verts.new(vt.co)
            nv[self.grp] = gid
            vm[vt] = nv
        suv = src.loops.layers.uv.get("UVMap")
        for f in src.faces:
            nf = self.bm.faces.new([vm[vt] for vt in f.verts])
            nf.material_index = f.material_index
            nf[self.fixn] = 1 if fixed else 0
            nf[self.zone] = (zm or {}).get(f.material_index, f.material_index)
            if suv is not None:
                nf[self.keepuv] = 1
                for lo, ln in zip(f.loops, nf.loops):
                    ln[self.uvl].uv = lo[suv].uv
        src.free()

    def finalize(self, name, mats, smooth_angle=50.0):
        bm = self.bm
        bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if not f[self.fixn]])
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bm.verts.ensure_lookup_table()
        self.vert_info = [(vt.co.copy(), vt[self.grp]) for vt in bm.verts]
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        for m in mats:
            mesh.materials.append(m)
        for p in mesh.polygons:
            p.use_smooth = True
        try:
            mesh.set_sharp_from_angle(angle=math.radians(smooth_angle))
        except Exception as e:  # noqa: BLE001
            print("set_sharp_from_angle unavailable:", e)
        zattr = mesh.attributes.get("zone")
        if zattr is not None:
            zv = [d.value for d in zattr.data]
            efaces = {}
            for p in mesh.polygons:
                for ei in p.edge_keys:
                    efaces.setdefault(ei, []).append(p.index)
            for e in mesh.edges:
                fs = efaces.get(tuple(sorted(e.vertices)), [])
                if fs and all(zv[f] >= 5 for f in fs):
                    e.use_edge_sharp = False
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj

    def groups_inverse(self):
        return {gid: list(key) for key, gid in self.groups.items()}


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return (p - (a + ab * t)).length


def apply_weights(obj, arm_obj, vert_info, groups, power=2.6, bias=0.018):
    bones = {b.name: (b.head_local.copy(), b.tail_local.copy()) for b in arm_obj.data.bones}
    for name in bones:
        obj.vertex_groups.new(name=name)
    inv = groups
    for i, (co, gid) in enumerate(vert_info):
        cands = inv.get(gid) or ["Hips"]
        ws = []
        for bn in cands:
            h, t = bones[bn]
            d = seg_dist(co, h, t)
            ws.append((bn, 1.0 / ((d + bias) ** power)))
        ws.sort(key=lambda x: -x[1])
        ws = ws[:4]
        tot = sum(w for _, w in ws)
        for bn, w in ws:
            wn = w / tot
            if wn > 0.01:
                obj.vertex_groups[bn].add([i], wn, "REPLACE")


# ---------------------------------------------------------------- export / preview

def export_glb(path, objs, skins=False, anims=False, lean_anim=False):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_draco_mesh_compression_enable=False,
        export_skins=skins,
        export_all_influences=False,
        export_animations=anims,
        export_animation_mode="ACTIONS",
        export_force_sampling=not lean_anim,
        export_optimize_animation_size=lean_anim,
        export_image_format="AUTO",
    )
    _patch_glb_masks(path)
    return os.path.getsize(path)


def _patch_glb_masks(path):
    """The exporter writes BLEND for any material with an alpha link; strand-card materials need MASK (no sorting artifacts)."""
    import json
    import struct
    with open(path, "rb") as fh:
        b = fh.read()
    jl = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20:20 + jl].decode("utf-8"))
    hit = False
    for m in j.get("materials", []):
        if m.get("name", "").endswith("_hair"):
            m["alphaMode"] = "MASK"
            m["alphaCutoff"] = 0.45
            m["doubleSided"] = True
            hit = True
    if not hit:
        return
    js = json.dumps(j, separators=(",", ":")).encode("utf-8")
    js += b" " * ((4 - len(js) % 4) % 4)
    rest = b[20 + jl:]
    total = 12 + 8 + len(js) + len(rest)
    with open(path, "wb") as fh:
        fh.write(b[:8] + struct.pack("<I", total) + struct.pack("<I", len(js)) + b[16:20] + js + rest)


def preview(path, target=(0, 0, 1.0), cam=(2.8, -3.2, 1.5), lens=50, res=(900, 900), sun=3.0):
    sc = bpy.context.scene
    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(o, do_unlink=True)
    cd = bpy.data.cameras.new("pv_cam")
    cd.lens = lens
    co = bpy.data.objects.new("pv_cam", cd)
    sc.collection.objects.link(co)
    co.location = cam
    d = Vector(target) - Vector(cam)
    co.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    sc.camera = co
    for nm, loc, energy, col in (("key", (3, -3, 4), sun, (1, 1, 1)), ("rim", (-3, 3, 3), sun * 0.8, (0.5, 0.8, 1.0))):
        ld = bpy.data.lights.new("pv_" + nm, "SUN")
        ld.energy = energy
        ld.color = col
        lo = bpy.data.objects.new("pv_" + nm, ld)
        lo.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(lo)
    w = sc.world or bpy.data.worlds.new("W")
    sc.world = w
    w.use_nodes = True
    bgn = w.node_tree.nodes.get("Background")
    if bgn:
        bgn.inputs[0].default_value = (0.05, 0.06, 0.09, 1)
        bgn.inputs[1].default_value = 0.8
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH"):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            continue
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
