"""Seam-based UV layout for the fitted base body (v06): one island each for head, torso, arms, legs; hands + details via smart project.

Concatenate after matte.py (needs np, bpy, bmesh, math, Vector). Called from matte.unwrap() while the mesh is in edit mode.
Seams = bone-label boundaries (head / torso / arm L,R / hand L,R / leg L,R) plus cuts that open each tube into a disc:
head back line, torso back line to the crotch, armhole-to-back cuts, arm underside, leg inner side.
The head island is then replaced by a spherical (sinusoidal) projection so the face has uniform texel density.
"""
import heapq

from mathutils.bvhtree import BVHTree

HEAD_UV_CENTER = (0.0, -0.012, 1.63)
_ARM_AXIS = np.array([(0.192, -0.010, 1.378), (0.312, -0.010, 1.118), (0.388, -0.075, 0.900)])
_LEG_AXIS = np.array([(0.098, 0.0, 0.90), (0.133, 0.006, 0.505), (0.177, 0.060, 0.105)])


def _labels(body_w, n):
    """0 head, 1 torso, 2/3 arm L/R, 4/5 hand L/R, 6/7 leg L/R (dominant bone per vertex)."""
    names, idx, _w = body_w

    def lab_of(name):
        if name in ("Head", "Neck"):
            return 0
        side = 1 if name.endswith(".R") else 0
        base = name.split(".")[0]
        if base in ("upperArm", "lowerArm"):
            return 2 + side
        if base == "hand":
            return 4 + side
        if base in ("upperLeg", "lowerLeg", "foot"):
            return 6 + side
        return 1

    table = np.array([lab_of(nm) for nm in names])
    return table[np.asarray(idx)[:n, 0]]


def _adjacency(bm, co, n_faces, n_verts):
    adj = [dict() for _ in range(n_verts)]
    for f in bm.faces[:n_faces]:
        vs = [v.index for v in f.verts]
        for a, b in zip(vs, vs[1:] + vs[:1]):
            if a < n_verts and b < n_verts:
                d = float(np.linalg.norm(co[a] - co[b]))
                adj[a][b] = d
                adj[b][a] = d
    return adj


def _smooth_labels(lab, adj, iters=3):
    lab = lab.copy()
    for _ in range(iters):
        new = lab.copy()
        for i, nb in enumerate(adj):
            if not nb:
                continue
            cnt = np.bincount([lab[j] for j in nb], minlength=8)
            top = int(cnt.argmax())
            if top != lab[i] and cnt[top] * 2 > len(nb):
                new[i] = top
        lab = new
    return lab


def _dijkstra(adj, src, targets, allowed, pen):
    targets = set(int(t) for t in targets)
    dist = {int(src): 0.0}
    prev = {}
    heap = [(0.0, int(src))]
    while heap:
        d, u = heapq.heappop(heap)
        if u in targets:
            path = [u]
            while path[-1] in prev:
                path.append(prev[path[-1]])
            return path[::-1]
        if d > dist.get(u, 1e18):
            continue
        for v, ln in adj[u].items():
            if not allowed[v]:
                continue
            nd = d + ln * 0.5 * (pen[u] + pen[v])
            if nd < dist.get(v, 1e18):
                dist[v] = nd
                prev[v] = u
                heapq.heappush(heap, (nd, v))
    return []


def _axis_offset(co, axis, u_in):
    """Signed offset of each point from the nearest point on the polyline `axis`, measured along u_in."""
    out = np.zeros(len(co))
    best = np.full(len(co), 1e9)
    for a, b in zip(axis[:-1], axis[1:]):
        ab = b - a
        t = np.clip(((co - a) @ ab) / (ab @ ab), 0.0, 1.0)
        q = a + np.outer(t, ab)
        d = np.linalg.norm(co - q, axis=1)
        m = d < best
        best[m] = d[m]
        out[m] = ((co - q) @ u_in)[m]
    return out


def _mark_path(bm, path):
    n = 0
    for a, b in zip(path[:-1], path[1:]):
        va, vb = bm.verts[a], bm.verts[b]
        for e in va.link_edges:
            if e.other_vert(va) == vb:
                e.seam = True
                n += 1
                break
    return n


