from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel, Field


# --- Auth ---
class AdminLoginRequest(BaseModel):
    username: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


# --- Server Nodes ---
class ServerNodeCreate(BaseModel):
    name: str
    country_code: str = "US"
    region: str = "North America"
    endpoint: str
    public_key: str
    private_key: str
    preshared_key: Optional[str] = None
    client_address: str = "10.66.66.2/32"
    dns: str = "1.1.1.1, 8.8.8.8"
    allowed_ips: str = "0.0.0.0/0, ::/0"
    mtu: int = 1380
    persistent_keepalive: int = 20
    tags: List[str] = Field(default_factory=list)
    status: str = "online"
    enabled: bool = True


class ServerNodeRawConfImport(BaseModel):
    name: str
    country_code: str = "US"
    region: str = "Auto"
    tags: List[str] = Field(default_factory=lambda: ["Gaming"])
    raw_conf: str


class ServerNodeUpdate(BaseModel):
    name: Optional[str] = None
    country_code: Optional[str] = None
    region: Optional[str] = None
    endpoint: Optional[str] = None
    public_key: Optional[str] = None
    private_key: Optional[str] = None
    preshared_key: Optional[str] = None
    client_address: Optional[str] = None
    dns: Optional[str] = None
    mtu: Optional[int] = None
    persistent_keepalive: Optional[int] = None
    tags: Optional[List[str]] = None
    status: Optional[str] = None
    enabled: Optional[bool] = None


class ServerNodeAdminOut(BaseModel):
    id: int
    subscription_id: Optional[int]
    name: str
    country_code: str
    region: str
    endpoint: str
    public_key: str
    client_address: str
    mtu: int
    persistent_keepalive: int
    tags: List[str]
    status: str
    enabled: bool
    load_percent: int

    class Config:
        from_attributes = True


# Public node representation for Desktop Client (NO private/public keys or raw endpoints exposed unnecessarily)
class ServerNodeClientOut(BaseModel):
    id: int
    name: str
    country_code: str
    region: str
    probe_host: str   # IP/hostname only for ICMP/UDP ping benchmarking
    tags: List[str]
    status: str
    load_percent: int


# --- WireGuard Subscriptions ---
class SubscriptionCreate(BaseModel):
    name: str
    url: str
    auto_sync: bool = True
    sync_interval_minutes: int = 60


class SubscriptionOut(BaseModel):
    id: int
    name: str
    url: str
    auto_sync: bool
    sync_interval_minutes: int
    last_synced_at: Optional[datetime]
    last_status: str
    node_count: int

    class Config:
        from_attributes = True


# --- Licenses ---
class LicenseGenerateRequest(BaseModel):
    count: int = Field(default=1, ge=1, le=500)
    duration_days: int = Field(default=30, ge=1, le=3650)
    max_devices: int = Field(default=1, ge=1, le=10)
    note: str = ""


class LicenseExtendRequest(BaseModel):
    extra_days: int = Field(..., ge=1, le=3650)


class LicenseOut(BaseModel):
    id: int
    key: str
    duration_days: int
    max_devices: int
    bound_hwids: List[str]
    activated_at: Optional[datetime]
    expires_at: Optional[datetime]
    last_seen_at: Optional[datetime]
    last_ip: Optional[str]
    is_revoked: bool
    note: str
    created_at: datetime

    class Config:
        from_attributes = True


# --- Games ---
class GameCreate(BaseModel):
    name: str
    category: str = "FPS"
    icon_url: str = ""
    executables: List[str]
    enabled: bool = True


class GameOut(BaseModel):
    id: int
    name: str
    category: str
    icon_url: str
    executables: List[str]
    enabled: bool

    class Config:
        from_attributes = True


# --- Client API Payloads ---
class ClientActivateRequest(BaseModel):
    license_key: str
    hwid: str
    client_version: str = "1.0.0"


class ClientHeartbeatRequest(BaseModel):
    license_key: str
    hwid: str
    active_node_id: Optional[int] = None
    active_game: Optional[str] = None


class ClientTunnelRequest(BaseModel):
    license_key: str
    hwid: str
    node_id: int
    client_nonce: str  # 32-hex random nonce generated in RAM by Go core engine
