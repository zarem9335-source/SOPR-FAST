from contextlib import asynccontextmanager
from pathlib import Path
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from app.config import settings
from app.database import engine, Base, AsyncSessionLocal
from app.models import AdminUser, SupportedGame, WireGuardSubscription
from app.security import hash_password
from app.routers import admin, client
from app.routers.admin import sync_subscription_by_id

scheduler = AsyncIOScheduler()


async def seed_initial_data():
    async with AsyncSessionLocal() as db:
        # 1. Seed default Admin user
        res = await db.execute(select(AdminUser).where(AdminUser.username == settings.ADMIN_USERNAME))
        if not res.scalar_one_or_none():
            db.add(AdminUser(
                username=settings.ADMIN_USERNAME,
                password_hash=hash_password(settings.ADMIN_PASSWORD),
            ))

        # 2. Seed popular default games
        game_count = (await db.execute(select(SupportedGame))).scalars().all()
        if not game_count:
            default_games = [
                SupportedGame(
                    name="VALORANT",
                    category="Tactical FPS",
                    icon_url="https://img.icons8.com/color/96/valorant.png",
                    executables=["VALORANT-Win64-Shipping.exe", "VALORANT.exe"],
                ),
                SupportedGame(
                    name="Counter-Strike 2",
                    category="Tactical FPS",
                    icon_url="https://img.icons8.com/color/96/counter-strike.png",
                    executables=["cs2.exe"],
                ),
                SupportedGame(
                    name="League of Legends",
                    category="MOBA",
                    icon_url="https://img.icons8.com/color/96/league-of-legends.png",
                    executables=["League of Legends.exe"],
                ),
                SupportedGame(
                    name="Apex Legends",
                    category="Battle Royale",
                    icon_url="https://img.icons8.com/color/96/apex-legends.png",
                    executables=["r5apex.exe", "r5apex_dx12.exe"],
                ),
                SupportedGame(
                    name="Fortnite",
                    category="Battle Royale",
                    icon_url="https://img.icons8.com/color/96/fortnite.png",
                    executables=["FortniteClient-Win64-Shipping.exe"],
                ),
                SupportedGame(
                    name="Call of Duty: Warzone",
                    category="Battle Royale",
                    icon_url="https://img.icons8.com/color/96/call-of-duty.png",
                    executables=["cod.exe", "ModernWarfare.exe"],
                ),
                SupportedGame(
                    name="Dota 2",
                    category="MOBA",
                    icon_url="https://img.icons8.com/color/96/dota.png",
                    executables=["dota2.exe"],
                ),
                SupportedGame(
                    name="Escape from Tarkov",
                    category="Extraction FPS",
                    icon_url="https://img.icons8.com/fluency/96/crosshair.png",
                    executables=["EscapeFromTarkov.exe"],
                ),
            ]
            db.add_all(default_games)
        await db.commit()


async def scheduled_subscription_sync():
    async with AsyncSessionLocal() as db:
        res = await db.execute(select(WireGuardSubscription).where(WireGuardSubscription.auto_sync == True))
        subs = res.scalars().all()
        for sub in subs:
            await sync_subscription_by_id(sub.id, db)


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    await seed_initial_data()
    scheduler.add_job(scheduled_subscription_sync, "interval", minutes=15, id="wg_sub_sync", replace_existing=True)
    scheduler.start()
    yield
    scheduler.shutdown(wait=False)


app = FastAPI(title=settings.APP_NAME, version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(admin.router)
app.include_router(client.router)

static_dir = Path(__file__).resolve().parent.parent / "static"
app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")


@app.get("/")
async def root_redirect():
    return RedirectResponse(url="/admin")


@app.get("/admin")
async def serve_admin_panel():
    return FileResponse(str(static_dir / "index.html"))


@app.get("/health")
async def health_check():
    return {"status": "healthy", "service": "SOPR FAST API"}