def mark_body_seams(bm, n_faces, n_verts, lab):
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    co = np.array([v.co[:] for v in bm.verts[:n_verts]])
    adj = _adjacency(bm, co, n_faces, n_verts)
    lab[:] = _smooth_labels(lab, adj)
    for e in bm.edges:
        e.seam = False
    count = 0
    for f in bm.faces[:n_faces]:
        for e in f.edges:
            a, b = e.verts[0].index, e.verts[1].index
            if a < n_verts and b < n_verts and lab[a] != lab[b] and not e.seam:
                e.seam = True
                count += 1
    ones = np.ones(n_verts)

    def region(*ls):
        return np.isin(lab, ls)

    def touching(own, other):
        out = np.zeros(n_verts, bool)
        for i in np.where(np.isin(lab, own))[0]:
            if any(np.isin(lab[j], other) for j in adj[i]):
                out[i] = True
        return out

    def cut(src, dst, allowed, pen=ones):
        nonlocal count
        path = _dijkstra(adj, src, dst, allowed, pen)
        if not path:
            print("seam path failed", src, dst)
            return []
        count += _mark_path(bm, path)
        return path

    ys = co[:, 1]
    # head: crown -> back of the neck opening
    head = region(0)
    if head.any():
        hi = np.where(head)[0]
        crown = hi[np.argmax(co[hi, 2])]
        low = hi[co[hi, 2] < co[hi, 2].min() + 0.012]
        neck_back = low[np.argmax(ys[low])]
        pen = 1.0 + 15.0 * np.clip(0.06 - ys, 0.0, None)
        cut(crown, [neck_back], head, pen)

    # torso: neck back -> crotch, then every armhole to that back line
    torso = region(1)
    back_line = []
    if torso.any():
        ti = np.where(torso)[0]
        top = ti[co[ti, 2] > co[ti, 2].max() - 0.02]
        start = top[np.argmax(ys[top])]
        crotch_c = ti[np.abs(co[ti, 0]) < 0.05]
        end = crotch_c[np.argmin(co[crotch_c, 2])]
        pen = 1.0 + 15.0 * np.clip(0.05 - ys, 0.0, None)
        back_line = cut(start, [end], torso, pen)
        if back_line:
            for arm in (2, 3):
                hole = np.where(touching([1], [arm]))[0]
                if len(hole):
                    s = hole[np.argmax(ys[hole])]
                    cut(s, back_line, torso)

    # arms: armpit -> inner wrist
    for arm, hand in ((2, 4), (3, 5)):
        reg = region(arm)
        if not reg.any():
            continue
        sh = np.where(touching([arm], [1]))[0]
        wr = np.where(touching([arm], [hand]))[0]
        if not len(sh) or not len(wr):
            continue
        absco = co.copy()
        absco[:, 0] = np.abs(absco[:, 0])
        u_in = np.array([-0.91, 0.0, -0.42])
        off = _axis_offset(absco, _ARM_AXIS, u_in)
        pen = 1.0 + 40.0 * np.clip(0.03 - off, 0.0, None)
        s = sh[np.argmin(co[sh, 2])]
        e = wr[np.argmin(np.abs(co[wr, 0]))]
        cut(s, [e], reg, pen)

    # legs: inner thigh at the root -> sole
    for leg in (6, 7):
        reg = region(leg)
        if not reg.any():
            continue
        li = np.where(reg)[0]
        rt = np.where(touching([leg], [1]))[0]
        if not len(rt):
            continue
        absco = co.copy()
        absco[:, 0] = np.abs(absco[:, 0])
        u_in = np.array([-1.0, 0.0, 0.0])
        off = _axis_offset(absco, _LEG_AXIS, u_in)
        pen = 1.0 + 40.0 * np.clip(0.04 - off, 0.0, None)
        s = rt[np.argmin(np.abs(co[rt, 0]))]
        e = li[np.argmin(co[li, 2] + 0.5 * np.abs(np.abs(co[li, 0]) - 0.15))]
        cut(s, [e], reg, pen)
    return count


def _face_groups(bm, n_faces):
    seen = set()
    groups = []
    for f0 in bm.faces[:n_faces]:
        if f0.index in seen:
            continue
        seen.add(f0.index)
        stack = [f0]
        g = []
        while stack:
            f = stack.pop()
            g.append(f)
            for e in f.edges:
                if e.seam:
                    continue
                for f2 in e.link_faces:
                    if f2.index < n_faces and f2.index not in seen:
                        seen.add(f2.index)
                        stack.append(f2)
        groups.append(g)
    return groups


