"""Retarget CC0 human mocap (Quaternius Universal Animation Library, mirrored in tools/blender/mocap/) onto the 19-bone Hips rig.

Concatenated before gen_player.py (it calls retarget_mocap(arm_obj, AIM, GRIP_UP, new_action) after the hand-keyed fallback clips).
Method: both rigs face -Y / up +Z, so a bone's world-space rotation *change* from its rest pose is rig independent.
  torso / legs   : target_world = (src_anim * src_rest^-1) * target_rest      (real weight shift, foot contact, spine counter-rotation)
  arms, 'dir'    : target bone points where the source bone points (T-pose source vs our A-pose rest)
  arms, 'twist'  : same as dir (chest-relative when the torso is driven), plus source twist around the bone axis
  arms, 'base'   : our authored weapon-ready arms (AIM) follow the chest, plus a damped share of the mocap arm swing
  hips height    : scaled source hips height, corrected so the lowest ankle keeps the source's height above the floor (contact)
The result is solved analytically (no depsgraph updates) and keyed as quaternions; Hips also gets a location track.

D4 note: Aim/Melee previously used raw world-space 'dir'. With hips_neutral that desyncs from facing (Melee mid-swing
could invert). Aim/Melee now use chest-relative 'twist' so gun/sword arcs stay on the character, with roll from mocap.
"""
import os
import re
from math import atan2

MOCAP_FILE = globals().get("MOCAP_FILE") or r"C:\Users\Andy\Downloads\GANTZ\tools\blender\mocap\AnimationLibrary_Godot_Standard.gltf"
MOCAP_FPS = 30

_Y = Vector((0, 1, 0))
_I3 = Matrix.Identity(3)
_ACT_SUFFIX = re.compile(r"\.\d{3}$")

SRC_TORSO = {"Hips": "DEF-hips", "Spine": "DEF-spine.001", "Neck": "DEF-neck", "Head": "DEF-head"}
SRC_CHEST = ("DEF-spine.002", "DEF-spine.003")
SRC_LEG = (("upperLeg", "DEF-thigh"), ("lowerLeg", "DEF-shin"), ("foot", "DEF-foot"))
SRC_ARM = (("upperArm", "DEF-upper_arm", "up"), ("lowerArm", "DEF-forearm", "low"), ("hand", "DEF-hand", "hand"))


def _needed_src_bones():
    out = list(SRC_TORSO.values()) + list(SRC_CHEST)
    for s in ("L", "R"):
        out.append("DEF-shoulder." + s)
        out += [b + "." + s for _, b in SRC_LEG]
        out += [b + "." + s for _, b, _ in SRC_ARM]
    return out


def _canon_act(name):
    return _ACT_SUFFIX.sub("", name)


class MocapSrc:
    def __init__(self, path):
        sc = bpy.context.scene
        pre_o, pre_a = set(bpy.data.objects), set(bpy.data.actions)
        bpy.ops.import_scene.gltf(filepath=path)
        self.objs = [o for o in bpy.data.objects if o not in pre_o]
        self.arm = next(o for o in self.objs if o.type == "ARMATURE")
        for o in list(self.objs):
            if o.type == "MESH":
                bpy.data.objects.remove(o, do_unlink=True)
                self.objs.remove(o)
        # Import may rename to Sword_Attack.001 when leftovers exist; index by canonical name.
        self.acts = {}
        for a in bpy.data.actions:
            if a in pre_a:
                continue
            key = _canon_act(a.name)
            # Prefer unsuffixed; otherwise keep the first seen
            if key not in self.acts or not _ACT_SUFFIX.search(a.name):
                self.acts[key] = a
        self.rest = {n: b.matrix_local.to_3x3() for n, b in self.arm.data.bones.items()}
        self.rest_head = {n: b.head_local.copy() for n, b in self.arm.data.bones.items()}
        self.need = _needed_src_bones()
        self.cache = {}
        self.cur = None
        sc.render.fps = MOCAP_FPS

    def _use(self, name):
        name = _canon_act(name)
        if self.cur == name:
            return
        ad = self.arm.animation_data or self.arm.animation_data_create()
        for t in list(ad.nla_tracks):
            ad.nla_tracks.remove(t)
        a = self.acts[name]
        ad.action = a
        if getattr(a, "slots", None):
            ad.action_slot = a.slots[0]
        self.cur = name

    def duration(self, name):
        return self.acts[_canon_act(name)].frame_range[1] / MOCAP_FPS

    def state(self, name, t):
        t = min(max(t, 0.0), self.duration(name))
        key = (_canon_act(name), int(round(t * MOCAP_FPS * 8)))
        if key in self.cache:
            return self.cache[key]
        self._use(name)
        f = t * MOCAP_FPS
        fi = int(f)
        bpy.context.scene.frame_set(fi, subframe=f - fi)
        pb = self.arm.pose.bones
        st = {
            "R": {n: pb[n].matrix.to_3x3().to_quaternion() for n in self.need},
            "hips": pb["DEF-hips"].head.copy(),
            "ank": min(pb["DEF-foot.L"].head.z, pb["DEF-foot.R"].head.z),
        }
        self.cache[key] = st
        return st

    def dispose(self):
        for o in list(self.objs):
            bpy.data.objects.remove(o, do_unlink=True)
        for a in list(self.acts.values()):
            bpy.data.actions.remove(a)
        for m in list(bpy.data.materials):
            if m.users == 0:
                bpy.data.materials.remove(m)
        for im in list(bpy.data.images):
            if im.users == 0:
                bpy.data.images.remove(im)
        for me in list(bpy.data.meshes):
            if me.users == 0:
                bpy.data.meshes.remove(me)
        for ar in list(bpy.data.armatures):
            if ar.users == 0:
                bpy.data.armatures.remove(ar)


