"""Remove common identifiers and credential formats from text sent to Gemini."""

import re
from collections.abc import Iterable

_SENSITIVE_TEXT = re.compile(
    r"\b(?:mrd_[A-Za-z0-9_-]{12,}|Bearer\s+[^\s,;]+)"
    r"|\b(?:access|public|link|processor|item)-(?:sandbox|development|production)-[\w-]+\b"
    r"|\b(?:password|passcode|api[ _-]?key|access[ _-]?token|routing(?: number)?|"
    r"(?:bank )?account (?:number|id)|card number|username|pin|cvv|ssn)"
    r"""['"]?\s*(?:is\s+|[:=#]\s*|ending\s+(?:in\s+)?)['"]?(?:\d+(?:[ -]\d+)+|[^\s,;'"<>]+)"""
    r"|\b(?:\d{3}-\d{2}-\d{4}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b"
    r"|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b"
    r"|(?<![\d.\$])(?:\d[ -]?){8,}\d(?![.\d])",
    re.IGNORECASE,
)


def redact_message(message: str, private_labels: Iterable[str | None] = ()) -> str:
    """Redact recognized secrets and matching saved labels in the current prompt."""
    labels = {label.strip() for label in private_labels if label and len(label.strip()) >= 3}
    if labels:
        choices = "|".join(re.escape(label) for label in sorted(labels, key=len, reverse=True))
        message = re.sub(rf"(?<!\w)(?:{choices})(?!\w)", "[private label]", message, flags=re.IGNORECASE)
    return _SENSITIVE_TEXT.sub("[private detail]", message)
