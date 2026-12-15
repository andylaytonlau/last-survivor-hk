"""Generate CHR_gantz_player_v11.glb (CC0 base + MetaHuman-inspired OC youth face/hair bake, rubber suit) / CHR_hard_suit_v08.glb.

Run via: py -3 tools/blender/mcp_run.py tools/blender/lib.py tools/blender/matte.py tools/blender/uvseam.py tools/blender/base.py tools/blender/surf.py tools/blender/head.py tools/blender/suit.py tools/blender/mocap.py tools/blender/gen_player.py
         py -3 tools/blender/mcp_run.py --set VARIANT=hard <same files>
Re-anim only (live scene, no glTF reimport): py -3 tools/blender/mcp_run.py --set VARIANT=gantz tools/blender/lib.py tools/blender/mocap.py tools/blender/reanim.py
Metric (1.757 m), faces -Y, A-pose rest (arms ~22 deg, legs ~6 deg), root bone Hips, 19 required bones, socket_weapon on hand.R,
Idle/Run actions with an aiming stance (weapon forward). See docs/asset-spec.md and docs/gantz-suit-material.md.
"""
VARIANT = globals().get("VARIANT", "gantz")
BAKE = globals().get("BAKE", True)
CFG = {
    "gantz": dict(file="CHR_gantz_player_v11.glb", mesh="SK_gantz_player", pre="M_gantz_player"),
    "hard": dict(file="CHR_hard_suit_v08.glb", mesh="SK_hard_suit", pre="M_hard_suit"),
}[VARIANT]

clean_scene()
sc = bpy.context.scene
MATS = [bpy.data.materials.new("zone%d" % i) for i in range(NZ)]

# ------------------------------------------------------------------ base mesh (CC0 Human Base Meshes) + face refine + fists
D = load_base()
if "refine_face" in globals():
    D["lo_co"], D["eyes"] = refine_face(D["lo_co"], D["eyes"])
    D["hi_co"] = refine_face(D["hi_co"])
FR = hand_frame(D["lo_co"])


def curl_both(co, curl=1.0):
    a = curl_hand(co, FR, curl)
    m = a * np.array([-1.0, 1.0, 1.0])
    m = curl_hand(m, FR, curl)
    return m * np.array([-1.0, 1.0, 1.0])


LO_CO = curl_both(D["lo_co"])
HI_CO = curl_both(D["hi_co"])
LO_TRIS = D["lo_tris"]
S = Surf(LO_CO, LO_TRIS)

# ------------------------------------------------------------------ armature (A-pose joints measured on the base mesh)
JT = dict(hip=(0.098, 0.0, 0.90), knee=(0.133, 0.006, 0.505), ankle=(0.177, 0.060, 0.105), toe=(0.177, -0.105, 0.040),
          clav=(0.035, 0.0, 1.385), sho=(0.192, -0.010, 1.378), elbow=(0.312, -0.010, 1.118), wrist=(0.388, -0.075, 0.900))
HAND_TIP = tuple(np.array(JT["wrist"]) + FR["ax"] * 0.11)
GRIP_UP = {"L": Vector(FR["lat"]), "R": Vector((-FR["lat"][0], FR["lat"][1], FR["lat"][2]))}

bpy.ops.object.armature_add(enter_editmode=True, location=(0, 0, 0))
arm_obj = bpy.context.active_object
arm_obj.name = "Armature"
arm = arm_obj.data
arm.name = "Armature"
arm.edit_bones.remove(arm.edit_bones[0])
BONE_DEF = {}


def bone(name, head, tail, parent=None, radius=0.05):
    b = arm.edit_bones.new(name)
    b.head = head
    b.tail = tail
    if parent:
        b.parent = arm.edit_bones[parent]
    BONE_DEF[name] = (np.array(head, dtype=float), np.array(tail, dtype=float), radius)
    return b


def mir(p, s):
    return (p[0] * s, p[1], p[2])


