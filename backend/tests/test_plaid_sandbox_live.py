"""Opt-in, networked Sandbox check. Run from backend with
python -m pytest tests/test_plaid_sandbox_live.py -q
after setting PLAID_SANDBOX_CLIENT_ID and PLAID_SANDBOX_SECRET in the process.
The app's .env, database, linked Items and production credentials are never used.
"""
import asyncio
import os

import pytest
from plaid.model.item_remove_request import ItemRemoveRequest
from plaid.model.products import Products
from plaid.model.sandbox_public_token_create_request import SandboxPublicTokenCreateRequest

from app.providers.plaid_client import PlaidClient


@pytest.mark.asyncio
async def test_disposable_sandbox_item():
    client_id = os.getenv("PLAID_SANDBOX_CLIENT_ID")
    secret = os.getenv("PLAID_SANDBOX_SECRET")
    if not client_id or not secret:
        pytest.skip("Dedicated Plaid Sandbox credentials unavailable")

    client = PlaidClient(client_id, secret, environment="sandbox")
    sdk = client._client
    if sdk.api_client.configuration.host != "https://sandbox.plaid.com":
        pytest.fail("Sandbox host required", pytrace=False)
    stage = "create sample Item"
    try:
        public = await asyncio.to_thread(
            sdk.sandbox_public_token_create,
            SandboxPublicTokenCreateRequest(
                institution_id="ins_109508", initial_products=[Products("transactions")]
            ),
            _request_timeout=20,
        )
        stage = "exchange Sandbox public token"
        item = await client.exchange_public_token(public.public_token)
        try:
            stage = "read accounts"
            accounts = await client.get_accounts(item.access_token)
            ids = {account.external_account_id for account in accounts}
            if not ids:
                pytest.fail("Sandbox returned no accounts", pytrace=False)
            stage = "read initial transactions"
            cursor = None
            for attempt in range(12):
                if attempt:
                    await asyncio.sleep(2)
                patch = await client.sync_transactions(item.access_token, cursor)
                cursor = patch.next_cursor or None
                if patch.added_or_modified:
                    break
            if not patch.added_or_modified or not cursor:
                pytest.fail("Initial Sandbox sync did not finish within the polling window", pytrace=False)
            if any(row.external_account_id not in ids for row in patch.added_or_modified):
                pytest.fail("Transaction references an unknown account", pytrace=False)
            stage = "resume sync"
            await client.sync_transactions(item.access_token, cursor)
        finally:
            try:
                await asyncio.to_thread(
                    sdk.item_remove, ItemRemoveRequest(access_token=item.access_token), _request_timeout=20
                )
            except Exception:
                pytest.fail("Sandbox Item cleanup failed. Check the Sandbox dashboard.", pytrace=False)
    except Exception:
        # SDK messages can contain request details, including credentials.
        pytest.fail(f"Plaid Sandbox failed at stage {stage}", pytrace=False)
