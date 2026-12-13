"""启动矩媒浏览器发布，并解析命令输出。"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path



def matrix_root() -> Path:
    return Path(os.getenv("MEDIA_PUBLISHER_DIR", Path.cwd())).resolve()


def electron_command() -> tuple[list[str], Path]:
    root = matrix_root()
    configured = os.getenv("MEDIA_PUBLISHER_EXECUTABLE", "").strip()
    if configured:
        executable = Path(configured).expanduser()
        if not executable.is_file():
            raise RuntimeError(f"MEDIA_PUBLISHER_EXECUTABLE 指向的文件不存在：{executable}")
        return [str(executable), "cli"], root
    electron_dist = root / "node_modules" / "electron" / "dist"
    if sys.platform == "win32":
        electron = electron_dist / "electron.exe"
    elif sys.platform == "darwin":
        electron = electron_dist / "Electron.app" / "Contents" / "MacOS" / "Electron"
    else:
        electron = electron_dist / "electron"
    built_main = root / "dist" / "electron" / "main.js"
    if electron.is_file() and built_main.is_file():
        return [str(electron), "--no-sandbox", "--disable-gpu", ".", "--", "cli"], root
    installed = shutil.which("media-publisher")
    if installed:
        return [installed, "cli"], root
    local_app_data = Path(os.getenv("LOCALAPPDATA", ""))
    installed_executable = local_app_data / "Programs" / "media-publisher" / "media-publisher.exe"
    if installed_executable.is_file():
        return [str(installed_executable), "cli"], root
    raise RuntimeError("找不到 media-publisher CLI。请设置 MEDIA_PUBLISHER_EXECUTABLE，或安装 media-publisher 命令")


def _last_json(text: str):
    lines = [line.strip() for line in str(text or "").splitlines() if line.strip()]
    for line in reversed(lines):
        try:
            return json.loads(line)
        except json.JSONDecodeError:
            continue
    raw = str(text or "")
    starts = [index for index in (raw.find("["), raw.find("{")) if index >= 0]
    if not starts:
        return None
    try:
        return json.loads(raw[min(starts):])
    except json.JSONDecodeError:
        return None


def run_browser_publish(arguments: list[str], *, runtime_platform: str | None = None, log_path: Path | None = None) -> dict:
    with tempfile.TemporaryDirectory(prefix="media-publisher-") as result_directory:
        return _run_browser_publish(arguments, Path(result_directory) / "result.json", runtime_platform=runtime_platform, execution_log_path=log_path)


def _run_browser_publish(arguments: list[str], result_path: Path, *, runtime_platform: str | None = None, execution_log_path: Path | None = None) -> dict:
    prefix, cwd = electron_command()
    env = dict(os.environ)
    env.pop("ELECTRON_RUN_AS_NODE", None)
    if runtime_platform:
        env["MEDIA_PUBLISHER_RUNTIME_PLATFORM"] = runtime_platform
    env["MEDIA_PUBLISHER_RESULT_PATH"] = str(result_path)
    env["MEDIA_PUBLISHER_PARENT_PID"] = env.get("MEDIA_PUBLISHER_OWNER_PID") or str(os.getpid())
    try:
        process = subprocess.Popen(
            [*prefix, *arguments],
            cwd=cwd,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            start_new_session=os.name != "nt",
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        stdout, stderr = process.communicate()
        result = subprocess.CompletedProcess(process.args, process.returncode, stdout, stderr)
    except (OSError, subprocess.SubprocessError) as exc:
        raise RuntimeError(f"运行 media-publisher CLI 失败：{exc}") from exc
    if execution_log_path is not None:
        execution_log_path.write_text(result.stdout + "\n" + result.stderr, encoding="utf-8")
    payload = (json.loads(result_path.read_text(encoding="utf-8")) if result_path.is_file()
               else _last_json(result.stdout) or _last_json(result.stderr))
    if result.returncode != 0:
        message = ""
        if isinstance(payload, dict):
            message = str(payload.get("message") or payload.get("error") or "")
        detail = message or str(result.stderr or "")[-500:]
        raise RuntimeError(f"media-publisher CLI 返回失败（退出码 {result.returncode}）：{detail}")
    if not isinstance(payload, dict):
        raise RuntimeError("media-publisher 发布结果不是 JSON 对象")
    return payload


def python_command() -> list[str]:
    command = os.getenv("MEDIA_PUBLISHER_PYTHON", "").strip() or sys.executable
    if Path(command).name.lower() == "py":
        return [command, "-3"]
    return [command]
