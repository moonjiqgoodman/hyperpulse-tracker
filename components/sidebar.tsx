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

type TransportType = 'satellite' | 'meshtastic';

interface DeviceLog {
  terminal_id: string;
  device_name?: string;
  transport_type?: TransportType | null;
  mesh_role?: string | null;
  latitude: number;
  longitude: number;
  elevation?: number;
  temperature?: number;
  address: string;
  recorded_at: any;
  timestamp_my?: string;
}

interface DeviceMeta {
  device_name: string;
  transport_type: TransportType;
  mesh_role: string | null;
}

interface SidebarProps {
  devices: DeviceLog[];
  selectedDevice: string | null;
  onSelectDevice: (terminalId: string | null) => void;
  isOpen: boolean;
  onCloseMobile: () => void;
}

interface GapPoint {
  label: string;
  numericVal: number;
  fullLabel: string;
  shortLabel: string;
}

type GapMetricMode = 'TIME' | 'KM';
type StatusFilter = 'ALL' | 'ONLINE' | 'OFFLINE';
type TransportFilter = 'ALL' | 'SATELLITE' | 'MESHTASTIC';

const INFRASTRUCTURE_ROLES = new Set(['REPEATER', 'ROUTER', 'ROUTER_CLIENT']);

function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if ([lat1, lon1, lat2, lon2].some((v) => isNaN(v))) return 0;
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function formatShortKm(km: number): string {
  const safeKm = Math.max(0, km);
  if (safeKm < 1) {
    const meters = Math.round(safeKm * 1000);
    return `${meters}m`;
  }
  return `${safeKm % 1 === 0 ? safeKm.toFixed(0) : safeKm.toFixed(1)}km`;
}

function formatFullKm(km: number): string {
  const safeKm = Math.max(0, km);
  if (safeKm < 1) {
    return `${Math.round(safeKm * 1000)}m (${safeKm.toFixed(2)} km)`;
  }
  return `${safeKm.toFixed(2)} km`;
}