def _blend(a, b, w):
    return {
        "R": {n: a["R"][n].slerp(b["R"][n], w) for n in a["R"]},
        "hips": a["hips"].lerp(b["hips"], w),
        "ank": a["ank"] + (b["ank"] - a["ank"]) * w,
    }


def _comp_state(src, segs, t, xf):
    def at(i):
        act, s0, s1, d0, d1 = segs[i]
        return src.state(act, s0 + (t - d0) / (d1 - d0) * (s1 - s0))

    i = len(segs) - 1
    for k, s in enumerate(segs):
        if t < s[4] or k == len(segs) - 1:
            i = k
            break
    st = at(i)
    if i > 0 and t < segs[i][3] + xf / 2:
        w = (t - (segs[i][3] - xf / 2)) / xf
        st = _blend(at(i - 1), st, min(max(w, 0.0), 1.0))
    elif i < len(segs) - 1 and t > segs[i][4] - xf / 2:
        w = (t - (segs[i][4] - xf / 2)) / xf
        st = _blend(st, at(i + 1), min(max(w, 0.0), 1.0))
    return st


class _Target:
    def __init__(self, arm_obj):
        self.obj = arm_obj
        bones = arm_obj.data.bones
        self.order = [b.name for b in bones]
        self.parent = {b.name: (b.parent.name if b.parent else None) for b in bones}
        self.R = {b.name: b.matrix_local.to_3x3() for b in bones}
        self.H = {b.name: b.head_local.copy() for b in bones}
        self.rest_dir = {b.name: (b.tail_local - b.head_local) for b in bones}

    def level_hand(self, S, Rw, grip_up):
        R = Rw @ self.R["hand." + S].inverted()
        d = (R @ self.rest_dir["hand." + S]).normalized()
        u = R @ grip_up[S]
        up = u - d * u.dot(d)
        tz = Vector((0, 0, 1)) - d * d.z
        if up.length < 1e-6 or tz.length < 1e-6:
            return Rw
        return Matrix.Rotation(atan2(d.dot(up.cross(tz)), up.dot(tz)), 3, d) @ Rw


def _arm_u(src, tgt, st, o):
    """Source arm directions expressed in the (source) chest frame; the mean over a clip is the neutral for 'base' arms."""
    W = _deroll(src, st) if o.get("deroll") else _I3
    Dc = _chest_delta(src, st, W)
    out = {}
    for S in ("L", "R"):
        for tb, sb, _ in SRC_ARM:
            ds = (W @ st["R"][sb + "." + S].to_matrix()) @ _Y
            out[tb + "." + S] = Dc.inverted() @ ds
    return out


def _deroll(src, st):
    m = st["R"]["DEF-hips"].to_matrix() @ src.rest["DEF-hips"].inverted()
    return Matrix.Rotation(-atan2(m[2][1], m[1][1]), 3, "X")


def _chest_delta(src, st, W):
    a, b = SRC_CHEST
    qa = (st["R"][a].to_matrix() @ src.rest[a].inverted()).to_quaternion()
    qb = (st["R"][b].to_matrix() @ src.rest[b].inverted()).to_quaternion()
    return W @ qa.slerp(qb, 0.5).to_matrix()


