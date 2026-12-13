"""Incremental credential migration, audit, encrypted backup, and rollback CLI.

Usage examples (from CRM-Backend or repo root):
  python CRM-Backend/scripts/migrate_credentials_to_supabase.py --audit --allow-legacy-jwt
  python CRM-Backend/scripts/migrate_credentials_to_supabase.py --backup backup.json
  python CRM-Backend/scripts/migrate_credentials_to_supabase.py --reencrypt-dakini --allow-legacy-jwt
  python CRM-Backend/scripts/migrate_credentials_to_supabase.py --verify-dakini
  python CRM-Backend/scripts/migrate_credentials_to_supabase.py --rollback-dakini backup.json

No secret values or decrypted URLs are ever written to stdout, logs, or backups.
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
from typing import Any
import uuid

_SCRIPT_DIR = Path(__file__).resolve().parent
_BACKEND_DIR = _SCRIPT_DIR.parent
_REPO_ROOT = _BACKEND_DIR.parent
for _p in (str(_REPO_ROOT), str(_BACKEND_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.application.services.credential_service import CredentialService
from backend.app.core.config import settings
from backend.app.core.secrets import (
    CredentialEncryptionError,
    decrypt_credential,
    encrypt_credential,
    encrypt_dakini_url,
    identify_and_decrypt_dakini_url,
)
from backend.app.data.database import get_session_factory
from backend.app.data.models.dakini_calling import DakiniAgentIntegration
from backend.app.data.models.meta_integration import MetaIntegration

# Explicitly mapped third-party credentials allowed into integration_credentials.
# Bootstrap secrets (DATABASE_URL, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET,
# CREDENTIALS_ENCRYPTION_KEY, DAKINI_AGENT_ENCRYPTION_KEY) are intentionally excluded.
PROVIDER_ENV_MAP: dict[str, list[tuple[str, str]]] = {
    "gemini": [
        ("api_key", "GEMINI_API_KEY"),
    ],
    "ai_service": [
        ("internal_api_key", "AI_INTERNAL_API_KEY"),
    ],
    "meta": [
        ("access_token", "META_ACCESS_TOKEN"),
        ("app_secret", "META_APP_SECRET"),
        ("verify_token", "META_VERIFY_TOKEN"),
    ],
    "dakini": [
        ("inbound_webhook_url", "DAKINI_INBOUND_WEBHOOK_URL"),
    ],
    "sim_caller": [
        ("webhook_token", "SIM_CALLER_WEBHOOK_TOKEN"),
    ],
}


async def audit_dakini_records(
    session: AsyncSession,
    *,
    allow_legacy_jwt_fallback: bool = False,
) -> dict[str, Any]:
    """Audit all DakiniAgentIntegration rows without mutating the database."""
    rows = (
        await session.execute(
            select(DakiniAgentIntegration).order_by(DakiniAgentIntegration.created_at.asc())
        )
    ).scalars().all()

    summary: dict[str, Any] = {
        "total": len(rows),
        "dakini_agent_key": 0,
        "credentials_key": 0,
        "legacy_jwt_secret": 0,
        "undecryptable": 0,
        "legacy_ids": [],
        "undecryptable_ids": [],
    }

    for row in rows:
        try:
            _, key_source = identify_and_decrypt_dakini_url(
                row.inbound_webhook_url_encrypted,
                allow_legacy_jwt_fallback=allow_legacy_jwt_fallback,
                record_id=str(row.id),
            )
            summary[key_source] += 1
            if key_source == "legacy_jwt_secret":
                summary["legacy_ids"].append(str(row.id))
        except CredentialEncryptionError:
            summary["undecryptable"] += 1
            summary["undecryptable_ids"].append(str(row.id))

    return summary


async def audit_meta_records(session: AsyncSession) -> dict[str, int]:
    """Count plaintext vs encrypted MetaIntegration rows without reading tokens."""
    rows = (await session.execute(select(MetaIntegration))).scalars().all()
    encrypted_count = sum(1 for row in rows if bool(row.token_encrypted))
    return {
        "total": len(rows),
        "encrypted": encrypted_count,
        "legacy_plaintext": len(rows) - encrypted_count,
    }


async def create_encrypted_backup(
    session: AsyncSession,
    backup_path: Path,
) -> dict[str, Any]:
    """Save original encrypted Dakini and Meta values (never plaintext) for rollback."""
    dakini_rows = (
        await session.execute(
            select(DakiniAgentIntegration).order_by(DakiniAgentIntegration.created_at.asc())
        )
    ).scalars().all()

    dakini_backup = [
        {
            "id": str(row.id),
            "organization_id": str(row.organization_id),
            "user_id": str(row.user_id),
            "inbound_webhook_url_encrypted": row.inbound_webhook_url_encrypted,
        }
        for row in dakini_rows
    ]

    meta_rows = (
        await session.execute(select(MetaIntegration).order_by(MetaIntegration.created_at.asc()))
    ).scalars().all()
    meta_backup = []
    for row in meta_rows:
        # Never write plaintext page tokens to disk: wrap legacy plaintext with Fernet.
        token_cipher = (
            row.page_access_token
            if bool(row.token_encrypted)
            else encrypt_credential(row.page_access_token)
        )
        meta_backup.append(
            {
                "id": str(row.id),
                "organization_id": str(row.organization_id),
                "page_id": row.page_id,
                "token_encrypted": bool(row.token_encrypted),
                "token_backup_ciphertext": token_cipher,
            }
        )

    payload = {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "dakini_agent_integrations": dakini_backup,
        "meta_integrations": meta_backup,
    }
    backup_path.parent.mkdir(parents=True, exist_ok=True)
    backup_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    try:
        os.chmod(backup_path, 0o600)
    except OSError:
        pass
    return {
        "dakini_rows_backed_up": len(dakini_backup),
        "meta_rows_backed_up": len(meta_backup),
        "backup_path": str(backup_path),
    }


async def reencrypt_legacy_dakini_records(
    session: AsyncSession,
    *,
    allow_legacy_jwt_fallback: bool,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Decrypt legacy Dakini rows, re-encrypt with dedicated key, and verify before commit."""
    if not (settings.DAKINI_AGENT_ENCRYPTION_KEY or "").strip():
        raise CredentialEncryptionError(
            "DAKINI_AGENT_ENCRYPTION_KEY must be configured before re-encrypting Dakini records"
        )

    rows = (
        await session.execute(
            select(DakiniAgentIntegration).order_by(DakiniAgentIntegration.created_at.asc())
        )
    ).scalars().all()

    reencrypted_ids: list[str] = []
    already_dedicated = 0
    undecryptable_ids: list[str] = []

    for row in rows:
        try:
            plaintext, key_source = identify_and_decrypt_dakini_url(
                row.inbound_webhook_url_encrypted,
                allow_legacy_jwt_fallback=allow_legacy_jwt_fallback,
                record_id=str(row.id),
            )
        except CredentialEncryptionError:
            undecryptable_ids.append(str(row.id))
            continue

        if key_source == "dakini_agent_key":
            already_dedicated += 1
            continue

        new_ciphertext = encrypt_dakini_url(plaintext, key_override=settings.DAKINI_AGENT_ENCRYPTION_KEY)
        verified_plain, verified_source = identify_and_decrypt_dakini_url(
            new_ciphertext,
            allow_legacy_jwt_fallback=False,
            record_id=str(row.id),
        )
        if verified_plain != plaintext or verified_source != "dakini_agent_key":
            raise CredentialEncryptionError(
                f"Post-encryption verification failed for DakiniAgentIntegration {row.id}"
            )

        reencrypted_ids.append(str(row.id))
        if not dry_run:
            row.inbound_webhook_url_encrypted = new_ciphertext

    if undecryptable_ids:
        await session.rollback()
        raise CredentialEncryptionError(
            f"Aborting migration: undecryptable DakiniAgentIntegration IDs={undecryptable_ids}"
        )

    if not dry_run and reencrypted_ids:
        await session.commit()
    else:
        await session.rollback()

    return {
        "dry_run": dry_run,
        "total": len(rows),
        "already_dedicated": already_dedicated,
        "reencrypted_count": len(reencrypted_ids),
        "reencrypted_ids": reencrypted_ids,
    }


