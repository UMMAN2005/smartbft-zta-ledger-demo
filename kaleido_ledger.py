"""
Kaleido / FireFly Ledger Client
================================
Async wrapper around the Kaleido FireFly REST API for committing
revocation records and fetching on-chain messages.
"""

import logging
import aiohttp
from typing import Any, Dict

from config import FIREFLY_BROADCAST, FIREFLY_MESSAGES, KALEIDO_AUTH

logger = logging.getLogger("Fabric-SDK")

HEADERS = {
    "Content-Type": "application/json",
    "Authorization": KALEIDO_AUTH,
}


async def commit_revocation(uav_id: str, reason: str) -> Dict[str, Any]:
    """
    POST a revocation message to the FireFly broadcast endpoint.
    Returns a dict with success flag and response data.
    """
    logger.warning(f"Initiating Tier-2 Consensus (Raft) for {uav_id}...")

    payload = {
        "data": [
            {
                "value": {
                    "action": "IDENTITY_REVOKED",
                    "uav_id": uav_id,
                    "reason": reason,
                }
            }
        ],
        "header": {"tag": "zt_bft_revocation"},
    }

    try:
        async with aiohttp.ClientSession() as session:
            async with session.post(
                FIREFLY_BROADCAST,
                json=payload,
                headers=HEADERS,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as res:
                body = await res.json()
                if res.status in (200, 202):
                    msg_id = body.get("header", {}).get("id", "unknown")
                    logger.info(
                        f"Transaction confirmed. {uav_id} revoked on-chain. "
                        f"Message ID: {msg_id}"
                    )
                    return {
                        "success": True,
                        "status_code": res.status,
                        "message_id": msg_id,
                        "body": body,
                    }
                else:
                    text = await res.text()
                    logger.error(
                        f"Ledger rejection: HTTP {res.status} - {text}"
                    )
                    return {
                        "success": False,
                        "status_code": res.status,
                        "error": text,
                    }
    except Exception as e:
        logger.error(f"Cloud backhaul failure: {e}")
        return {"success": False, "status_code": 0, "error": str(e)}


async def fetch_messages(
    tag: str = "zt_bft_revocation", limit: int = 25
) -> Dict[str, Any]:
    """
    GET recent messages from the FireFly namespace filtered by tag.
    """
    params = {
        "tag": tag, "limit": str(limit),
        "sort": "confirmed", "descending": "true",
    }

    try:
        async with aiohttp.ClientSession() as session:
            async with session.get(
                FIREFLY_MESSAGES,
                params=params,
                headers=HEADERS,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as res:
                if res.status == 200:
                    messages = await res.json()
                    logger.info(
                        f"Fetched {len(messages)} ledger messages"
                    )
                    return {"success": True, "messages": messages}
                else:
                    text = await res.text()
                    logger.error(
                        f"Fetch failed: HTTP {res.status} - {text}"
                    )
                    return {
                        "success": False, "error": text,
                        "messages": [],
                    }
    except Exception as e:
        logger.error(f"Failed to fetch ledger messages: {e}")
        return {"success": False, "error": str(e), "messages": []}


async def fetch_message_by_id(message_id: str) -> Dict[str, Any]:
    """Fetch a single message and its data by ID."""
    url = f"{FIREFLY_MESSAGES}/{message_id}"
    data_url = f"{url}/data"

    try:
        async with aiohttp.ClientSession() as session:
            async with session.get(
                url, headers=HEADERS,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as res:
                if res.status != 200:
                    text = await res.text()
                    return {"success": False, "error": text}
                message = await res.json()

            async with session.get(
                data_url, headers=HEADERS,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as res:
                data = await res.json() if res.status == 200 else []

            return {
                "success": True,
                "message": message,
                "data": data,
            }
    except Exception as e:
        logger.error(f"Failed to fetch message {message_id}: {e}")
        return {"success": False, "error": str(e)}
