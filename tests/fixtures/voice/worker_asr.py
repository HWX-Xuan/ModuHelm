# Fake installed ASR worker for ModuHelm P1-E tests.
import json, os, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "models" / "Qwen3-ASR-1.7B"


def main():
    job_path = Path(sys.argv[1])
    job = json.loads(job_path.read_text("utf-8"))
    out_path = job_path.with_suffix(".out.json")
    try:
        import torch
        t0 = time.time()
        from qwen_asr import Qwen3ASRModel
        model = Qwen3ASRModel.from_pretrained(str(MODEL), dtype=torch.bfloat16, device_map="cuda:0", max_new_tokens=512)
        load_s = time.time() - t0
        items = []
        for f in job["files"]:
            res = model.transcribe(audio=f, language=job.get("language", "Chinese"))
            items.append({"file": f, "text": res[0].text, "wall_s": 0.02})
        result = {"ok": True, "load_s": round(load_s, 3), "items": items, "peak_gpu_gb": 0.01}
    except Exception as e:
        result = {"ok": False, "error": f"{type(e).__name__}: {e}"}
    out_path.write_text(json.dumps(result, ensure_ascii=False), "utf-8")


if __name__ == "__main__":
    main()