def _select(mesh_obj, bm, faces):
    for f in bm.faces:
        f.select_set(False)
    for f in faces:
        f.select_set(True)
    bm.select_flush(True)
    bmesh.update_edit_mesh(mesh_obj.data)


def unwrap_body(mesh_obj, n_body_faces, n_body_verts, body_w):
    """Edit mode: mark seams, unwrap body islands, project the head, smart-project hands + detail faces."""
    ts = bpy.context.tool_settings
    ts.mesh_select_mode = (False, False, True)
    ts.use_uv_select_sync = False
    bm = bmesh.from_edit_mesh(mesh_obj.data)
    lab = _labels(body_w, n_body_verts)
    n = mark_body_seams(bm, n_body_faces, n_body_verts, lab)
    groups = _face_groups(bm, n_body_faces)
    print("seam edges", n, "body islands", len(groups))
    keep = bm.faces.layers.int.get("keepuv")
    hands, head, bodyg = [], [], []
    for g in groups:
        c = np.mean([f.calc_center_median()[:] for f in g], axis=0)
        vl = np.bincount([lab[v.index] for f in g for v in f.verts if v.index < n_body_verts], minlength=8)
        if abs(c[0]) > 0.36 and c[2] < 0.97:
            hands.append(g)
        elif vl.argmax() == 0:
            head.append(g)
        else:
            bodyg.append(g)

    _select(mesh_obj, bm, [f for g in bodyg + head for f in g])
    bpy.ops.uv.unwrap(method="ANGLE_BASED", fill_holes=True, margin=0.003)

    bm = bmesh.from_edit_mesh(mesh_obj.data)
    bm.faces.ensure_lookup_table()
    sp = [f for g in hands for f in g]
    sp += [f for f in bm.faces[n_body_faces:] if keep is None or f[keep] == 0]
    if sp:
        _select(mesh_obj, bm, sp)
        bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.004, area_weight=0.7, correct_aspect=True, scale_to_bounds=False)

    bm = bmesh.from_edit_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    uvl = bm.loops.layers.uv.verify()
    cen = Vector(HEAD_UV_CENTER)
    bvh = BVHTree.FromPolygons([v.co[:] for v in bm.verts[:n_body_verts]], [tuple(v.index for v in f.verts) for f in bm.faces[:n_body_faces]])
    hidden = []
    head_faces = [bm.faces[f.index] for g in head for f in g]
    for f in head_faces:
        fc = f.calc_center_median()
        org = Vector((cen.x, cen.y, min(max(fc.z, 1.56), 1.63)))
        d = fc - org
        dist = d.length
        dn = d / dist
        # shoot from outside toward the face: the head mesh holds internal teeth/tongue/socket geometry that would fool an inside-out test
        hit = bvh.ray_cast(org + dn * (dist + 0.35), -dn, 0.35 - 0.004)
        if hit[0] is not None:
            hidden.append(f)
    hid = set(f.index for f in hidden)
    cx, cy, cz = HEAD_UV_CENTER
    for f in head_faces:
        if f.index in hid:
            continue
        fc = f.calc_center_median()
        thc = math.atan2(fc.x - cx, -(fc.y - cy))
        for lp in f.loops:
            p = lp.vert.co
            dx, dy, dz = p.x - cx, p.y - cy, p.z - cz
            th = math.atan2(dx, -dy)
            th = thc + ((th - thc + math.pi) % (2.0 * math.pi) - math.pi)
            phi = math.atan2(dz, math.hypot(dx, dy))
            lp[uvl].uv = (th * math.cos(phi), phi)
    bmesh.update_edit_mesh(mesh_obj.data)
    if hidden:
        _select(mesh_obj, bm, hidden)
        bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.004, area_weight=0.7, correct_aspect=True, scale_to_bounds=False)
    globals()["HIDDEN_FACES"] = set(hid)
    print("hidden head faces", len(hidden))

    bm = bmesh.from_edit_mesh(mesh_obj.data)
    _select(mesh_obj, bm, list(bm.faces))
