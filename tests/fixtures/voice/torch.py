# Minimal fake torch surface used by voice_worker.py + fake worker_asr.py in tests.
bfloat16 = "bfloat16"


class cuda:
    @staticmethod
    def manual_seed_all(_seed):
        pass
