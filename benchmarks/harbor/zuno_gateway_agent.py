from __future__ import annotations

import json
import os
import asyncio
from pathlib import Path
from typing import Any

import httpx

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext


class ZunoGatewayAgent(BaseAgent):
    """
    Harbor custom-agent scaffold that routes a task instruction to a running
    Zuno gateway over HTTP.

    This is intentionally thin. It validates custom-agent wiring and gives us
    a place to evolve external benchmarking, but it does NOT make Harbor's
    benchmark environment the active Zuno sandbox. Do not use this for
    environment-coupled benchmark claims until a real HarborSandbox bridge
    exists on the Zuno side.
    """

    @staticmethod
    def name() -> str:
        return "zuno-gateway"

    def __init__(
        self,
        logs_dir: Path,
        model_name: str | None = None,
        extra_env: dict[str, str] | None = None,
        iteration_budget: int | None = None,
        poll_interval_sec: float = 2.0,
        request_timeout_sec: float = 60.0,
        **kwargs: Any,
    ) -> None:
        super().__init__(logs_dir=logs_dir, model_name=model_name, **kwargs)
        self._extra_env = extra_env or {}
        self._iteration_budget = iteration_budget
        self._poll_interval_sec = poll_interval_sec
        self._request_timeout_sec = request_timeout_sec

    def version(self) -> str:
        return "0.1.0"

    async def setup(self, environment: BaseEnvironment) -> None:
        return

    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        base_url = self._env("ZUNO_API_URL", "http://127.0.0.1:8080")
        auth_token = self._env("ZUNO_AUTH_TOKEN", "dev-token")
        env_paths = environment.env_paths
        headers = {
            "authorization": f"Bearer {auth_token}",
            "content-type": "application/json",
        }

        payload: dict[str, Any] = {"prompt": instruction}
        if self._iteration_budget is not None:
            payload["iterationBudget"] = self._iteration_budget

        transcript_path = self.logs_dir / "zuno_gateway_events.jsonl"

        async with httpx.AsyncClient(timeout=self._request_timeout_sec) as client:
            created = await client.post(f"{base_url}/agent/runs", headers=headers, json=payload)
            created.raise_for_status()
            body = created.json()
            session_id = self._read_required_string(body, "sessionId")
            events_url = self._read_required_string(body, "eventsUrl")

            total_tokens_in = 0
            total_tokens_out = 0
            end_reason = None
            seen_event_ids: set[str] = set()
            while True:
                events_response = await client.get(
                    events_url,
                    headers={"authorization": f"Bearer {auth_token}", "accept": "text/event-stream"},
                )
                events_response.raise_for_status()
                for raw_event in self._parse_sse(events_response.text):
                    event_id = raw_event.get("id")
                    if event_id is not None and event_id in seen_event_ids:
                        continue
                    if event_id is not None:
                        seen_event_ids.add(event_id)
                    event_name = raw_event.get("event")
                    parsed = raw_event.get("data")
                    transcript_path.parent.mkdir(parents=True, exist_ok=True)
                    with transcript_path.open("a", encoding="utf-8") as f:
                        f.write(
                            json.dumps(
                                {"id": event_id, "event": event_name, "data": parsed},
                                ensure_ascii=False,
                            )
                            + "\n"
                        )
                    if event_name == "agent.run.cost_update" and isinstance(parsed, dict):
                        total_tokens_in += self._read_int(parsed, "tokensIn")
                        total_tokens_out += self._read_int(parsed, "tokensOut")

                run_response = await client.get(
                    f"{base_url}/agent/runs/{session_id}",
                    headers={"authorization": f"Bearer {auth_token}"},
                )
                run_response.raise_for_status()
                run_body = run_response.json()
                session = run_body.get("session", {}) if isinstance(run_body, dict) else {}
                state = session.get("state", {}) if isinstance(session, dict) else {}
                state_kind = state.get("kind") if isinstance(state, dict) else None
                if state_kind == "completed":
                    end_reason = "completed"
                    break
                if state_kind == "failed":
                    end_reason = self._read_optional_string(session, "endReason") or "failed"
                    break
                await asyncio.sleep(self._poll_interval_sec)

            context.n_input_tokens = total_tokens_in or None
            context.n_output_tokens = total_tokens_out or None
            context.metadata = {
                "session_id": session_id,
                "events_url": events_url,
                "end_reason": end_reason,
                "note": (
                    "This adapter benchmarks the Zuno gateway as an external system. "
                    "It is not a valid environment-coupled Harbor benchmark until "
                    "Zuno can target the Harbor task environment directly."
                ),
                "environment_type": environment.type(),
            }

            result_blob = {
                "session_id": session_id,
                "events_url": events_url,
                "end_reason": end_reason,
                "n_input_tokens": context.n_input_tokens,
                "n_output_tokens": context.n_output_tokens,
                "environment_type": environment.type(),
            }
            host_result_path = self.logs_dir / "zuno_gateway_result.json"
            host_result_path.write_text(
                json.dumps(result_blob, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
            await environment.upload_file(
                host_result_path,
                str(env_paths.artifacts_dir / "zuno_gateway_result.json"),
            )

            if end_reason != "completed":
                raise RuntimeError(f"Zuno run did not complete successfully: {end_reason}")

    def _env(self, key: str, default: str) -> str:
        if key in self._extra_env and self._extra_env[key]:
            return self._extra_env[key]
        return os.environ.get(key, default)

    @staticmethod
    def _parse_json(raw: str) -> Any:
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return raw

    def _parse_sse(self, body: str) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        current_id: str | None = None
        current_event: str | None = None
        data_lines: list[str] = []
        for line in body.splitlines():
            if line == "":
                if current_event is not None:
                    raw_data = "\n".join(data_lines)
                    events.append(
                        {
                            "id": current_id,
                            "event": current_event,
                            "data": self._parse_json(raw_data),
                        }
                    )
                current_id = None
                current_event = None
                data_lines = []
                continue
            if line.startswith("id: "):
                current_id = line[4:]
            elif line.startswith("event: "):
                current_event = line[7:]
            elif line.startswith("data: "):
                data_lines.append(line[6:])
        return events

    @staticmethod
    def _read_required_string(obj: Any, key: str) -> str:
        value = obj.get(key) if isinstance(obj, dict) else None
        if not isinstance(value, str) or not value:
            raise RuntimeError(f"Missing required string field: {key}")
        return value

    @staticmethod
    def _read_optional_string(obj: Any, key: str) -> str | None:
        value = obj.get(key) if isinstance(obj, dict) else None
        return value if isinstance(value, str) else None

    @staticmethod
    def _read_int(obj: Any, key: str) -> int:
        value = obj.get(key) if isinstance(obj, dict) else 0
        return value if isinstance(value, int) else 0