def _quat_twist_around(q, axis):
    """Extract the twist component of quaternion q about unit axis (radians, signed along axis)."""
    n = axis.normalized()
    v = Vector((q.x, q.y, q.z))
    proj = n * v.dot(n)
    qtw = Quaternion((q.w, proj.x, proj.y, proj.z))
    if qtw.magnitude < 1e-8:
        return 0.0
    qtw.normalize()
    ang = qtw.angle
    if qtw.axis.dot(n) < 0:
        ang = -ang
    return ang


def _swing_twist_angle(src_mat, src_rest, W):
    """Signed twist of source bone around its animated Y, after removing the swing from rest → anim."""
    src_w = W @ src_mat
    src_r = W @ src_rest
    d0 = (src_r @ _Y).normalized()
    d1 = (src_w @ _Y).normalized()
    swing = d0.rotation_difference(d1).to_matrix()
    Dw = src_w @ src_r.inverted()
    return _quat_twist_around((swing.inverted() @ Dw).to_quaternion(), d1)


def _orient_arm(tgt_rest, direction, twist_rad):
    """World bone matrix: Y aligned to direction, then roll twist_rad around that axis."""
    d = direction.normalized()
    R = (tgt_rest @ _Y).rotation_difference(d).to_matrix() @ tgt_rest
    if abs(twist_rad) < 1e-8:
        return R
    return Matrix.Rotation(twist_rad, 3, d) @ R


def _solve(src, tgt, st, o, ubar, AIM, grip_up, xy_mean, kscale):
    W = _deroll(src, st) if o.get("deroll") else _I3
    neutral_h = o.get("hips_neutral")
    neutral_t = o.get("torso_neutral")
    arms_mode = o["arms"]

    def Dw(sb):
        return W @ (st["R"][sb].to_matrix() @ src.rest[sb].inverted())

    Rw = {}
    Rw["Hips"] = (_I3 if neutral_h else Dw(SRC_TORSO["Hips"])) @ tgt.R["Hips"]
    for tb in ("Spine", "Neck", "Head"):
        Rw[tb] = (_I3 if neutral_t else Dw(SRC_TORSO[tb])) @ tgt.R[tb]
    Dc = _I3 if neutral_t else _chest_delta(src, st, W)
    Rw["Chest"] = Dc @ tgt.R["Chest"]
    for S in ("L", "R"):
        Rw["shoulder." + S] = (_I3 if neutral_t else Dw("DEF-shoulder." + S)) @ tgt.R["shoulder." + S]
        for tb, sb in SRC_LEG:
            Rw[tb + "." + S] = Dw(sb + "." + S) @ tgt.R[tb + "." + S]
        for tb, sb, key in SRC_ARM:
            name = tb + "." + S
            src_mat = st["R"][sb + "." + S].to_matrix()
            ds = (W @ src_mat) @ _Y
            if arms_mode == "base":
                u = Dc.inverted() @ ds if not neutral_t else ds
                d = Dc @ (Vector(AIM[S][key]).normalized() + o["k"] * (u - ubar[name])).normalized()
                Rw[name] = (tgt.R[name] @ _Y).rotation_difference(d).to_matrix() @ tgt.R[name]
            elif arms_mode in ("dir", "twist"):
                # Chest-relative: keeps gun/sword arcs on the facing body when hips are neutralized.
                if neutral_t:
                    d = ds
                else:
                    d = Dc @ (_chest_delta(src, st, W).inverted() @ ds)
                tw = 0.0
                if arms_mode == "twist":
                    tw = _swing_twist_angle(src_mat, src.rest[sb + "." + S], W)
                    tw *= float(o.get("twist_k", 1.0))
                Rw[name] = _orient_arm(tgt.R[name], d, tw)
            else:
                raise ValueError("unknown arms mode: " + arms_mode)
        if o.get("level", True):
            Rw["hand." + S] = tgt.level_hand(S, Rw["hand." + S], grip_up)

    sh = st["hips"]
    dh = Vector(((sh.x - xy_mean[0]) * kscale, (sh.y - xy_mean[1]) * kscale, 0.0))
    if o.get("hips_neutral"):
        dh = Vector((0, 0, 0))
    mode = o.get("hips", "mimic")
    if mode == "mimic":
        dh.z = (sh.z - src.rest_head["DEF-hips"].z) * kscale

    def fk(dz):
        pos = {"Hips": tgt.H["Hips"] + Vector((dh.x, dh.y, dh.z + dz))}
        for b in tgt.order:
            p = tgt.parent[b]
            if p is None:
                continue
            pos[b] = pos[p] + Rw[p] @ (tgt.R[p].inverted() @ (tgt.H[b] - tgt.H[p]))
        return pos

    if mode in ("mimic", "ground") and not o.get("hips_neutral"):
        pos = fk(0.0)
        tank = min(pos["foot.L"].z, pos["foot.R"].z)
        rest_a = tgt.H["foot.L"].z
        if mode == "ground":
            want = rest_a
        else:
            want = rest_a + (st["ank"] - src.rest_head["DEF-foot.L"].z) * kscale
        # D5: land phase — plant a touch deeper so jump apex→ground reads as weight, not float.
        if mode == "ground" and o.get("land_sink") and st.get("_jump_phase") == "land":
            want -= float(o["land_sink"])
        dh.z += want - tank
    return Rw, dh


