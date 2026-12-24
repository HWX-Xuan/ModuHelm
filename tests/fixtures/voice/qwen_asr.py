# Fake qwen_asr package for ModuHelm P1-E tests. Loader records real (in-process) init.
import os, time
from pathlib import Path

STATE = Path(os.environ.get("FAKE_VOICE_DIR", str(Path(__file__).resolve().parents[1] / "state")))
STATE.mkdir(parents=True, exist_ok=True)


class _Result:
    text = "这是一段测试转写。"


class _Model:
    def transcribe(self, audio=None, language="Chinese", **kw):
        try:
            time.sleep(float((STATE / "gen_delay").read_text().strip()))
        except Exception:
            pass
        return [_Result()]


class Qwen3ASRModel:
    loads = 0

    @staticmethod
    def from_pretrained(*args, **kwargs):
        with open(STATE / "init.log", "a", encoding="utf-8") as f:
            f.write(f"{time.time():.3f} {os.getpid()} asr\n")
        try:
            with open(STATE / "weights.log", "a", encoding="utf-8") as f:
                f.write(f"{os.getpid()} asr {Path(str(args[0])).resolve() if args else ''}\n")
        except Exception:
            pass
        try:
            time.sleep(float((STATE / "init_delay").read_text().strip()))
        except Exception:
            pass
        if (STATE / "crash_next").exists():
            (STATE / "crash_next").unlink()
            os._exit(7)
        return _Model()
