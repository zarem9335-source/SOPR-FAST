from datetime import datetime
from sqlalchemy import (
    Column, Integer, String, Boolean, DateTime, Text, ForeignKey, JSON
)
from sqlalchemy.orm import relationship
from app.database import Base


class AdminUser(Base):
    __tablename__ = "admin_users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(64), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)


class WireGuardSubscription(Base):
    __tablename__ = "wg_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(128), nullable=False)
    url = Column(Text, nullable=False)
    auto_sync = Column(Boolean, default=True)
    sync_interval_minutes = Column(Integer, default=60)
    last_synced_at = Column(DateTime, nullable=True)
    last_status = Column(String(255), default="Pending initial sync")
    node_count = Column(Integer, default=0)
    created_at = Column(DateTime, default=datetime.utcnow)

    nodes = relationship("ServerNode", back_populates="subscription", cascade="all, delete-orphan")


class ServerNode(Base):
    __tablename__ = "server_nodes"

    id = Column(Integer, primary_key=True, index=True)
    subscription_id = Column(Integer, ForeignKey("wg_subscriptions.id", ondelete="CASCADE"), nullable=True)
    external_uid = Column(String(128), nullable=True, index=True)
    name = Column(String(128), nullable=False)
    country_code = Column(String(8), default="US")
    region = Column(String(64), default="North America")
    endpoint = Column(String(255), nullable=False)        # e.g. 203.0.113.10:51820
    public_key = Column(String(128), nullable=False)
    private_key = Column(String(128), nullable=False)      # Client Interface PrivateKey
    preshared_key = Column(String(128), nullable=True)
    client_address = Column(String(64), default="10.66.66.2/32")
    dns = Column(String(128), default="1.1.1.1, 8.8.8.8")
    allowed_ips = Column(String(255), default="0.0.0.0/0, ::/0")
    mtu = Column(Integer, default=1380)
    persistent_keepalive = Column(Integer, default=20)
    tags = Column(JSON, default=list)                      # e.g. ["Low Ping", "Valorant", "FPS"]
    status = Column(String(32), default="online")          # online | maintenance
    enabled = Column(Boolean, default=True)
    load_percent = Column(Integer, default=12)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    subscription = relationship("WireGuardSubscription", back_populates="nodes")


class LicenseKey(Base):
    __tablename__ = "license_keys"

    id = Column(Integer, primary_key=True, index=True)
    key = Column(String(32), unique=True, nullable=False, index=True)  # SOPR-XXXX-XXXX-XXXX
    duration_days = Column(Integer, nullable=False, default=30)
    max_devices = Column(Integer, nullable=False, default=1)
    bound_hwids = Column(JSON, default=list)               # List of bound SHA-256 HWIDs
    activated_at = Column(DateTime, nullable=True)
    expires_at = Column(DateTime, nullable=True)
    last_seen_at = Column(DateTime, nullable=True)
    last_ip = Column(String(64), nullable=True)
    is_revoked = Column(Boolean, default=False)
    note = Column(String(255), default="")
    created_at = Column(DateTime, default=datetime.utcnow)


class SupportedGame(Base):
    __tablename__ = "supported_games"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(128), nullable=False, unique=True)
    category = Column(String(64), default="FPS")
    icon_url = Column(Text, default="")
    executables = Column(JSON, default=list)               # e.g. ["VALORANT-Win64-Shipping.exe", "VALORANT.exe"]
    enabled = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