function normalizeRole(role?: string | null): string | null {
  if (!role) return null;
  const cleaned = String(role).trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

export default function Sidebar({
  devices,
  selectedDevice,
  onSelectDevice,
  isOpen,
  onCloseMobile,
}: SidebarProps) {
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  const [transportFilter, setTransportFilter] = useState<TransportFilter>('ALL');
  const [gapMode, setGapMode] = useState<GapMetricMode>('TIME');
  const [deviceMetaMap, setDeviceMetaMap] = useState<Record<string, DeviceMeta>>({});
  const [, setTick] = useState(0);
  const pathname = usePathname();

  useEffect(() => {
    async function fetchDeviceRegistry() {
      try {
        const res = await fetch('/api/devices', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          const map: Record<string, DeviceMeta> = {};
          (data.registered || []).forEach((d: any) => {
            const termId = String(d.terminal_id).trim();
            const inferredTransport: TransportType =
              d.transport_type === 'meshtastic' || termId.startsWith('!')
                ? 'meshtastic'
                : 'satellite';
            map[termId] = {
              device_name: d.device_name,
              transport_type: inferredTransport,
              mesh_role:
                inferredTransport === 'meshtastic'
                  ? normalizeRole(d.mesh_role)
                  : null,
            };
          });
          setDeviceMetaMap(map);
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

  const getDeviceMeta = (log: DeviceLog): DeviceMeta => {
    const key = String(log.terminal_id).trim();
    const fromRegistry = deviceMetaMap[key];
    if (fromRegistry) return fromRegistry;

    const inferredTransport: TransportType =
      log.transport_type === 'meshtastic' || key.startsWith('!')
        ? 'meshtastic'
        : 'satellite';

    return {
      device_name: log.device_name || key,
      transport_type: inferredTransport,
      mesh_role:
        inferredTransport === 'meshtastic'
          ? normalizeRole(log.mesh_role)
          : null,
    };
  };

  const isSidebarNode = (log: DeviceLog): boolean => {
    const meta = getDeviceMeta(log);
    if (meta.transport_type !== 'meshtastic') return true;
    if (meta.mesh_role && INFRASTRUCTURE_ROLES.has(meta.mesh_role)) {
      return false;
    }
    return true;
  };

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

  const formatDurationUnits = (diffMs: number) => {
    const safeMs = Math.max(0, diffMs);
    const totalSecs = Math.round(safeMs / 1000);
    if (totalSecs < 60) return `${totalSecs}s`;

    const totalMins = Math.floor(totalSecs / 60);
    const remSecs = totalSecs % 60;
    if (totalMins < 60) {
      return remSecs > 0 ? `${totalMins}m ${remSecs}s` : `${totalMins}m`;
    }

    const totalHours = Math.floor(totalMins / 60);
    const remMins = totalMins % 60;
    if (totalHours < 24) {
      return remMins > 0 ? `${totalHours}h ${remMins}m` : `${totalHours}h`;
    }

    const days = Math.floor(totalHours / 24);
    const remHours = totalHours % 24;
    return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  };

  const formatShortPointLabel = (diffMs: number) => {
    const safeMs = Math.max(0, diffMs);
    const totalSecs = Math.round(safeMs / 1000);
    if (totalSecs < 60) return `${totalSecs}s`;

    const totalMins = Math.round(safeMs / (1000 * 60));
    if (totalMins < 60) return `${totalMins}m`;

    const totalHours = safeMs / (1000 * 60 * 60);
    if (totalHours < 24) {
      return `${totalHours % 1 === 0 ? totalHours.toFixed(0) : totalHours.toFixed(1)}h`;
    }

    const days = totalHours / 24;
    return `${days % 1 === 0 ? days.toFixed(0) : days.toFixed(1)}d`;
  };

  const getRecentGapPoints = (
    terminalId: string,
    mode: GapMetricMode
  ): {
    points: GapPoint[];
    unitLabel: string;
    latestLabel: string;
  } | null => {
    const sortedLogs = devices
      .filter((d) => String(d.terminal_id).trim() === String(terminalId).trim())
      .map((d) => ({ log: d, ts: getLatestTimestampMs(d) }))
      .filter((item) => item.ts > 0)
      .sort((a, b) => a.ts - b.ts);

    if (sortedLogs.length < 2) return null;

    const recentSlice = sortedLogs.slice(-7);
    const points: GapPoint[] = [];

    if (mode === 'KM') {
      for (let i = 1; i < recentSlice.length; i++) {
        const prevLog = recentSlice[i - 1].log;
        const currLog = recentSlice[i].log;
        const distKm = calculateDistanceKm(
          parseFloat(String(prevLog.latitude)),
          parseFloat(String(prevLog.longitude)),
          parseFloat(String(currLog.latitude)),
          parseFloat(String(currLog.longitude))
        );
        const isLatest = i === recentSlice.length - 1;
        points.push({
          label: isLatest ? 'Latest' : `P-${recentSlice.length - 1 - i}`,
          numericVal: distKm,
          fullLabel: formatFullKm(distKm),
          shortLabel: formatShortKm(distKm),
        });
      }

      const latestPoint = points[points.length - 1];
      return {
        points,
        unitLabel: 'km',
        latestLabel: latestPoint.shortLabel,
      };
    }

    for (let i = 1; i < recentSlice.length; i++) {
      const prevTs = recentSlice[i - 1].ts;
      const currTs = recentSlice[i].ts;
      const gapMs = Math.max(0, currTs - prevTs);
      const isLatest = i === recentSlice.length - 1;
      points.push({
        label: isLatest ? 'Latest' : `P-${recentSlice.length - 1 - i}`,
        numericVal: gapMs,
        fullLabel: formatDurationUnits(gapMs),
        shortLabel: formatShortPointLabel(gapMs),
      });
    }

    const maxGapMs = Math.max(...points.map((p) => p.numericVal), 0);
    const maxSecs = maxGapMs / 1000;
    const maxMins = maxGapMs / (1000 * 60);
    const maxHours = maxGapMs / (1000 * 60 * 60);

    let unitLabel = 'd';
    if (maxSecs < 60) unitLabel = 's';
    else if (maxMins < 60) unitLabel = 'm';
    else if (maxHours < 24) unitLabel = 'h';

    const latestPoint = points[points.length - 1];
    return {
      points,
      unitLabel,
      latestLabel: latestPoint.shortLabel,
    };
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

  const renderPointChart = (terminalId: string) => {
    const chartData = getRecentGapPoints(terminalId, gapMode);
    if (!chartData || chartData.points.length === 0) return null;

    const { points, unitLabel, latestLabel } = chartData;
    const values = points.map((p) => p.numericVal);
    const maxVal = Math.max(...values, 0.0001);
    const minVal = Math.min(...values, 0);
    const span = Math.max(maxVal - minVal, 0.0001);

    const width = 230;
    const height = 40;
    const padX = 16;
    const padTop = 14;
    const padBottom = 6;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBottom;

    const coords = points.map((p, idx) => {
      const x =
        points.length === 1
          ? width / 2
          : padX + (idx / (points.length - 1)) * plotW;
      const val = values[idx];
      const norm = (val - minVal) / span;
      const y = padTop + plotH - norm * plotH;
      return { x, y, point: p };
    });

    const linePointsStr = coords
      .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');

    return (
      <div
        className="mt-1.5 pt-1 border-t border-border/30"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-1 text-[9px] font-mono text-muted-foreground mb-0.5">
          <div className="relative inline-flex items-center">
            <select
              value={gapMode}
              onChange={(e) => {
                e.stopPropagation();
                setGapMode(e.target.value as GapMetricMode);
              }}
              onClick={(e) => e.stopPropagation()}
              aria-label="Select gap chart metric"
              className="bg-background/80 hover:bg-background text-foreground border border-border/60 rounded px-1.5 py-0.5 pr-4 text-[9px] font-mono appearance-none cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="TIME" className="bg-card text-foreground">
                Last {points.length} gaps ({unitLabel})
              </option>
              <option value="KM" className="bg-card text-foreground">
                Last {points.length} gaps (km)
              </option>
            </select>
            <span className="pointer-events-none absolute right-1 text-[7px] text-muted-foreground">
              ▼
            </span>
          </div>
          <span>{latestLabel}</span>
        </div>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-10 overflow-visible block"
          aria-label="Recent payload gap point chart"
        >
          {coords.length > 1 && (
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              className="text-muted-foreground/50"
              points={linePointsStr}
            />
          )}
          {coords.map((c, idx) => {
            const isLast = idx === coords.length - 1;
            const labelY = Math.max(7, c.y - 5.5);
            return (
              <g key={idx}>
                <title>{`${c.point.label}: ${c.point.fullLabel}`}</title>
                <text
                  x={c.x}
                  y={labelY}
                  textAnchor="middle"
                  fontSize="7.2"
                  className={
                    isLast
                      ? 'fill-emerald-400 font-mono font-semibold'
                      : 'fill-muted-foreground font-mono'
                  }
                >
                  {c.point.shortLabel}
                </text>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={isLast ? 3 : 2.1}
                  className={
                    isLast
                      ? 'fill-emerald-500 stroke-background'
                      : 'fill-muted-foreground stroke-background'
                  }
                  strokeWidth="1"
                />
              </g>
            );
          })}
        </svg>
      </div>
    );
  };

  // Pick latest telemetry per terminal_id, then exclude repeaters/routers (kept on map)
  const latestDevicesMap = new Map<string, DeviceLog>();
  devices.forEach((d) => {
    const key = String(d.terminal_id).trim();
    const existing = latestDevicesMap.get(key);
    if (!existing || getLatestTimestampMs(d) >= getLatestTimestampMs(existing)) {
      latestDevicesMap.set(key, d);
    }
  });

  const nodeList = Array.from(latestDevicesMap.values()).filter(isSidebarNode);

  const filteredDevices = nodeList.filter((device) => {
    const meta = getDeviceMeta(device);
    if (transportFilter === 'SATELLITE' && meta.transport_type !== 'satellite') {
      return false;
    }
    if (transportFilter === 'MESHTASTIC' && meta.transport_type !== 'meshtastic') {
      return false;
    }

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
        <div className="p-4 border-b border-border flex flex-col gap-2.5">
          <div className="flex flex-col items-center justify-center text-center gap-1.5 relative">
            <span className="absolute right-0 top-0 text-[9px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
              v1.2
            </span>

            <div className="inline-flex items-center justify-center gap-2.5 mt-1">
              <div className="relative w-20 h-9 flex items-center justify-center shrink-0">
                <Image
                  src="/ipinfra_logo.png"
                  alt="IPInfra Logo"
                  fill
                  className="object-contain"
                  priority
                />
              </div>
              <span className="h-7 w-px bg-border shrink-0" aria-hidden="true" />
              <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
                <Image
                  src="/perhililitan_logo.jpg"
                  alt="Perhilitan Logo"
                  fill
                  className="object-contain rounded-xs"
                  priority
                />
              </div>
            </div>
            <span className="text-[10px] tracking-wider text-foreground font-mono uppercase font-bold leading-tight">
              DUAL-LINK TRACKER
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div className="relative">
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as StatusFilter)}
                className="w-full bg-background text-[11px] font-medium text-foreground px-2.5 py-1.5 rounded-md border border-input appearance-none focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer transition-colors pr-6 shadow-xs"
              >
                <option value="ALL">All ({nodeList.length})</option>
                <option value="ONLINE">Online</option>
                <option value="OFFLINE">Offline</option>
              </select>
              <div className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground text-[8px]">
                ▼
              </div>
            </div>

            <div className="relative">
              <select
                value={transportFilter}
                onChange={(e) => setTransportFilter(e.target.value as TransportFilter)}
                className="w-full bg-background text-[11px] font-medium text-foreground px-2.5 py-1.5 rounded-md border border-input appearance-none focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer transition-colors pr-6 shadow-xs"
              >
                <option value="ALL">All Links</option>
                <option value="SATELLITE">Satellite</option>
                <option value="MESHTASTIC">Meshtastic</option>
              </select>
              <div className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground text-[8px]">
                ▼
              </div>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 scrollbar-thin">
          {filteredDevices.length === 0 ? (
            <div className="text-center text-muted-foreground text-xs py-10">
              No nodes found
            </div>
          ) : (
            filteredDevices.map((device) => {
              const online = isOnline(device);
              const isSelected = selectedDevice === device.terminal_id;
              const timeAgoText = getTimeAgo(device);
              const malaysiaTimeText = formatServerTimeToMalaysia(device);
              const meta = getDeviceMeta(device);
              const friendlyName =
                deviceMetaMap[device.terminal_id]?.device_name || device.device_name;
              const frequencyText = getDeviceFrequencyInfo(device.terminal_id);

              const elevationVal =
                device.elevation !== null && device.elevation !== undefined
                  ? `${device.elevation}m`
                  : 'N/A';
              const tempVal =
                device.temperature !== null && device.temperature !== undefined
                  ? `${device.temperature}°C`
                  : 'N/A';
              const tempNum =
                device.temperature !== undefined ? Number(device.temperature) : 0;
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
                  <div className="flex items-center justify-between mb-1 gap-1.5">
                    <div className="flex flex-col truncate min-w-0 flex-1">
                      {friendlyName && friendlyName !== device.terminal_id ? (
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

                  <div className="flex items-center gap-1.5 mb-1">
                    <span
                      className={`text-[9px] font-mono px-1.5 py-0.2 rounded border ${
                        meta.transport_type === 'meshtastic'
                          ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                          : 'bg-muted text-muted-foreground border-border'
                      }`}
                    >
                      {meta.transport_type === 'meshtastic' ? 'MESH' : 'SAT'}
                    </span>
                    {meta.transport_type === 'meshtastic' && meta.mesh_role && (
                      <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                        {meta.mesh_role}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] truncate opacity-80 mb-1.5">
                    {device.address || 'Unknown location'}
                  </p>

                  <div className="grid grid-cols-3 gap-1 py-1 px-1.5 bg-background/60 rounded border border-border/40 text-[9px] font-mono mb-1.5">
                    <div className="flex items-center gap-1 text-foreground" title="Elevation">
                      <FontAwesomeIcon
                        icon={faMountain}
                        className="text-amber-600 h-2.5 w-2.5"
                      />
                      <span>{elevationVal}</span>
                    </div>
                    <div
                      className={`flex items-center gap-1 ${tempColorClass}`}
                      title="Temperature"
                    >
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

                  {renderPointChart(device.terminal_id)}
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