bone("Hips", (0, 0, 0.90), (0, 0, 1.00), None, 0.16)
bone("Spine", (0, 0, 1.00), (0, 0, 1.16), "Hips", 0.15)
bone("Chest", (0, 0, 1.16), (0, 0, 1.40), "Spine", 0.19)
bone("Neck", (0, 0.002, 1.40), (0, -0.004, 1.52), "Chest", 0.055)
bone("Head", (0, -0.004, 1.52), (0, -0.012, 1.757), "Neck", 0.17)
SIDES = (("L", 1), ("R", -1))
for Sd, s in SIDES:
    bone(f"shoulder.{Sd}", mir(JT["clav"], s), mir(JT["sho"], s), "Chest", 0.075)
    bone(f"upperArm.{Sd}", mir(JT["sho"], s), mir(JT["elbow"], s), f"shoulder.{Sd}", 0.050)
    bone(f"lowerArm.{Sd}", mir(JT["elbow"], s), mir(JT["wrist"], s), f"upperArm.{Sd}", 0.042)
    bone(f"hand.{Sd}", mir(JT["wrist"], s), mir(HAND_TIP, s), f"lowerArm.{Sd}", 0.050)
    bone(f"upperLeg.{Sd}", mir(JT["hip"], s), mir(JT["knee"], s), "Hips", 0.085)
    bone(f"lowerLeg.{Sd}", mir(JT["knee"], s), mir(JT["ankle"], s), f"upperLeg.{Sd}", 0.055)
    bone(f"foot.{Sd}", mir(JT["ankle"], s), mir(JT["toe"], s), f"lowerLeg.{Sd}", 0.05)
for b in arm.edit_bones:
    b.roll = 0.0
bpy.ops.object.mode_set(mode="OBJECT")
BONE_ORDER = [b.name for b in arm.bones]
LEG_U = float(np.linalg.norm(np.array(JT["knee"]) - np.array(JT["hip"])))
LEG_L = float(np.linalg.norm(np.array(JT["ankle"]) - np.array(JT["knee"])))
REST_EXT = JT["hip"][2] - JT["ankle"][2]

# ------------------------------------------------------------------ mesh
B = Builder()
TRI_LOG = []


def addz(src, bones=None, zm=None, fixed=False, tag=""):
    TRI_LOG.append((sum(len(f.verts) - 2 for f in src.faces), tag or (bones or ["auto"])[0]))
    B.add(src, bones, zm, fixed)


SKIN_Z = 1.490
body_bm = bmesh.new()
bverts = [body_bm.verts.new(tuple(c)) for c in LO_CO]
cen_tri = LO_CO[LO_TRIS].mean(1)
HC = head_center(LO_CO)
scalp = scalp_mask(cen_tri, HC)
for t, cz, sc_ in zip(LO_TRIS, cen_tri[:, 2], scalp):
    f = body_bm.faces.new([bverts[int(i)] for i in t])
    f.material_index = Z_HAIR if sc_ else (Z_SKIN if cz > SKIN_Z else Z_RUBBER)
N_BODY = len(LO_CO)
addz(body_bm, None, fixed=True, tag="body")

if "build_head_parts" in globals():
    build_head_parts(addz, S, D)
if "build_suit" in globals():
    build_suit(addz, S, JT, BONE_DEF, VARIANT)

mesh_obj = B.finalize(CFG["mesh"], MATS)
BODY_W = capsule_weights(LO_CO, LO_TRIS, BONE_DEF)
apply_skin_weights(mesh_obj, arm_obj, B.vert_info, B.groups_inverse(), N_BODY, BODY_W, S)
mod = mesh_obj.modifiers.new("Armature", "ARMATURE")
mod.object = arm_obj
mesh_obj.parent = arm_obj

HI_OBJ = None
if BAKE:
    bake_stats = bake_matte_suit(mesh_obj, arm_obj, CFG["pre"], (HI_CO, D["hi_tris"]), len(LO_TRIS))
    print("bake", bake_stats)
    print("hair cards", add_hair_cards(mesh_obj, S, LO_CO, LO_TRIS, arm_obj))

# ------------------------------------------------------------------ animation
pb = arm_obj.pose.bones
view = bpy.context.view_layer
rad = math.radians


def upd():
    view.update()


