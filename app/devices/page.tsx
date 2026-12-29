'use client';

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faMicrochip,
  faTrash,
  faCheckCircle,
  faExclamationTriangle,
  faSun,
  faMoon,
  faRightFromBracket,
  faBars,
  faChevronDown,
  faUserCircle,
  faLink,
  faPen,
  faCheck,
  faXmark,
  faKey,
  faEye,
  faEyeSlash,
  faRotateRight,
} from '@fortawesome/free-solid-svg-icons';
import Sidebar from '@/components/sidebar';

type TransportType = 'satellite' | 'meshtastic';

const MESH_ROLES = [
  'CLIENT',
  'CLIENT_MUTE',
  'CLIENT_BASE',
  'ROUTER',
  'ROUTER_CLIENT',
  'REPEATER',
  'TRACKER',
] as const;

interface RegisteredDevice {
  id: number;
  terminal_id: string;
  device_name: string;
  transport_type?: TransportType | null;
  mesh_role?: string | null;
  channel_name?: string | null;
  created_at: string;
}

interface TelemetryLog {
  id?: number | string;
  terminal_id: string;
  latitude?: number;
  longitude?: number;
  address?: string;
  recorded_at?: string;
  source?: 'myriota' | 'meshtastic';
}

interface MeshChannel {
  id: number;
  channel_name: string;
  band_mhz: number | null;
  psk_b64: string;
  is_active: boolean;
  updated_at?: string;
}

