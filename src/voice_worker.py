"""Persistent voice worker (v0.2.3). Line-delimited JSON on stdin/stdout.

Startup: import the installed voice worker, load its real weights through the same
loader functions used by media.py, and only then print {"event":"ready",...}.
Requests: {"cmd":"request","id":..., "dir":..., "kind":"synth|design|asr"}.
The existing batch script (media.py) runs in-process per request while the loaded
model objects stay cached in this process; it writes progress/result in request dir.
"""
import contextlib, functools, gc, io, json, os, runpy, sys, time, traceback
from pathlib import Path

CONFIG = json.loads(Path(sys.argv[1]).read_text("utf-8"))
HERE = Path(__file__).resolve().parent
MEDIA = HERE / "media.py"
STUDIO = Path(CONFIG["studio"])
ADAPTER = CONFIG["adapter"]
KIND = CONFIG.get("kind", "synth")
WEIGHTS = CONFIG.get("weights", "")
if not WEIGHTS or not Path(WEIGHTS).is_dir():
    raise SystemExit(f"voice weights directory not found: {WEIGHTS!r}")
sys.path.insert(0, str(STUDIO / "app"))
PROTO = sys.stdout
PROTO_REAL = sys.stdout


def emit(data):
    PROTO.write(json.dumps(data, ensure_ascii=True) + "\n")
    PROTO.flush()


def prepare():
    """Import worker code, cache real loaders, then actually load the weights."""
    t0 = time.monotonic()
    if KIND == "asr":
        import torch
        import worker_asr
        # The installed worker reads its module-global MODEL in main(); point that global at
        # the registered, fingerprint-matched directory for this process only.
        worker_asr.MODEL = Path(WEIGHTS)
        from qwen_asr import Qwen3ASRModel
        original = Qwen3ASRModel.from_pretrained
        loaded = [None]
        def one(*args, **kwargs):
            if loaded[0] is None:
                loaded[0] = original(*args, **kwargs)
            return loaded[0]
        Qwen3ASRModel.from_pretrained = staticmethod(one)
        # Same arguments as worker_asr.main(); only one load inside this process.
        one(str(worker_asr.MODEL), dtype=torch.bfloat16, device_map="cuda:0", max_new_tokens=512)
    else:
        import worker_tts as worker
        if ADAPTER == "voxcpm":
            worker.MODEL_VOX = Path(WEIGHTS)
            original = worker.load_vox
            cached = functools.cache(lambda: original())
            worker.load_vox = cached
            cached()
        else:
            if KIND == "design":
                worker.DESIGN_MODEL_QWEN = Path(WEIGHTS)
            else:
                worker.BASE_MODEL_QWEN = Path(WEIGHTS)
            original = worker.load_qwen
            cached = functools.cache(lambda stage="synth": original(stage))
            worker.load_qwen = cached
            cached("design" if KIND == "design" else "synth")
    return round(time.monotonic() - t0, 3)


def main():
    proto = PROTO
    try:
        init_s = prepare()
        emit({"event": "ready", "pid": os.getpid(), "init_s": init_s, "kind": KIND, "adapter": ADAPTER,
              "weights": WEIGHTS, "fingerprint": CONFIG.get("fingerprint", ""), "device": CONFIG.get("device", "")})
    except BaseException as e:
        emit({"event": "startup_error", "message": str(e), "detail": traceback.format_exc(limit=4)})
        return 1
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
        except Exception as e:
            emit({"event": "protocol_error", "message": str(e)})
            continue
        if cmd.get("cmd") == "shutdown":
            try:
                gc.collect()
                gc.collect()
            except Exception:
                pass
            emit({"event": "bye"})
            return 0
        if cmd.get("cmd") != "request":
            emit({"event": "protocol_error", "message": "unknown command"})
            continue
        rid = cmd.get("id")
        d = Path(cmd["dir"])
        saved_out, saved_err, saved_in = sys.stdout, sys.stderr, sys.stdin
        saved_fd = None
        answer = None
        try:
            os.chdir(d)
            # The installed worker selects its loader by engine name; registered model ids may
            # be arbitrary. Map our resolved adapter to that protocol value for this request only.
            req_path = d / "request.json"
            spec = json.loads(req_path.read_text("utf-8"))
            if KIND in ("synth", "design"):
                spec["model"] = "voxcpm2" if ADAPTER == "voxcpm" else "qwen3tts"
                req_path.write_text(json.dumps(spec, ensure_ascii=False), "utf-8")
            # Installed worker code may print; keep our protocol channel clean.
            saved_fd = os.dup(1)
            os.dup2(sys.stderr.fileno(), 1)
            with contextlib.redirect_stdout(sys.stderr):
                sys.argv = ["media.py"]
                ns = runpy.run_path(str(MEDIA), run_name="__main__")
            result = json.loads((d / "result.json").read_text("utf-8"))
            answer = {"event": "result", "id": rid, "ok": True, "result": result}
        except BaseException as e:
            answer = {"event": "result", "id": rid, "ok": False, "message": str(e), "detail": traceback.format_exc(limit=4)}
        finally:
            if saved_fd is not None:
                os.dup2(saved_fd, 1)
                os.close(saved_fd)
            sys.stdout, sys.stderr, sys.stdin = saved_out, saved_err, saved_in
            os.chdir(HERE)
        emit(answer)
    return 0


if __name__ == "__main__":
    sys.exit(main())