def reset_pose():
    for p in pb:
        p.rotation_mode = "QUATERNION"
        p.rotation_quaternion = Quaternion((1, 0, 0, 0))
        p.location = (0, 0, 0)
        p.scale = (1, 1, 1)
    upd()


def rot_bone(name, R):
    p = pb[name]
    m = p.matrix.copy()
    p.matrix = Matrix.Translation(m.to_translation()) @ (R @ m.to_3x3()).to_4x4()
    upd()


def aim_bone(name, d):
    p = pb[name]
    cur = (p.matrix.to_3x3() @ Vector((0, 1, 0))).normalized()
    rot_bone(name, cur.rotation_difference(Vector(d).normalized()).to_matrix())


def level_hand(name, S_):
    """Roll the hand about its own axis so the fist's stack axis (pinky->thumb) points world up (grip handle vertical)."""
    p = pb[name]
    R = p.matrix.to_3x3() @ p.bone.matrix_local.to_3x3().inverted()
    d = (R @ (p.bone.tail_local - p.bone.head_local)).normalized()
    u = R @ GRIP_UP[S_]
    up = u - d * u.dot(d)
    tz = Vector((0, 0, 1)) - d * d.z
    if up.length < 1e-6 or tz.length < 1e-6:
        return
    rot_bone(name, Matrix.Rotation(math.atan2(d.dot(up.cross(tz)), up.dot(tz)), 3, d))


def euler_deg(x=0, y=0, z=0):
    return Euler((rad(x), rad(y), rad(z)), "XYZ").to_matrix()


AIM = {
    "R": dict(up=(-0.25, -0.55, -0.80), low=(0.45, -0.85, 0.25), hand=(0.04, -1.0, 0.02)),
    "L": dict(up=(0.15, -0.62, -0.77), low=(-0.55, -0.80, 0.10), hand=(-0.30, -0.95, 0.05)),
}


def leg_dirs(S_, a, k, toe=0.0):
    s = 1 if S_ == "L" else -1
    b = a - k
    up = Vector((s * 0.05, -math.sin(rad(a)), -math.cos(rad(a))))
    low = Vector((s * 0.03, -math.sin(rad(b)), -math.cos(rad(b))))
    f = rad(b * 0.35 + toe)
    foot = Vector((0, -0.16, -0.065))
    foot = Matrix.Rotation(-f, 3, "X") @ foot
    return up, low, foot


def apply_pose(hips=(0, 0, 0), hips_rot=(0, 0, 0), spine=(0, 0, 0), chest=(0, 0, 0), head=(0, 0, 0),
               legR=(0, 0, 0), legL=(0, 0, 0), arm_bob=(0, 0), arms=None, level=True, neck=(0, 0, 0)):
    reset_pose()
    ext = lambda a, k: LEG_U * math.cos(rad(a)) + LEG_L * math.cos(rad(a - k))  # noqa: E731
    dz = max(ext(legR[0], legR[1]), ext(legL[0], legL[1])) - REST_EXT
    p = pb["Hips"]
    p.matrix = Matrix.Translation(Vector(hips) + Vector((0, 0, dz))) @ p.matrix
    upd()
    rot_bone("Hips", euler_deg(*hips_rot))
    rot_bone("Spine", euler_deg(*spine))
    rot_bone("Chest", euler_deg(*chest))
    rot_bone("Neck", euler_deg(*neck))
    rot_bone("Head", euler_deg(*head))
    for S_ in ("R", "L"):
        a = (arms or {}).get(S_) or AIM[S_]
        bob = Vector((0, 0, arm_bob[0]))
        aim_bone(f"upperArm.{S_}", Vector(a["up"]).normalized() + bob * 0.6)
        aim_bone(f"lowerArm.{S_}", Vector(a["low"]).normalized() + bob)
        aim_bone(f"hand.{S_}", Vector(a["hand"]).normalized() + bob * 0.5)
        if level:
            level_hand(f"hand.{S_}", S_)
    for S_, lg in (("R", legR), ("L", legL)):
        up, low, foot = leg_dirs(S_, lg[0], lg[1], lg[2])
        aim_bone(f"upperLeg.{S_}", up)
        aim_bone(f"lowerLeg.{S_}", low)
        aim_bone(f"foot.{S_}", foot)


