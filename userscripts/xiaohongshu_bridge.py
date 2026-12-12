"""把本地视频任务交给小红书油猴脚本，并保存执行状态；不控制浏览器。"""

from __future__ import annotations

import argparse
import hmac
import json
import mimetypes
import os
import secrets
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

PORT = 43871
KEY_PATH = Path.home() / ".media-publisher" / "xiaohongshu.key"


def pairing_key() -> str:
    """在当前用户目录保存本机配对密钥，不随任务清单传递。"""
    path = KEY_PATH
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not path.exists():
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as stream:
            stream.write(secrets.token_hex(32))
    return path.read_text(encoding="ascii").strip()


def timestamp() -> str:
    """使用带时区时间保存执行事件。"""
    return datetime.now(timezone.utc).isoformat()


class PublishingSession:
    """一个本机任务会话只允许一个浏览器执行端领取。"""

    def __init__(self, manifest_path: Path, state_path: Path):
        manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
        self.jobs = {}
        for item in manifest["jobs"]:
            job_id = str(item["id"])
            video = Path(item["video_path"]).expanduser().resolve()
            if job_id in self.jobs:
                raise ValueError("任务 ID 不能重复")
            if not video.is_file() or not (mimetypes.guess_type(video.name)[0] or "").startswith("video/"):
                raise ValueError(f"任务视频不存在或类型无效：{video}")
            if not item["title"].strip() or len(item["title"]) > 20:
                raise ValueError(f"任务标题须为一至二十个字符：{item['title']}")
            self.jobs[job_id] = {**item, "id": job_id, "video_path": str(video), "file_name": video.name}
        if not self.jobs:
            raise ValueError("发布任务不能为空")
        self.state_path = state_path
        self.token = secrets.token_urlsafe(32)
        self.key = pairing_key()
        self.paired = KEY_PATH.with_suffix(".paired")
        self.deadline = time.monotonic() + 300
        self.lock = threading.Lock()
        self.client_id = None
        self.state = {"session_id": uuid.uuid4().hex, "created_at": timestamp(),
                      "manifest_path": str(manifest_path), "jobs": [
                          {"id": job_id, "title": item["title"], "schedule_at": item.get("schedule_at") or "",
                           "status": "queued", "events": []} for job_id, item in self.jobs.items()]}

    def save(self) -> None:
        """完整保存事件，提交结果不明确的任务保留原状态供核实。"""
        temporary = self.state_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self.state, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(self.state_path)

    def public_state(self) -> dict:
        """状态输出不包含连接令牌或视频绝对路径。"""
        return dict(self.state)


def create_handler(session: PublishingSession):
    """只提供本次清单的视频及受令牌保护的任务接口。"""
    class SessionHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            """不把连接信息和任务路径输出到访问日志。"""

        def respond(self, status: int, payload: dict) -> None:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def authorized(self) -> bool:
            token = self.headers.get("X-Publisher-Token", "")
            if not hmac.compare_digest(token.encode("utf-8"), session.token.encode("utf-8")):
                self.respond(403, {"error": "本机任务连接令牌无效"})
                return False
            return True

        def owns_session(self) -> bool:
            if session.client_id != self.headers.get("X-Publisher-Client") or session.client_id is None:
                self.respond(409, {"error": "请先领取本机任务；一个会话只允许一个浏览器执行端"})
                return False
            return True

        def do_GET(self):
            """读取会话、状态或清单中的指定视频。"""
            if not self.authorized():
                return
            route = urlsplit(self.path).path
            if route == "/session":
                with session.lock:
                    states = {item["id"]: item["status"] for item in session.state["jobs"]}
                    jobs = [{key: value for key, value in item.items() if key != "video_path"}
                            for item in session.jobs.values()]
                    for item in jobs:
                        item["status"] = states[item["id"]]
                    self.respond(200, {"session_id": session.state["session_id"], "jobs": jobs})
            elif route == "/status":
                with session.lock:
                    self.respond(200, session.public_state())
            elif route.startswith("/videos/"):
                if not self.owns_session():
                    return
                job_id = unquote(route.removeprefix("/videos/"))
                if job_id not in session.jobs:
                    self.respond(404, {"error": "任务不存在"})
                    return
                source = Path(session.jobs[job_id]["video_path"])
                self.send_response(200)
                self.send_header("Content-Type", mimetypes.guess_type(source.name)[0])
                self.send_header("Content-Length", str(source.stat().st_size))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                with source.open("rb") as stream:
                    shutil.copyfileobj(stream, self.wfile)
            else:
                self.respond(404, {"error": "接口不存在"})

        def do_POST(self):
            """领取执行权或保存脚本观察到的执行事件。"""
            if self.path == "/discover":
                # 仅接受本机扩展的专用请求，不开放网页跨域访问。
                nonce = self.headers.get("X-Publisher-Nonce", "")
                origin = self.headers.get("Origin", "")
                if (self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}"
                        or (origin and not origin.startswith(("chrome-extension://", "moz-extension://")))
                        or len(nonce) != 36 or not nonce.isascii()):
                    self.respond(403, {"error": "仅允许本机扩展连接"})
                    return
                with session.lock:
                    if session.client_id or time.monotonic() >= session.deadline:
                        self.respond(200, {"available": False})
                        return
                    signature = hmac.new(session.key.encode(), nonce.encode(), "sha256").hexdigest()
                    first = not session.paired.exists() and self.headers.get("X-Publisher-Pair") == "first"
                    if not first and not hmac.compare_digest(signature, self.headers.get("X-Publisher-Pair", "")):
                        self.respond(403, {"error": "配对信息不匹配"})
                        return
                    proof = hmac.new(session.key.encode(), f"{nonce}:{session.token}".encode(), "sha256")
                    offer = {"available": True, "token": session.token, "proof": proof.hexdigest()}
                    if first:
                        offer["key"] = session.key
                    self.respond(200, offer)
                return
            if not self.authorized():
                return
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 65536:
                self.respond(400, {"error": "任务事件大小无效"})
                return
            try:
                body = json.loads(self.rfile.read(length))
                route = urlsplit(self.path).path
                with session.lock:
                    if route == "/claim":
                        client_id = self.headers.get("X-Publisher-Client")
                        if not client_id or session.client_id or time.monotonic() >= session.deadline:
                            self.respond(409, {"error": "本机任务已被其他浏览器执行端领取"})
                            return
                        session.paired.touch()
                        session.client_id = client_id
                        session.state["claimed_at"] = timestamp()
                        session.save()
                        self.respond(200, {"claimed": True})
                        return
                    if route != "/events":
                        self.respond(404, {"error": "接口不存在"})
                        return
                    if not self.owns_session():
                        return
                    job = next(item for item in session.state["jobs"] if item["id"] == body["id"])
                    transitions = {"queued": {"running", "blocked"},
                                   "running": {"submitting", "blocked"},
                                   "submitting": {"submitted", "observed_success", "blocked", "uncertain"},
                                   "submitted": {"observed_success", "uncertain"}}
                    if body["status"] not in transitions.get(job["status"], set()):
                        self.respond(409, {"error": "任务状态不允许重复执行或重复提交，请先核实平台结果"})
                        return
                    job["status"] = body["status"]
                    if body.get("title"):
                        job["title"] = body["title"]
                    if "schedule_at" in body:
                        job["schedule_at"] = body["schedule_at"]
                    job["events"].append({"at": timestamp(), "status": body["status"],
                                          "message": str(body.get("message") or ""),
                                          "title": body.get("title"), "schedule_at": body.get("schedule_at")})
                    session.save()
                    self.respond(200, {"saved": True})
            except (ValueError, KeyError, StopIteration) as error:
                self.respond(400, {"error": f"任务事件无效：{error}"})

    return SessionHandler


