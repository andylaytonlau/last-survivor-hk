"""Pre-render a short black-room / sortie cutscene sequence (JPEG frames).

Run after gen_player leaves the live Armature+mesh in the scene:
  py -3 tools/blender/mcp_run.py ... gen_player.py tools/blender/cine_blackroom.py

Or import GLB:
  py -3 tools/blender/mcp_run.py --set GLB=... tools/blender/lib.py tools/blender/cine_blackroom.py

Outputs: client/assets/cinematic/seq-blackroom/f01.jpg … f08.jpg (+ hero stills).
"""
import math
import os

import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

CINE_DIR = globals().get("CINE_DIR") or r"C:\Users\Andy\Downloads\GANTZ\client\assets\cinematic"
SEQ_DIR = os.path.join(CINE_DIR, "seq-blackroom")
GLB = globals().get("GLB")
FRAMES = int(globals().get("CINE_FRAMES", 8))
RES = (1280, 720)


def _clear_cams_lights():
    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT") or o.name.startswith("cine_"):
            bpy.data.objects.remove(o, do_unlink=True)


def _ensure_character():
    arm = bpy.data.objects.get("Armature") or next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    if arm is None and GLB and os.path.exists(GLB):
        pre = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=GLB)
        arm = next(o for o in bpy.data.objects if o not in pre and o.type == "ARMATURE")
    if arm is None:
        raise RuntimeError("cine_blackroom: no Armature in scene and no GLB")
    return arm


def _black_room():
    """Void room: dark world + large black sphere + cyan accent ring."""
    sc = bpy.context.scene
    w = sc.world or bpy.data.worlds.new("cine_world")
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs[0].default_value = (0.004, 0.005, 0.008, 1)
    bg.inputs[1].default_value = 0.35
    nt.links.new(bg.outputs[0], out.inputs["Surface"])

    # Floor disc (barely visible)
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=6.0, depth=0.04, location=(0, 0, -0.02))
    floor = bpy.context.active_object
    floor.name = "cine_floor"
    fm = bpy.data.materials.new("cine_floor_mat")
    fm.use_nodes = True
    b = fm.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.012, 0.012, 0.014, 1)
    b.inputs["Roughness"].default_value = 0.88
    b.inputs["Metallic"].default_value = 0.05
    floor.data.materials.append(fm)

    # Gantz ball
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=0.55, location=(-1.15, 0.35, 0.55))
    ball = bpy.context.active_object
    ball.name = "cine_ball"
    bm = bpy.data.materials.new("cine_ball_mat")
    bm.use_nodes = True
    bb = bm.node_tree.nodes["Principled BSDF"]
    bb.inputs["Base Color"].default_value = (0.02, 0.02, 0.025, 1)
    bb.inputs["Metallic"].default_value = 0.92
    bb.inputs["Roughness"].default_value = 0.22
    bb.inputs["Emission Color"].default_value = (0.0, 0.35, 0.42, 1)
    bb.inputs["Emission Strength"].default_value = 0.15
    ball.data.materials.append(bm)

    # Cyan seam ring (thin torus around ball)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.58, minor_radius=0.012, location=(-1.15, 0.35, 0.55))
    ring = bpy.context.active_object
    ring.name = "cine_ring"
    rm = bpy.data.materials.new("cine_ring_mat")
    rm.use_nodes = True
    rb = rm.node_tree.nodes["Principled BSDF"]
    rb.inputs["Base Color"].default_value = (0.0, 0.7, 0.85, 1)
    rb.inputs["Emission Color"].default_value = (0.0, 0.85, 1.0, 1)
    rb.inputs["Emission Strength"].default_value = 0.55
    rb.inputs["Roughness"].default_value = 0.35
    ring.data.materials.append(rm)
    return floor, ball, ring


def _lights():
    specs = (
        ("key", (2.8, -2.2, 2.4), 180, (1.0, 0.92, 0.82)),
        ("fill", (-2.4, -1.8, 1.6), 45, (0.45, 0.55, 0.85)),
        ("rim", (-1.2, 2.8, 2.2), 90, (0.35, 0.75, 1.0)),
        ("ball", (-1.15, 0.35, 1.4), 35, (0.2, 0.85, 1.0)),
    )
    for nm, loc, energy, col in specs:
        ld = bpy.data.lights.new("cine_L_" + nm, "AREA")
        ld.energy = energy
        ld.color = col
        ld.size = 1.4 if nm != "ball" else 0.6
        lo = bpy.data.objects.new("cine_L_" + nm, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 1.0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        bpy.context.scene.collection.objects.link(lo)


def _cam(loc, target, lens=40):
    cd = bpy.data.cameras.new("cine_cam")
    cd.lens = lens
    co = bpy.data.objects.new("cine_cam", cd)
    bpy.context.scene.collection.objects.link(co)
    co.location = loc
    co.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = co
    return co


def _lerp(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def _render_still(path, res=RES):
    sc = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            continue
    try:
        sc.view_settings.view_transform = "Filmic"
        sc.view_settings.look = "Medium Contrast"
        sc.view_settings.exposure = -0.15
    except TypeError:
        pass
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "JPEG"
    sc.render.image_settings.quality = 88
    sc.render.filepath = path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    return path


arm = _ensure_character()
_clear_cams_lights()
_black_room()
_lights()

# Pose: idle-ish aiming (use frame 1 of Idle if present)
sc = bpy.context.scene
if arm.animation_data and arm.animation_data.action:
    sc.frame_set(int(arm.animation_data.action.frame_range[0]))
bpy.context.view_layer.update()

os.makedirs(SEQ_DIR, exist_ok=True)

# Camera path: push from wide black-room → ball → hunter face
start_cam = (3.6, -4.2, 1.55)
mid_cam = (1.8, -2.4, 1.45)
end_cam = (0.55, -1.35, 1.62)
start_tg = (-0.4, 0.1, 0.95)
mid_tg = (-0.6, 0.2, 1.05)
end_tg = (0.02, -0.05, 1.58)

cam = _cam(start_cam, start_tg, 38)
paths = []
for i in range(FRAMES):
    t = i / max(FRAMES - 1, 1)
    # ease in-out
    te = t * t * (3 - 2 * t)
    if te < 0.55:
        u = te / 0.55
        loc = _lerp(start_cam, mid_cam, u)
        tg = _lerp(start_tg, mid_tg, u)
        lens = 38 + 4 * u
    else:
        u = (te - 0.55) / 0.45
        loc = _lerp(mid_cam, end_cam, u)
        tg = _lerp(mid_tg, end_tg, u)
        lens = 42 + 18 * u
    cam.location = loc
    cam.data.lens = lens
    cam.rotation_euler = (Vector(tg) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    out = os.path.join(SEQ_DIR, "f%02d.jpg" % (i + 1))
    _render_still(out)
    paths.append(out)
    print("cine frame", i + 1, out)

# Also refresh hero stills used by STILLS fallbacks
_render_still(os.path.join(CINE_DIR, "still-room.jpg"), (1280, 720))
cam.location = mid_cam
cam.data.lens = 40
cam.rotation_euler = (Vector(mid_tg) - Vector(mid_cam)).to_track_quat("-Z", "Y").to_euler()
_render_still(os.path.join(CINE_DIR, "still-ball.jpg"), (1280, 720))
cam.location = end_cam
cam.data.lens = 58
cam.rotation_euler = (Vector(end_tg) - Vector(end_cam)).to_track_quat("-Z", "Y").to_euler()
_render_still(os.path.join(CINE_DIR, "still-face.jpg"), (1280, 720))

print("cine_blackroom done", FRAMES, "frames ->", SEQ_DIR)
