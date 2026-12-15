'use client';

import React, { useState, useEffect } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faMicrochip,
  faUsers,
  faLink,
  faClock,
  faMountain,
  faTemperatureHigh,
  faTemperatureLow,
  faTree,
  faServer,
} from '@fortawesome/free-solid-svg-icons';

interface DeviceLog {
  terminal_id: string;
  device_name?: string;
  latitude: number;
  longitude: number;
  elevation?: number;
  temperature?: number;
  address: string;
  recorded_at: any;
  timestamp_my?: string;
}

interface SidebarProps {
  devices: DeviceLog[];
  selectedDevice: string | null;
  onSelectDevice: (terminalId: string | null) => void;
  isOpen: boolean;
  onCloseMobile: () => void;
}

export default function Sidebar({
  devices,
  selectedDevice,
  onSelectDevice,
  isOpen,
  onCloseMobile,
}: SidebarProps) {
  const [filter, setFilter] = useState<'ALL' | 'ONLINE' | 'OFFLINE'>('ALL');
  const [deviceNames, setDeviceNames] = useState<Record<string, string>>({});
  const [, setTick] = useState(0);
  const pathname = usePathname();

  useEffect(() => {
    async function fetchDeviceRegistry() {
      try {
        const res = await fetch('/api/devices');
        if (res.ok) {
          const data = await res.json();
          const map: Record<string, string> = {};
          (data.registered || []).forEach((d: any) => {
            map[d.terminal_id] = d.device_name;
          });
          setDeviceNames(map);
        }
      } catch (err) {
        console.error('Failed to load device registry', err);
      }
    }
    fetchDeviceRegistry();
    const interval = setInterval(fetchDeviceRegistry, 30000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 60000);
    return () => clearInterval(timer);
  }, []);

  const getNormalizedDate = (dateString: any) => {
    if (!dateString) return new Date(0);
    try {
      const dateStr = String(dateString).trim();
      if (!dateStr.includes('+') && !dateStr.endsWith('Z')) {
        return new Date(dateStr.replace(' ', 'T') + '+08:00');
      }

      const normalizedString =
        dateStr.endsWith('Z') || dateStr.includes('+')
          ? dateStr
          : dateStr.replace(' ', 'T') + 'Z';
      return new Date(normalizedString);
    } catch (e) {
      return new Date(0);
    }
  };

  const getLatestTimestampMs = (log: DeviceLog) => {
    const serverMs = getNormalizedDate(log.timestamp_my).getTime();
    const recordedMs = getNormalizedDate(log.recorded_at).getTime();
    const validServer = !isNaN(serverMs) && serverMs > 0 ? serverMs : 0;
    const validRecorded = !isNaN(recordedMs) && recordedMs > 0 ? recordedMs : 0;
    return Math.max(validServer, validRecorded);
  };

  const isOnline = (device: DeviceLog) => {
    const lastSeen = getLatestTimestampMs(device);
    if (!lastSeen) return false;
    const now = Date.now();
    return now - lastSeen <= 24 * 60 * 60 * 1000;
  };

  const getTimeAgo = (device: DeviceLog) => {
    const past = getLatestTimestampMs(device);
    if (!past) return 'Unknown';
    try {
      const now = Date.now();
      const diffMs = Math.max(0, now - past);

      const diffMins = Math.floor(diffMs / (1000 * 60));
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

      if (diffMins < 1) return 'Just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      if (diffHours < 24) return `${diffHours}h ago`;
      return `${diffDays}d ago`;
    } catch (e) {
      return 'Recent';
    }
  };

  const formatServerTimeToMalaysia = (device: DeviceLog) => {
    const ms = getLatestTimestampMs(device);
    if (!ms) return 'N/A';
    try {
      const date = new Date(ms);
      if (isNaN(date.getTime())) return String(device.timestamp_my || device.recorded_at);

      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kuala_Lumpur',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(date);
    } catch (e) {
      return String(device.timestamp_my || device.recorded_at);
    }
  };

  const getAfterPreviousText = (terminalId: string) => {
    const timestamps = devices
      .filter((d) => String(d.terminal_id).trim() === String(terminalId).trim())
      .map((d) => getLatestTimestampMs(d))
      .filter((t) => t > 0)
      .sort((a, b) => a - b);

    if (timestamps.length < 2) return null;

    const diffMs = Math.max(0, timestamps[timestamps.length - 1] - timestamps[timestamps.length - 2]);
    const diffSecs = Math.round(diffMs / 1000);
    if (diffSecs < 60) return `after ${diffSecs}s`;

    const diffMins = Math.round(diffMs / (1000 * 60));
    if (diffMins < 60) return `after ${diffMins}m`;

    const diffHours = diffMs / (1000 * 60 * 60);
    return `after ${diffHours.toFixed(1)}h`;
  };

  const getDeviceFrequencyInfo = (terminalId: string) => {
    const deviceLogs = devices.filter(
      (d) => String(d.terminal_id).trim() === String(terminalId).trim()
    );
    if (deviceLogs.length <= 1) return 'First msg';

    const receivedTimestamps = deviceLogs
      .map((d) => getNormalizedDate(d.timestamp_my).getTime())
      .filter((t) => !isNaN(t) && t > 0)
      .sort((a, b) => a - b);

    if (receivedTimestamps.length < 2) return '1 msg';

    let totalDiffMs = 0;
    for (let i = 1; i < receivedTimestamps.length; i++) {
      totalDiffMs += receivedTimestamps[i] - receivedTimestamps[i - 1];
    }
    const avgDiffMs = totalDiffMs / (receivedTimestamps.length - 1);
    const avgDiffMins = Math.round(avgDiffMs / (1000 * 60));
    const avgDiffHours = avgDiffMs / (1000 * 60 * 60);

    if (avgDiffMins < 60) {
      return `~${avgDiffMins}m/msg`;
    } else if (avgDiffHours < 24) {
      return `~${avgDiffHours.toFixed(1)}h/msg`;
    } else {
      return `~${(avgDiffHours / 24).toFixed(1)}d/msg`;
    }
  };

  // Pick the latest telemetry entry per terminal_id (not the first row in table order)
  const latestDevicesMap = new Map<string, DeviceLog>();
  devices.forEach((d) => {
    const key = String(d.terminal_id).trim();
    const existing = latestDevicesMap.get(key);
    if (!existing || getLatestTimestampMs(d) >= getLatestTimestampMs(existing)) {
      latestDevicesMap.set(key, d);
    }
  });
  const deviceList = Array.from(latestDevicesMap.values());

  const filteredDevices = deviceList.filter((device) => {
    const online = isOnline(device);
    if (filter === 'ONLINE') return online;
    if (filter === 'OFFLINE') return !online;
    return true;
  });

  return (
    <>
      {isOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 bg-black/50 z-40 md:hidden backdrop-blur-xs transition-opacity"
        />
      )}

      <aside
        className={`
        fixed inset-y-0 left-0 z-50 w-72 bg-card text-card-foreground flex flex-col h-screen border-r border-border select-none transition-transform duration-300 ease-in-out
        md:relative md:translate-x-0
        ${isOpen ? 'translate-x-0' : '-translate-x-full'}
      `}
      >
        <div className="p-4 border-b border-border flex flex-col gap-3">
          <div className="flex flex-col items-center justify-center text-center gap-1.5 relative">
            <span className="absolute right-0 top-0 text-[9px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
              v1.2
            </span>

            <div className="relative w-36 h-8 flex items-center justify-center mt-1">
              <Image
                src="/ipinfra_logo.png"
                alt="Logo"
                fill
                className="object-contain"
                priority
              />
            </div>
            <span className="text-[9px] tracking-widest text-foreground font-mono uppercase font-bold leading-tight">
              SATELLITE TRACKER
            </span>
          </div>

          <div className="relative">
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as any)}
              className="w-full bg-background text-xs font-medium text-foreground px-3 py-1.5 rounded-md border border-input appearance-none focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer transition-colors pr-8 shadow-xs"
            >
              <option value="ALL">All Devices ({deviceList.length})</option>
              <option value="ONLINE">Online Only</option>
              <option value="OFFLINE">Offline Only</option>
            </select>
            <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-muted-foreground text-[9px]">
              ▼
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 scrollbar-thin">
          {filteredDevices.length === 0 ? (
            <div className="text-center text-muted-foreground text-xs py-10">
              No devices found
            </div>
          ) : (
            filteredDevices.map((device) => {
              const online = isOnline(device);
              const isSelected = selectedDevice === device.terminal_id;
              const timeAgoText = getTimeAgo(device);
              const malaysiaTimeText = formatServerTimeToMalaysia(device);
              const friendlyName = deviceNames[device.terminal_id];
              const frequencyText = getDeviceFrequencyInfo(device.terminal_id);
              const afterPreviousText = getAfterPreviousText(device.terminal_id);

              const elevationVal =
                device.elevation !== null && device.elevation !== undefined
                  ? `${device.elevation}m`
                  : 'N/A';
              const tempVal =
                device.temperature !== null && device.temperature !== undefined
                  ? `${device.temperature}°C`
                  : 'N/A';
              const tempNum = device.temperature !== undefined ? Number(device.temperature) : 0;
              const tempColorClass =
                tempNum > 40
                  ? 'text-destructive font-bold animate-pulse'
                  : tempNum > 30
                  ? 'text-amber-500'
                  : 'text-blue-400';

              return (
                <div
                  key={device.terminal_id}
                  onClick={() => {
                    onSelectDevice(device.terminal_id);
                    onCloseMobile();
                  }}
                  className={`group p-2.5 rounded-lg cursor-pointer transition-all border ${
                    isSelected
                      ? 'bg-accent text-accent-foreground border-border shadow-sm'
                      : 'bg-transparent border-transparent hover:bg-muted/50 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex flex-col truncate max-w-[140px]">
                      {friendlyName ? (
                        <>
                          <span className="text-xs font-bold text-foreground truncate">
                            {friendlyName}
                          </span>
                          <span className="font-mono text-[10px] opacity-70 truncate">
                            {device.terminal_id}
                          </span>
                        </>
                      ) : (
                        <span className="font-mono text-xs font-semibold tracking-wide truncate">
                          {device.terminal_id}
                        </span>
                      )}
                    </div>
                    <span className="flex items-center gap-1.5 text-[10px] font-medium shrink-0">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          online ? 'bg-emerald-500' : 'bg-zinc-500'
                        }`}
                      />
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {timeAgoText}
                      </span>
                    </span>
                  </div>

                  <p className="text-[11px] truncate opacity-80 mb-1.5">
                    {device.address || 'Unknown location'}
                  </p>

                  <div className="grid grid-cols-3 gap-1 py-1 px-1.5 bg-background/60 rounded border border-border/40 text-[9px] font-mono mb-1.5">
                    <div className="flex items-center gap-1 text-foreground" title="Elevation">
                      <FontAwesomeIcon icon={faMountain} className="text-amber-600 h-2.5 w-2.5" />
                      <span>{elevationVal}</span>
                    </div>
                    <div className={`flex items-center gap-1 ${tempColorClass}`} title="Temperature">
                      <FontAwesomeIcon
                        icon={tempNum > 35 ? faTemperatureHigh : faTemperatureLow}
                        className="h-2.5 w-2.5"
                      />
                      <span>{tempVal}</span>
                    </div>
                    <div
                      className="flex items-center gap-1 text-primary justify-end font-medium"
                      title="Average Payload Receive Interval"
                    >
                      <FontAwesomeIcon icon={faClock} className="h-2.5 w-2.5" />
                      <span>{frequencyText}</span>
                    </div>
                  </div>

                  <div className="text-[9px] font-mono opacity-50 flex items-center justify-between pt-0.5 border-t border-border/40">
                    <span>{malaysiaTimeText}</span>
                    <span className="uppercase tracking-wider opacity-75">GMT+8</span>
                  </div>
                  {afterPreviousText && (
                    <div className="text-[9px] font-mono text-muted-foreground/80 mt-0.5">
                      {afterPreviousText}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="p-3 border-t border-border bg-card/50 flex flex-col gap-1.5 shrink-0">
          <Link
            href="/devices"
            className={`flex items-center justify-between px-3 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              pathname === '/devices'
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background text-foreground hover:bg-muted border-border'
            }`}
          >
            <div className="flex items-center gap-2">
              <FontAwesomeIcon icon={faMicrochip} className="h-3.5 w-3.5 opacity-80" />
              <span>Device Registry</span>
            </div>
            <FontAwesomeIcon icon={faLink} className="h-3 w-3 opacity-60" />
          </Link>

          <Link
            href="/mapping/coord"
            className={`flex items-center justify-between px-3 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              pathname === '/mapping/coord'
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background text-foreground hover:bg-muted border-border'
            }`}
          >
            <div className="flex items-center gap-2">
              <FontAwesomeIcon icon={faTree} className="h-3.5 w-3.5 opacity-80" />
              <span>Green Area Zone</span>
            </div>
          </Link>

          <Link
            href="/users"
            className={`flex items-center justify-between px-3 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              pathname === '/users'
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background text-foreground hover:bg-muted border-border'
            }`}
          >
            <div className="flex items-center gap-2">
              <FontAwesomeIcon icon={faUsers} className="h-3.5 w-3.5 opacity-80" />
              <span>User Management</span>
            </div>
          </Link>

          <div className="pt-1.5 mt-0.5 border-t border-border/70 flex flex-col gap-1">
            <span className="px-1 text-[10px] font-mono uppercase tracking-wider text-muted-foreground font-semibold">
              Gateway
            </span>
            <Link
              href="/mqtt-settings"
              className={`flex items-center justify-between px-3 py-1.5 rounded-md text-xs font-medium transition-colors border ${
                pathname === '/mqtt-settings'
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background text-foreground hover:bg-muted border-border'
              }`}
            >
              <div className="flex items-center gap-2">
                <FontAwesomeIcon icon={faServer} className="h-3.5 w-3.5 opacity-80" />
                <span>MQTT</span>
              </div>
            </Link>
          </div>

          <p className="text-[9px] font-mono text-muted-foreground tracking-wide text-center pt-1">
            © IPINFRA NETWORKS SDN BHD
          </p>
        </div>
      </aside>
    </>
  );
}