def key_pose(frame):
    for p in pb:
        p.keyframe_insert("rotation_quaternion", frame=frame)
    pb["Hips"].keyframe_insert("location", frame=frame)


def new_action(name):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm_obj.animation_data_create()
    arm_obj.animation_data.action = act
    return act


def idle_pose(ph):
    c, sn = math.cos(ph), math.sin(ph)
    apply_pose(hips=(0.006 * sn, 0, 0.004 * sn), hips_rot=(0, 0, -3.0 * sn), spine=(0.8 * sn, 0, 1.0 * sn), chest=(1.4 * sn + 3, 0, 1.0 * sn),
               head=(-1.0 * sn - 3, 0, -1.5 * sn), legR=(-7, 10, 0), legL=(9, 12, 0), arm_bob=(0.012 * sn, 0))


def run_pose(ph):
    """Aimed run: hips yaw hard against the stride while spine/chest/head counter-rotate so the weapon stays steady;
    a forward lean, a double-bump vertical bounce, lateral weight shift over the stance foot and a heel-kick on the rear leg."""
    sn, cs = math.sin(ph), math.cos(ph)

    def leg(phase):
        a = 46 * math.sin(phase) + 6
        k = 16 + 70 * (0.5 + 0.5 * math.cos(phase - 0.55)) ** 2.2
        return (a, k, 10 * math.cos(phase) - 4)
    apply_pose(hips=(0.014 * cs, 0.0, 0.0), hips_rot=(7, 0, 9 * sn), spine=(5, 0, -6 * sn), chest=(5, 0, -3 * sn), head=(-12, 0, 0 * sn),
               legL=leg(ph), legR=leg(ph + math.pi), arm_bob=(0.026 * cs * cs - 0.012, 0), neck=(0, 0, 0))
    p = pb["Hips"]
    p.matrix = Matrix.Translation(Vector((0, 0, 0.022 * math.cos(2 * ph) - 0.01))) @ p.matrix
    upd()


def A(up, low, hand=None):
    return dict(up=up, low=low, hand=hand or low)


ARMS_TUCK = {"R": A((-0.30, -0.35, -0.88), (0.65, -0.70, 0.30)), "L": A((0.30, -0.40, -0.85), (-0.60, -0.70, 0.35))}
ARMS_HIGH = {"R": A((-0.30, -0.45, -0.20), (0.50, -0.80, 0.30), (0.04, -1.0, 0.02)), "L": A((0.45, -0.30, 0.15), (-0.30, -0.85, 0.40))}
SW_GUARD = {"R": dict(up=(-0.25, -0.55, -0.80), low=(0.45, -0.85, 0.25), hand=(0.04, -1.0, 0.02)), "L": dict(up=(0.10, -0.55, -0.82), low=(-0.55, -0.80, 0.10), hand=(-0.3, -0.95, 0.05))}
SW_WIND = {"R": A((-0.55, 0.10, 0.82), (0.30, 0.55, 0.78)), "L": A((0.30, -0.35, 0.40), (-0.55, -0.25, 0.65))}
SW_CUT = {"R": A((-0.12, -0.80, -0.55), (0.20, -0.98, -0.12)), "L": A((0.12, -0.72, -0.62), (-0.55, -0.80, -0.12))}
SW_THRU = {"R": A((0.15, -0.55, -0.82), (0.70, -0.62, -0.35)), "L": A((0.20, -0.50, -0.80), (-0.35, -0.60, -0.70))}
ARMS_FLINCH = {"R": A((-0.45, -0.20, -0.86), (0.35, -0.60, 0.70)), "L": A((0.55, -0.15, -0.80), (-0.30, -0.55, 0.78))}


