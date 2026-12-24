"""File protocol v1 for the installed voice-studio inference workers. No server."""
import json, os, shutil, subprocess, sys, time, wave, re, functools
from pathlib import Path

work = Path.cwd()
spec = json.loads(Path("request.json").read_text("utf-8"))
studio = Path(spec["studio"])
sys.path.insert(0, str(studio / "app"))
ffmpeg = shutil.which("ffmpeg") or "ffmpeg"
kind = spec["kind"]
generated = []
start = time.monotonic()

def save(file, data):
    tmp = Path(file + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), "utf-8")
    os.replace(tmp, file)

ready = False
def report(stage, current, total):
    save("progress.json", dict(stage=stage, current=current, total=total, files=generated, ready=ready))

def track_load(loader, stage):
    @functools.wraps(loader)
    def wrapped(*args, **kwargs):
        global ready
        result = loader(*args, **kwargs)
        ready = True
        report(stage, 0, 0)
        return result
    return wrapped

def run(*args):
    subprocess.run([ffmpeg,"-nostdin","-loglevel","error","-y",*map(str,args)],
        creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0), check=True)

def source(s):
    p = Path(s)
    if not p.is_absolute() or not p.is_file():
        raise ValueError("需要本机文件的完整路径 " + str(p))
    return ["-protocol_whitelist","file,pipe","-i",str(p)]

def invoke(worker, name, data):
    save(name+".json",data)
    sys.argv = [worker.__file__,str(work/(name+".json"))]
    worker.main()
    out=json.loads(Path(name+".out.json").read_text("utf-8"))
    if not out["ok"]:
        raise RuntimeError(out.get("error"))
    return out

def stamp(ms):
    s,ms=divmod(ms,1000)
    m,s=divmod(s,60)
    h,m=divmod(m,60)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"

def subtitle(lines):
    Path("captions.srt").write_text("\n\n".join(f"{n}\n{stamp(a)} --> {stamp(b)}\n{text}"
        for n,(a,b,text) in enumerate(lines,1))+"\n","utf-8-sig")
    generated.append("captions.srt")

def transcribe():
    report("提取音轨",0,1)
    run(*source(spec["file"]),"-vn","-ar",16000,"-ac",1,"-f","segment","-segment_time",25,"chunk-%05d.wav")
    files = sorted(work.glob("chunk-*.wav"))
    if not files: raise ValueError("未找到音轨")
    report("正在加载语音识别模型",0,0)
    import worker_asr
    from qwen_asr import Qwen3ASRModel
    Qwen3ASRModel.from_pretrained = staticmethod(track_load(Qwen3ASRModel.from_pretrained, "识别中"))
    out = invoke(worker_asr,"asr",dict(files=list(map(str,files)),language=spec.get("language","Chinese")))
    lines=[]
    t=0
    for part in out["items"]:
        with wave.open(part["file"],"rb") as f:
            length=round(f.getnframes()*1000/f.getframerate())
        lines.append((t,t+length,part["text"]))
        t+=length
    subtitle(lines)
    text="\n".join(x[2] for x in lines)
    Path("transcript.txt").write_text(text,"utf-8")
    generated.append("transcript.txt")
    return dict(text=text,load_s=out["load_s"],peak_gpu_gb=out["peak_gpu_gb"],duration_s=t/1000)

def mix(parts):
    report("合并分轨",len(parts),len(parts))
    roles=list(dict.fromkeys(v for v,_,_ in parts))
    gap=max(0,min(5000,int(spec.get("gap",350))))
    tracks={v:f"track-{n}.wav" for n,v in enumerate(roles,1)}
    streams={k:wave.open(file,"wb") for k,file in {**tracks,None:"speech.wav"}.items()}
    for f in streams.values(): f.setparams((1,2,48000,0,"NONE",""))
    frames=0
    lines=[]
    try:
        for i,(v,text,path) in enumerate(parts):
            run("-i",path,"-ac",1,"-ar",48000,"-f","s16le","piece.raw")
            pcm=Path("piece.raw").read_bytes()
            size=len(pcm)//2
            lines.append((round(frames/48),round((frames+size)/48),text))
            pause=gap*48 if i<len(parts)-1 else 0
            for k,f in streams.items():
                f.writeframesraw((pcm if k in (None,v) else bytes(len(pcm)))+bytes(2*pause))
            frames+=size+pause
    finally:
        for f in streams.values(): f.close()
    Path("piece.raw").unlink(missing_ok=True)
    subtitle(lines)
    generated.extend(["speech.wav",*tracks.values()])
    ext=spec.get("format","wav")
    if ext not in ("mp3","wav","flac"): raise ValueError("导出格式不支持")
    args=["-i","speech.wav"]
    if spec.get("music"):
        volume=max(0,min(1,float(spec.get("volume",0.15))))
        args += ["-stream_loop","-1",*source(spec["music"]),"-filter_complex",
        f"[1:a]volume={volume}[bg];[0:a][bg]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:latency=1[m]","-map","[m]"]
    args+=["-ar",48000]
    if ext=="wav": args+=["-c:a","pcm_s24le"]
    if ext=="mp3": args+=["-b:a","192k"]
    run(*args,"mix."+ext)
    generated.insert(0,"mix."+ext)
    return dict(duration_s=round(frames/48000,3),tracks=tracks)

