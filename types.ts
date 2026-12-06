export interface ServerNode {
  id: number;
  name: string;
  country_code: string;
  region: string;
  probe_host: string;
  tags: string[];
  status: 'online' | 'maintenance';
  load_percent: number;
}

export interface GameItem {
  id: number | string;
  name: string;
  category: string;
  icon_url: string;
  executables: string[];
  enabled: boolean;
  installed?: boolean;
  custom?: boolean;
}

export interface ProbeTelemetry {
  host: string;
  latency_ms: number;
  jitter_ms: number;
  packet_loss_pct: number;
  reachable: boolean;
}

export interface LicenseSession {
  license_key: string;
  hwid: string;
  expires_at: string;
  remaining_days: number;
  remaining_seconds: number;
  max_devices: number;
}

declare global {
  interface Window {
    soprAPI: {
      windowControl: (action: 'minimize' | 'close' | 'tray') => Promise<void>;
      getHWID: () => Promise<string>;
      activateLicense: (apiBaseUrl: string, licenseKey: string) => Promise<any>;
      heartbeat: (apiBaseUrl: string, licenseKey: string, activeNodeId?: number, activeGame?: string) => Promise<any>;
      boostConnect: (params: {
        apiBaseUrl: string;
        licenseKey: string;
        nodeId: number;
        targetExes: string[];
        fullTunnel: boolean;
      }) => Promise<any>;
      boostDisconnect: () => Promise<any>;
      tunnelStatus: () => Promise<any>;
      probeNodes: (hosts: string[]) => Promise<Record<string, ProbeTelemetry>>;
      scanInstalledGames: (executables: string[]) => Promise<{ found: string[] }>;
      pickCustomExe: () => Promise<{ fullPath: string; exeName: string } | null>;
      resetNetwork: () => Promise<any>;
      setAutoLaunch: (enable: boolean) => Promise<boolean>;
      checkUpdate: (apiBaseUrl: string) => Promise<any>;
      openExternal: (url: string) => Promise<void>;
    };
  }
}