def _basis(tgt, Rw, dh):
    out = {}
    for b in tgt.order:
        p = tgt.parent[b]
        if p is None:
            B = tgt.R[b].inverted() @ Rw[b]
        else:
            B = (tgt.R[p].inverted() @ tgt.R[b]).inverted() @ Rw[p].inverted() @ Rw[b]
        out[b] = B.to_quaternion().normalized()
    return out, tgt.R["Hips"].inverted() @ dh


def _tag_jump_phase(segs, t):
    """Label Jump segment for land_sink (segs order: Start, Loop, Land)."""
    if len(segs) < 3:
        return None
    if t >= segs[2][3]:
        return "land"
    if t >= segs[1][3]:
        return "loop"
    return "start"


def _retarget_clip(src, tgt, name, o, AIM, grip_up, new_action):
    xf = o.get("xf", 0.1)
    n, step = o["n"], o.get("step", 1)
    segs = o["segs"]
    frames = list(range(0, n + 1, step))
    if frames[-1] != n:
        frames.append(n)
    states = []
    for f in frames:
        t = f / MOCAP_FPS
        st = _comp_state(src, segs, t, xf)
        if name == "Jump":
            st = dict(st)
            st["_jump_phase"] = _tag_jump_phase(segs, t)
        states.append(st)
    body = states[:-1] if o.get("loop") else states
    kscale = (tgt.H["Hips"].z - tgt.H["foot.L"].z) / (src.rest_head["DEF-hips"].z - src.rest_head["DEF-foot.L"].z)
    xy_mean = (sum(s["hips"].x for s in body) / len(body), sum(s["hips"].y for s in body) / len(body))
    ubar = {}
    if o["arms"] == "base":
        us = [_arm_u(src, tgt, s, o) for s in body]
        for key in us[0]:
            m = Vector((0, 0, 0))
            for u in us:
                m += u[key]
            ubar[key] = m / len(us)
    old = bpy.data.actions.get(name)
    if old:
        bpy.data.actions.remove(old)
    act = new_action(name)
    pb = tgt.obj.pose.bones
    prev = {}
    dots = []
    for f, st in zip(frames, states):
        Rw, dh = _solve(src, tgt, st, o, ubar, AIM, grip_up, xy_mean, kscale)
        if o["arms"] in ("dir", "twist") and name in ("Aim", "Melee"):
            W = _deroll(src, st) if o.get("deroll") else _I3
            Dc = _I3 if o.get("torso_neutral") else _chest_delta(src, st, W)
            for S in ("R",):
                for tb, sb, _ in SRC_ARM:
                    ds = (W @ st["R"][sb + "." + S].to_matrix()) @ _Y
                    if o.get("torso_neutral"):
                        want = ds
                    else:
                        want = Dc @ (_chest_delta(src, st, W).inverted() @ ds)
                    got = Rw[tb + "." + S] @ _Y
                    dots.append(want.normalized().dot(got.normalized()))
        qs, loc = _basis(tgt, Rw, dh)
        for b in tgt.order:
            q = qs[b]
            if b in prev and prev[b].dot(q) < 0:
                q = -q
            prev[b] = q
            p = pb[b]
            p.rotation_mode = "QUATERNION"
            p.rotation_quaternion = q
            p.keyframe_insert("rotation_quaternion", frame=1 + f)
        pb["Hips"].location = loc
        pb["Hips"].keyframe_insert("location", frame=1 + f)
    act.frame_range = (1, 1 + n)
    if dots:
        print("mocap %s arm dir mean_dot=%.4f min=%.4f" % (name, sum(dots) / len(dots), min(dots)))
    return act