export default function DevicesPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userEmail, setUserEmail] = useState<string>('');
  const [devices, setDevices] = useState<RegisteredDevice[]>([]);
  const [telemetryLogs, setTelemetryLogs] = useState<TelemetryLog[]>([]);
  const [channels, setChannels] = useState<MeshChannel[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const [selectedTerminalId, setSelectedTerminalId] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [transportType, setTransportType] = useState<TransportType>('meshtastic');
  const [meshRole, setMeshRole] = useState<string>('CLIENT');
  const [selectedChannelName, setSelectedChannelName] = useState('');

  const [channelNameInput, setChannelNameInput] = useState('');
  const [bandMhzInput, setBandMhzInput] = useState('919');
  const [pskInput, setPskInput] = useState('');
  const [visibleChannelIds, setVisibleChannelIds] = useState<Record<number, boolean>>({});

  const [editingTerminalId, setEditingTerminalId] = useState<string | null>(null);
  const [editedDeviceName, setEditedDeviceName] = useState<string>('');
  const [editedTransportType, setEditedTransportType] = useState<TransportType>('satellite');
  const [editedMeshRole, setEditedMeshRole] = useState<string>('');
  const [editedChannelName, setEditedChannelName] = useState<string>('');

  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [isProfileDropdownOpen, setIsProfileDropdownOpen] = useState<boolean>(false);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    const auth = localStorage.getItem('isAuthenticated');
    const email = localStorage.getItem('userEmail');
    if (!auth) {
      router.push('/login');
    } else {
      setIsAuthenticated(true);
      if (email) setUserEmail(email);
    }
  }, [router]);

  useEffect(() => {
    const root = document.documentElement;
    if (root.classList.contains('light')) {
      setIsDarkMode(false);
    } else {
      setIsDarkMode(true);
      root.classList.add('dark');
    }
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsProfileDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleTheme = () => {
    const root = document.documentElement;
    if (isDarkMode) {
      root.classList.remove('dark');
      root.classList.add('light');
      setIsDarkMode(false);
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
      setIsDarkMode(true);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('isAuthenticated');
    localStorage.removeItem('userEmail');
    router.push('/login');
  };

  const fetchData = useCallback(async (manual = false) => {
    if (manual) setIsRefreshing(true);
    try {
      const [devRes, myriotaRes, meshRes, chRes] = await Promise.allSettled([
        fetch('/api/devices', { cache: 'no-store' }),
        fetch('/api/webhook/myriota', { cache: 'no-store' }),
        fetch('/api/meshtastic/gps?limit=200', { cache: 'no-store' }),
        fetch('/api/channels', { cache: 'no-store' }),
      ]);

      if (devRes.status === 'fulfilled' && devRes.value.ok) {
        const data = await devRes.value.json();
        setDevices(data.registered || []);
      }

      const mergedLogs: TelemetryLog[] = [];

      if (myriotaRes.status === 'fulfilled' && myriotaRes.value.ok) {
        const logData = await myriotaRes.value.json();
        if (Array.isArray(logData)) {
          for (const row of logData) {
            mergedLogs.push({ ...row, source: 'myriota' });
          }
        }
      }

      if (meshRes.status === 'fulfilled' && meshRes.value.ok) {
        const meshData = await meshRes.value.json();
        const rows = Array.isArray(meshData) ? meshData : meshData.items || meshData.data || [];
        for (const row of rows) {
          const termId = String(row.terminal_id || row.from_id || '').trim();
          if (termId) {
            mergedLogs.push({
              id: row.id ?? `mesh-${termId}-${row.timestamp || ''}`,
              terminal_id: termId,
              latitude: row.latitude,
              longitude: row.longitude,
              address: row.channel_id ? `Meshtastic #${row.channel_id}` : 'Meshtastic MQTT',
              recorded_at: row.timestamp || row.recorded_at || '',
              source: 'meshtastic',
            });
          }
        }
      }

      setTelemetryLogs(mergedLogs);

      if (chRes.status === 'fulfilled' && chRes.value.ok) {
        const chData = await chRes.value.json();
        setChannels(Array.isArray(chData) ? chData : chData.channels || []);
      }
    } catch (err) {
      console.error('Failed to fetch devices/channels', err);
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    fetchData();
    const timer = setInterval(() => fetchData(false), 15000);
    return () => clearInterval(timer);
  }, [isAuthenticated, fetchData]);

  const registeredTerminalIds = new Set(devices.map((d) => String(d.terminal_id).trim()));
  const existingNames = new Set(devices.map((d) => d.device_name.trim().toLowerCase()));
  const uniqueSeenTerminals = Array.from(
    new Set(telemetryLogs.map((l) => String(l.terminal_id).trim()).filter(Boolean))
  );
  const unpairedTerminals = uniqueSeenTerminals.filter((id) => !registeredTerminalIds.has(id));

  const handleSelectTerminal = (termId: string) => {
    setSelectedTerminalId(termId);
    if (termId.startsWith('!')) {
      setTransportType('meshtastic');
      setMeshRole((prev) => prev || 'CLIENT');
    } else if (termId) {
      setTransportType('satellite');
      setMeshRole('');
      setSelectedChannelName('');
    }
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    const nameTrimmed = deviceName.trim();

    if (!selectedTerminalId || !nameTrimmed) {
      setMessage({ type: 'error', text: 'Please select a Terminal ID and enter a Device Name.' });
      return;
    }

    if (existingNames.has(nameTrimmed.toLowerCase())) {
      setMessage({ type: 'error', text: `Device name "${nameTrimmed}" is already taken. Names must be unique.` });
      return;
    }

    const isMesh = transportType === 'meshtastic';

    try {
      const res = await fetch('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          terminal_id: selectedTerminalId,
          device_name: nameTrimmed,
          transport_type: transportType,
          mesh_role: isMesh ? meshRole || 'CLIENT' : null,
          channel_name: isMesh ? selectedChannelName || null : null,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: `Device "${nameTrimmed}" paired successfully!` });
        setSelectedTerminalId('');
        setDeviceName('');
        setSelectedChannelName('');
        fetchData();
      } else {
        setMessage({ type: 'error', text: data.message || 'Failed to register device.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An unexpected error occurred.' });
    }
  };

  const startEditingDevice = (dev: RegisteredDevice) => {
    const type: TransportType =
      dev.transport_type === 'meshtastic' || dev.terminal_id.startsWith('!')
        ? 'meshtastic'
        : 'satellite';
    setEditingTerminalId(dev.terminal_id);
    setEditedDeviceName(dev.device_name);
    setEditedTransportType(type);
    setEditedMeshRole(type === 'meshtastic' ? dev.mesh_role || 'CLIENT' : '');
    setEditedChannelName(type === 'meshtastic' ? dev.channel_name || '' : '');
  };

  const handleUpdateDevice = async (terminalId: string) => {
    const newName = editedDeviceName.trim();
    if (!newName) {
      setMessage({ type: 'error', text: 'Device name cannot be empty.' });
      return;
    }

    const otherNames = new Set(
      devices.filter((d) => d.terminal_id !== terminalId).map((d) => d.device_name.trim().toLowerCase())
    );
    if (otherNames.has(newName.toLowerCase())) {
      setMessage({ type: 'error', text: `Device name "${newName}" is already taken by another device.` });
      return;
    }

    const isMesh = editedTransportType === 'meshtastic';

    try {
      const res = await fetch('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          terminal_id: terminalId,
          device_name: newName,
          transport_type: editedTransportType,
          mesh_role: isMesh ? editedMeshRole || 'CLIENT' : null,
          channel_name: isMesh ? editedChannelName || null : null,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: `Device "${newName}" updated successfully.` });
        setEditingTerminalId(null);
        fetchData();
      } else {
        setMessage({ type: 'error', text: data.message || 'Failed to update device.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An unexpected error occurred.' });
    }
  };

  const handleDeleteDevice = async (termId: string) => {
    if (!confirm(`Are you sure you want to unregister terminal ${termId}?`)) return;

    try {
      const res = await fetch(`/api/devices?terminal_id=${encodeURIComponent(termId)}`, {
        method: 'DELETE',
      });

      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: 'Device unregistered successfully.' });
        fetchData();
      } else {
        setMessage({ type: 'error', text: data.message || 'Failed to delete device.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An unexpected error occurred.' });
    }
  };

  const handleSaveChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = channelNameInput.trim();
    const cleanPsk = pskInput.trim();

    if (!cleanName || !cleanPsk) {
      setMessage({ type: 'error', text: 'Channel name and Base64 PSK are required.' });
      return;
    }

    try {
      const res = await fetch('/api/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel_name: cleanName,
          band_mhz: bandMhzInput ? Number(bandMhzInput) : null,
          psk_b64: cleanPsk,
          is_active: true,
        }),
      });

      const data = await res.json();
      if (res.ok && (data.success ?? true)) {
        setMessage({ type: 'success', text: `Channel key "${cleanName}" saved.` });
        setChannelNameInput('');
        setPskInput('');
        fetchData();
      } else {
        setMessage({ type: 'error', text: data.message || 'Failed to save channel key.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Failed to save channel key.' });
    }
  };

  const handleToggleChannelActive = async (ch: MeshChannel) => {
    try {
      const res = await fetch('/api/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel_name: ch.channel_name,
          band_mhz: ch.band_mhz,
          psk_b64: ch.psk_b64,
          is_active: !ch.is_active,
        }),
      });
      if (res.ok) {
        fetchData();
      }
    } catch {
      setMessage({ type: 'error', text: 'Failed to update channel status.' });
    }
  };

  const handleDeleteChannel = async (ch: MeshChannel) => {
    if (!confirm(`Delete channel key "${ch.channel_name}"?`)) return;
    try {
      const res = await fetch(`/api/channels/${ch.id}`, { method: 'DELETE' });
      if (res.ok) {
        setMessage({ type: 'success', text: `Channel "${ch.channel_name}" removed.` });
        fetchData();
      } else {
        setMessage({ type: 'error', text: 'Failed to delete channel key.' });
      }
    } catch {
      setMessage({ type: 'error', text: 'Failed to delete channel key.' });
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-foreground font-sans">
        <p className="text-xs font-mono text-muted-foreground animate-pulse">Checking session...</p>
      </div>
    );
  }

  const sidebarDevices = telemetryLogs.map((l, idx) => ({
    id: Number(l.id) || idx + 1,
    terminal_id: l.terminal_id,
    latitude: l.latitude ?? 0,
    longitude: l.longitude ?? 0,
    address: l.address ?? '',
    recorded_at: l.recorded_at ?? '',
  }));

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground font-sans">
      <Sidebar
        devices={sidebarDevices}
        selectedDevice={null}
        onSelectDevice={() => router.push('/')}
        isOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      <main className="flex-1 h-full overflow-y-auto flex flex-col">
        <header className="h-14 border-b border-border bg-card/30 backdrop-blur px-4 md:px-6 flex items-center justify-between shrink-0 z-10">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
              className="md:hidden h-8 w-8 flex items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted transition-colors cursor-pointer"
              title="Toggle Menu"
            >
              <FontAwesomeIcon icon={faBars} className="h-3.5 w-3.5" />
            </button>

            <div className="flex items-center gap-2 text-xs font-semibold">
              <FontAwesomeIcon icon={faMicrochip} className="text-primary" />
              <span className="hidden sm:inline">Device Registry & Pairing</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => fetchData(true)}
              className="h-8 px-2.5 flex items-center gap-1.5 rounded-md border border-border bg-background text-foreground hover:bg-muted transition-colors cursor-pointer text-xs"
              title="Check for new payloads now"
            >
              <FontAwesomeIcon icon={faRotateRight} className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>

            <button
              onClick={toggleTheme}
              className="h-8 w-8 flex items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted transition-colors cursor-pointer shrink-0"
              title={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              <FontAwesomeIcon icon={isDarkMode ? faSun : faMoon} className="h-3.5 w-3.5" />
            </button>

            <div className="relative" ref={dropdownRef}>
              <button
                onClick={() => setIsProfileDropdownOpen(!isProfileDropdownOpen)}
                className="h-8 px-2.5 flex items-center gap-2 rounded-md border border-border bg-background text-foreground hover:bg-muted transition-colors cursor-pointer text-xs font-medium"
              >
                <FontAwesomeIcon icon={faUserCircle} className="h-3.5 w-3.5 text-primary" />
                <span className="hidden sm:inline font-mono truncate max-w-[150px]">{userEmail || 'Account'}</span>
                <FontAwesomeIcon icon={faChevronDown} className="h-2.5 w-2.5 opacity-60" />
              </button>

              {isProfileDropdownOpen && (
                <div className="absolute right-0 mt-1.5 w-56 rounded-lg border border-border bg-card shadow-lg py-1.5 z-50 text-xs animate-in fade-in-5 zoom-in-95">
                  <div className="px-3 py-2 border-b border-border mb-1">
                    <p className="text-[10px] text-muted-foreground">Signed in as</p>
                    <p className="font-mono font-bold truncate text-foreground">{userEmail}</p>
                  </div>

                  <button
                    onClick={handleLogout}
                    className="w-full px-3 py-2 text-left flex items-center gap-2 text-destructive hover:bg-destructive/10 transition-colors cursor-pointer font-medium"
                  >
                    <FontAwesomeIcon icon={faRightFromBracket} className="h-3 w-3" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="flex-1 p-4 md:p-6 max-w-4xl w-full mx-auto space-y-6">
          {message && (
            <div
              className={`p-3 rounded-md text-xs font-medium border flex items-center justify-between ${
                message.type === 'success'
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                  : 'bg-destructive/10 text-destructive border-destructive/20'
              }`}
            >
              <div className="flex items-center gap-2">
                <FontAwesomeIcon
                  icon={message.type === 'success' ? faCheckCircle : faExclamationTriangle}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>{message.text}</span>
              </div>
              <button onClick={() => setMessage(null)} className="text-[10px] opacity-70 hover:opacity-100 font-mono">
                Dismiss
              </button>
            </div>
          )}

          {/* Pair & Register Device */}
          <div className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              Pair & Register Device
            </h2>

            <form onSubmit={handleRegisterDevice} className="border border-border rounded-xl bg-card p-5 space-y-4 shadow-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-medium text-muted-foreground mb-1.5">
                    Select Available Terminal ID
                  </label>
                  <div className="relative">
                    <select
                      value={selectedTerminalId}
                      onChange={(e) => handleSelectTerminal(e.target.value)}
                      className="w-full bg-background text-xs text-foreground px-3 py-2.5 rounded-lg border border-input focus:outline-none focus:ring-2 focus:ring-primary font-mono cursor-pointer appearance-none shadow-2xs pr-8"
                    >
                      <option value="" className="bg-card text-muted-foreground">
                        -- Choose terminal ID --
                      </option>
                      {unpairedTerminals.map((id) => (
                        <option key={id} value={id} className="bg-card text-foreground py-1">
                          {id}
                        </option>
                      ))}
                    </select>
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-muted-foreground text-[10px]">
                      ▼
                    </div>
                  </div>
                  {unpairedTerminals.length === 0 && (
                    <p className="text-[10px] text-muted-foreground mt-1.5 font-mono">
                      No new unassigned terminal IDs detected yet.
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted-foreground mb-1.5">Device Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Tracker ## or Relay Hutan"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    className="w-full bg-background text-xs text-foreground px-3 py-2.5 rounded-lg border border-input focus:outline-none focus:ring-2 focus:ring-primary shadow-2xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted-foreground mb-1.5">Transport Type</label>
                  <select
                    value={transportType}
                    onChange={(e) => {
                      const next = e.target.value as TransportType;
                      setTransportType(next);
                      if (next === 'satellite') {
                        setMeshRole('');
                        setSelectedChannelName('');
                      } else if (!meshRole) {
                        setMeshRole('CLIENT');
                      }
                    }}
                    className="w-full bg-background text-xs text-foreground px-3 py-2.5 rounded-lg border border-input focus:outline-none focus:ring-2 focus:ring-primary font-mono cursor-pointer"
                  >
                    <option value="satellite">Satellite (Myriota / Non-Mesh)</option>
                    <option value="meshtastic">Meshtastic (LoRa / MQTT)</option>
                  </select>
                </div>

                {transportType === 'meshtastic' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-muted-foreground mb-1.5">Mesh Role</label>
                      <select
                        value={meshRole}
                        onChange={(e) => setMeshRole(e.target.value)}
                        className="w-full bg-background text-xs text-foreground px-3 py-2.5 rounded-lg border border-input focus:outline-none focus:ring-2 focus:ring-primary font-mono cursor-pointer"
                      >
                        {MESH_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-muted-foreground mb-1.5">Channel</label>
                      <select
                        value={selectedChannelName}
                        onChange={(e) => setSelectedChannelName(e.target.value)}
                        className="w-full bg-background text-xs text-foreground px-3 py-2.5 rounded-lg border border-input focus:outline-none focus:ring-2 focus:ring-primary font-mono cursor-pointer"
                      >
                        <option value="">-- Unassigned --</option>
                        {channels.map((ch) => (
                          <option key={ch.id} value={ch.channel_name}>
                            {ch.channel_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={unpairedTerminals.length === 0}
                  className="px-5 py-2 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold rounded-lg transition-all shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <FontAwesomeIcon icon={faLink} className="h-3 w-3" />
                  <span>Pair</span>
                </button>
              </div>
            </form>
          </div>

          {/* Paired Devices List */}
          <div className="space-y-2 pt-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Paired Devices ({devices.length})
            </h2>

            <div className="border border-border rounded-xl bg-card overflow-hidden shadow-xs">
              {loading ? (
                <div className="p-6 text-center text-xs font-mono text-muted-foreground animate-pulse">
                  Loading devices...
                </div>
              ) : devices.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">No devices paired yet.</div>
              ) : (
                <div className="divide-y divide-border">
                  {devices.map((dev) => {
                    const isEditing = editingTerminalId === dev.terminal_id;
                    const effectiveType: TransportType =
                      dev.transport_type === 'meshtastic' || dev.terminal_id.startsWith('!')
                        ? 'meshtastic'
                        : 'satellite';

                    return (
                      <div key={dev.id} className="p-4 flex items-center justify-between gap-3 hover:bg-muted/30 transition-colors">
                        <div className="space-y-1.5 flex-1 min-w-0">
                          {isEditing ? (
                            <div className="flex flex-wrap items-center gap-2 max-w-2xl">
                              <input
                                type="text"
                                value={editedDeviceName}
                                onChange={(e) => setEditedDeviceName(e.target.value)}
                                className="bg-background text-xs font-bold text-foreground px-2.5 py-1.5 rounded-md border border-input focus:outline-none focus:ring-2 focus:ring-primary min-w-[160px]"
                                autoFocus
                              />
                              <select
                                value={editedTransportType}
                                onChange={(e) => {
                                  const next = e.target.value as TransportType;
                                  setEditedTransportType(next);
                                  if (next === 'satellite') {
                                    setEditedMeshRole('');
                                    setEditedChannelName('');
                                  } else if (!editedMeshRole) {
                                    setEditedMeshRole('CLIENT');
                                  }
                                }}
                                className="bg-background text-xs font-mono px-2 py-1.5 rounded-md border border-input"
                              >
                                <option value="satellite">satellite</option>
                                <option value="meshtastic">meshtastic</option>
                              </select>
                              {editedTransportType === 'meshtastic' && (
                                <>
                                  <select
                                    value={editedMeshRole}
                                    onChange={(e) => setEditedMeshRole(e.target.value)}
                                    className="bg-background text-xs font-mono px-2 py-1.5 rounded-md border border-input"
                                  >
                                    {MESH_ROLES.map((role) => (
                                      <option key={role} value={role}>
                                        {role}
                                      </option>
                                    ))}
                                  </select>
                                  <select
                                    value={editedChannelName}
                                    onChange={(e) => setEditedChannelName(e.target.value)}
                                    className="bg-background text-xs font-mono px-2 py-1.5 rounded-md border border-input"
                                  >
                                    <option value="">no channel</option>
                                    {channels.map((ch) => (
                                      <option key={ch.id} value={ch.channel_name}>
                                        {ch.channel_name}
                                      </option>
                                    ))}
                                  </select>
                                </>
                              )}
                              <button
                                onClick={() => handleUpdateDevice(dev.terminal_id)}
                                className="h-7 w-7 flex items-center justify-center rounded bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer shrink-0"
                                title="Save device"
                              >
                                <FontAwesomeIcon icon={faCheck} className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => setEditingTerminalId(null)}
                                className="h-7 w-7 flex items-center justify-center rounded bg-muted text-muted-foreground hover:bg-muted-foreground/20 transition-colors cursor-pointer shrink-0"
                                title="Cancel"
                              >
                                <FontAwesomeIcon icon={faXmark} className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-foreground truncate">{dev.device_name}</span>
                              <span
                                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                                  effectiveType === 'meshtastic'
                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                    : 'bg-muted text-muted-foreground border-border'
                                }`}
                              >
                                {effectiveType.toUpperCase()}
                              </span>
                              {effectiveType === 'meshtastic' && dev.mesh_role && (
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                                  {dev.mesh_role}
                                </span>
                              )}
                              <button
                                onClick={() => startEditingDevice(dev)}
                                className="text-muted-foreground hover:text-primary transition-colors cursor-pointer p-1"
                                title="Edit device"
                              >
                                <FontAwesomeIcon icon={faPen} className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          )}
                          <div className="text-[11px] font-mono text-muted-foreground">
                            ID: {dev.terminal_id}
                            {effectiveType === 'meshtastic' && dev.channel_name ? ` · Channel: ${dev.channel_name}` : ''}
                          </div>
                        </div>

                        <button
                          onClick={() => handleDeleteDevice(dev.terminal_id)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-md bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/20 transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
                        >
                          <FontAwesomeIcon icon={faTrash} className="h-3 w-3" />
                          <span>Unpair</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Meshtastic Channel Keys (mesh_channels) */}
          <div className="space-y-2 pt-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              Channel Keys ({channels.length})
            </h2>

            <form onSubmit={handleSaveChannel} className="border border-border rounded-xl bg-card p-5 space-y-4 shadow-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[11px] font-medium text-muted-foreground mb-1.5">Channel Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. hutan or hutan433"
                    value={channelNameInput}
                    onChange={(e) => setChannelNameInput(e.target.value)}
                    className="w-full bg-background text-xs text-foreground px-3 py-2.5 rounded-lg border border-input focus:outline-none focus:ring-2 focus:ring-primary font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted-foreground mb-1.5">Band (MHz)</label>
                  <input
                    type="number"
                    placeholder="919 / 433"
                    value={bandMhzInput}
                    onChange={(e) => setBandMhzInput(e.target.value)}
                    className="w-full bg-background text-xs text-foreground px-3 py-2.5 rounded-lg border border-input focus:outline-none focus:ring-2 focus:ring-primary font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted-foreground mb-1.5">PSK (Base64)</label>
                  <input
                    type="text"
                    required
                    placeholder="2auNGi+67GIELNKrGcrQFQ=="
                    value={pskInput}
                    onChange={(e) => setPskInput(e.target.value)}
                    className="w-full bg-background text-xs text-foreground px-3 py-2.5 rounded-lg border border-input focus:outline-none focus:ring-2 focus:ring-primary font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-2 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold rounded-lg transition-all shadow-sm flex items-center gap-2 cursor-pointer"
                >
                  <FontAwesomeIcon icon={faKey} className="h-3 w-3" />
                  <span>Save Channel Key</span>
                </button>
              </div>
            </form>

            <div className="border border-border rounded-xl bg-card overflow-hidden shadow-xs">
              {channels.length === 0 ? (
                <div className="p-5 text-center text-xs text-muted-foreground">No channel keys stored yet.</div>
              ) : (
                <div className="divide-y divide-border">
                  {channels.map((ch) => {
                    const isVisible = Boolean(visibleChannelIds[ch.id]);
                    return (
                      <div key={ch.id} className="p-4 flex items-center justify-between gap-3 hover:bg-muted/30 transition-colors">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono font-bold text-foreground">{ch.channel_name}</span>
                            {ch.band_mhz && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                {ch.band_mhz} MHz
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleToggleChannelActive(ch)}
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded border cursor-pointer ${
                                ch.is_active
                                  ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                                  : 'bg-muted text-muted-foreground border-border'
                              }`}
                            >
                              {ch.is_active ? 'ACTIVE' : 'PAUSED'}
                            </button>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] font-mono text-muted-foreground">
                            <span className="truncate max-w-xs">
                              PSK: {isVisible ? ch.psk_b64 : '••••••••••••••••••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setVisibleChannelIds((prev) => ({ ...prev, [ch.id]: !prev[ch.id] }))
                              }
                              className="hover:text-foreground cursor-pointer"
                              title={isVisible ? 'Hide PSK' : 'Show PSK'}
                            >
                              <FontAwesomeIcon icon={isVisible ? faEyeSlash : faEye} className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleDeleteChannel(ch)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-md bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/20 transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
                        >
                          <FontAwesomeIcon icon={faTrash} className="h-3 w-3" />
                          <span>Delete</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}