async def verify_dakini_records(session: AsyncSession) -> dict[str, Any]:
    """Verify every DakiniAgentIntegration row decrypts with legacy JWT fallback disabled."""
    audit = await audit_dakini_records(session, allow_legacy_jwt_fallback=False)
    return {
        **audit,
        "verified": audit["undecryptable"] == 0 and audit["legacy_jwt_secret"] == 0,
    }


async def rollback_dakini_from_backup(
    session: AsyncSession,
    backup_path: Path,
) -> dict[str, Any]:
    """Restore original encrypted Dakini values from a pre-migration backup file."""
    raw = json.loads(backup_path.read_text(encoding="utf-8"))
    entries = raw.get("dakini_agent_integrations") or []
    restored = 0
    missing_ids: list[str] = []

    for item in entries:
        row_id = uuid.UUID(item["id"])
        row = await session.get(DakiniAgentIntegration, row_id)
        if row is None:
            missing_ids.append(item["id"])
            continue
        row.inbound_webhook_url_encrypted = item["inbound_webhook_url_encrypted"]
        restored += 1

    await session.commit()
    return {"restored": restored, "missing_ids": missing_ids}


async def rollback_meta_from_backup(
    session: AsyncSession,
    backup_path: Path,
) -> dict[str, Any]:
    """Restore original MetaIntegration token state from an encrypted backup file."""
    raw = json.loads(backup_path.read_text(encoding="utf-8"))
    entries = raw.get("meta_integrations") or []
    restored = 0
    missing_ids: list[str] = []

    for item in entries:
        row_id = uuid.UUID(item["id"])
        row = await session.get(MetaIntegration, row_id)
        if row is None:
            missing_ids.append(item["id"])
            continue
        was_encrypted = bool(item.get("token_encrypted", False))
        cipher = item["token_backup_ciphertext"]
        if was_encrypted:
            row.page_access_token = cipher
            row.token_encrypted = True
        else:
            row.page_access_token = decrypt_credential(cipher)
            row.token_encrypted = False
        restored += 1

    await session.commit()
    return {"restored": restored, "missing_ids": missing_ids}


