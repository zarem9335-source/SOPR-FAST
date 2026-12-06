import base64
import hashlib
import json
import re
from typing import List, Dict, Any
import httpx


def parse_wg_ini_block(block: str, fallback_name: str = "Node") -> Dict[str, Any]:
    """Parses a single WireGuard [Interface] + [Peer] INI configuration block."""
    data: Dict[str, str] = {}
    name = fallback_name

    for raw_line in block.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#"):
            # Extract node name if present in comment e.g. "# Name: Frankfurt Gaming 01" or "# US-East-1"
            comment = line.lstrip("#").strip()
            if comment.lower().startswith("name:"):
                name = comment.split(":", 1)[1].strip()
            elif len(comment) < 48 and not comment.startswith("["):
                name = comment
            continue
        if line.startswith("[") and line.endswith("]"):
            continue
        if "=" in line:
            k, v = line.split("=", 1)
            data[k.strip().lower()] = v.strip()

    if "privatekey" not in data or "publickey" not in data or "endpoint" not in data:
        raise ValueError("Missing mandatory WireGuard fields (PrivateKey, PublicKey, Endpoint)")

    # Infer country code from name if possible (e.g., "DE - Frankfurt" or "[SG] Singapore")
    country_code = "US"
    cc_match = re.search(r"\b([A-Z]{2})\b", name.upper())
    if cc_match:
        country_code = cc_match.group(1)

    uid_seed = f"{data['endpoint']}:{data['publickey']}"
    external_uid = hashlib.sha256(uid_seed.encode("utf-8")).hexdigest()[:24]

    return {
        "external_uid": external_uid,
        "name": name,
        "country_code": country_code,
        "region": "Subscription",
        "endpoint": data["endpoint"],
        "public_key": data["publickey"],
        "private_key": data["privatekey"],
        "preshared_key": data.get("presharedkey"),
        "client_address": data.get("address", "10.66.66.2/32"),
        "dns": data.get("dns", "1.1.1.1, 8.8.8.8"),
        "allowed_ips": data.get("allowedips", "0.0.0.0/0, ::/0"),
        "mtu": int(data.get("mtu", 1380)),
        "persistent_keepalive": int(data.get("persistentkeepalive", 20)),
        "tags": ["Auto-Synced", "Gaming"],
    }


def parse_subscription_payload(raw_text: str) -> List[Dict[str, Any]]:
    """
    Supports three WireGuard subscription formats automatically:
      1. JSON array or object with `nodes` / `servers` list
      2. Base64-encoded JSON or multi-block INI text
      3. Multi-block plain text WireGuard `.conf` separated by `---` or multiple `[Interface]` headers
    """
    text = raw_text.strip()
    if not text:
        return []

    # Attempt Base64 decode if not starting with '{', '[', or '#'
    if not text.startswith("{") and not text.startswith("[") and not text.startswith("#"):
        try:
            padded = text + "=" * (-len(text) % 4)
            decoded = base64.b64decode(padded).decode("utf-8", errors="strict").strip()
            if decoded.startswith("{") or decoded.startswith("[") or "[Interface]" in decoded:
                text = decoded
        except Exception:
            pass

    # Format 1: JSON
    if text.startswith("{") or text.startswith("[") and not text.startswith("[Interface]"):
        parsed_json = json.loads(text)
        items = parsed_json if isinstance(parsed_json, list) else parsed_json.get("nodes") or parsed_json.get("servers") or []
        results = []
        for idx, item in enumerate(items):
            if "raw_conf" in item:
                results.append(parse_wg_ini_block(item["raw_conf"], item.get("name", f"Node #{idx+1}")))
            else:
                endpoint = item["endpoint"]
                pubkey = item["public_key"]
                uid = hashlib.sha256(f"{endpoint}:{pubkey}".encode()).hexdigest()[:24]
                results.append({
                    "external_uid": uid,
                    "name": item.get("name", f"WG Node #{idx+1}"),
                    "country_code": item.get("country_code", "US"),
                    "region": item.get("region", "Global"),
                    "endpoint": endpoint,
                    "public_key": pubkey,
                    "private_key": item["private_key"],
                    "preshared_key": item.get("preshared_key"),
                    "client_address": item.get("client_address", "10.66.66.2/32"),
                    "dns": item.get("dns", "1.1.1.1, 8.8.8.8"),
                    "allowed_ips": item.get("allowed_ips", "0.0.0.0/0, ::/0"),
                    "mtu": int(item.get("mtu", 1380)),
                    "persistent_keepalive": int(item.get("persistent_keepalive", 20)),
                    "tags": item.get("tags", ["Auto-Synced"]),
                })
        return results

    # Format 2: Multi-block WireGuard INI text
    # Split before each `[Interface]` while preserving preceding comment line if present
    blocks = re.split(r"(?=(?:^#.*\n)?^\[Interface\])", text, flags=re.MULTILINE)
    results = []
    for idx, blk in enumerate(blocks):
        blk = blk.strip()
        if "[Interface]" not in blk:
            continue
        results.append(parse_wg_ini_block(blk, fallback_name=f"WG Server #{idx+1}"))
    return results


async def fetch_and_parse_subscription(url: str) -> List[Dict[str, Any]]:
    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        resp = await client.get(url, headers={"User-Agent": "SOPR-FAST-Controller/1.0"})
        resp.raise_for_status()
        return parse_subscription_payload(resp.text)