def main() -> None:
    """启动本机传输服务，或读取已保存的脚本执行状态。"""
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    serve = commands.add_parser("serve", help="把发布清单交给油猴脚本")
    serve.add_argument("--manifest", required=True, help="通用视频任务清单 JSON")
    serve.add_argument("--state", help="执行状态文件；默认在清单旁生成唯一文件")
    serve.add_argument("--port", type=int, default=PORT, help="本机端口，油猴默认连接 43871")
    status = commands.add_parser("status", help="读取已保存的执行状态")
    status.add_argument("--state", required=True, help="本次执行状态文件")
    stop = commands.add_parser("stop", help="关闭指定会话，保留脚本执行状态")
    stop.add_argument("--state", required=True, help="本次执行状态文件")
    args = parser.parse_args()
    if args.command in {"status", "stop"}:
        path = Path(args.state).resolve()
        state = json.loads(path.read_text(encoding="utf-8"))
        if args.command == "stop" and not state.get("closed_at"):
            path.with_suffix(".stop").touch()
            for _ in range(50):
                time.sleep(0.1)
                state = json.loads(path.read_text(encoding="utf-8"))
                if state.get("closed_at"):
                    break
            else:
                raise RuntimeError("未收到本机服务关闭确认，请核实服务是否已退出")
        state.pop("connect_url", None)
        print(json.dumps(state, ensure_ascii=False, indent=2))
        return
    manifest_path = Path(args.manifest).resolve()
    state_path = Path(args.state).resolve() if args.state else manifest_path.with_name(f"publisher-session-{uuid.uuid4().hex[:12]}.json")
    if state_path.exists():
        raise ValueError("执行状态文件已存在，请保留原回执并使用新的文件路径")
    session = PublishingSession(manifest_path, state_path)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), create_handler(session))
    session.state["port"] = server.server_port
    session.save()
    print(json.dumps({"state_path": str(state_path), "notice": "等待油猴自动领取并发布，五分钟未领取将关闭。"}, ensure_ascii=False), flush=True)
    stop_path = state_path.with_suffix(".stop")
    try:
        server.timeout = 0.5
        while not stop_path.exists():
            server.handle_request()
            with session.lock:
                if not session.client_id and time.monotonic() >= session.deadline:
                    session.state["expired"] = True
                    break
                if any(job["status"] in {"blocked", "uncertain"} for job in session.state["jobs"]):
                    break
                if all(job["status"] == "observed_success" for job in session.state["jobs"]):
                    break
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        with session.lock:
            session.state["closed_at"] = timestamp()
            session.save()
        stop_path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