def jump_pose(stage):
    if stage == "takeoff":
        apply_pose(hips=(0, 0.02, 0.0), hips_rot=(6, 0, 0), spine=(4, 0, 0), chest=(2, 0, 0), head=(-8, 0, 0), legR=(-26, 6, 18), legL=(-14, 10, 10), arms=ARMS_HIGH, level=True)
    elif stage == "apex":
        apply_pose(hips=(0, 0.0, 0.17), hips_rot=(10, 0, 0), spine=(8, 0, 0), chest=(4, 0, 0), head=(-12, 0, 0), legR=(54, 96, 0), legL=(66, 108, 0), arm_bob=(0, 0))
    elif stage == "fall":
        apply_pose(hips=(0, 0.0, 0.10), hips_rot=(4, 0, 0), spine=(3, 0, 0), chest=(2, 0, 0), head=(-8, 0, 0), legR=(22, 24, 10), legL=(34, 36, 0), arm_bob=(0.01, 0))
    elif stage == "land":
        apply_pose(hips=(0, 0.04, 0.0), hips_rot=(18, 0, 0), spine=(16, 0, 0), chest=(10, 0, 0), head=(-22, 0, 0), legR=(62, 104, 0), legL=(70, 112, 0), arm_bob=(-0.012, 0))
    else:
        idle_pose(0.0)


def dodge_pose(stage):
    if stage == "crouch":
        apply_pose(hips=(0, 0.03, 0.0), hips_rot=(14, 0, 0), spine=(18, 0, 0), chest=(14, 0, 0), head=(-16, 0, 0), legR=(46, 88, 0), legL=(58, 98, 0), arms=ARMS_TUCK, level=True)
    elif stage == "tuck":
        apply_pose(hips=(0, 0.0, 0.10), hips_rot=(26, 0, 0), spine=(34, 0, 0), chest=(26, 0, 0), head=(-6, 0, 0), legR=(86, 128, 0), legL=(96, 138, 0), arms=ARMS_TUCK, level=True)
    else:
        apply_pose(hips=(0, 0.0, 0.0), hips_rot=(12, 0, 0), spine=(12, 0, 0), chest=(8, 0, 0), head=(-14, 0, 0), legR=(40, 60, 0), legL=(52, 70, 0), arms=ARMS_TUCK, level=True)


def melee_pose(stage):
    base = dict(hips=(0, 0, 0), legR=(-7, 10, 0), legL=(9, 12, 0))
    if stage == "guard":
        apply_pose(hips_rot=(0, 0, 0), spine=(3, 0, 0), chest=(3, 0, 0), head=(-4, 0, 0), arms=SW_GUARD, level=False, **base)
    elif stage == "wind":
        apply_pose(hips_rot=(-2, 0, -10), spine=(-4, 0, -12), chest=(-6, 0, -24), head=(-6, 0, 18), arms=SW_WIND, level=False, **base)
    elif stage == "cut":
        apply_pose(hips_rot=(4, 0, 12), spine=(10, 0, 10), chest=(8, 0, 22), head=(-8, 0, -12), arms=SW_CUT, level=False, hips=(0, -0.05, 0), legR=(-22, 8, 0), legL=(30, 26, 0))
    elif stage == "thru":
        apply_pose(hips_rot=(8, 0, 22), spine=(14, 0, 20), chest=(10, 0, 30), head=(-10, 0, -22), arms=SW_THRU, level=False, hips=(0, -0.08, 0), legR=(-28, 10, 0), legL=(36, 32, 0))
    else:
        melee_pose("guard")


def hit_pose(stage):
    if stage == "hit":
        apply_pose(hips_rot=(-6, 0, 6), spine=(-10, 0, 4), chest=(-12, 0, 6), head=(-22, 0, -10), legR=(-7, 10, 0), legL=(9, 12, 0), arms=ARMS_FLINCH, level=True)
    else:
        idle_pose(0.0)


def make_clip(name, frames, pose_fn, loop_end=None, frange=None):
    act = new_action(name)
    for f, stage in frames:
        pose_fn(stage)
        key_pose(f)
    act.frame_range = frange or (frames[0][0], frames[-1][0])
    return act


idle = new_action("Idle")
for f in (1, 19, 38, 57, 75):
    idle_pose(2 * math.pi * (f - 1) / 74.0)
    key_pose(f)
idle.frame_range = (1, 75)
run = new_action("Run")
for f in range(1, 26):
    run_pose(2 * math.pi * (f - 1) / 24.0)
    key_pose(f)
