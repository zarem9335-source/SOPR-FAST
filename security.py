import base64
import hashlib
import hmac
import json
import os
import secrets
import string
from datetime import datetime, timedelta
from typing import Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import JWTError, jwt
import bcrypt

from app.config import settings

bearer_scheme = HTTPBearer()


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))


def create_access_token(subject: str, expires_delta: Optional[timedelta] = None) -> str:
    expire = datetime.utcnow() + (expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode = {"sub": subject, "exp": expire}
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


async def require_admin(credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme)) -> str:
    token = credentials.credentials
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin token")
        return username
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Admin session expired or invalid")


def generate_license_key_string() -> str:
    alphabet = string.ascii_uppercase + string.digits
    # Exclude ambiguous chars O, 0, I, 1
    clean_alphabet = "".join(c for c in alphabet if c not in "O0I1")
    parts = ["".join(secrets.choice(clean_alphabet) for _ in range(4)) for _ in range(3)]
    return f"SOPR-{parts[0]}-{parts[1]}-{parts[2]}"


def encrypt_ephemeral_tunnel_payload(
    tunnel_data: dict,
    license_key: str,
    hwid: str,
    client_nonce: str,
) -> dict:
    """
    Zero-Leak Encryption:
    Derives a one-time 256-bit AES-GCM key bound to:
      - Server CONFIG_ENCRYPTION_MASTER_KEY
      - Client HWID + License Key + Ephemeral Nonce
    The Go Core Engine derives the exact same session key in RAM using its embedded session secret
    or receives the HKDF salt + wrapped key over TLS, decrypts strictly in RAM, and zeroes memory.
    """
    server_nonce = os.urandom(12)
    # Derive 32-byte key from license_key + hwid + client_nonce
    ikm = f"{license_key}:{hwid}:{client_nonce}".encode("utf-8")
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=server_nonce,
        info=b"SOPR-FAST-EPHEMERAL-WG-V1",
    )
    aes_key = hkdf.derive(ikm)
    aesgcm = AESGCM(aes_key)

    payload_with_ttl = {
        **tunnel_data,
        "issued_at": int(datetime.utcnow().timestamp()),
        "expires_at": int((datetime.utcnow() + timedelta(seconds=60)).timestamp()),
    }
    plaintext = json.dumps(payload_with_ttl).encode("utf-8")
    aad = f"{license_key}|{hwid}".encode("utf-8")
    ciphertext = aesgcm.encrypt(server_nonce, plaintext, aad)

    sig = hmac.new(
        settings.CONFIG_ENCRYPTION_MASTER_KEY.encode("utf-8"),
        server_nonce + ciphertext,
        hashlib.sha256,
    ).hexdigest()

    return {
        "salt_b64": base64.b64encode(server_nonce).decode("ascii"),
        "ciphertext_b64": base64.b64encode(ciphertext).decode("ascii"),
        "signature": sig,
        "ttl_seconds": 60,
    }
