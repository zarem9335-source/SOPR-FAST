import React, { useState } from 'react';
import { KeyRound, ShieldCheck, ExternalLink, AlertTriangle, Loader2, Cpu } from 'lucide-react';

interface Props {
  apiBaseUrl: string;
  onApiUrlChange: (url: string) => void;
  onActivated: (payload: any) => void;
}

export const LicenseGate: React.FC<Props> = ({ apiBaseUrl, onApiUrlChange, onActivated }) => {
  const [licenseKey, setLicenseKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showEndpointInput, setShowEndpointInput] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = licenseKey.trim().toUpperCase();
    if (!trimmed) {
      setError('Please enter a valid SOPR FAST license key.');
      return;
    }
    setLoading(true);
    try {
      const result = await window.soprAPI.activateLicense(apiBaseUrl, trimmed);
      onActivated(result);
    } catch (err: any) {
      setError(err?.message || 'Activation failed. Check your license key and internet connection.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center p-6 relative overflow-hidden">
      {/* Ambient background glow */}
      <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[620px] h-[320px] bg-cyan-500/15 blur-[120px] rounded-full pointer-events-none" />
      <div className="absolute bottom-0 right-10 w-[400px] h-[250px] bg-violet-600/15 blur-[110px] rounded-full pointer-events-none" />

      <div className="glass-card w-full max-w-md rounded-2xl p-8 shadow-2xl relative z-10">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-cyan-400 to-indigo-600 flex items-center justify-center shadow-neon mb-4">
            <ShieldCheck className="w-9 h-9 text-slate-950 stroke-[2.4]" />
          </div>
          <h1 className="text-2xl font-black tracking-wider text-white">SOPR FAST</h1>
          <p className="text-xs uppercase tracking-[0.25em] text-cyan-400 mt-1">
            Zero-Jitter Gaming Network Engine
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              License Key
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-cyan-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={licenseKey}
                onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
                placeholder="SOPR-XXXX-XXXX-XXXX"
                className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-950/90 border border-slate-700/80 text-white font-mono text-sm tracking-widest focus:border-cyan-400 focus:outline-none transition"
              />
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-red-950/70 border border-red-500/40 text-red-200 text-xs leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 disabled:opacity-60 text-slate-950 font-extrabold text-sm tracking-wider uppercase shadow-neon transition flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Verifying HWID & License...
              </>
            ) : (
              'Activate & Enter Booster'
            )}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-800/80 flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={() => window.soprAPI.openExternal('https://discord.gg/soprfast')}
            className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1.5 font-medium"
          >
            Buy License / Support <ExternalLink className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowEndpointInput(!showEndpointInput)}
            className="text-slate-500 hover:text-slate-300 flex items-center gap-1"
          >
            <Cpu className="w-3.5 h-3.5" /> Gateway
          </button>
        </div>

        {showEndpointInput && (
          <div className="mt-3">
            <input
              type="text"
              value={apiBaseUrl}
              onChange={(e) => onApiUrlChange(e.target.value)}
              placeholder="http://your-vps-ip"
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300"
            />
          </div>
        )}
      </div>
    </div>
  );
};
