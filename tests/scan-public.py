"""Check tracked source or explicit staging directories, binaries and ZIPs. Never echo matches."""
import re
import subprocess
import sys
import zipfile
from pathlib import Path

rules = {
    "private-key": rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
    "key": rb"\b(?:sk-[A-Za-z0-9_-]{26,}|gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[\w]{45,})",
    "literal": rb"""(?i)(?:api[_-]?key|password|access[_-]?token|secret)["']?\s*[:=]\s*["'][\w.+/=~-]{18,}""",
    "bearer": rb"(?i)Bearer [a-z0-9_.-]{30,}",
    "home": rb"(?i)[A-Z]:[\\/]+Users[\\/]+(?!Public\b|Default\b)[\w.-]+[\\/]",
}
blocked = re.compile(r"(?i)(?:^|/)(?:\.git|\.cargo-local|node_modules|token|\.env(?:\..+)?|cloud\.json|viewer-window\.json|[^/]*\.(?:sqlite.*|pem|pfx|key))$|(?:^|/)(?:\.git|\.cargo-local|node_modules)/")
issues = count = 0

def check(name, data):
    global issues, count
    count += 1
    flags = ["private-file"] if blocked.search(name.replace("\\", "/")) else []
    for rule, pattern in rules.items():
        if re.search(pattern, data) or (b"\0" in data and re.search(pattern, data.replace(b"\0",b""))):
            flags.append(rule)
    if flags:
        print(name, *flags)
        issues += 1

def scan(path):
    if path.is_symlink():
        raise ValueError("symlink in input")
    if path.is_dir():
        for item in path.iterdir():
            scan(item)
    elif path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as z:
            for member in z.infolist():
                if member.file_size > 128*1024**2 or member.filename.lower().endswith(".zip"):
                    raise ValueError("large/nested archive needs separate review")
                check(member.filename,z.read(member))
    else:
        check(str(path),path.read_bytes())

for file in sys.argv[1:] or subprocess.check_output(["git","ls-files","-z"]).decode().strip("\0").split("\0"):
    scan(Path(file))
print(f"checked {count}, flagged {issues}")
sys.exit(bool(issues or not count))
