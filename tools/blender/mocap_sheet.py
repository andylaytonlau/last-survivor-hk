"""Render contact-sheet frames of the current scene's player actions (workbench, side + 3/4 views).

py -3 tools/blender/mcp_run.py --set OUT=<dir> [--set CLIPS=Idle,Run] [--set NFR=8] tools/blender/mocap_sheet.py
Writes <OUT>/<clip>_<view>_<i>.png; montage them with any image tool.
"""
import os
import bpy
from mathutils import Vector

OUT = globals().get("OUT") or r"C:\Users\Andy\gantz-tmp\mocap\sheet"
CLIPS = (globals().get("CLIPS") or "Idle,Run,Jump,Dodge,Melee,Hit,Aim").split(",")
NFR = int(globals().get("NFR") or 8)
os.makedirs(OUT, exist_ok=True)
sc = bpy.context.scene
arm_o = bpy.data.objects["Armature"]
for o in list(bpy.data.objects):
    if o.type in ("CAMERA", "LIGHT"):
        bpy.data.objects.remove(o, do_unlink=True)
cd = bpy.data.cameras.new("sheet_cam")
cd.type = "ORTHO"
cd.ortho_scale = 2.3
cam = bpy.data.objects.new("sheet_cam", cd)
sc.collection.objects.link(cam)
sc.camera = cam
sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"
sc.display.shading.color_type = "SINGLE"
sc.display.shading.single_color = (0.75, 0.78, 0.85)
sc.display.shading.show_cavity = False
sc.render.resolution_x, sc.render.resolution_y = 360, 420
sc.render.image_settings.file_format = "PNG"
sc.render.film_transparent = False
sc.world = sc.world or bpy.data.worlds.new("w")
sc.world.color = (0.05, 0.06, 0.09)
VIEWS = {"side": ((6.0, 0.0, 1.0), (0.0, 0.0, 0.0)), "front": ((0.0, -6.0, 1.0), (0, 0, 0))}
for name in CLIPS:
    act = bpy.data.actions[name]
    arm_o.animation_data.action = act
    f0, f1 = act.frame_range
    for i in range(NFR):
        f = f0 + (f1 - f0) * i / max(NFR - 1, 1)
        sc.frame_set(int(f), subframe=f - int(f))
        for vn, (loc, _) in VIEWS.items():
            cam.location = loc
            d = (Vector((0, 0, 0.92)) - Vector(loc))
            cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
            sc.render.filepath = os.path.join(OUT, "%s_%s_%d.png" % (name, vn, i))
            bpy.ops.render.render(write_still=True)
print("sheet done", OUT)
