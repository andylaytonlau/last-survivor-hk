"""Send Python files to Blender through the MCP addon socket (localhost:9876).

Usage: py -3 tools/blender/mcp_run.py [--set NAME=value ...] file1.py [file2.py ...]
Files are concatenated and run as one script (put lib.py first). --set injects string globals.
Requires Blender open with the "MCP for Blender" addon server started.
Same wire protocol the blender-mcp server uses (execute_code).
"""
import json
import socket
import sys


def send(command, host="127.0.0.1", port=9876, timeout=1800):
    with socket.create_connection((host, port), timeout=10) as s:
        s.settimeout(timeout)
        s.sendall(json.dumps(command).encode("utf-8"))
        buf = b""
        while True:
            chunk = s.recv(65536)
            if not chunk:
                break
            buf += chunk
            try:
                return json.loads(buf.decode("utf-8"))
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue
    raise RuntimeError("connection closed before a full reply")


def main():
    args = sys.argv[1:]
    prelude = ""
    files = []
    i = 0
    while i < len(args):
        if args[i] == "--set":
            k, v = args[i + 1].split("=", 1)
            prelude += "%s = %r\n" % (k, v)
            i += 2
        else:
            files.append(args[i])
            i += 1
    if not files:
        print(__doc__)
        return 2
    code = prelude
    for path in files:
        with open(path, encoding="utf-8") as f:
            code += "\n" + f.read()
    reply = send({"type": "execute_code", "params": {"code": code}})
    res = reply.get("result")
    if isinstance(res, dict) and "result" in res:
        print(res["result"])
        if not res.get("executed", True):
            print(json.dumps(reply, ensure_ascii=False, indent=2))
    else:
        print(json.dumps(reply, ensure_ascii=False, indent=2))
    return 0 if reply.get("status") == "success" else 1


if __name__ == "__main__":
    sys.exit(main())
