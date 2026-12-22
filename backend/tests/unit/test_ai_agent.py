from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from google.genai import errors

from app.ai.agent import AgentOrchestrator, GeminiConfigurationError, GeminiTemporaryError
from app.ai import tool_registry
from app.ai.privacy import redact_message
from app.core.config import get_settings


class FakeModels:
    def __init__(self) -> None:
        self.requests = []

    def generate_content(self, **kwargs):
        self.requests.append(kwargs)
        if len(self.requests) == 1:
            call = SimpleNamespace(
                name="calculate_hsa_tax_savings",
                args={"annual_hsa_contribution": 4000, "marginal_federal_rate": 0.24},
                id="call-1",
            )
            part = SimpleNamespace(function_call=call)
            return SimpleNamespace(candidates=[SimpleNamespace(content=SimpleNamespace(parts=[part]))], text="")
        return SimpleNamespace(candidates=[], text="Your estimated annual HSA tax savings is $1,096.")


class FakeClient:
    def __init__(self) -> None:
        self.models = FakeModels()


def test_gemini_declarations_are_openapi_subset_and_tools_are_serializable() -> None:
    import app.ai.agent  # noqa: F401 - registers all tool modules

    declarations = tool_registry.registry.to_gemini_declarations()
    assert len(declarations) == 13
    assert all("$defs" not in declaration["parameters"] for declaration in declarations)
    assert tool_registry.registry.serialize_result({"amount": 1}) == {"amount": 1}


def test_gemini_function_call_round_trip() -> None:
    client = FakeClient()
    result = AgentOrchestrator(client=client, model="test-model").handle_message(
        "How much can my HSA save?",
        history=[{"role": "user", "content": "past private prompt"}, {"role": "assistant", "content": "past private reply"}],
        user_context='{"currency":"USD","summary":{"net_worth":"1000.00"}}',
    )

    assert result.reply.startswith("Your estimated annual HSA")
    assert result.tool_calls == [
        {
            "tool": "calculate_hsa_tax_savings",
            "arguments": {"annual_hsa_contribution": 4000, "marginal_federal_rate": 0.24},
        }
    ]
    assert result.structured_results[0]["tool"] == "calculate_hsa_tax_savings"
    assert len(client.models.requests) == 2
    assert all('past private' not in str(request['contents']) for request in client.models.requests)
    assert client.models.requests[1]["contents"][-1].role == "user"
    system_instruction = client.models.requests[0]["config"].system_instruction
    assert "Tool routing" in system_instruction
    assert '"net_worth":"1000.00"' in system_instruction


def test_missing_gemini_key_is_explicit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "gemini_api_key", None)
    with pytest.raises(GeminiConfigurationError, match="GEMINI_API_KEY"):
        AgentOrchestrator()


def test_temporary_gemini_failures_are_retried() -> None:
    response = SimpleNamespace(candidates=[], text="Recovered response")
    models = SimpleNamespace(
        generate_content=Mock(
            side_effect=[
                errors.ServerError(503, {"error": {"message": "busy"}}),
                errors.ClientError(429, {"error": {"message": "rate limited"}}),
                response,
            ]
        )
    )
    sleeps: list[float] = []

    result = AgentOrchestrator(
        client=SimpleNamespace(models=models), model="test-model", sleep=sleeps.append
    ).handle_message("Help")

    assert result.reply == "Recovered response"
    assert models.generate_content.call_count == 3
    assert sleeps == [0.4, 1.0]


def test_non_retryable_gemini_failure_is_not_retried() -> None:
    models = SimpleNamespace(
        generate_content=Mock(
            side_effect=errors.ClientError(400, {"error": {"message": "bad request"}})
        )
    )
    orchestrator = AgentOrchestrator(
        client=SimpleNamespace(models=models), model="test-model", sleep=lambda _: None
    )

    with pytest.raises(errors.ClientError):
        orchestrator.handle_message("Help")
    assert models.generate_content.call_count == 1


def test_temporary_gemini_failure_has_clear_terminal_error() -> None:
    models = SimpleNamespace(
        generate_content=Mock(
            side_effect=errors.ServerError(503, {"error": {"message": "busy"}})
        )
    )
    orchestrator = AgentOrchestrator(
        client=SimpleNamespace(models=models), model="test-model", sleep=lambda _: None
    )

    with pytest.raises(GeminiTemporaryError):
        orchestrator.handle_message("Help")
    assert models.generate_content.call_count == 3


def test_redacts_known_account_labels_and_credential_formats():
    message = (
        'Use Checking private with account number: 8881234, "access_token": "example-secret" '
        'and Bearer example-authorization. Compare it to September 2026.'
    )
    redacted = redact_message(message, ["Checking private"])

    assert all(secret not in redacted for secret in (
        "Checking private", "8881234", "example-secret", "example-authorization",
    ))
    assert "September 2026" in redacted
