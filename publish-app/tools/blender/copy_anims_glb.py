"""Copy glTF animations from a source GLB onto a same-rig target GLB (stdlib only).

Rebuilds the destination BIN without old animation bufferViews, then appends source clips.
Keeps mesh/skin/material binary intact. Used when Blender 5.3 cannot re-import the target.

Usage:
  py -3 tools/blender/copy_anims_glb.py SRC.glb DST.glb [OUT.glb]
"""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path


def read_glb(path: Path):
    data = path.read_bytes()
    assert data[:4] == b"glTF", path
    _ver, length = struct.unpack_from("<II", data, 4)
    c0_len, c0_type = struct.unpack_from("<I4s", data, 12)
    assert c0_type == b"JSON"
    js = json.loads(data[20 : 20 + c0_len].decode("utf-8"))
    off = 20 + c0_len
    blob = b""
    if off < length:
        c1_len, c1_type = struct.unpack_from("<I4s", data, off)
        assert c1_type == b"BIN\x00"
        blob = data[off + 8 : off + 8 + c1_len]
    return js, bytearray(blob)


def write_glb(path: Path, js: dict, blob: bytes):
    raw = json.dumps(js, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    pad_j = (4 - (len(raw) % 4)) % 4
    raw = raw + (b" " * pad_j)
    pad_b = (4 - (len(blob) % 4)) % 4
    blob = blob + (b"\x00" * pad_b)
    total = 12 + 8 + len(raw) + 8 + len(blob)
    out = bytearray()
    out += struct.pack("<4sII", b"glTF", 2, total)
    out += struct.pack("<I4s", len(raw), b"JSON")
    out += raw
    out += struct.pack("<I4s", len(blob), b"BIN\x00")
    out += blob
    path.write_bytes(out)
    return len(out)


def node_name_map(js):
    return {n.get("name", "node_%d" % i): i for i, n in enumerate(js.get("nodes", []))}


def anim_accessor_ids(js):
    ids = set()
    for anim in js.get("animations") or []:
        for samp in anim.get("samplers") or []:
            ids.add(samp["input"])
            ids.add(samp["output"])
    return ids


def strip_anims_rebuild(js, blob):
    """Drop animations and rebuild BIN without their bufferViews/accessors."""
    drop_acc = anim_accessor_ids(js)
    drop_bv = set()
    for ai in drop_acc:
        acc = js["accessors"][ai]
        if "bufferView" in acc:
            drop_bv.add(acc["bufferView"])

    # Remap surviving accessors / bufferViews
    old_bvs = js.get("bufferViews") or []
    old_accs = js.get("accessors") or []
    new_blob = bytearray()
    bv_map = {}
    new_bvs = []
    for i, bv in enumerate(old_bvs):
        if i in drop_bv:
            continue
        while len(new_blob) % 4:
            new_blob.append(0)
        off = bv.get("byteOffset", 0)
        length = bv["byteLength"]
        nbv = dict(bv)
        nbv["byteOffset"] = len(new_blob)
        nbv["buffer"] = 0
        new_blob.extend(blob[off : off + length])
        bv_map[i] = len(new_bvs)
        new_bvs.append(nbv)

    acc_map = {}
    new_accs = []
    for i, acc in enumerate(old_accs):
        if i in drop_acc:
            continue
        na = dict(acc)
        if "bufferView" in na:
            na["bufferView"] = bv_map[na["bufferView"]]
        acc_map[i] = len(new_accs)
        new_accs.append(na)

    def remap_acc_ref(obj, key):
        if key in obj and obj[key] in acc_map:
            obj[key] = acc_map[obj[key]]

    # meshes
    for mesh in js.get("meshes") or []:
        for prim in mesh.get("primitives") or []:
            attrs = prim.get("attributes") or {}
            for k, v in list(attrs.items()):
                if v in acc_map:
                    attrs[k] = acc_map[v]
                else:
                    raise RuntimeError("mesh attr lost accessor %s=%s" % (k, v))
            if "indices" in prim:
                remap_acc_ref(prim, "indices")
            for t in prim.get("targets") or []:
                for k, v in list(t.items()):
                    t[k] = acc_map[v]
    # skins
    for skin in js.get("skins") or []:
        remap_acc_ref(skin, "inverseBindMatrices")
    # nodes with sparse? ignore
    # extras accessors on images? skip

    js["bufferViews"] = new_bvs
    js["accessors"] = new_accs
    js["animations"] = []
    js["buffers"] = [{"byteLength": len(new_blob)}]
    return js, new_blob


def copy_anims(src_path: Path, dst_path: Path, out_path: Path):
    s_js, s_bin = read_glb(src_path)
    d_js, d_bin = read_glb(dst_path)
    d_js, d_bin = strip_anims_rebuild(d_js, d_bin)
    d_nodes = node_name_map(d_js)
    anims = s_js.get("animations") or []
    if not anims:
        raise SystemExit("source has no animations")

    new_anims = []
    for anim in anims:
        samplers = []
        channels = []

        def clone_acc(ai):
            acc = dict(s_js["accessors"][ai])
            bv_i = acc["bufferView"]
            bv = dict(s_js["bufferViews"][bv_i])
            off = bv.get("byteOffset", 0)
            length = bv["byteLength"]
            while len(d_bin) % 4:
                d_bin.append(0)
            new_off = len(d_bin)
            d_bin.extend(s_bin[off : off + length])
            bv["byteOffset"] = new_off
            bv["buffer"] = 0
            d_js.setdefault("bufferViews", []).append(bv)
            acc["bufferView"] = len(d_js["bufferViews"]) - 1
            # drop sparse if any
            acc.pop("sparse", None)
            d_js.setdefault("accessors", []).append(acc)
            return len(d_js["accessors"]) - 1

        for samp in anim.get("samplers", []):
            samplers.append(
                {
                    "input": clone_acc(samp["input"]),
                    "output": clone_acc(samp["output"]),
                    "interpolation": samp.get("interpolation", "LINEAR"),
                }
            )
        for ch in anim.get("channels", []):
            tgt = dict(ch["target"])
            s_ni = tgt.get("node")
            if s_ni is None:
                continue
            name = s_js["nodes"][s_ni].get("name")
            if name not in d_nodes:
                print("skip channel missing node", name)
                continue
            tgt["node"] = d_nodes[name]
            channels.append({"sampler": ch["sampler"], "target": tgt})
        if not channels:
            print("skip empty anim", anim.get("name"))
            continue
        new_anims.append({"name": anim.get("name", "Anim"), "samplers": samplers, "channels": channels})

    d_js["animations"] = new_anims
    d_js["buffers"] = [{"byteLength": len(d_bin)}]
    size = write_glb(out_path, d_js, bytes(d_bin))
    print(
        "copied",
        [a["name"] for a in new_anims],
        "from",
        src_path.name,
        "onto",
        dst_path.name,
        "->",
        str(out_path),
        size,
        "budget_ok" if size <= 1572864 else "OVER_BUDGET",
    )


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    src = Path(sys.argv[1])
    dst = Path(sys.argv[2])
    out = Path(sys.argv[3]) if len(sys.argv) > 3 else dst
    copy_anims(src, dst, out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