def synth():
    engine=spec["model"]
    seed=int(spec.get("seed",1234))
    report("载入语音模型",0,1)
    import worker_tts as worker
    worker.load_vox = functools.cache(track_load(worker.load_vox, "语音生成中"))
    worker.load_qwen = functools.cache(track_load(worker.load_qwen, "语音生成中"))
    if kind=="design":
        out=invoke(worker,"design",dict(task="design",engine=engine,text=spec["text"],
            description=spec["description"],seed=seed,out_wav=str(work/"voice.wav")))
        generated.append("voice.wav")
        return out
    # Cache weights inside this batch even with interleaved speakers.
    voices=spec["refs"]
    parts=[]
    for line in spec.get("lines") or [dict(voice=spec["voice"],text=spec["text"])]:
        for phrase in re.split(r"(?<=[。！？!?])|\n+",line["text"]):
            while phrase.strip():
                end=min(90,len(phrase))
                if end<len(phrase):
                    end=max(phrase.rfind(c,30,end) for c in '，,；; ')+1 or end
                parts.append((line["voice"],phrase[:end].strip(),f"part-{len(parts)+1:04}.wav"))
                phrase=phrase[end:]
    if not parts: raise ValueError("请填写文案")
    peak=load=0
    for i,(key,text,name) in enumerate(parts):
        report(f"合成第 {i+1} 段" if ready else "载入语音模型",i,len(parts))
        ref=voices[key]
        done=Path(name+".done")
        if not (done.exists() and Path(name).exists()):
            out=invoke(worker,"segment",dict(task="synth_batch",engine=engine,
                reference_wav=ref["ref_wav"],ref_text=ref["ref_text"],
                jobs=[dict(text=text,out_wav=str(work/name),seed=seed+i)]))["jobs"][0]["result"]
            peak=max(peak,out["peak_gpu_gb"])
            load=max(load,out["load_s"])
            done.touch()
        generated.append(name)
        report("已生成",i+1,len(parts))
    return dict(**mix(parts),load_s=load,peak_gpu_gb=peak,segments=len(parts))

def render_timeline():
    data=spec["timeline"]
    tracks={}
    captions=[]
    for c in data["clips"]:
        lane=int(c["lane"])
        start,length=float(c["start"]),float(c["len"])
        rate,offset=float(c.get("rate",1)),float(c.get("offset",0))
        if not (0<=lane<len(data["lanes"]) and 0<=start<86400 and 0.01<=length<=86400-start and .5<=rate<=2 and 0<=offset<=86400):
            raise ValueError("无效的轨道、时间范围或倍速")
        if data["lanes"][lane]==1:
            captions.append((round(start*1000),round((start+length)*1000),str(c["text"])))
        else:
            path=spec["sources"][c["job"]]
            tracks.setdefault(lane,[]).append((start,length,offset,rate,path))
    if captions:
        subtitle(sorted(captions))
    names=[]
    for lane,clips in tracks.items():
        name=f"track-{lane+1}.wav"
        args=[]
        filters=[]
        for n,(start,length,offset,rate,path) in enumerate(clips):
            args.extend(["-ss",offset,"-t",length*rate,*source(path)])
            filters.append(f"[{n}:a]aresample=48000,atempo={rate},atrim=duration={length},adelay={round(start*1000)}:all=1[a{n}]")
        filters.append("".join(f"[a{i}]" for i in range(len(clips)))+f"amix=inputs={len(clips)}:normalize=0[out]")
        run(*args,"-filter_complex",";".join(filters),"-map","[out]",name)
        names.append(name)
    if names:
        run(*(item for name in names for item in ["-i",name]),"-filter_complex",f"amix=inputs={len(names)}:normalize=0,alimiter=limit=0.95:latency=1","mix.wav")
        generated.extend(["mix.wav",*names])
    return dict(tracks=names,markers=data["marks"])

if __name__=="__main__":
    if kind=="timeline": result=render_timeline()
    elif kind=="asr": result=transcribe()
    elif kind in ("reference","audio"):
        run(*source(spec["file"]),"-vn","-ac",1,"-ar",48000,"voice.wav")
        generated.append("voice.wav")
        result={}
    else: result=synth()
    if kind in ("reference","audio","design"):
        with wave.open("voice.wav","rb") as voice:
            result["duration_s"]=round(voice.getnframes()/voice.getframerate(),3)
    summary=dict(result)
    summary.update(files=generated,wall_s=round(time.monotonic()-start,3))
    save("result.json",summary)
