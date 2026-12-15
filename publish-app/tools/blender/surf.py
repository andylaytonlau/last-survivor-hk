"""Surface-projection helpers (v06): suit details are raycast onto the fitted base body (BVH) instead of lofted around analytic rings.

Everything returns standalone bmeshes (material_index = zone slot like lib.py) so Builder.add() can take them.
"""
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc
from mathutils.kdtree import KDTree


class Surf:
    def __init__(self, co, tris):
        self.co = np.asarray(co, dtype=np.float64)
        self.tris = np.asarray(tris, dtype=np.int64)
        self.verts = [Vector(c) for c in self.co]
        self.bvh = BVHTree.FromPolygons(self.verts, [tuple(int(i) for i in t) for t in self.tris])
        vn = np.zeros_like(self.co)
        fn = np.cross(self.co[self.tris[:, 1]] - self.co[self.tris[:, 0]], self.co[self.tris[:, 2]] - self.co[self.tris[:, 0]])
        for k in range(3):
            np.add.at(vn, self.tris[:, k], fn)
        self.vn = vn / np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)
        self.kd = KDTree(len(self.co))
        for i, c in enumerate(self.verts):
            self.kd.insert(c, i)
        self.kd.balance()

    def normal_at(self, loc, fi):
        t = self.tris[fi]
        w = poly_3d_calc([self.verts[i] for i in t], loc)
        n = Vector((0, 0, 0))
        for wi, i in zip(w, t):
            n += Vector(self.vn[i]) * wi
        return n.normalized()

    def cast(self, origin, direction, dist=2.0):
        d = Vector(direction).normalized()
        loc, nrm, fi, _ = self.bvh.ray_cast(Vector(origin), d, dist)
        if loc is None:
            return None
        n = self.normal_at(loc, fi)
        if n.dot(d) > 0:
            n = -n
        return loc, n

    def nearest(self, p):
        loc, nrm, fi, _ = self.bvh.find_nearest(Vector(p))
        if loc is None:
            return None
        return loc, self.normal_at(loc, fi)

    def center_xy(self, z, x=0.0, ydir=1.0):
        """mid-y of the torso/head cross-section at height z (column x)"""
        a = self.cast((x, -1.0, z), (0, 1, 0), 3.0)
        b = self.cast((x, 1.0, z), (0, -1, 0), 3.0)
        if a is None or b is None:
            return None
        return (a[0].y + b[0].y) * 0.5


def basis(axis):
    a = Vector(axis).normalized()
    ref = Vector((0, 1, 0)) if abs(a.y) < 0.9 else Vector((1, 0, 0))
    u = (ref - a * ref.dot(a)).normalized()
    v = a.cross(u).normalized()
    return a, u, v


def section(S, center, axis, n=16, off=0.0, ref=None, max_r=0.5):
    """Ray fan around `axis` from `center`; returns [(P + N*off, N)] (None-free).  ref: reference vector for angle 0 (default -Y side)."""
    a, u, v = basis(axis)
    if ref is not None:
        u = (Vector(ref) - a * Vector(ref).dot(a)).normalized()
        v = a.cross(u).normalized()
    out = []
    for i in range(n):
        ang = 2 * np.pi * i / n
        d = u * np.cos(ang) + v * np.sin(ang)
        h = S.cast(center, d, max_r)
        if h is None:
            h = S.nearest(Vector(center) + d * 0.05)
            P, N = h[0], h[1]
        else:
            P, N = h[0], -h[1]
        out.append((P + N * off, N))
    return out


def loft_rows(rows, mat=0, close=True, flip=False):
    """rows: list of rings [Vector]; faces between consecutive rings."""
    import bmesh
    bm = bmesh.new()
    vr = [[bm.verts.new(p) for p in row] for row in rows]
    n = len(rows[0])
    for r in range(len(vr) - 1):
        rng = range(n) if close else range(n - 1)
        for s in rng:
            s1 = (s + 1) % n
            q = [vr[r][s], vr[r][s1], vr[r + 1][s1], vr[r + 1][s]]
            if flip:
                q = q[::-1]
            f = bm.faces.new(q)
            f.material_index = mat
    bmesh_fix(bm)
    return bm


def bmesh_fix(bm):
    import bmesh
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])


def band(S, center, axis, half_w, height, n=14, mat=0, profile=(0.15, 1.0, 0.15), ref=None, offs0=0.002, taper=None):
    """Raised ring around a limb/torso section: 3 rows (centre row proud by `height`)."""
    a = Vector(axis).normalized()
    rows = []
    for k, sgn in enumerate((-1, 0, 1)):
        c = Vector(center) + a * (sgn * half_w)
        pts = section(S, c, a, n, 0.0, ref)
        rows.append([p + nn * (offs0 + height * profile[k]) for p, nn in pts])
    return loft_rows(rows, mat)


