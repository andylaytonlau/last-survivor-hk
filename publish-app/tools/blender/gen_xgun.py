"""Generate WPN_xgun_v01.glb (docs/asset-spec.md). Run inside Blender 5.x (MCP execute_code).

Metric, ~0.7 m long, origin at grip centre, muzzle toward Blender -Y (glTF +Z), top = +Z, muzzle empty.
"""
import math
import os

import bmesh
import bpy
from mathutils import Euler, Vector

OUT = r"C:\Users\Andy\Downloads\GANTZ\client\assets\models\WPN_xgun_v01.glb"

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
for coll in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.actions):
    for d in list(coll):
        if d.users == 0:
            coll.remove(d)

sc = bpy.context.scene
sc.unit_settings.system = "METRIC"
sc.unit_settings.scale_length = 1.0
sc.unit_settings.length_unit = "METERS"


def mat(name, color, metallic, rough, emit=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = color
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = emit
        b.inputs["Emission Strength"].default_value = strength
    return m


M_BODY = mat("M_xgun_body", (0.03, 0.035, 0.045, 1), 0.85, 0.35)
M_GLOW = mat("M_xgun_glow", (0.0, 0.5, 0.55, 1), 0.2, 0.4, (0.0, 0.94, 1.0, 1), 4.0)

parts = []


def box(center, size, mat_idx=0, taper=(1.0, 1.0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        s = taper[0] if v.co.z > 0 else taper[1]
        v.co.x = v.co.x * size[0] * s
        v.co.y = v.co.y * size[1] * s
        v.co.z = v.co.z * size[2]
        v.co += Vector(center)
    parts.append((mat_idx, bm))


def cyl_y(center, radius, length, mat_idx=0, segs=12):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=radius, radius2=radius, depth=length)
    rot = Euler((math.pi / 2, 0, 0))
    for v in bm.verts:
        v.co.rotate(rot)
        v.co += Vector(center)
    parts.append((mat_idx, bm))


# grip (origin = grip centre), slightly flared at the bottom
box((0, 0.015, -0.055), (0.034, 0.05, 0.13), 0, (0.9, 1.1))
# receiver / frame
box((0, -0.14, 0.035), (0.052, 0.42, 0.075), 0)
# rear block
box((0, 0.10, 0.04), (0.056, 0.10, 0.09), 0)
# top rail
box((0, -0.12, 0.085), (0.02, 0.36, 0.014), 0)
# trigger guard (three bars) and trigger
box((0, -0.045, -0.015), (0.012, 0.075, 0.008), 0)
box((0, -0.085, 0.0), (0.012, 0.008, 0.035), 0)
box((0, -0.03, -0.004), (0.008, 0.010, 0.030), 1)
# barrel shroud and barrel
box((0, -0.38, 0.045), (0.040, 0.18, 0.050), 0)
cyl_y((0, -0.46, 0.045), 0.018, 0.22, 0)
# muzzle ring (cyan glow)
cyl_y((0, -0.545, 0.045), 0.024, 0.025, 1)
cyl_y((0, -0.495, 0.045), 0.022, 0.012, 1)
# side energy strips
for sx in (-1, 1):
    box((sx * 0.027, -0.14, 0.035), (0.004, 0.30, 0.012), 1)
    box((sx * 0.029, 0.10, 0.04), (0.004, 0.06, 0.03), 1)
# front sight / rear sight
box((0, -0.52, 0.077), (0.008, 0.012, 0.016), 0)
box((0, 0.13, 0.095), (0.014, 0.012, 0.014), 0)
# magazine / energy cell below receiver
box((0, -0.10, -0.015), (0.034, 0.09, 0.05), 0)

mesh = bpy.data.meshes.new("SM_xgun")
big = bmesh.new()
for mat_idx, bm in parts:
    for f in bm.faces:
        f.material_index = mat_idx
    tmp = bpy.data.meshes.new("tmp")
    bm.to_mesh(tmp)
    bm.free()
    big.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)
bmesh.ops.triangulate(big, faces=big.faces[:])
bmesh.ops.recalc_face_normals(big, faces=big.faces[:])
big.to_mesh(mesh)
big.free()
mesh.materials.append(M_BODY)
mesh.materials.append(M_GLOW)
for p in mesh.polygons:
    p.use_smooth = False

obj = bpy.data.objects.new("SM_xgun", mesh)
sc.collection.objects.link(obj)

bpy.context.view_layer.objects.active = obj
bpy.ops.object.select_all(action="DESELECT")
obj.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.cube_project(cube_size=1.0)
bpy.ops.object.mode_set(mode="OBJECT")

muzzle = bpy.data.objects.new("muzzle", None)
muzzle.empty_display_type = "PLAIN_AXES"
muzzle.empty_display_size = 0.02
muzzle.location = (0, -0.56, 0.045)
sc.collection.objects.link(muzzle)

dims = obj.dimensions
print("tris", len(mesh.polygons), "mats", len(mesh.materials))
print("dims", tuple(round(v, 3) for v in dims))

bpy.ops.object.select_all(action="DESELECT")
obj.select_set(True)
muzzle.select_set(True)
bpy.context.view_layer.objects.active = obj
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT,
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
    export_skins=False,
    export_animations=False,
    export_image_format="AUTO",
)
print("exported", OUT, os.path.getsize(OUT))
