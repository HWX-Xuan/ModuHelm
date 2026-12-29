# Fake installed voice worker for ModuHelm P1-E tests. Mimics the real file protocol.
import json, os, sys, time, wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATE = Path(os.environ.get("FAKE_VOICE_DIR", str(ROOT / "state")))
STATE.mkdir(parents=True, exist_ok=True)
MODEL_VOX = ROOT / "models" / "VoxCPM2"
DESIGN_MODEL_QWEN = ROOT / "models" / "Qwen3-TTS-12Hz-1.7B-VoiceDesign"
BASE_MODEL_QWEN = ROOT / "models" / "Qwen3-TTS-12Hz-1.7B-Base"


def _num(name, default=0.0):
    try:
        return float((STATE / name).read_text().strip())
    except Exception:
        return default


def _init(name):
    with open(STATE / "init.log", "a", encoding="utf-8") as f:
        f.write(f"{time.time():.3f} {os.getpid()} {name}\n")
    try:
        with open(STATE / "weights.log", "a", encoding="utf-8") as f:
            path = {"vox": MODEL_VOX, "qwen-synth": BASE_MODEL_QWEN, "qwen-design": DESIGN_MODEL_QWEN}.get(name, "")
            f.write(f"{os.getpid()} {name} {Path(path).resolve()}\n")
    except Exception:
        pass
    time.sleep(_num("init_delay", 0.05))


def load_vox():
    _init("vox")
    return {"engine": "voxcpm2"}


def load_qwen(stage):
    _init("qwen-" + str(stage))
    return {"engine": "qwen3tts", "stage": stage}


def _wav(path, rate=16000, frames=3200):
    try:
        frames = int((STATE / "wav_frames").read_text().strip())
    except Exception:
        pass
    with wave.open(str(path), "wb") as w:
        w.setparams((1, 2, rate, frames, "NONE", ""))
        if (STATE / "test_peaks").exists():
            # Alternating silence and variable-amplitude nonmusical test pulses.
            from array import array
            w.writeframes(array("h", ((1 if i % 2 else -1) * ((i // 800) % 8) * 3200 for i in range(frames))).tobytes())
        else:
            w.writeframes(b"\x00\x01" * frames)


def main():
    job_path = Path(sys.argv[1])
    job = json.loads(job_path.read_text("utf-8"))
    out_path = job_path.with_suffix(".out.json")
    try:
        if (STATE / "crash_next").exists():
            (STATE / "crash_next").unlink()
            print("FAKE_CRASH", flush=True)
            os._exit(7)
        engine = job["engine"]
        if engine not in ("voxcpm2", "qwen3tts"):
            raise ValueError("unknown engine " + str(engine))
        time.sleep(_num("gen_delay", 0.02))
        task = job["task"]
        with open(STATE / "requests.log", "a", encoding="utf-8") as f:
            f.write(f"{time.time():.3f} {os.getpid()} {task} {engine}\n")
        if task == "design":
            _wav(job["out_wav"], frames=4000)
            result = {"ok": True, "task": "design", "wav": job["out_wav"], "load_s": 0.05, "peak_gpu_gb": 0.01, "wall_s": 0.02, "duration_s": 0.25, "text": job["text"]}
        elif task == "synth_batch":
            for j in job["jobs"]:
                _wav(j["out_wav"])
                j["result"] = {"ok": True, "wav": j["out_wav"], "sr": 16000, "load_s": 0.05, "wall_s": 0.02, "peak_gpu_gb": 0.01, "duration_s": 0.2, "seed": j["seed"], "text": j["text"]}
                print("SYNTH_OK", j["out_wav"], flush=True)
            result = {"ok": True, "task": "synth_batch", "jobs": job["jobs"]}
        else:
            raise ValueError("unknown task " + str(task))
        out_path.write_text(json.dumps(result, ensure_ascii=False), "utf-8")
        print("WORKER_DONE", result.get("ok"), flush=True)
    except Exception as e:
        out_path.write_text(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}), "utf-8")