def band_rows(S, specs, axis, n=14, mat=0, ref=None, caps=False):
    """specs: [(center, offset)] along the axis -> general lofted collar/belt."""
    rows = []
    for c, off in specs:
        pts = section(S, c, axis, n, 0.0, ref)
        rows.append([p + nn * off for p, nn in pts])
    bm = loft_rows(rows, mat)
    if caps:
        import bmesh
        for r, flip in ((0, True), (len(rows) - 1, False)):
            vs = [bm.verts[r * len(rows[0]) + i] for i in range(len(rows[0]))]
            f = bm.faces.new(vs[::-1] if flip else vs)
            f.material_index = mat
        bmesh_fix(bm)
    return bm


def strip(pts, w, h, mat=0, w_end=0.45, lift=0.0008):
    """Ridge along a polyline of (P, N); triangular cross-section, tapered ends. Returns bmesh."""
    import bmesh
    bm = bmesh.new()
    n = len(pts)
    rows = []
    for i, (P, N) in enumerate(pts):
        T = (pts[min(i + 1, n - 1)][0] - pts[max(i - 1, 0)][0]).normalized()
        Sd = N.cross(T).normalized()
        k = 1.0
        if i == 0 or i == n - 1:
            k = w_end
        rows.append([P - Sd * w * k + N * lift, P + N * (h * k) + N * lift, P + Sd * w * k + N * lift])
    vr = [[bm.verts.new(p) for p in row] for row in rows]
    for r in range(n - 1):
        for s in range(2):
            f = bm.faces.new([vr[r][s], vr[r][s + 1], vr[r + 1][s + 1], vr[r + 1][s]])
            f.material_index = mat
    bmesh_fix(bm)
    return bm


def path(S, origins, dirs, dist=2.0, off=0.0):
    out = []
    for o, d in zip(origins, dirs):
        h = S.cast(o, d, dist)
        if h is not None:
            out.append((h[0] + h[1] * off, h[1]))
    return out


def basis_matrix(T, N):
    T = Vector(T).normalized()
    N = (Vector(N) - T * Vector(N).dot(T)).normalized()
    B = N.cross(T).normalized()
    return Matrix(((T.x, B.x, N.x), (T.y, B.y, N.y), (T.z, B.z, N.z)))


def place(bm, P, T, N, sink=0.0):
    """Move a bmesh built at the origin (x = along T, y = across, z = along N) onto the surface."""
    M = basis_matrix(T, N)
    for vt in bm.verts:
        vt.co = M @ vt.co + Vector(P) + Vector(N).normalized() * (-sink)
    return bm


def capsule_weights(co, tris, bones, kappa=7.0, iters=8, lam=0.5, top=4):
    """Radius-normalised capsule distance -> softmax weights, Laplacian-smoothed over the mesh, top-`top` influences.
    bones: name -> (head ndarray, tail ndarray, radius).  Returns (names, idx (N,top), w (N,top))."""
    names = list(bones)
    dn = np.zeros((len(co), len(names)))
    for j, n in enumerate(names):
        h, t, r = bones[n]
        ab = t - h
        u = np.clip(((co - h) @ ab) / max(ab @ ab, 1e-12), 0.0, 1.0)
        d = np.linalg.norm(co - (h + np.outer(u, ab)), axis=1)
        dn[:, j] = d / r
    w = np.exp(-kappa * (dn - dn.min(1, keepdims=True)))
    w /= w.sum(1, keepdims=True)
    a = np.concatenate([tris[:, 0], tris[:, 1], tris[:, 2]])
    b = np.concatenate([tris[:, 1], tris[:, 2], tris[:, 0]])
    cnt = np.bincount(a, minlength=len(co)) + np.bincount(b, minlength=len(co))
    cnt = np.maximum(cnt, 1).astype(float)
    for _ in range(iters):
        acc = np.zeros_like(w)
        np.add.at(acc, a, w[b])
        np.add.at(acc, b, w[a])
        w = (1 - lam) * w + lam * acc / cnt[:, None]
    idx = np.argsort(-w, axis=1)[:, :top]
    ww = np.take_along_axis(w, idx, axis=1)
    ww = ww / ww.sum(1, keepdims=True)
    return names, idx, ww


def apply_skin_weights(obj, arm_obj, vert_info, groups, n_body, body_w, surf):
    """Body vertices take the capsule weights; added detail vertices copy the nearest body vertex; parts tagged with exactly one bone are rigid."""
    names, idx, ww = body_w
    for n in [b.name for b in arm_obj.data.bones]:
        obj.vertex_groups.new(name=n)
    for i, (co, gid) in enumerate(vert_info):
        cands = groups.get(gid)
        if cands and len(cands) == 1:
            obj.vertex_groups[cands[0]].add([i], 1.0, "REPLACE")
            continue
        if i < n_body:
            bi = i
        else:
            _, bi, _ = surf.kd.find(Vector(co))
        for j, w in zip(idx[bi], ww[bi]):
            if w > 0.01:
                obj.vertex_groups[names[int(j)]].add([i], float(w), "REPLACE")