# clip name -> options. Times are seconds; segs = (mocap action, src t0, src t1, out t0, out t1)
# mocap-upgrade (Gantz:O combat pace): Sprint instead of Jog; crop Roll/Sword to snappy windows;
# Jump air≈0.62s + land≈0.43s vs JUMP physics (~0.7s hang); Melee≈0.58s matches swingPh; Aim from
# Pistol_Idle mid-hold (micro-breath) instead of a frozen Aim_Neutral pose.
MOCAP_PLAN = {
    "Idle": dict(segs=[("Idle_Loop", 0.0, 2.5, 0.0, 2.0)], n=60, step=2, loop=True, hips="mimic", arms="base", k=0.42),
    "Run": dict(segs=[("Sprint_Loop", 0.0, 0.6667, 0.0, 0.55)], n=16, loop=True, hips="mimic", arms="base", k=0.55),
    "Jump": dict(
        segs=[
            ("Jump_Start", 0.12, 0.85, 0.0, 0.42),
            ("Jump_Loop", 0.0, 0.4, 0.42, 0.62),
            ("Jump_Land", 0.05, 0.7, 0.62, 1.05),
        ],
        n=32,
        hips="ground",
        arms="base",
        k=0.55,
        xf=0.1,
        land_sink=0.045,
    ),
    # Crop energetic middle of Roll; deroll so gameplay can spin the human root.
    "Dodge": dict(segs=[("Roll", 0.08, 0.95, 0.0, 0.45)], n=14, hips="fixed", deroll=True, arms="base", k=0.55),
    # Wind + cut only (skip long recovery) — sword arc stays chest-relative (D4 twist).
    "Melee": dict(
        segs=[("Sword_Attack", 0.22, 0.95, 0.0, 0.58)],
        n=18,
        hips_neutral=True,
        arms="twist",
        level=False,
        twist_k=1.15,
    ),
    "Hit": dict(segs=[("Hit_Chest", 0.0, 0.33, 0.0, 0.28)], n=8, hips_neutral=True, arms="base", k=0.85),
    # Breathing gun hold from Pistol_Idle; level_hand keeps Gantz grip vertical after twist.
    "Aim": dict(
        segs=[("Pistol_Idle_Loop", 0.3, 0.5, 0.0, 0.2)],
        n=6,
        hips_neutral=True,
        torso_neutral=True,
        arms="twist",
        level=True,
        twist_k=1.05,
    ),
    # feelfix: Walk for backpedal (no reverse-Sprint moonwalk); Knockdown from Death fall.
    "Walk": dict(segs=[("Walk_Loop", 0.0, 1.333, 0.0, 1.0)], n=30, loop=True, hips="mimic", arms="base", k=0.4),
    "Knockdown": dict(segs=[("Death01", 0.05, 0.95, 0.0, 0.75)], n=22, hips_neutral=True, arms="base", k=0.55),
}


def retarget_mocap(arm_obj, AIM, grip_up, new_action, plan=None):
    if not os.path.exists(MOCAP_FILE):
        print("mocap: source missing, keeping hand-keyed clips:", MOCAP_FILE)
        return False
    pref = bpy.context.preferences.edit
    old_interp = pref.keyframe_new_interpolation_type
    pref.keyframe_new_interpolation_type = "LINEAR"
    src = MocapSrc(MOCAP_FILE)
    plan = plan or MOCAP_PLAN
    need_acts = sorted({seg[0] for o in plan.values() for seg in o["segs"]})
    miss = [n for n in need_acts if n not in src.acts]
    if miss:
        have = sorted(src.acts)
        src.dispose()
        pref.keyframe_new_interpolation_type = old_interp
        print("mocap: missing actions", miss, "have", have)
        return False
    tgt = _Target(arm_obj)
    done = []
    try:
        for name, o in plan.items():
            _retarget_clip(src, tgt, name, o, AIM, grip_up, new_action)
            done.append(name)
    finally:
        src.dispose()
        pref.keyframe_new_interpolation_type = old_interp
    print("mocap retargeted:", done, "from", os.path.basename(MOCAP_FILE))
    return True
