"""Centralized Fernet encryption and legacy-compatible Dakini key utilities.

Bootstrap encryption keys live strictly in runtime environment variables
(CREDENTIALS_ENCRYPTION_KEY / DAKINI_AGENT_ENCRYPTION_KEY) and are never
stored in Supabase. New encryption never falls back to JWT_SECRET.
"""

from __future__ import annotations

import base64
import hashlib
import logging
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken

from backend.app.core.config import settings

logger = logging.getLogger("backend.secrets")

CENTRAL_CREDENTIALS_SALT = ":crm-integration-credentials:v1"
DAKINI_WEBHOOK_SALT = ":dakini-agent-webhook-encryption:v1"


class CredentialEncryptionError(Exception):
    """Raised when encryption/decryption fails or a required master key is missing."""


def mask_secret(value: Optional[str]) -> str:
    """Return a fixed redaction marker suitable for logs and metadata."""
    if not value:
        return "<unset>"
    return "<redacted>"


def _derive_fernet(master_key: str, salt: str) -> Fernet:
    clean_key = (master_key or "").strip()
    if not clean_key:
        raise CredentialEncryptionError("Encryption master key is not configured")
    material = hashlib.sha256((clean_key + salt).encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(material))


def encrypt_credential(plaintext: str, *, key_override: Optional[str] = None) -> str:
    """Encrypt a credential using dedicated CREDENTIALS_ENCRYPTION_KEY (never JWT_SECRET)."""
    if not isinstance(plaintext, str) or plaintext == "":
        raise CredentialEncryptionError("Credential plaintext must be a non-empty string")
    master_key = (
        key_override if key_override is not None else settings.CREDENTIALS_ENCRYPTION_KEY
    )
    if not (master_key or "").strip():
        raise CredentialEncryptionError(
            "CREDENTIALS_ENCRYPTION_KEY must be configured to encrypt credentials"
        )
    cipher = _derive_fernet(master_key, CENTRAL_CREDENTIALS_SALT)
    return cipher.encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_credential(ciphertext: str, *, key_override: Optional[str] = None) -> str:
    """Decrypt a centralized credential strictly via CREDENTIALS_ENCRYPTION_KEY."""
    if not isinstance(ciphertext, str) or not ciphertext.strip():
        raise CredentialEncryptionError("Encrypted credential value is empty")
    master_key = (
        key_override if key_override is not None else settings.CREDENTIALS_ENCRYPTION_KEY
    )
    if not (master_key or "").strip():
        raise CredentialEncryptionError(
            "CREDENTIALS_ENCRYPTION_KEY must be configured to decrypt credentials"
        )
    cipher = _derive_fernet(master_key, CENTRAL_CREDENTIALS_SALT)
    try:
        return cipher.decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except (InvalidToken, ValueError) as exc:
        raise CredentialEncryptionError(
            "Could not decrypt credential; verify CREDENTIALS_ENCRYPTION_KEY is unchanged"
        ) from exc


def encrypt_dakini_url(plaintext: str, *, key_override: Optional[str] = None) -> str:
    """Encrypt a Dakini webhook URL with the existing salt, never using JWT_SECRET."""
    if not isinstance(plaintext, str) or not plaintext.strip():
        raise CredentialEncryptionError("Dakini inbound webhook URL must be non-empty")
    dedicated_key = (
        (key_override if key_override is not None else settings.DAKINI_AGENT_ENCRYPTION_KEY)
        or settings.CREDENTIALS_ENCRYPTION_KEY
    ).strip()
    if not dedicated_key:
        raise CredentialEncryptionError(
            "DAKINI_AGENT_ENCRYPTION_KEY or CREDENTIALS_ENCRYPTION_KEY is required for encryption"
        )
    cipher = _derive_fernet(dedicated_key, DAKINI_WEBHOOK_SALT)
    return cipher.encrypt(plaintext.encode("utf-8")).decode("utf-8")


def identify_and_decrypt_dakini_url(
    ciphertext: str,
    *,
    allow_legacy_jwt_fallback: Optional[bool] = None,
    record_id: Optional[str] = None,
) -> tuple[str, str]:
    """Decrypt a Dakini webhook URL and report which key verified it.

    Returns (plaintext, key_source) where key_source is one of:
    'dakini_agent_key', 'credentials_key', or 'legacy_jwt_secret'.
    Legacy JWT_SECRET decryption is disabled unless ALLOW_LEGACY_JWT_SECRET_DECRYPT is True.
    """
    if not isinstance(ciphertext, str) or not ciphertext.strip():
        raise CredentialEncryptionError("Encrypted Dakini webhook URL is empty")

    allow_legacy = (
        settings.ALLOW_LEGACY_JWT_SECRET_DECRYPT
        if allow_legacy_jwt_fallback is None
        else bool(allow_legacy_jwt_fallback)
    )

    candidates: list[tuple[str, str]] = []
    seen_keys: set[str] = set()

    for source_name, raw_key in (
        ("dakini_agent_key", settings.DAKINI_AGENT_ENCRYPTION_KEY),
        ("credentials_key", settings.CREDENTIALS_ENCRYPTION_KEY),
    ):
        clean_key = (raw_key or "").strip()
        if clean_key and clean_key not in seen_keys:
            seen_keys.add(clean_key)
            candidates.append((source_name, clean_key))

    if allow_legacy:
        legacy_key = (settings.JWT_SECRET or "").strip()
        if legacy_key and legacy_key not in seen_keys:
            seen_keys.add(legacy_key)
            candidates.append(("legacy_jwt_secret", legacy_key))

    if not candidates:
        raise CredentialEncryptionError(
            "No Dakini decryption key is configured in runtime environment"
        )

    encoded_token = ciphertext.encode("utf-8")
    for source_name, key_material in candidates:
        cipher = _derive_fernet(key_material, DAKINI_WEBHOOK_SALT)
        try:
            plaintext = cipher.decrypt(encoded_token).decode("utf-8")
            if source_name == "legacy_jwt_secret":
                logger.warning(
                    "Dakini agent record decrypted with legacy JWT_SECRET fallback; re-encryption required (record_id=%s)",
                    record_id or "unknown",
                )
            return plaintext, source_name
        except (InvalidToken, ValueError):
            continue

    raise CredentialEncryptionError(
        "Could not decrypt saved Dakini webhook URL with any configured key"
    )


def decrypt_dakini_url(
    ciphertext: str,
    *,
    allow_legacy_jwt_fallback: Optional[bool] = None,
    record_id: Optional[str] = None,
) -> str:
    """Decrypt a Dakini webhook URL and return only the plaintext string."""
    plaintext, _ = identify_and_decrypt_dakini_url(
        ciphertext,
        allow_legacy_jwt_fallback=allow_legacy_jwt_fallback,
        record_id=record_id,
    )
    return plaintext
