from datetime import datetime, timedelta
import math
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import LicenseKey, ServerNode, SupportedGame
from app.schemas import (
    ClientActivateRequest,
    ClientHeartbeatRequest,
    ClientTunnelRequest,
    ServerNodeClientOut,
    GameOut,
)
from app.security import encrypt_ephemeral_tunnel_payload

router = APIRouter(prefix="/api/client", tags=["Desktop Client"])


async def validate_license_and_hwid(
    license_key: str,
    hwid: str,
    client_ip: str,
    db: AsyncSession,
    bind_if_new: bool = False,
) -> LicenseKey:
    clean_key = license_key.strip().upper()
    clean_hwid = hwid.strip().lower()

    if len(clean_hwid) != 64:
        raise HTTPException(status_code=400, detail="Invalid Hardware ID fingerprint")

    res = await db.execute(select(LicenseKey).where(LicenseKey.key == clean_key))
    lic = res.scalar_one_or_none()
    if not lic:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid license key.")

    if lic.is_revoked:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="License key has been revoked by administrator.")

    now = datetime.utcnow()

    # First-time activation
    if lic.activated_at is None:
        if not bind_if_new:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="License not yet activated.")
        lic.activated_at = now
        lic.expires_at = now + timedelta(days=lic.duration_days)
        lic.bound_hwids = [clean_hwid]
    else:
        if lic.expires_at and now >= lic.expires_at:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="License key has expired. Please renew.")

        bound_list = list(lic.bound_hwids or [])
        if clean_hwid not in bound_list:
            if len(bound_list) < lic.max_devices:
                bound_list.append(clean_hwid)
                lic.bound_hwids = bound_list
            else:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"HWID mismatch: License is bound to another PC ({len(bound_list)}/{lic.max_devices} devices used). Contact support for HWID reset.",
                )

    lic.last_seen_at = now
    lic.last_ip = client_ip
    await db.commit()
    await db.refresh(lic)
    return lic


@router.post("/activate")
async def activate_client_license(
    payload: ClientActivateRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    client_ip = request.client.host if request.client else "unknown"
    lic = await validate_license_and_hwid(
        payload.license_key, payload.hwid, client_ip, db, bind_if_new=True
    )

    remaining_seconds = max(0, int((lic.expires_at - datetime.utcnow()).total_seconds()))
    remaining_days = max(1, math.ceil(remaining_seconds / 86400)) if remaining_seconds > 0 else 0

    # Fetch enabled servers (without private keys)
    srv_res = await db.execute(
        select(ServerNode).where(ServerNode.enabled == True).order_by(ServerNode.region.asc(), ServerNode.name.asc())
    )
    servers = []
    for s in srv_res.scalars().all():
        probe_host = s.endpoint.split(":")[0]
        servers.append(
            ServerNodeClientOut(
                id=s.id,
                name=s.name,
                country_code=s.country_code,
                region=s.region,
                probe_host=probe_host,
                tags=s.tags or [],
                status=s.status,
                load_percent=s.load_percent,
            )
        )

    # Fetch enabled games
    game_res = await db.execute(
        select(SupportedGame).where(SupportedGame.enabled == True).order_by(SupportedGame.name.asc())
    )
    games = [GameOut.model_validate(g) for g in game_res.scalars().all()]

    return {
        "valid": True,
        "license_key": lic.key,
        "expires_at": lic.expires_at.isoformat(),
        "remaining_days": remaining_days,
        "remaining_seconds": remaining_seconds,
        "max_devices": lic.max_devices,
        "servers": servers,
        "games": games,
    }


@router.post("/heartbeat")
async def client_heartbeat(
    payload: ClientHeartbeatRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    client_ip = request.client.host if request.client else "unknown"
    lic = await validate_license_and_hwid(
        payload.license_key, payload.hwid, client_ip, db, bind_if_new=False
    )
    remaining_seconds = max(0, int((lic.expires_at - datetime.utcnow()).total_seconds()))
    remaining_days = max(1, math.ceil(remaining_seconds / 86400)) if remaining_seconds > 0 else 0

    return {
        "valid": True,
        "remaining_days": remaining_days,
        "remaining_seconds": remaining_seconds,
        "server_time": datetime.utcnow().isoformat(),
    }


@router.post("/tunnel/provision")
async def provision_ephemeral_tunnel(
    payload: ClientTunnelRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    Issues a short-lived (60s TTL), AES-256-GCM encrypted WireGuard configuration
    bound strictly to the requesting license_key, HWID, and ephemeral RAM nonce.
    """
    client_ip = request.client.host if request.client else "unknown"
    await validate_license_and_hwid(
        payload.license_key, payload.hwid, client_ip, db, bind_if_new=False
    )

    if len(payload.client_nonce) < 16:
        raise HTTPException(status_code=400, detail="Invalid ephemeral client nonce")

    res = await db.execute(select(ServerNode).where(ServerNode.id == payload.node_id))
    node = res.scalar_one_or_none()
    if not node or not node.enabled or node.status != "online":
        raise HTTPException(status_code=404, detail="Selected booster node is unavailable or under maintenance.")

    raw_tunnel_params = {
        "node_id": node.id,
        "node_name": node.name,
        "endpoint": node.endpoint,
        "public_key": node.public_key,
        "private_key": node.private_key,
        "preshared_key": node.preshared_key or "",
        "client_address": node.client_address,
        "dns": node.dns,
        "allowed_ips": node.allowed_ips,
        "mtu": node.mtu,
        "persistent_keepalive": node.persistent_keepalive,
    }

    encrypted_envelope = encrypt_ephemeral_tunnel_payload(
        tunnel_data=raw_tunnel_params,
        license_key=payload.license_key.strip().upper(),
        hwid=payload.hwid.strip().lower(),
        client_nonce=payload.client_nonce.strip(),
    )

    return {
        "node_id": node.id,
        "envelope": encrypted_envelope,
    }


@router.get("/manifest.json")
async def get_update_manifest():
    """Auto-updater endpoint checked by SOPR FAST.exe on launch."""
    return {
        "version": settings.CLIENT_LATEST_VERSION,
        "url": settings.CLIENT_DOWNLOAD_URL,
        "notes": settings.CLIENT_RELEASE_NOTES,
        "mandatory": False,
    }
