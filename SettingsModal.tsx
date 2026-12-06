import React, { useState } from 'react';
import { X, RefreshCw, Shield, Power, Download, CheckCircle2, LogOut } from 'lucide-react';

interface Props {
  apiBaseUrl: string;
  hwid: string;
  fullTunnel: boolean;
  onToggleFullTunnel: (v: boolean) => void;
  onLogoutLicense: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<Props> = ({
  apiBaseUrl,
  hwid,
  fullTunnel,
  onToggleFullTunnel,
  onLogoutLicense,
  onClose,
}) => {
  const [autoStart, setAutoStart] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleAutoStart = async (checked: boolean) => {
    setAutoStart(checked);
    await window.soprAPI.setAutoLaunch(checked);
    setStatusMsg(checked ? 'Enabled launch on Windows startup.' : 'Disabled launch on startup.');
  };

  const handleNetworkReset = async () => {
    await window.soprAPI.resetNetwork();
    setStatusMsg('Flushed Windows DNS resolver cache & reset Winsock catalog.');
  };

  const handleCheckUpdate = async () => {
    try {
      const info = await window.soprAPI.checkUpdate(apiBaseUrl);
      if (info.updateAvailable) {
        setStatusMsg(`Update v${info.version} available! Opening installer download...`);
        await window.soprAPI.openExternal(info.url);
      } else {
        setStatusMsg(`You are running the latest version (v${info.currentVersion}).`);
      }
    } catch {
      setStatusMsg('Could not reach update manifest server.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card w-full max-w-lg rounded-2xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <h3 className="text-base font-bold text-white tracking-wide">SOPR FAST Settings & Tools</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 text-sm">
          {/* Split Tunnel vs Full Tunnel */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div>
              <div className="font-semibold text-white flex items-center gap-2">
                <Shield className="w-4 h-4 text-cyan-400" /> Full System Tunnel Mode
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                Off (Recommended): Only boosts selected game .exe. On: Routes all Windows traffic.
              </div>
            </div>
            <input
              type="checkbox"
              checked={fullTunnel}
              onChange={(e) => onToggleFullTunnel(e.target.checked)}
              className="w-4 h-4 accent-cyan-400"
            />
          </div>

          {/* Start with Windows */}
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div>
              <div className="font-semibold text-white flex items-center gap-2">
                <Power className="w-4 h-4 text-indigo-400" /> Start with Windows
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                Launch SOPR FAST minimized to System Tray on boot.
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => handleAutoStart(e.target.checked)}
              className="w-4 h-4 accent-cyan-400"
            />
          </div>

          {/* Tools Row */}
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={handleNetworkReset}
              className="p-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-amber-300 flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" /> Network Reset (DNS/Winsock)
            </button>

            <button
              onClick={handleCheckUpdate}
              className="p-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" /> Check Auto-Updater
            </button>
          </div>

          {/* Hardware ID Info */}
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Bound Hardware Fingerprint (SHA-256)</div>
            <div className="text-[11px] font-mono text-slate-300 break-all mt-1">{hwid || 'Computing...'}</div>
          </div>

          {statusMsg && (
            <div className="p-3 rounded-xl bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-slate-800 flex items-center justify-between">
          <button
            onClick={onLogoutLicense}
            className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1.5 font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" /> Unlink License Key
          </button>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-cyan-500 text-slate-950 font-bold text-xs"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