run.frame_range = (1, 25)
make_clip("Jump", [(1, "takeoff"), (9, "apex"), (19, "fall"), (24, "land"), (34, "idle")], jump_pose)
make_clip("Dodge", [(1, "crouch"), (5, "tuck"), (11, "tuck"), (17, "land"), (24, "idle")], dodge_pose)
make_clip("Melee", [(1, "guard"), (6, "wind"), (10, "cut"), (14, "thru"), (22, "guard")], melee_pose)
make_clip("Hit", [(1, "idle"), (3, "hit"), (9, "idle")], hit_pose)
if globals().get("MOCAP", True) and "retarget_mocap" in globals():
    if retarget_mocap(arm_obj, AIM, GRIP_UP, new_action):
        idle = bpy.data.actions["Idle"]
arm_obj.animation_data.action = idle
sc.frame_set(1)
idle_pose(0.0)


def bone_socket(name, bone_name, world_loc, display="ARROWS", size=0.05):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = display
    e.empty_display_size = size
    sc.collection.objects.link(e)
    e.parent = arm_obj
    e.parent_type = "BONE"
    e.parent_bone = bone_name
    upd()
    e.matrix_world = Matrix.Translation(world_loc)
    return e


def grip_point(S_):
    """World position (current pose) of the curled-hand cage centre."""
    s = 1 if S_ == "L" else -1
    sel = (LO_CO[:, 0] * s > 0.36) & (LO_CO[:, 2] < 0.93)
    c = LO_CO[sel].mean(0)
    rest = Vector((c[0], c[1], c[2]))
    p = pb[f"hand.{S_}"]
    M = p.matrix @ p.bone.matrix_local.inverted()
    return M @ rest


fist = grip_point("R")
sock = bone_socket("socket_weapon", "hand.R", fist)
sock_off = bone_socket("socket_offhand", "hand.L", grip_point("L"), size=0.04)
back = bone_socket("back", "Chest", Vector((0, 0.19, 1.30)), "PLAIN_AXES", 0.05)
upd()

tris = len(mesh_obj.data.polygons)
print("variant", VARIANT, "tris", tris, "bones", len(arm.bones), "mats", len(mesh_obj.data.materials))
if globals().get("TRI_REPORT"):
    print("TRI_LOG", TRI_LOG)
print("hand.R fist", tuple(round(c, 3) for c in fist))
if globals().get("EXPORT", True):
    out = os.path.join(MODELS_DIR, CFG["file"])
    size = export_glb(out, [arm_obj, mesh_obj, sock, sock_off, back], skins=True, anims=True, lean_anim=True)
    print("exported", out, size)

if globals().get("PREVIEW", True):
    gun_path = os.path.join(MODELS_DIR, "WPN_xgun_v01.glb")
    pre_objs = set(bpy.data.objects)
    if os.path.exists(gun_path):
        bpy.ops.import_scene.gltf(filepath=gun_path)
        for o in [o for o in bpy.data.objects if o not in pre_objs and o.parent is None]:
            o.location = fist
    VIEWS = globals().get("VIEWS") or (
        ("hero", (0, -0.25, 0.95), (2.3, -2.5, 1.2), 50, 3.2),
        ("face", (0, -0.02, 1.645), (0.42, -1.15, 1.68), 78, 2.6),
        ("head", (0, -0.05, 1.55), (1.0, -1.6, 1.72), 70, 3.0),
        ("torso", (0, -0.2, 1.2), (1.5, -1.9, 1.4), 65, 3.2),
        ("back", (0, 0, 1.0), (-1.8, 2.6, 1.4), 50, 3.2),
        ("hands", (0, -0.55, 1.35), (1.1, -1.2, 1.55), 70, 3.2))
    for nm, tg, cm, ln, ky in VIEWS:
        pv = preview_matte(os.path.join(PREVIEW_DIR, ("suit_human_" if VARIANT == "gantz" else "suit_hard_") + nm + ".png"),
                           target=tg, cam=cm, lens=ln, res=(1000, 1100), key=ky, world=0.05 if nm == "face" else 0.04)
    print("preview", pv)