async def migrate_provider_from_env(
    session: AsyncSession,
    provider: str,
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Incrementally migrate configured non-bootstrap .env secrets for one provider."""
    norm_provider = provider.strip().lower()
    if norm_provider not in PROVIDER_ENV_MAP:
        raise ValueError(f"Unsupported provider '{provider}'. Choose from: {sorted(PROVIDER_ENV_MAP)}")

    svc = CredentialService(session)
    migrated: list[str] = []
    skipped_unset: list[str] = []

    for cred_key, setting_name in PROVIDER_ENV_MAP[norm_provider]:
        raw_val = getattr(settings, setting_name, None)
        clean_val = (raw_val or "").strip() if isinstance(raw_val, str) else ""
        if not clean_val:
            skipped_unset.append(cred_key)
            continue
        if not dry_run:
            await svc.set_credential(norm_provider, cred_key, clean_val, commit=False)
        migrated.append(cred_key)

    if not dry_run and migrated:
        await session.commit()
    elif dry_run:
        await session.rollback()

    return {
        "provider": norm_provider,
        "dry_run": dry_run,
        "migrated_keys": migrated,
        "skipped_unset": skipped_unset,
    }


async def migrate_meta_tokens(
    session: AsyncSession,
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Encrypt legacy MetaIntegration.page_access_token rows where token_encrypted is False."""
    rows = (await session.execute(select(MetaIntegration))).scalars().all()
    migrated_ids: list[str] = []
    already_encrypted = 0

    for row in rows:
        if row.token_encrypted:
            # Verify existing ciphertext decrypts cleanly with current key.
            decrypt_credential(row.page_access_token)
            already_encrypted += 1
            continue

        plaintext = row.page_access_token
        ciphertext = encrypt_credential(plaintext)
        if decrypt_credential(ciphertext) != plaintext:
            raise CredentialEncryptionError(
                f"MetaIntegration round-trip verification failed for {row.id}"
            )
        migrated_ids.append(str(row.id))
        if not dry_run:
            row.page_access_token = ciphertext
            row.token_encrypted = True

    if not dry_run and migrated_ids:
        await session.commit()
    elif dry_run:
        await session.rollback()

    return {
        "dry_run": dry_run,
        "total": len(rows),
        "already_encrypted": already_encrypted,
        "migrated_count": len(migrated_ids),
        "migrated_ids": migrated_ids,
    }


async def _run_cli(args: argparse.Namespace) -> int:
    session_factory = get_session_factory()
    async with session_factory() as session:
        if args.backup:
            res = await create_encrypted_backup(session, Path(args.backup))
            print(json.dumps({"backup": res}, indent=2))

        if args.audit:
            dakini_summary = await audit_dakini_records(
                session,
                allow_legacy_jwt_fallback=args.allow_legacy_jwt,
            )
            meta_summary = await audit_meta_records(session)
            env_presence = {
                provider: {
                    cred_key: bool((getattr(settings, setting_name, "") or "").strip())
                    for cred_key, setting_name in pairs
                }
                for provider, pairs in PROVIDER_ENV_MAP.items()
            }
            print(
                json.dumps(
                    {
                        "audit": {
                            "dakini_agent_integrations": dakini_summary,
                            "meta_integrations": meta_summary,
                            "env_credentials_configured": env_presence,
                        }
                    },
                    indent=2,
                )
            )

        if args.reencrypt_dakini:
            res = await reencrypt_legacy_dakini_records(
                session,
                allow_legacy_jwt_fallback=args.allow_legacy_jwt,
                dry_run=args.dry_run,
            )
            print(json.dumps({"reencrypt_dakini": res}, indent=2))

        if args.verify_dakini:
            res = await verify_dakini_records(session)
            print(json.dumps({"verify_dakini": res}, indent=2))
            if not res["verified"]:
                return 2

        if args.rollback_dakini:
            res = await rollback_dakini_from_backup(session, Path(args.rollback_dakini))
            print(json.dumps({"rollback_dakini": res}, indent=2))

        if args.migrate_provider:
            res = await migrate_provider_from_env(
                session,
                args.migrate_provider,
                dry_run=args.dry_run,
            )
            print(json.dumps({"migrate_provider": res}, indent=2))

        if args.migrate_meta_tokens:
            res = await migrate_meta_tokens(session, dry_run=args.dry_run)
            print(json.dumps({"migrate_meta_tokens": res}, indent=2))

        if args.rollback_meta:
            res = await rollback_meta_from_backup(session, Path(args.rollback_meta))
            print(json.dumps({"rollback_meta": res}, indent=2))

    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Incremental CRM credential migration utility")
    parser.add_argument("--audit", action="store_true", help="Audit Dakini, Meta, and env credential state")
    parser.add_argument("--dry-run", action="store_true", help="Simulate write operations without committing")
    parser.add_argument("--allow-legacy-jwt", action="store_true", help="Enable legacy JWT_SECRET read fallback for this run only")
    parser.add_argument("--backup", type=str, help="Write encrypted Dakini backup JSON to path")
    parser.add_argument("--reencrypt-dakini", action="store_true", help="Re-encrypt legacy Dakini URLs under DAKINI_AGENT_ENCRYPTION_KEY")
    parser.add_argument("--verify-dakini", action="store_true", help="Verify all Dakini records decrypt without legacy JWT fallback")
    parser.add_argument("--rollback-dakini", type=str, help="Restore Dakini encrypted URLs from backup JSON")
    parser.add_argument("--migrate-provider", type=str, help="Migrate one provider's .env credentials into integration_credentials")
    parser.add_argument("--migrate-meta-tokens", action="store_true", help="Encrypt legacy plaintext MetaIntegration tokens")
    parser.add_argument("--rollback-meta", type=str, help="Restore MetaIntegration tokens from backup JSON")
    args = parser.parse_args()
    return asyncio.run(_run_cli(args))


if __name__ == "__main__":
    raise SystemExit(main())
