import React, { useState, useEffect } from 'react';
import { Minus, X, Settings, ShieldCheck, Clock, ArrowDownToLine } from 'lucide-react';
import { GameItem, ServerNode, LicenseSession } from './types';
import { LicenseGate } from './components/LicenseGate';
import { GamesDashboard } from './components/GamesDashboard';
import { BoostView } from './components/BoostView';
import { SettingsModal } from './components/SettingsModal';

const DEFAULT_API_URL = 'http://127.0.0.1:8000';

export default function App() {
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(
    () => localStorage.getItem('sopr_api_url') || DEFAULT_API_URL
  );
  const [session, setSession] = useState<LicenseSession | null>(null);
  const [servers, setServers] = useState<ServerNode[]>([]);
  const [games, setGames] = useState<GameItem[]>([]);
  const [selectedGame, setSelectedGame] = useState<GameItem | null>(null);
  const [isBoosting, setIsBoosting] = useState(false);
  const [activeNodeId, setActiveNodeId] = useState<number | undefined>(undefined);
  const [fullTunnel, setFullTunnel] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [lockNotice, setLockNotice] = useState<string | null>(null);

  const handleApiUrlChange = (url: string) => {
    setApiBaseUrl(url);
    localStorage.setItem('sopr_api_url', url);
  };

  // Auto-restore saved license key on startup
  useEffect(() => {
    const savedKey = localStorage.getItem('sopr_license_key');
    if (savedKey) {
      window.soprAPI
        .activateLicense(apiBaseUrl, savedKey)
        .then((res) => handleActivated(res))
        .catch(() => {
          localStorage.removeItem('sopr_license_key');
        });
    }
  }, []);

  // Mandatory 15-Minute Online Heartbeat Enforcement
  useEffect(() => {
    if (!session) return;
    const interval = setInterval(async () => {
      try {
        const hb = await window.soprAPI.heartbeat(
          apiBaseUrl,
          session.license_key,
          activeNodeId,
          selectedGame?.name
        );
        setSession((prev) =>
          prev
            ? {
                ...prev,
                remaining_days: hb.remaining_days,
                remaining_seconds: hb.remaining_seconds,
              }
            : null
        );
      } catch (err: any) {
        // Immediately drop tunnel and lock app if expired or revoked
        await window.soprAPI.boostDisconnect().catch(() => {});
        setIsBoosting(false);
        setSelectedGame(null);
        setSession(null);
        localStorage.removeItem('sopr_license_key');
        setLockNotice(err?.message || 'License expired or revoked. Tunnel disconnected.');
      }
    }, 15 * 60 * 1000);

    return () => clearInterval(interval);
  }, [session, apiBaseUrl, activeNodeId, selectedGame]);

  const handleActivated = (payload: any) => {
    setLockNotice(null);
    localStorage.setItem('sopr_license_key', payload.license_key);
    setSession({
      license_key: payload.license_key,
      hwid: payload.hwid,
      expires_at: payload.expires_at,
      remaining_days: payload.remaining_days,
      remaining_seconds: payload.remaining_seconds,
      max_devices: payload.max_devices,
    });
    setServers(payload.servers || []);

    // Merge server-pushed games with any local custom games
    const savedCustom: GameItem[] = JSON.parse(localStorage.getItem('sopr_custom_games') || '[]');
    setGames([...(payload.games || []), ...savedCustom]);
  };

  const handleAddCustomGame = (custom: GameItem) => {
    const savedCustom: GameItem[] = JSON.parse(localStorage.getItem('sopr_custom_games') || '[]');
    const updated = [...savedCustom, custom];
    localStorage.setItem('sopr_custom_games', JSON.stringify(updated));
    setGames((prev) => [...prev, custom]);
  };

  const handleScanComplete = (foundExes: string[]) => {
    const lowerSet = new Set(foundExes.map((e) => e.toLowerCase()));
    setGames((prev) =>
      prev.map((g) => ({
        ...g,
        installed: g.installed || g.executables.some((exe) => lowerSet.has(exe.toLowerCase())),
      }))
    );
  };

  const handleLogoutLicense = async () => {
    await window.soprAPI.boostDisconnect().catch(() => {});
    localStorage.removeItem('sopr_license_key');
    setIsBoosting(false);
    setSelectedGame(null);
    setSession(null);
    setShowSettings(false);
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#080A0F] border border-slate-800/90 overflow-hidden">
      {/* Custom Frameless Titlebar */}
      <header className="drag-region h-12 px-4 bg-[#0B0E17] border-b border-slate-800/90 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-6 h-6 rounded-md bg-gradient-to-br from-cyan-400 to-indigo-600 flex items-center justify-center">
            <ShieldCheck className="w-4 h-4 text-slate-950 stroke-[2.5]" />
          </div>
          <span className="font-black text-xs tracking-[0.2em] text-white">SOPR FAST</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 font-mono">
            v1.0
          </span>
        </div>

        {/* License Status Pill (only visible after login) */}
        {session && (
          <div className="no-drag flex items-center gap-3">
            <div className="px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-xs flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-slate-400">License:</span>
              <strong className="text-emerald-400">{session.remaining_days} Days Left</strong>
            </div>

            <button
              onClick={() => setShowSettings(true)}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 transition"
              title="Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Window Controls */}
        <div className="no-drag flex items-center gap-1">
          <button
            onClick={() => window.soprAPI.windowControl('tray')}
            className="p-2 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
            title="Minimize to System Tray"
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => window.soprAPI.windowControl('minimize')}
            className="p-2 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
            title="Minimize"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => window.soprAPI.windowControl('close')}
            className="p-2 rounded hover:bg-red-600 text-slate-400 hover:text-white"
            title="Quit"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {lockNotice && (
        <div className="bg-red-950/90 border-b border-red-500/40 px-4 py-2 text-xs text-red-200 text-center">
          {lockNotice}
        </div>
      )}

      {/* Screen Router */}
      {!session ? (
        <LicenseGate
          apiBaseUrl={apiBaseUrl}
          onApiUrlChange={handleApiUrlChange}
          onActivated={handleActivated}
        />
      ) : !selectedGame ? (
        <GamesDashboard
          games={games}
          onSelectGame={(g) => setSelectedGame(g)}
          onAddCustomGame={handleAddCustomGame}
          onScanComplete={handleScanComplete}
        />
      ) : (
        <BoostView
          apiBaseUrl={apiBaseUrl}
          licenseKey={session.license_key}
          game={selectedGame}
          servers={servers}
          fullTunnel={fullTunnel}
          onBack={() => setSelectedGame(null)}
          onBoostStateChange={(active, nodeId) => {
            setIsBoosting(active);
            setActiveNodeId(nodeId);
          }}
        />
      )}

      {showSettings && session && (
        <SettingsModal
          apiBaseUrl={apiBaseUrl}
          hwid={session.hwid}
          fullTunnel={fullTunnel}
          onToggleFullTunnel={setFullTunnel}
          onLogoutLicense={handleLogoutLicense}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
