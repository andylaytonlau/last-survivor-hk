"""Re-retarget mocap clips onto the Armature already in the Blender scene (or import GLB if set).

Preferred on Blender 5.3 when glTF material import hits the Iridescence Factor bug:
  keep the live character scene, then:
  py -3 tools/blender/mcp_run.py --set OUT=... tools/blender/lib.py tools/blender/mocap.py tools/blender/reanim.py

Optional: --set GLB=path to import (may fail on 5.3 with some materials); --set VARIANT=gantz|hard for default OUT.
"""
import os
from mathutils import Vector

MODELS = globals().get("MODELS_DIR") or r"C:\Users\Andy\Downloads\GANTZ\client\assets\models"
VARIANT = globals().get("VARIANT", "gantz")
DEFAULTS = {
    "gantz": "CHR_gantz_player_v11.glb",
    "hard": "CHR_hard_suit_v08.glb",
}
OUT = globals().get("OUT") or os.path.join(MODELS, DEFAULTS[VARIANT])
GLB = globals().get("GLB")

AIM = {
    "R": dict(up=(-0.25, -0.55, -0.80), low=(0.45, -0.85, 0.25), hand=(0.04, -1.0, 0.02)),
    "L": dict(up=(0.15, -0.62, -0.77), low=(-0.55, -0.80, 0.10), hand=(-0.30, -0.95, 0.05)),
}
GRIP_UP = {"L": Vector((0.02, 0.12, 0.99)).normalized(), "R": Vector((-0.02, 0.12, 0.99)).normalized()}

imported = []
if GLB:
    pre = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=GLB)
    imported = [o for o in bpy.data.objects if o not in pre]
    arm_obj = next(o for o in imported if o.type == "ARMATURE")
else:
    arm_obj = bpy.data.objects.get("Armature") or next(o for o in bpy.data.objects if o.type == "ARMATURE")

for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)


def new_action(name):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    ad = arm_obj.animation_data or arm_obj.animation_data_create()
    ad.action = act
    return act


ok = retarget_mocap(arm_obj, AIM, GRIP_UP, new_action)
if not ok:
    raise RuntimeError("retarget_mocap failed")

# Export armature + character meshes + empties (sockets). Skip workshop weapons
# (live Blender scenes often keep SM_xgun for posing — must not bake into CHR_*.glb).
SKIP = {"SM_xgun", "SM_xshotgun", "SM_zgun", "SM_ygun", "SM_gantz_sword", "muzzle", "Icosphere", "sheet_cam"}
KEEP_EMPTY = {"socket_weapon", "socket_offhand", "back"}
export_objs = [arm_obj]
for o in bpy.data.objects:
    if o == arm_obj or o.name in SKIP:
        continue
    if o.type == "EMPTY" and o.name in KEEP_EMPTY:
        export_objs.append(o)
    elif o.type == "MESH" and not o.name.startswith("SM_"):
        export_objs.append(o)

size = export_glb(OUT, export_objs, skins=True, anims=True, lean_anim=True)
print("reanim exported", OUT, size, "actions", sorted(a.name for a in bpy.data.actions))
print("export objs", [o.name for o in export_objs])
