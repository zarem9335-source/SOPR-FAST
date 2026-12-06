from pydantic_settings import BaseSettings
import secrets


class Settings(BaseSettings):
    APP_NAME: str = "SOPR FAST Control Plane"
    DATABASE_URL: str = "sqlite+aiosqlite:///./sopr_fast.db"
    JWT_SECRET_KEY: str = secrets.token_hex(32)
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 720
    CONFIG_ENCRYPTION_MASTER_KEY: str = secrets.token_hex(32)
    ADMIN_USERNAME: str = "admin"
    ADMIN_PASSWORD: str = "Admin@SoprFast2026"
    CLIENT_LATEST_VERSION: str = "1.0.0"
    CLIENT_DOWNLOAD_URL: str = "https://github.com/example/sopr-fast/releases/latest/download/SOPR-FAST-Setup-1.0.0.exe"
    CLIENT_RELEASE_NOTES: str = "Initial production release with WinTUN process split-tunneling."

    class Config:
        env_file = ".env"
        extra = "ignore"


settings = Settings()
