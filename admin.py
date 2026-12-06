from datetime import datetime, timedelta
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import AdminUser, ServerNode, WireGuardSubscription, LicenseKey, SupportedGame
from app.schemas import (
    AdminLoginRequest, TokenResponse,
    ServerNodeCreate, ServerNodeRawConfImport, ServerNodeUpdate, ServerNodeAdminOut,
    SubscriptionCreate, SubscriptionOut,
    LicenseGenerateRequest, LicenseExtendRequest, LicenseOut,
    GameCreate, GameOut,
)
from app.security import verify_password, create_access_token, require_admin, generate_license_key_string
from app.subscription_parser import parse_wg_ini_block, fetch_and_parse_subscription

router = APIRouter(prefix="/api/admin", tags=["Admin"])


@router.post("/login", response_model=TokenResponse)
async def admin_login(payload: AdminLoginRequest, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(AdminUser).where(AdminUser.username == payload.username))
    admin = result.scalar_one_or_none()
    if not admin or not verify_password(payload.password, admin.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    token = create_access_token(subject=admin.username)
    return TokenResponse(access_token=token)


@router.get("/stats")
async def get_dashboard_stats(
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    total_nodes = (await db.execute(select(func.count(ServerNode.id)))).scalar() or 0
    online_nodes = (await db.execute(select(func.count(ServerNode.id)).where(ServerNode.enabled == True, ServerNode.status == "online"))).scalar() or 0
    total_licenses = (await db.execute(select(func.count(LicenseKey.id)))).scalar() or 0
    active_licenses = (await db.execute(
        select(func.count(LicenseKey.id)).where(
            LicenseKey.is_revoked == False,
            LicenseKey.activated_at.isnot(None),
            LicenseKey.expires_at > datetime.utcnow(),
        )
    )).scalar() or 0
    total_games = (await db.execute(select(func.count(SupportedGame.id)))).scalar() or 0

    return {
        "total_nodes": total_nodes,
        "online_nodes": online_nodes,
        "total_licenses": total_licenses,
        "active_licenses": active_licenses,
        "total_games": total_games,
    }


# ==============================================================================
# WIRE-GUARD SERVERS
# ==============================================================================
@router.get("/servers", response_model=List[ServerNodeAdminOut])
async def list_servers(_: str = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(ServerNode).order_by(ServerNode.id.desc()))
    return res.scalars().all()


@router.post("/servers", response_model=ServerNodeAdminOut)
async def create_server(
    payload: ServerNodeCreate,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    node = ServerNode(**payload.model_dump())
    db.add(node)
    await db.commit()
    await db.refresh(node)
    return node


@router.post("/servers/import-conf", response_model=ServerNodeAdminOut)
async def import_server_from_conf(
    payload: ServerNodeRawConfImport,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    try:
        parsed = parse_wg_ini_block(payload.raw_conf, fallback_name=payload.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    node = ServerNode(
        name=payload.name,
        country_code=payload.country_code.upper(),
        region=payload.region,
        endpoint=parsed["endpoint"],
        public_key=parsed["public_key"],
        private_key=parsed["private_key"],
        preshared_key=parsed.get("preshared_key"),
        client_address=parsed["client_address"],
        dns=parsed["dns"],
        allowed_ips=parsed["allowed_ips"],
        mtu=parsed["mtu"],
        persistent_keepalive=parsed["persistent_keepalive"],
        tags=payload.tags,
        status="online",
        enabled=True,
    )
    db.add(node)
    await db.commit()
    await db.refresh(node)
    return node


@router.patch("/servers/{node_id}", response_model=ServerNodeAdminOut)
async def update_server(
    node_id: int,
    payload: ServerNodeUpdate,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(ServerNode).where(ServerNode.id == node_id))
    node = res.scalar_one_or_none()
    if not node:
        raise HTTPException(status_code=404, detail="Server node not found")

    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(node, k, v)
    await db.commit()
    await db.refresh(node)
    return node


@router.delete("/servers/{node_id}")
async def delete_server(
    node_id: int,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(ServerNode).where(ServerNode.id == node_id))
    node = res.scalar_one_or_none()
    if not node:
        raise HTTPException(status_code=404, detail="Server node not found")
    await db.delete(node)
    await db.commit()
    return {"deleted": True}


# ==============================================================================
# WIRE-GUARD SUBSCRIPTION IMPORTER (ADMIN-ONLY)
# ==============================================================================
async def sync_subscription_by_id(sub_id: int, db: AsyncSession) -> WireGuardSubscription:
    res = await db.execute(select(WireGuardSubscription).where(WireGuardSubscription.id == sub_id))
    sub = res.scalar_one_or_none()
    if not sub:
        raise HTTPException(status_code=404, detail="Subscription not found")

    try:
        parsed_nodes = await fetch_and_parse_subscription(sub.url)
        existing_res = await db.execute(select(ServerNode).where(ServerNode.subscription_id == sub.id))
        existing_by_uid = {n.external_uid: n for n in existing_res.scalars().all() if n.external_uid}

        seen_uids = set()
        for item in parsed_nodes:
            uid = item["external_uid"]
            seen_uids.add(uid)
            if uid in existing_by_uid:
                node = existing_by_uid[uid]
                node.name = item["name"]
                node.endpoint = item["endpoint"]
                node.public_key = item["public_key"]
                node.private_key = item["private_key"]
                node.preshared_key = item.get("preshared_key")
                node.client_address = item["client_address"]
                node.mtu = item["mtu"]
                node.persistent_keepalive = item["persistent_keepalive"]
            else:
                new_node = ServerNode(
                    subscription_id=sub.id,
                    external_uid=uid,
                    name=item["name"],
                    country_code=item["country_code"],
                    region=item["region"],
                    endpoint=item["endpoint"],
                    public_key=item["public_key"],
                    private_key=item["private_key"],
                    preshared_key=item.get("preshared_key"),
                    client_address=item["client_address"],
                    dns=item["dns"],
                    allowed_ips=item["allowed_ips"],
                    mtu=item["mtu"],
                    persistent_keepalive=item["persistent_keepalive"],
                    tags=item["tags"],
                    status="online",
                    enabled=True,
                )
                db.add(new_node)

        # Remove stale nodes no longer present in subscription feed
        for uid, old_node in existing_by_uid.items():
            if uid not in seen_uids:
                await db.delete(old_node)

        sub.last_synced_at = datetime.utcnow()
        sub.last_status = f"OK ({len(parsed_nodes)} nodes synced)"
        sub.node_count = len(parsed_nodes)
        await db.commit()
        await db.refresh(sub)
        return sub
    except Exception as exc:
        sub.last_synced_at = datetime.utcnow()
        sub.last_status = f"Error: {str(exc)[:180]}"
        await db.commit()
        await db.refresh(sub)
        return sub


@router.get("/subscriptions", response_model=List[SubscriptionOut])
async def list_subscriptions(_: str = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(WireGuardSubscription).order_by(WireGuardSubscription.id.desc()))
    return res.scalars().all()


@router.post("/subscriptions", response_model=SubscriptionOut)
async def create_subscription(
    payload: SubscriptionCreate,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    sub = WireGuardSubscription(**payload.model_dump())
    db.add(sub)
    await db.commit()
    await db.refresh(sub)
    return await sync_subscription_by_id(sub.id, db)


@router.post("/subscriptions/{sub_id}/sync", response_model=SubscriptionOut)
async def manual_sync_subscription(
    sub_id: int,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await sync_subscription_by_id(sub_id, db)


@router.delete("/subscriptions/{sub_id}")
async def delete_subscription(
    sub_id: int,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(WireGuardSubscription).where(WireGuardSubscription.id == sub_id))
    sub = res.scalar_one_or_none()
    if not sub:
        raise HTTPException(status_code=404, detail="Subscription not found")
    await db.delete(sub)
    await db.commit()
    return {"deleted": True}


# ==============================================================================
# LICENSE KEY MANAGEMENT
# ==============================================================================
@router.get("/licenses", response_model=List[LicenseOut])
async def list_licenses(_: str = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(LicenseKey).order_by(LicenseKey.id.desc()))
    return res.scalars().all()


@router.post("/licenses/generate", response_model=List[LicenseOut])
async def generate_licenses(
    payload: LicenseGenerateRequest,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    created = []
    for _ in range(payload.count):
        key_str = generate_license_key_string()
        lic = LicenseKey(
            key=key_str,
            duration_days=payload.duration_days,
            max_devices=payload.max_devices,
            bound_hwids=[],
            note=payload.note,
        )
        db.add(lic)
        created.append(lic)
    await db.commit()
    for lic in created:
        await db.refresh(lic)
    return created


@router.post("/licenses/{license_id}/reset-hwid", response_model=LicenseOut)
async def reset_license_hwid(
    license_id: int,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(LicenseKey).where(LicenseKey.id == license_id))
    lic = res.scalar_one_or_none()
    if not lic:
        raise HTTPException(status_code=404, detail="License not found")
    lic.bound_hwids = []
    await db.commit()
    await db.refresh(lic)
    return lic


@router.post("/licenses/{license_id}/extend", response_model=LicenseOut)
async def extend_license(
    license_id: int,
    payload: LicenseExtendRequest,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(LicenseKey).where(LicenseKey.id == license_id))
    lic = res.scalar_one_or_none()
    if not lic:
        raise HTTPException(status_code=404, detail="License not found")

    if lic.expires_at and lic.expires_at > datetime.utcnow():
        lic.expires_at = lic.expires_at + timedelta(days=payload.extra_days)
    elif lic.activated_at:
        lic.expires_at = datetime.utcnow() + timedelta(days=payload.extra_days)
    else:
        lic.duration_days += payload.extra_days

    await db.commit()
    await db.refresh(lic)
    return lic


@router.post("/licenses/{license_id}/toggle-revoke", response_model=LicenseOut)
async def toggle_revoke_license(
    license_id: int,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(LicenseKey).where(LicenseKey.id == license_id))
    lic = res.scalar_one_or_none()
    if not lic:
        raise HTTPException(status_code=404, detail="License not found")
    lic.is_revoked = not lic.is_revoked
    await db.commit()
    await db.refresh(lic)
    return lic


@router.delete("/licenses/{license_id}")
async def delete_license(
    license_id: int,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(LicenseKey).where(LicenseKey.id == license_id))
    lic = res.scalar_one_or_none()
    if not lic:
        raise HTTPException(status_code=404, detail="License not found")
    await db.delete(lic)
    await db.commit()
    return {"deleted": True}


# ==============================================================================
# SUPPORTED GAMES MANAGEMENT
# ==============================================================================
@router.get("/games", response_model=List[GameOut])
async def list_games_admin(_: str = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(SupportedGame).order_by(SupportedGame.name.asc()))
    return res.scalars().all()


@router.post("/games", response_model=GameOut)
async def create_game(
    payload: GameCreate,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    game = SupportedGame(**payload.model_dump())
    db.add(game)
    await db.commit()
    await db.refresh(game)
    return game


@router.delete("/games/{game_id}")
async def delete_game(
    game_id: int,
    _: str = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(SupportedGame).where(SupportedGame.id == game_id))
    game = res.scalar_one_or_none()
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
    await db.delete(game)
    await db.commit()
    return {"deleted": True}
