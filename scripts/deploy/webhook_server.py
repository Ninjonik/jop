#!/usr/bin/python3
"""Authenticate GitHub pushes and serialize deployments through deploy-jop's lock."""
import hashlib
import hmac
import json
import os
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SECRET = os.environ["WEBHOOK_SECRET"].encode()
REPOSITORY = os.environ.get("GITHUB_REPOSITORY", "Ninjonik/jop")
deployment_lock = threading.Lock()
pending_branch = None
deployment_worker_running = False
STATUS_PATH = os.environ.get("DEPLOYMENT_STATUS_PATH", "/var/lib/jop/deployment-status.json")


def deployment_status():
    try:
        with open(STATUS_PATH, encoding="utf-8") as source:
            return json.load(source)
    except (OSError, ValueError):
        return {"state": "unknown"}


class WebhookServer(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


def deploy_pending_revisions():
    """Build at most one queued follow-up revision after an active deployment."""
    global pending_branch, deployment_worker_running
    while True:
        with deployment_lock:
            branch = pending_branch
            pending_branch = None
        try:
            result = subprocess.run(["/usr/local/sbin/deploy-jop", branch], check=False)
            print(f"Deployment finished: {result.returncode}", flush=True)
        except Exception as error:
            # A failed spawn must not permanently leave the worker marked running.
            print(f"Deployment could not start: {type(error).__name__}", flush=True)
        with deployment_lock:
            if pending_branch is None:
                deployment_worker_running = False
                return


def request_deployment(branch):
    """Coalesce pushes received during a build into one deployment of the latest head."""
    global pending_branch, deployment_worker_running
    with deployment_lock:
        pending_branch = branch
        if deployment_worker_running:
            return
        deployment_worker_running = True
    threading.Thread(target=deploy_pending_revisions, daemon=True).start()

class WebhookHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def respond(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/status":
            status = deployment_status()
            return self.respond(503 if status.get("state") in ("failed", "unknown") else 200, status)
        self.respond(200 if self.path == "/health" else 404, {"ok": self.path == "/health"})

    def do_POST(self):
        if self.path != "/webhook":
            return self.respond(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.respond(400, {"error": "invalid length"})
        if not 0 < length <= 1024 * 1024:
            return self.respond(413, {"error": "invalid payload size"})
        body = self.rfile.read(length)
        expected = "sha256=" + hmac.new(SECRET, body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(self.headers.get("X-Hub-Signature-256", ""), expected):
            return self.respond(401, {"error": "invalid signature"})
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            return self.respond(400, {"error": "invalid json"})
        if payload.get("repository", {}).get("full_name") != REPOSITORY:
            return self.respond(403, {"error": "unexpected repository"})
        event = self.headers.get("X-GitHub-Event", "")
        if event == "ping":
            return self.respond(200, {"ok": True})
        ref = payload.get("ref")
        if event != "push" or ref not in ("refs/heads/main", "refs/heads/master") or payload.get("deleted"):
            return self.respond(202, {"ok": True, "deployed": False})
        branch = ref.rsplit("/", 1)[-1]
        request_deployment(branch)
        self.respond(202, {"ok": True, "deployed": True})

if __name__ == "__main__":
    WebhookServer((os.environ.get("WEBHOOK_HOST", "127.0.0.1"), int(os.environ.get("WEBHOOK_PORT", "3040"))), WebhookHandler).serve_forever()
