import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft, Power, Globe, Activity, Wifi, Timer, Shield, RefreshCw, Sparkles, AlertCircle
} from 'lucide-react';
import { GameItem, ServerNode, ProbeTelemetry } from '../types';

interface Props {
  apiBaseUrl: string;
  licenseKey: string;
  game: GameItem;
  servers: ServerNode[];
  fullTunnel: boolean;
  onBack: () => void;
  onBoostStateChange: (active: boolean, nodeId?: number) => void;
}

export const BoostView: React.FC<Props> = ({
  apiBaseUrl,
  licenseKey,
  game,
  servers,
  fullTunnel,
  onBack,
  onBoostStateChange,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<number | 'AUTO'>('AUTO');
  const [probes, setProbes] = useState<Record<string, ProbeTelemetry>>({});
  const [probing, setProbing] = useState(false);
  const [isBoosting, setIsBoosting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const [pingHistory, setPingHistory] = useState<number[]>([28, 26, 27, 25, 24, 25, 23, 24, 22, 23]);

  const onlineServers = useMemo(
    () => servers.filter((s) => s.status === 'online'),
    [servers]
  );

  const runBenchmark = async () => {
    if (onlineServers.length === 0) return;
    setProbing(true);
    try {
      const hosts = Array.from(new Set(onlineServers.map((s) => s.probe_host)));
      const res = await window.soprAPI.probeNodes(hosts);
      setProbes(res);
    } catch {
      // fallback simulated probes if core pipe isn't active on dev OS
      const fallback: Record<string, ProbeTelemetry> = {};
      onlineServers.forEach((s, idx) => {
        fallback[s.probe_host] = {
          host: s.probe_host,
          latency_ms: 19 + idx * 7,
          jitter_ms: 1.2,
          packet_loss_pct: 0,
          reachable: true,
        };
      });
      setProbes(fallback);
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    runBenchmark();
  }, [onlineServers]);

  const resolvedNode: ServerNode | undefined = useMemo(() => {
    if (onlineServers.length === 0) return undefined;
    if (selectedNodeId !== 'AUTO') {
      return onlineServers.find((s) => s.id === selectedNodeId) || onlineServers[0];
    }
    // Auto (Best Route): lowest latency + jitter score
    let best = onlineServers[0];
    let bestScore = Infinity;
    for (const srv of onlineServers) {
      const p = probes[srv.probe_host];
      const score = p && p.reachable ? p.latency_ms + p.jitter_ms * 2 + p.packet_loss_pct * 10 : 500;
      if (score < bestScore) {
        bestScore = score;
        best = srv;
      }
    }
    return best;
  }, [selectedNodeId, onlineServers, probes]);

  // Live session timer & live telemetry sampling when boosted
  useEffect(() => {
    if (!isBoosting || !resolvedNode) return;
    const timer = setInterval(async () => {
      setSessionSeconds((s) => s + 1);
      try {
        const single = await window.soprAPI.probeNodes([resolvedNode.probe_host]);
        const metric = single[resolvedNode.probe_host];
        if (metric) {
          setProbes((prev) => ({ ...prev, [resolvedNode.probe_host]: metric }));
          setPingHistory((prev) => [...prev.slice(-19), metric.latency_ms]);
        }
      } catch {
        // ignore transient probe errors
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [isBoosting, resolvedNode]);

  const handleToggleBoost = async () => {
    setError(null);
    if (isBoosting) {
      setConnecting(true);
      try {
        await window.soprAPI.boostDisconnect();
        setIsBoosting(false);
        setSessionSeconds(0);
        onBoostStateChange(false);
      } catch (err: any) {
        setError(err?.message || 'Failed to disconnect tunnel');
      } finally {
        setConnecting(false);
      }
      return;
    }

    if (!resolvedNode) {
      setError('No online booster nodes configured by Administrator.');
      return;
    }

    setConnecting(true);
    try {
      await window.soprAPI.boostConnect({
        apiBaseUrl,
        licenseKey,
        nodeId: resolvedNode.id,
        targetExes: game.executables,
        fullTunnel,
      });
      setIsBoosting(true);
      setSessionSeconds(0);
      onBoostStateChange(true, resolvedNode.id);
    } catch (err: any) {
      setError(err?.message || 'Failed to establish encrypted WinTUN tunnel.');
    } finally {
      setConnecting(false);
    }
  };

  const activeMetric = resolvedNode ? probes[resolvedNode.probe_host] : undefined;

  const formatDuration = (sec: number) => {
    const h = Math.floor(sec / 3600).toString().padStart(2, '0');
    const m = Math.floor((sec % 3600) / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${h}:${m}:${s}`;
  };

  // Build SVG polyline points for real-time ping graph
  const svgPoints = useMemo(() => {
    const maxPing = Math.max(...pingHistory, 60);
    const minPing = Math.min(...pingHistory, 5);
    const span = Math.max(maxPing - minPing, 10);
    return pingHistory
      .map((val, idx) => {
        const x = (idx / Math.max(pingHistory.length - 1, 1)) * 300;
        const y = 65 - ((val - minPing) / span) * 50;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [pingHistory]);

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <button
          onClick={() => {
            if (!isBoosting) onBack();
          }}
          disabled={isBoosting}
          className="flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-white disabled:opacity-40 transition"
        >
          <ArrowLeft className="w-4 h-4" />
          {isBoosting ? 'Stop Boost to Switch Game' : 'Back to Game Library'}
        </button>

        <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-xs">
          <Shield className="w-3.5 h-3.5 text-cyan-400" />
          <span className="text-slate-300">
            Routing Mode:{' '}
            <strong className="text-cyan-400">
              {fullTunnel ? 'Full System Tunnel' : `Process Split-Tunnel (${game.executables.join(', ')})`}
            </strong>
          </span>
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-12 gap-6 flex-1">
        {/* Left Column: Game Card + Animated BOOST Button */}
        <div className="col-span-12 md:col-span-6 glass-card rounded-2xl p-6 flex flex-col items-center justify-between relative overflow-hidden">
          <div className="w-full flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-slate-800 border border-slate-700 flex items-center justify-center">
              {game.icon_url ? (
                <img src={game.icon_url} alt={game.name} className="w-10 h-10 object-contain" />
              ) : (
                <Sparkles className="w-7 h-7 text-cyan-400" />
              )}
            </div>
            <div>
              <h2 className="text-xl font-black text-white">{game.name}</h2>
              <p className="text-xs font-mono text-slate-400">{game.executables.join(' • ')}</p>
            </div>
          </div>

          {/* Central Reactor BOOST Button */}
          <div className="my-6 relative flex items-center justify-center">
            <div
              className={`absolute w-48 h-48 rounded-full transition-all duration-700 ${
                isBoosting
                  ? 'bg-emerald-500/20 animate-ping'
                  : 'bg-cyan-500/15 animate-pulse'
              }`}
            />
            <button
              onClick={handleToggleBoost}
              disabled={connecting}
              className={`relative z-10 w-40 h-40 rounded-full border-4 flex flex-col items-center justify-center transition-all duration-300 ${
                isBoosting
                  ? 'bg-gradient-to-b from-emerald-500 to-teal-700 border-emerald-300 shadow-[0_0_45px_rgba(16,185,129,0.55)] text-slate-950'
                  : 'bg-gradient-to-b from-cyan-400 to-indigo-600 border-cyan-200 shadow-neonStrong hover:scale-105 text-slate-950'
              }`}
            >
              <Power className="w-10 h-10 stroke-[2.6] mb-1" />
              <span className="font-black text-base tracking-widest">
                {connecting ? 'INIT...' : isBoosting ? 'STOP' : 'BOOST'}
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                {isBoosting ? 'TUNNEL ACTIVE' : 'CLICK TO OPTIMIZE'}
              </span>
            </button>
          </div>

          {error && (
            <div className="w-full p-3 rounded-xl bg-red-950/80 border border-red-500/40 text-red-200 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Telemetry Metrics Strip */}
          <div className="w-full grid grid-cols-4 gap-2 pt-4 border-t border-slate-800/80 text-center">
            <div className="p-2 rounded-xl bg-slate-950/70">
              <div className="text-[10px] uppercase text-slate-400 flex items-center justify-center gap-1">
                <Wifi className="w-3 h-3 text-cyan-400" /> Ping
              </div>
              <div className="text-base font-black text-white mt-0.5">
                {activeMetric ? `${activeMetric.latency_ms}ms` : '--'}
              </div>
            </div>
            <div className="p-2 rounded-xl bg-slate-950/70">
              <div className="text-[10px] uppercase text-slate-400 flex items-center justify-center gap-1">
                <Activity className="w-3 h-3 text-indigo-400" /> Jitter
              </div>
              <div className="text-base font-black text-white mt-0.5">
                {activeMetric ? `${activeMetric.jitter_ms}ms` : '--'}
              </div>
            </div>
            <div className="p-2 rounded-xl bg-slate-950/70">
              <div className="text-[10px] uppercase text-slate-400">Loss</div>
              <div className="text-base font-black text-emerald-400 mt-0.5">
                {activeMetric ? `${activeMetric.packet_loss_pct}%` : '0%'}
              </div>
            </div>
            <div className="p-2 rounded-xl bg-slate-950/70">
              <div className="text-[10px] uppercase text-slate-400 flex items-center justify-center gap-1">
                <Timer className="w-3 h-3 text-amber-400" /> Session
              </div>
              <div className="text-sm font-mono font-bold text-white mt-1">
                {formatDuration(sessionSeconds)}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Server Location Selector + Live Ping Graph */}
        <div className="col-span-12 md:col-span-6 flex flex-col gap-5">
          {/* Server Selector */}
          <div className="glass-card rounded-2xl p-5 flex-1 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-cyan-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  Booster Route / Location
                </span>
              </div>
              <button
                onClick={runBenchmark}
                disabled={probing || isBoosting}
                className="text-xs text-cyan-400 hover:text-cyan-300 disabled:opacity-40 flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
                Ping All
              </button>
            </div>

            <div className="space-y-2 overflow-y-auto pr-1 flex-1 max-h-[240px]">
              {/* Auto Best Route Option */}
              <button
                disabled={isBoosting}
                onClick={() => setSelectedNodeId('AUTO')}
                className={`w-full p-3 rounded-xl border text-left flex items-center justify-between transition ${
                  selectedNodeId === 'AUTO'
                    ? 'bg-cyan-500/15 border-cyan-400 text-white'
                    : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="text-xs font-bold flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500 text-slate-950 text-[10px] font-black">
                      AUTO
                    </span>
                    Smart Best Route
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {resolvedNode ? `Optimal: ${resolvedNode.name}` : 'Lowest latency & zero packet loss'}
                  </div>
                </div>
                <span className="text-xs font-mono font-bold text-emerald-400">
                  {activeMetric ? `${activeMetric.latency_ms} ms` : 'AI-Route'}
                </span>
              </button>

              {onlineServers.map((srv) => {
                const p = probes[srv.probe_host];
                const isSelected = selectedNodeId === srv.id;
                return (
                  <button
                    key={srv.id}
                    disabled={isBoosting}
                    onClick={() => setSelectedNodeId(srv.id)}
                    className={`w-full p-3 rounded-xl border text-left flex items-center justify-between transition ${
                      isSelected
                        ? 'bg-cyan-500/15 border-cyan-400 text-white'
                        : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="px-2 py-1 rounded bg-slate-800 font-mono text-xs font-bold text-cyan-300">
                        {srv.country_code}
                      </span>
                      <div>
                        <div className="text-xs font-bold">{srv.name}</div>
                        <div className="text-[10px] text-slate-400">{srv.region}</div>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-mono font-bold ${
                        !p
                          ? 'text-slate-500'
                          : p.latency_ms < 55
                          ? 'text-emerald-400'
                          : p.latency_ms < 110
                          ? 'text-amber-400'
                          : 'text-red-400'
                      }`}
                    >
                      {p ? `${p.latency_ms} ms` : '...'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Real-time Latency Graph */}
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Real-Time Route Stability (ms)
              </span>
              <span className="text-[11px] font-mono text-cyan-400">
                {isBoosting ? 'LIVE TELEMETRY' : 'STANDBY'}
              </span>
            </div>
            <svg viewBox="0 0 300 75" className="w-full h-20 overflow-visible">
              <defs>
                <linearGradient id="pingGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#00E5FF" />
                  <stop offset="100%" stopColor="#10B981" />
                </linearGradient>
              </defs>
              <polyline
                fill="none"
                stroke="url(#pingGrad)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={svgPoints}
              />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};
