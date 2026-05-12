from __future__ import annotations

import asyncio
import json
import os
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext


class ZunoHarnessAgent(BaseAgent):
    @staticmethod
    def name() -> str:
        return "zuno-harness"

    def __init__(
        self,
        logs_dir: Path,
        model_name: str | None = None,
        extra_env: dict[str, str] | None = None,
        iteration_budget: int | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(logs_dir=logs_dir, model_name=model_name, **kwargs)
        self._extra_env = extra_env or {}
        self._iteration_budget = iteration_budget or 24

    def version(self) -> str:
        return "0.2.0"

    async def setup(self, environment: BaseEnvironment) -> None:
        return

    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        repo_root = Path(__file__).resolve().parents[2]
        task_cwd = await self._detect_task_cwd(environment)

        loop = asyncio.get_running_loop()
        server = _ExecBridgeServer(loop, environment)
        server.start()
        bridge_url = f"http://127.0.0.1:{server.port}"

        env = {**os.environ, **self._extra_env}
        cmd = [
            "node",
            "--import",
            "tsx",
            "tools/harbor/run-zuno-harbor-task.ts",
            "--bridge-url",
            bridge_url,
            "--instruction",
            instruction,
            "--sandbox-ref",
            task_cwd,
            "--iteration-budget",
            str(self._iteration_budget),
            "--turn-timeout-ms",
            env.get("ZUNO_HARBOR_TURN_TIMEOUT_MS", "45000"),
            "--total-timeout-ms",
            env.get("ZUNO_HARBOR_TOTAL_TIMEOUT_MS", "180000"),
        ]
        started = time.time()
        stdout_path = self.logs_dir / "zuno_harness_stdout.txt"
        stderr_path = self.logs_dir / "zuno_harness_stderr.txt"
        proc = subprocess.Popen(
            cmd,
            cwd=repo_root,
            env=env,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        stdout_chunks: list[str] = []
        stderr_chunks: list[str] = []

        def _pump(stream, target: Path, sink: list[str]) -> None:
            with target.open("w", encoding="utf-8") as fh:
                for line in iter(stream.readline, ""):
                    fh.write(line)
                    fh.flush()
                    sink.append(line)

        stdout_thread = threading.Thread(
            target=_pump,
            args=(proc.stdout, stdout_path, stdout_chunks),
            daemon=True,
        )
        stderr_thread = threading.Thread(
            target=_pump,
            args=(proc.stderr, stderr_path, stderr_chunks),
            daemon=True,
        )
        stdout_thread.start()
        stderr_thread.start()
        max_runner_sec = int(env.get("ZUNO_HARBOR_RUNNER_TIMEOUT_SEC", "210"))
        try:
            return_code = proc.wait(timeout=max_runner_sec)
        except subprocess.TimeoutExpired:
            proc.kill()
            return_code = -9
            stderr_chunks.append(
                f"[zuno-harbor-agent] runner_timeout after {max_runner_sec}s\n"
            )
        stdout_thread.join(timeout=2)
        stderr_thread.join(timeout=2)
        server.stop()
        stdout_text = "".join(stdout_chunks)
        stderr_text = "".join(stderr_chunks)

        if return_code != 0:
            raise RuntimeError(
                f"Zuno harness runner failed with exit {return_code}\nSTDOUT:\n{stdout_text}\nSTDERR:\n{stderr_text}"
            )

        result = json.loads(stdout_text)
        context.n_input_tokens = _read_int(result, "nInputTokens")
        context.n_output_tokens = _read_int(result, "nOutputTokens")
        context.metadata = {
            "session_id": result.get("sessionId"),
            "outcome": result.get("outcome"),
            "failure_reason": result.get("failureReason"),
            "workspace_state": result.get("workspaceState"),
            "task_cwd": task_cwd,
            "bridge_url": bridge_url,
            "duration_sec": time.time() - started,
            "environment_type": environment.type(),
        }

        result_path = self.logs_dir / "zuno_harness_result.json"
        result_path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        if result.get("outcome") != "done":
            raise RuntimeError(f"Zuno harness did not complete successfully: {result.get('outcome')}")

    async def _detect_task_cwd(self, environment: BaseEnvironment) -> str:
        result = await environment.exec("pwd")
        if result.return_code != 0:
            raise RuntimeError(f"Could not detect task cwd: {result.stderr}")
        cwd = (result.stdout or "").strip()
        if not cwd:
            raise RuntimeError("Task cwd was empty")
        return cwd


class _ExecBridgeServer:
    def __init__(self, loop: asyncio.AbstractEventLoop, environment: BaseEnvironment) -> None:
        self._loop = loop
        self._environment = environment
        self._server = ThreadingHTTPServer(("127.0.0.1", _find_free_port()), self._handler_factory())
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def port(self) -> int:
        return self._server.server_port

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=2)

    def _handler_factory(self):
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                try:
                    print(
                        f"[zuno-bridge] request path={self.path} contentLength={self.headers.get('content-length')}",
                        file=sys.stderr,
                        flush=True,
                    )
                    if self.path != "/exec":
                        self.send_response(404)
                        self.end_headers()
                        return
                    length = int(self.headers.get("content-length", "0"))
                    payload = json.loads(self.rfile.read(length) or b"{}")
                    command = _wrap_shell_command(payload["command"])
                    started = time.time()
                    raw_command = payload["command"]
                    print(
                        f"[zuno-bridge] exec start cwd={payload.get('cwd')} timeoutMs={payload.get('timeoutMs')} rawLen={len(raw_command)} rawHead={raw_command[:120]!r}",
                        file=sys.stderr,
                        flush=True,
                    )
                    future = asyncio.run_coroutine_threadsafe(
                        outer._environment.exec(
                            command,
                            cwd=payload.get("cwd"),
                            env=payload.get("env"),
                            timeout_sec=max(1, int(payload.get("timeoutMs", 60000) / 1000)),
                        ),
                        outer._loop,
                    )
                    result = future.result()
                    print(
                        f"[zuno-bridge] exec done exitCode={result.return_code} durationMs={int((time.time() - started) * 1000)} stdoutLen={len(result.stdout or '')} stderrLen={len(result.stderr or '')}",
                        file=sys.stderr,
                        flush=True,
                    )
                    body = json.dumps(
                        {
                            "stdout": result.stdout,
                            "stderr": result.stderr,
                            "exitCode": result.return_code,
                            "durationMs": int((time.time() - started) * 1000),
                        }
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except Exception as error:
                    print(f"[zuno-bridge] handler_error={error!r}", file=sys.stderr, flush=True)
                    body = json.dumps({"error": repr(error)}).encode("utf-8")
                    self.send_response(500)
                    self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)

            def log_message(self, format: str, *args: Any) -> None:
                return

        return Handler


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _read_int(obj: dict[str, Any], key: str) -> int | None:
    value = obj.get(key)
    return value if isinstance(value, int) else None


def _wrap_shell_command(command: str) -> str:
    delimiter = "__ZUNO_BRIDGE_EOF__"
    while delimiter in command:
        delimiter += "_X"
    if not command.endswith("\n"):
        command += "\n"
    return (
        "tmp=$(mktemp /tmp/zuno-bridge.XXXXXX.sh) || exit 1\n"
        f"cat > \"$tmp\" <<'{delimiter}'\n"
        f"{command}"
        f"{delimiter}\n"
        "bash \"$tmp\"\n"
        "rc=$?\n"
        "rm -f \"$tmp\"\n"
        "exit $rc"
    )
