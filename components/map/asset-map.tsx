'use client';

import React, { useEffect, useRef, useState, useMemo } from 'react';
import 'leaflet/dist/leaflet.css';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBatteryFull,
  faBatteryThreeQuarters,
  faBatteryHalf,
  faBatteryEmpty,
  faFileExcel,
  faTrashCan,
  faTriangleExclamation,
  faCrosshairs,
  faMountain,
  faTemperatureHigh,
  faTemperatureLow,
  faPlay,
  faPause,
  faRotateRight,
  faExpand,
  faCompress,
  faCamera,
  faRotateLeft,
  faRoute,
  faLayerGroup,
  faTowerBroadcast,
} from '@fortawesome/free-solid-svg-icons';

interface AssetMapProps {
  devices?: any[];
  selectedDevice?: string | null;
  registeredDevices?: any[];
  onDataReset?: () => void;
  geojsonApiEndpoint?: string;
}

interface ActivePolygonZone {
  id: string | number;
  name: string;
  category?: string;
  geojson: any;
  strokeColor: string;
  fillColor: string;
  fillOpacity: number;
}

type GapMetricMode = 'TIME' | 'KM';

interface MapGapPoint {
  waypointNum: number;
  lat: number;
  lng: number;
  label: string;
  numericVal: number;
  fullLabel: string;
  shortLabel: string;
}

const WAYPOINT_COLORS = [
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#f97316',
];

const OTHER_DEVICE_COLORS = [
  '#06b6d4',
  '#a855f7',
  '#f59e0b',
  '#14b8a6',
  '#f43f5e',
  '#84cc16',
];

const INFRASTRUCTURE_ROLES = new Set(['REPEATER', 'ROUTER', 'ROUTER_CLIENT']);

const REASON_NUMBERS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

const MESSAGE_REASONS: Record<number, string> = {
  0: 'The first message sent after boot. Triggered ~60 seconds after startup.',
  1: 'Stationary interval elapsed: the device has been stationary for the configured stationary interval.',
  2: 'Movement started: the device was stationary, and movement has now been detected.',
  3: 'Movement stopped: the device was in motion and has since stopped.',
  4: 'Movement interval elapsed: The device was in motion and remains in motion.',
  5: 'Reserved for future use.',
  6: 'The device has been tampered with. Sent once when tamper is first detected.',
  7: 'Alert interval elapsed: an ongoing report while the device remains in the alerted state.',
};

function normalizeRole(role?: string | null): string | null {
  if (!role) return null;
  const cleaned = String(role).trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeChannel(ch?: any): string | null {
  if (ch === null || ch === undefined) return null;
  const cleaned = String(ch).trim().toLowerCase();
  return cleaned.length > 0 ? cleaned : null;
}

function parseJsonSafe(raw: any) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

function extractPolygonRingLatLng(geojson: any): [number, number][] {
  const parsed = parseJsonSafe(geojson);
  if (!parsed) return [];

  let coords: any = null;
  if (parsed.type === 'FeatureCollection') {
    const feat = parsed.features?.find(
      (f: any) =>
        f?.geometry?.type === 'Polygon' || f?.geometry?.type === 'MultiPolygon'
    );
    if (feat?.geometry?.type === 'Polygon') {
      coords = feat.geometry.coordinates?.[0];
    } else if (feat?.geometry?.type === 'MultiPolygon') {
      coords = feat.geometry.coordinates?.[0]?.[0];
    }
  } else if (parsed.type === 'Feature') {
    if (parsed.geometry?.type === 'Polygon') {
      coords = parsed.geometry.coordinates?.[0];
    } else if (parsed.geometry?.type === 'MultiPolygon') {
      coords = parsed.geometry.coordinates?.[0]?.[0];
    }
  } else if (parsed.type === 'Polygon') {
    coords = parsed.coordinates?.[0];
  } else if (parsed.type === 'MultiPolygon') {
    coords = parsed.coordinates?.[0]?.[0];
  }

  if (!Array.isArray(coords) || coords.length < 3) return [];

  return coords
    .filter((pair: any) => Array.isArray(pair) && pair.length >= 2)
    .map((pair: any) => [Number(pair[1]), Number(pair[0])] as [number, number])
    .filter(([lat, lng]) => !isNaN(lat) && !isNaN(lng));
}

function isPointInPolygon(lat: number, lng: number, ring: [number, number][]): boolean {
  if (isNaN(lat) || isNaN(lng) || !ring || ring.length < 3) return true;

  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][1];
    const yi = ring[i][0];
    const xj = ring[j][1];
    const yj = ring[j][0];

    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if ([lat1, lon1, lat2, lon2].some((v) => isNaN(v))) return 0;
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function formatKm(km: number): string {
  if (km < 0.01) return '0.00 km';
  return `${km.toFixed(2)} km`;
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

function formatDurationUnits(diffMs: number): string {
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
}

function formatShortDurationLabel(diffMs: number): string {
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
}

function renderChartToPngBase64(
  title: string,
  yLabel: string,
  labels: string[],
  values: number[],
  barColor: string
): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, canvas.width / 2, 26);

  const padLeft = 64;
  const padRight = 24;
  const padTop = 48;
  const padBottom = 52;
  const plotW = canvas.width - padLeft - padRight;
  const plotH = canvas.height - padTop - padBottom;

  const maxVal = Math.max(1, ...values.map((v) => (Number.isFinite(v) ? v : 0)));

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#475569';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  const ticks = 4;
  for (let t = 0; t <= ticks; t++) {
    const ratio = t / ticks;
    const y = padTop + plotH - ratio * plotH;
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(padLeft + plotW, y);
    ctx.stroke();

    const valText = (maxVal * ratio).toFixed(maxVal < 10 ? 2 : 1);
    ctx.fillText(valText, padLeft - 8, y);
  }

  ctx.save();
  ctx.translate(16, padTop + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();

  const count = Math.max(1, labels.length);
  const slotW = plotW / count;
  const barW = Math.max(6, Math.min(36, slotW * 0.65));

  values.forEach((rawVal, i) => {
    const val = Number.isFinite(rawVal) ? Math.max(0, rawVal) : 0;
    const h = (val / maxVal) * plotH;
    const x = padLeft + i * slotW + (slotW - barW) / 2;
    const y = padTop + plotH - h;

    ctx.fillStyle = barColor;
    ctx.fillRect(x, y, barW, h);

    const step = Math.ceil(count / 12);
    if (i % step === 0 || i === count - 1) {
      ctx.fillStyle = '#475569';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(labels[i], x + barW / 2, padTop + plotH + 8);
    }
  });

  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(padLeft, padTop);
  ctx.lineTo(padLeft, padTop + plotH);
  ctx.lineTo(padLeft + plotW, padTop + plotH);
  ctx.stroke();

  return canvas.toDataURL('image/png').split(',')[1] || null;
}

export default function AssetMap({
  devices = [],
  selectedDevice,
  registeredDevices = [],
  onDataReset,
  geojsonApiEndpoint = '/api/geojson-layers',
}: AssetMapProps) {
  const mapRef = useRef<any | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const layerGroupRef = useRef<any | null>(null);
  const otherDevicesLayerGroupRef = useRef<any | null>(null);
  const repeaterLayerGroupRef = useRef<any | null>(null);
  const zoneLayerGroupRef = useRef<any | null>(null);
  const markersRef = useRef<{ [key: number]: any }>({});
  const polylineRef = useRef<any | null>(null);
  const animatedPolylineRef = useRef<any | null>(null);
  const hasFittedBoundsRef = useRef(false);
  const userInteractedRef = useRef(false);
  const prevSelectedDeviceRef = useRef(selectedDevice);
  const lastAlarmStateRef = useRef<Record<string, boolean>>({});

  const waypointBarRef = useRef<HTMLDivElement | null>(null);
  const pointChartScrollRef = useRef<HTMLDivElement | null>(null);
  const syncLockRef = useRef<'waypoint' | 'chart' | null>(null);
  const waypointDragRef = useRef<{
    isDown: boolean;
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  }>({
    isDown: false,
    startX: 0,
    startScrollLeft: 0,
    moved: false,
  });
  const chartDragRef = useRef<{
    isDown: boolean;
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  }>({
    isDown: false,
    startX: 0,
    startScrollLeft: 0,
    moved: false,
  });
  const [isDraggingWaypointBar, setIsDraggingWaypointBar] = useState(false);
  const [isDraggingChartBar, setIsDraggingChartBar] = useState(false);
  const [hoveredWaypointNum, setHoveredWaypointNum] = useState<number | null>(null);

  const [, setTick] = useState(0);
  const [isClient, setIsClient] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isExportingImage, setIsExportingImage] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [activePolygon, setActivePolygon] = useState<ActivePolygonZone | null>(null);

  const [gapMode, setGapMode] = useState<GapMetricMode>('TIME');
  const [selectedReason, setSelectedReason] = useState<number | null>(null);

  const [showOtherDevices, setShowOtherDevices] = useState(false);
  const [selectedOtherTerminal, setSelectedOtherTerminal] = useState<string>('ALL');
  const [showRepeaters, setShowRepeaters] = useState(true);

  const [startDateTime, setStartDateTime] = useState<string>('');
  const [endDateTime, setEndDateTime] = useState<string>('');
  const [rangePreset, setRangePreset] = useState<string>('ALL');

  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentPlaybackIndex, setCurrentPlaybackIndex] = useState<number | null>(null);
  const playbackTimerRef = useRef<any>(null);
  const popupTimeoutRef = useRef<any>(null);

  useEffect(() => {
    setIsClient(true);
  }, []);

  useEffect(() => {
    if (!geojsonApiEndpoint) return;
    let cancelled = false;

    fetch(geojsonApiEndpoint)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const list = Array.isArray(data) ? data : data?.data || [];
        const visibleList = list.filter(
          (row: any) => row.is_visible === undefined || Boolean(row.is_visible)
        );
        const activeRow =
          visibleList.find((row: any) => Boolean(row.is_active)) || visibleList[0] || null;

        if (!activeRow) {
          setActivePolygon(null);
          return;
        }

        const parsedGeo = parseJsonSafe(activeRow.geojson_data ?? activeRow.geojson);
        if (!parsedGeo) {
          setActivePolygon(null);
          return;
        }

        setActivePolygon({
          id: activeRow.id,
          name: activeRow.name || 'Active Zone',
          category: activeRow.category,
          geojson: parsedGeo,
          strokeColor: activeRow.stroke_color ?? activeRow.strokeColor ?? '#16a34a',
          fillColor: activeRow.fill_color ?? activeRow.fillColor ?? '#22c55e',
          fillOpacity:
            activeRow.fill_opacity !== undefined
              ? Number(activeRow.fill_opacity)
              : activeRow.fillOpacity !== undefined
              ? Number(activeRow.fillOpacity)
              : 0.2,
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [geojsonApiEndpoint]);

  const activePolygonRing = useMemo(() => {
    if (!activePolygon?.geojson) return [];
    return extractPolygonRingLatLng(activePolygon.geojson);
  }, [activePolygon]);

  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (isFullscreen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const timer = setTimeout(() => mapRef.current?.invalidateSize(), 200);
      return () => {
        document.body.style.overflow = prevOverflow;
        clearTimeout(timer);
      };
    } else {
      const timer = setTimeout(() => mapRef.current?.invalidateSize(), 200);
      return () => clearTimeout(timer);
    }
  }, [isFullscreen]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const doc = document as any;
      const fsElement =
        doc.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.mozFullScreenElement ||
        doc.msFullscreenElement;
      if (fsElement === mapWrapperRef.current) {
        setIsFullscreen(true);
      } else if (!fsElement) {
        setIsFullscreen(false);
      }
      setTimeout(() => {
        mapRef.current?.invalidateSize();
      }, 150);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, []);

  if (prevSelectedDeviceRef.current !== selectedDevice) {
    prevSelectedDeviceRef.current = selectedDevice;
    hasFittedBoundsRef.current = false;
    userInteractedRef.current = false;
    setSelectedOtherTerminal('ALL');
    setSelectedReason(null);
    setIsPlaying(false);
    setCurrentPlaybackIndex(null);
    setHoveredWaypointNum(null);
    if (playbackTimerRef.current) clearInterval(playbackTimerRef.current);
    if (popupTimeoutRef.current) clearTimeout(popupTimeoutRef.current);
  }

  const syncHorizontalScroll = (source: 'waypoint' | 'chart', scrollLeftVal: number) => {
    const srcEl = source === 'waypoint' ? waypointBarRef.current : pointChartScrollRef.current;
    const dstEl = source === 'waypoint' ? pointChartScrollRef.current : waypointBarRef.current;
    if (!srcEl || !dstEl) return;

    const srcMax = Math.max(0, srcEl.scrollWidth - srcEl.clientWidth);
    const dstMax = Math.max(0, dstEl.scrollWidth - dstEl.clientWidth);
    if (dstMax <= 0) return;

    const ratio = srcMax > 0 ? Math.max(0, Math.min(1, scrollLeftVal / srcMax)) : 0;
    syncLockRef.current = source;
    dstEl.scrollLeft = ratio * dstMax;
    requestAnimationFrame(() => {
      if (syncLockRef.current === source) {
        syncLockRef.current = null;
      }
    });
  };

  const handleWaypointBarMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const bar = waypointBarRef.current;
    if (!bar) return;

    waypointDragRef.current = {
      isDown: true,
      startX: e.pageX - bar.offsetLeft,
      startScrollLeft: bar.scrollLeft,
      moved: false,
    };
    setIsDraggingWaypointBar(true);
  };

  const handleWaypointBarMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!waypointDragRef.current.isDown) return;
    const bar = waypointBarRef.current;
    if (!bar) return;

    const x = e.pageX - bar.offsetLeft;
    const deltaX = x - waypointDragRef.current.startX;
    if (Math.abs(deltaX) > 5) {
      waypointDragRef.current.moved = true;
    }
    if (waypointDragRef.current.moved) {
      e.preventDefault();
      const nextScroll = waypointDragRef.current.startScrollLeft - deltaX * 1.2;
      bar.scrollLeft = nextScroll;
      syncHorizontalScroll('waypoint', nextScroll);
    }
  };

  const endWaypointBarDrag = () => {
    if (!waypointDragRef.current.isDown) return;
    waypointDragRef.current.isDown = false;
    setIsDraggingWaypointBar(false);
    setTimeout(() => {
      waypointDragRef.current.moved = false;
    }, 0);
  };

  const handleWaypointBarScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (syncLockRef.current === 'chart') return;
    syncHorizontalScroll('waypoint', e.currentTarget.scrollLeft);
  };

  const handleChartMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = pointChartScrollRef.current;
    if (!el) return;

    chartDragRef.current = {
      isDown: true,
      startX: e.pageX - el.offsetLeft,
      startScrollLeft: el.scrollLeft,
      moved: false,
    };
    setIsDraggingChartBar(true);
  };

  const handleChartMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!chartDragRef.current.isDown) return;
    const el = pointChartScrollRef.current;
    if (!el) return;

    const x = e.pageX - el.offsetLeft;
    const deltaX = x - chartDragRef.current.startX;
    if (Math.abs(deltaX) > 5) {
      chartDragRef.current.moved = true;
    }
    if (chartDragRef.current.moved) {
      e.preventDefault();
      const nextScroll = chartDragRef.current.startScrollLeft - deltaX * 1.2;
      el.scrollLeft = nextScroll;
      syncHorizontalScroll('chart', nextScroll);
    }
  };

  const endChartDrag = () => {
    if (!chartDragRef.current.isDown) return;
    chartDragRef.current.isDown = false;
    setIsDraggingChartBar(false);
    setTimeout(() => {
      chartDragRef.current.moved = false;
    }, 0);
  };

  const handleChartScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (syncLockRef.current === 'waypoint') return;
    syncHorizontalScroll('chart', e.currentTarget.scrollLeft);
  };

  const handleCopyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey(null);
    }, 2000);
  };

  const getRegisteredMeta = (terminalId: string) => {
    return registeredDevices.find(
      (d) => String(d.terminal_id).trim() === String(terminalId).trim()
    );
  };

  const getDeviceName = (terminalId: string) => {
    const found = getRegisteredMeta(terminalId);
    return found?.device_name || terminalId;
  };

  const getDeviceRole = (terminalId: string, log?: any): string | null => {
    const reg = getRegisteredMeta(terminalId);
    return normalizeRole(reg?.mesh_role ?? log?.mesh_role);
  };

  const getDeviceChannel = (terminalId: string, log?: any): string | null => {
    const reg = getRegisteredMeta(terminalId);
    return normalizeChannel(
      reg?.channel ?? reg?.mesh_channel ?? reg?.channel_name ?? log?.channel ?? log?.mesh_channel ?? log?.channel_name
    );
  };

  const isMeshtasticDevice = (terminalId: string, log?: any): boolean => {
    const reg = getRegisteredMeta(terminalId);
    const transport = String(reg?.transport_type ?? log?.transport_type ?? '')
      .trim()
      .toLowerCase();
    if (transport === 'meshtastic') return true;
    if (transport === 'satellite') return false;
    return String(terminalId).trim().startsWith('!');
  };

  const isRepeaterDevice = (terminalId: string, log?: any): boolean => {
    const role = getDeviceRole(terminalId, log);
    return Boolean(role && INFRASTRUCTURE_ROLES.has(role));
  };

  const getNormalizedDate = (dateInput: any) => {
    if (dateInput === null || dateInput === undefined || dateInput === '') return new Date(0);
    try {
      const num = Number(dateInput);
      if (!isNaN(num) && num > 0) {
        const ms = String(Math.floor(num)).length === 10 ? num * 1000 : num;
        return new Date(ms);
      }

      const dateStr = String(dateInput).trim();
      if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(dateStr)) {
        return new Date(dateStr.replace(' ', 'T') + '+08:00');
      }

      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(dateStr)) {
        return new Date(dateStr + ':00+08:00');
      }

      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(dateStr)) {
        return new Date(dateStr + '+08:00');
      }

      if (dateStr.endsWith('Z') || dateStr.includes('+')) {
        return new Date(dateStr);
      }

      return new Date(dateStr.replace(' ', 'T') + '+08:00');
    } catch {
      return new Date(0);
    }
  };

  const toMytInputValue = (date: Date) => {
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Kuala_Lumpur',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
    return parts.replace(' ', 'T');
  };

  const formatDdMmyyyyHh = (date: Date) => {
    if (isNaN(date.getTime()) || date.getTime() === 0) return '0000000000';
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kuala_Lumpur',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(date);

    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    const hh = map.hour === '24' ? '00' : map.hour || '00';
    return `${map.day || '00'}${map.month || '00'}${map.year || '0000'}${hh}`;
  };

  const getGpsSortTime = (log: any) => {
    const rawGps =
      log?.recorded_at !== undefined && log?.recorded_at !== null && log?.recorded_at !== ''
        ? log.recorded_at
        : log?.time;
    const gpsMs = getNormalizedDate(rawGps).getTime();
    if (!isNaN(gpsMs) && gpsMs > 0) return gpsMs;
    return getNormalizedDate(log?.timestamp_my).getTime();
  };

  const getPayloadEpochMs = (log: any): number => {
    const gpsMs = getGpsSortTime(log);
    if (!isNaN(gpsMs) && gpsMs > 0) return gpsMs;
    const recvMs = getNormalizedDate(log?.timestamp_my).getTime();
    return !isNaN(recvMs) && recvMs > 0 ? recvMs : 0;
  };

  const getPayloadTimeGap = (
    prevLog: any | null | undefined,
    currLog: any | null | undefined
  ): { text: string; minutes: number | null; daysDecimal: number | null; diffMs: number } => {
    if (!prevLog || !currLog) {
      return { text: 'Start (N/A)', minutes: null, daysDecimal: null, diffMs: 0 };
    }

    const prevMs = getPayloadEpochMs(prevLog);
    const currMs = getPayloadEpochMs(currLog);
    if (prevMs <= 0 || currMs <= 0) {
      return { text: 'N/A', minutes: null, daysDecimal: null, diffMs: 0 };
    }

    const diffMs = Math.max(0, currMs - prevMs);
    const totalSeconds = Math.floor(diffMs / 1000);
    const minutesDecimal = Number((diffMs / (1000 * 60)).toFixed(2));
    const daysDecimal = Number((diffMs / (1000 * 60 * 60 * 24)).toFixed(4));

    if (totalSeconds < 60) {
      return {
        text: `${totalSeconds} ${totalSeconds === 1 ? 'sec' : 'secs'}`,
        minutes: minutesDecimal,
        daysDecimal,
        diffMs,
      };
    }

    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);

    const parts: string[] = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);

    return {
      text: parts.join(' ') || '0m',
      minutes: minutesDecimal,
      daysDecimal,
      diffMs,
    };
  };

  const getDeliveryTimeGap = (
    log: any | null | undefined
  ): { text: string; minutes: number | null; daysDecimal: number | null; diffMs: number } => {
    if (!log) {
      return { text: 'N/A', minutes: null, daysDecimal: null, diffMs: 0 };
    }

    const rawGps =
      log.recorded_at !== undefined && log.recorded_at !== null && log.recorded_at !== ''
        ? log.recorded_at
        : log.time;
    const gpsMs = getNormalizedDate(rawGps).getTime();
    const recvMs = getNormalizedDate(log.timestamp_my).getTime();

    if (isNaN(gpsMs) || gpsMs <= 0 || isNaN(recvMs) || recvMs <= 0) {
      return { text: 'N/A', minutes: null, daysDecimal: null, diffMs: 0 };
    }

    const diffMs = Math.max(0, recvMs - gpsMs);
    const totalSeconds = Math.floor(diffMs / 1000);
    const minutesDecimal = Number((diffMs / (1000 * 60)).toFixed(2));
    const daysDecimal = Number((diffMs / (1000 * 60 * 60 * 24)).toFixed(4));

    if (totalSeconds < 60) {
      return {
        text: `${totalSeconds} ${totalSeconds === 1 ? 'sec' : 'secs'}`,
        minutes: minutesDecimal,
        daysDecimal,
        diffMs,
      };
    }

    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);

    const parts: string[] = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);

    return {
      text: parts.join(' ') || '0m',
      minutes: minutesDecimal,
      daysDecimal,
      diffMs,
    };
  };

  const getServerTimeAgo = (timestampMy: string) => {
    if (!timestampMy) return 'Unknown';
    try {
      const dbDate = String(timestampMy).trim().replace(' ', 'T');
      const past = new Date(
        dbDate.endsWith('Z') || dbDate.includes('+') ? dbDate : dbDate + '+08:00'
      ).getTime();
      const now = new Date().getTime();
      const diffMs = now - past;

      const diffMins = Math.floor(diffMs / (1000 * 60));
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

      if (diffMins < 1) return 'Just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      if (diffHours < 24) return `${diffHours}h ago`;
      return `${diffDays}d ago`;
    } catch {
      return 'Recent';
    }
  };

  const formatGpsTimeToMalaysia12Hour = (log: any) => {
    const rawTime =
      log.recorded_at !== undefined && log.recorded_at !== null ? log.recorded_at : log.time;
    if (rawTime === null || rawTime === undefined) return 'N/A';
    try {
      const date = getNormalizedDate(rawTime);
      if (isNaN(date.getTime()) || date.getTime() === 0) return String(rawTime);

      return (
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kuala_Lumpur',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }).format(date) + ' (GMT+8)'
      );
    } catch {
      return String(rawTime);
    }
  };

  const formatServerTimeToMalaysia12Hour = (log: any) => {
    const targetTime = log.timestamp_my;
    if (!targetTime) return 'N/A';
    try {
      const date = getNormalizedDate(targetTime);
      if (isNaN(date.getTime()) || date.getTime() === 0) return targetTime;

      return (
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kuala_Lumpur',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }).format(date) + ' (GMT+8)'
      );
    } catch {
      return targetTime;
    }
  };

  const getBatteryStats = (voltageVal: any) => {
    const voltage =
      voltageVal !== null && voltageVal !== undefined ? parseFloat(voltageVal) : NaN;
    if (isNaN(voltage) || voltage <= 0) {
      return { percent: 0, text: 'N/A', color: 'text-muted-foreground', icon: faBatteryEmpty };
    }

    const minV = 2.0;
    const maxV = 3.4;
    const rawPct = ((voltage - minV) / (maxV - minV)) * 100;
    const percent = Math.max(0, Math.min(100, Math.round(rawPct)));

    let icon = faBatteryFull;
    let color = 'text-emerald-500';

    if (percent <= 20) {
      icon = faBatteryEmpty;
      color = 'text-destructive';
    } else if (percent <= 50) {
      icon = faBatteryHalf;
      color = 'text-amber-500';
    } else if (percent <= 80) {
      icon = faBatteryThreeQuarters;
      color = 'text-emerald-500';
    }

    return { percent, text: `${percent}% (${voltage.toFixed(2)}V)`, color, icon };
  };

  useEffect(() => {
    if (!isClient || !mapContainerRef.current || mapRef.current) return;

    import('leaflet').then((L) => {
      if (!mapContainerRef.current || mapRef.current) return;

      const map = L.map(mapContainerRef.current, {
        center: [3.139, 101.6869],
        zoom: 6,
        maxZoom: 22,
        scrollWheelZoom: true,
      });

      const repeaterPane = map.createPane('repeaterPane');
      repeaterPane.style.zIndex = '650';

      const markManualInteraction = () => {
        userInteractedRef.current = true;
        hasFittedBoundsRef.current = true;
        setIsPlaying(false);
      };

      map.on('dragstart', markManualInteraction);
      map.on('zoomstart', () => {
        if (!mapRef.current) return;
        userInteractedRef.current = true;
        hasFittedBoundsRef.current = true;
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 22,
        maxNativeZoom: 19,
        crossOrigin: true,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);

      const zoneLayerGroup = L.layerGroup().addTo(map);
      const repeaterLayerGroup = L.layerGroup().addTo(map);
      const otherDevicesLayerGroup = L.layerGroup().addTo(map);
      const layerGroup = L.layerGroup().addTo(map);

      zoneLayerGroupRef.current = zoneLayerGroup;
      repeaterLayerGroupRef.current = repeaterLayerGroup;
      otherDevicesLayerGroupRef.current = otherDevicesLayerGroup;
      layerGroupRef.current = layerGroup;
      mapRef.current = map;

      setTimeout(() => {
        map.invalidateSize();
      }, 150);
    });

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [isClient]);

  useEffect(() => {
    if (!isClient) return;
    const zoneGroup = zoneLayerGroupRef.current;
    if (!zoneGroup) return;

    import('leaflet').then((L) => {
      zoneGroup.clearLayers();
      if (!activePolygon?.geojson) return;

      const zoneLayer = L.geoJSON(activePolygon.geojson, {
        style: () => ({
          color: activePolygon.strokeColor || '#16a34a',
          weight: 2.5,
          opacity: 0.9,
          dashArray: '6, 4',
          fillColor: activePolygon.fillColor || '#22c55e',
          fillOpacity: activePolygon.fillOpacity ?? 0.15,
        }),
      }).bindTooltip(`Active Zone: ${activePolygon.name}`, { sticky: true });

      zoneGroup.addLayer(zoneLayer);
    });
  }, [activePolygon, isClient]);

  const targetTerminal =
    selectedDevice || (devices.length > 0 ? devices[0]?.terminal_id : null);

  const allTerminalLogs = useMemo(() => {
    return devices
      .filter((item: any) => String(item.terminal_id).trim() === String(targetTerminal).trim())
      .sort((a: any, b: any) => getGpsSortTime(a) - getGpsSortTime(b));
  }, [devices, targetTerminal]);

  const isActiveDeviceMeshtastic = useMemo(() => {
    if (!targetTerminal) return false;
    const latestNodeLog =
      allTerminalLogs.length > 0 ? allTerminalLogs[allTerminalLogs.length - 1] : undefined;
    return isMeshtasticDevice(targetTerminal, latestNodeLog);
  }, [targetTerminal, allTerminalLogs, registeredDevices]);

  const activeNodeChannel = useMemo(() => {
    if (!targetTerminal || !isActiveDeviceMeshtastic) return null;
    const latestNodeLog =
      allTerminalLogs.length > 0 ? allTerminalLogs[allTerminalLogs.length - 1] : undefined;
    return getDeviceChannel(targetTerminal, latestNodeLog);
  }, [targetTerminal, isActiveDeviceMeshtastic, allTerminalLogs, registeredDevices]);

  // Latest payload for each repeater/router matching the active Meshtastic node's channel
  const matchingRepeaters = useMemo(() => {
    if (!isActiveDeviceMeshtastic || !activeNodeChannel) return [];

    const latestByRepeater = new Map<string, any>();

    devices.forEach((item: any) => {
      const tid = String(item?.terminal_id || '').trim();
      if (!tid || tid === String(targetTerminal || '').trim()) return;
      if (!isRepeaterDevice(tid, item)) return;

      const lat = parseFloat(item.latitude);
      const lng = parseFloat(item.longitude);
      if (isNaN(lat) || isNaN(lng)) return;

      const existing = latestByRepeater.get(tid);
      if (!existing || getGpsSortTime(item) >= getGpsSortTime(existing)) {
        latestByRepeater.set(tid, item);
      }
    });

    // Collect latest coordinates of non-repeater nodes on the same channel to compute max radius
    const latestByNode = new Map<string, { terminalId: string; name: string; lat: number; lng: number }>();

    devices.forEach((item: any) => {
      const tid = String(item?.terminal_id || '').trim();
      if (!tid || isRepeaterDevice(tid, item)) return;
      const ch = getDeviceChannel(tid, item);
      if (ch !== activeNodeChannel) return;

      const lat = parseFloat(item.latitude);
      const lng = parseFloat(item.longitude);
      if (isNaN(lat) || isNaN(lng)) return;

      const prev = latestByNode.get(tid);
      const existingLog = prev
        ? devices.find((d: any) => String(d.terminal_id).trim() === tid && getGpsSortTime(d) === getGpsSortTime(prev))
        : null;
      if (!existingLog || getGpsSortTime(item) >= getGpsSortTime(existingLog)) {
        latestByNode.set(tid, {
          terminalId: tid,
          name: getDeviceName(tid),
          lat,
          lng,
        });
      }
    });

    const channelNodes = Array.from(latestByNode.values());

    const list = Array.from(latestByRepeater.entries())
      .map(([terminalId, log]) => {
        const channel = getDeviceChannel(terminalId, log);
        const rLat = parseFloat(log.latitude);
        const rLng = parseFloat(log.longitude);

        let maxRangeKm = 0;
        let farthestNode: { terminalId: string; name: string } | null = null;

        channelNodes.forEach((node) => {
          const dist = calculateDistanceKm(rLat, rLng, node.lat, node.lng);
          if (dist > maxRangeKm) {
            maxRangeKm = dist;
            farthestNode = { terminalId: node.terminalId, name: node.name };
          }
        });

        return {
          terminalId,
          deviceName: getDeviceName(terminalId),
          role: getDeviceRole(terminalId, log) || 'REPEATER',
          channel,
          log,
          lastSeenMs: getGpsSortTime(log),
          maxRangeKm,
          farthestNode,
        };
      })
      .filter((rep) => Boolean(rep.channel) && rep.channel === activeNodeChannel)
      .sort((a, b) => a.lastSeenMs - b.lastSeenMs);

    const maxSeenMs = list.length > 0 ? list[list.length - 1].lastSeenMs : 0;

    return list.map((rep) => ({
      ...rep,
      isLastSeen: list.length > 0 && rep.lastSeenMs === maxSeenMs,
    }));
  }, [devices, targetTerminal, isActiveDeviceMeshtastic, activeNodeChannel, registeredDevices]);

  const lastSeenRepeater = useMemo(() => {
    if (matchingRepeaters.length === 0) return null;
    return matchingRepeaters[matchingRepeaters.length - 1];
  }, [matchingRepeaters]);

  // Render matching repeater markers & max-range radius circles on top of all layers
  useEffect(() => {
    if (!isClient) return;
    const repeaterGroup = repeaterLayerGroupRef.current;
    if (!repeaterGroup) return;

    import('leaflet').then((L) => {
      repeaterGroup.clearLayers();
      if (!isActiveDeviceMeshtastic || !showRepeaters || matchingRepeaters.length === 0) return;

      matchingRepeaters.forEach((rep) => {
        const { log, isLastSeen, maxRangeKm, farthestNode } = rep;
        const lat = parseFloat(log.latitude);
        const lng = parseFloat(log.longitude);
        const gpsTime = formatGpsTimeToMalaysia12Hour(log);
        const receivedTime = formatServerTimeToMalaysia12Hour(log);
        const timeAgo = getServerTimeAgo(log.timestamp_my);
        const batteryInfo = getBatteryStats(log.battery_voltage);
        const latLngStr = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
        const googleMapsUrl = `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;

        if (maxRangeKm > 0) {
          const radiusCircle = L.circle([lat, lng], {
            pane: 'repeaterPane',
            radius: maxRangeKm * 1000,
            color: isLastSeen ? '#f59e0b' : '#d97706',
            weight: isLastSeen ? 2.5 : 1.5,
            opacity: isLastSeen ? 0.9 : 0.55,
            dashArray: isLastSeen ? undefined : '6, 6',
            fillColor: '#f59e0b',
            fillOpacity: isLastSeen ? 0.12 : 0.05,
            interactive: false,
          }).bindTooltip(
            `Max range: ${formatKm(maxRangeKm)}${
              farthestNode ? ` to ${(farthestNode as any).name}` : ''
            }`,
            { sticky: true }
          );
          repeaterGroup.addLayer(radiusCircle);
        }

        const icon = L.divIcon({
          className: 'repeater-node-badge',
          html: `
            <div style="position: relative; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center;">
              ${
                isLastSeen
                  ? `<span style="
                      position: absolute;
                      inset: -6px;
                      border-radius: 9999px;
                      border: 2.5px solid #fbbf24;
                      background: rgba(245, 158, 11, 0.25);
                      animation: pulse 2s infinite;
                      pointer-events: none;
                    "></span>`
                  : ''
              }
              <div style="
                background: linear-gradient(135deg, ${isLastSeen ? '#fbbf24, #f59e0b' : '#f59e0b, #d97706'});
                color: #0f172a;
                width: 30px;
                height: 30px;
                border-radius: 6px;
                transform: rotate(45deg);
                display: flex;
                align-items: center;
                justify-content: center;
                box-shadow: 0 4px 12px rgba(245, 158, 11, 0.65);
                border: 2px solid #ffffff;
                cursor: pointer;
                position: relative;
                z-index: 2;
              ">
                <span style="transform: rotate(-45deg); font-weight: 900; font-size: 11px; font-family: monospace;">
                  ${isLastSeen ? 'R★' : 'R'}
                </span>
              </div>
            </div>
          `,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        });

        const tooltipHtml = `
          <div style="font-size: 11px; line-height: 1.4;">
            <div style="font-weight: 700; color: #d97706;">
              ${rep.deviceName} (${rep.role}) ${isLastSeen ? '· LAST SEEN' : ''}
            </div>
            <div style="font-family: monospace; color: #6b7280;">${rep.terminalId}${rep.channel ? ` · #${rep.channel}` : ''}</div>
            <div>Last seen: ${timeAgo} · Battery: ${batteryInfo.text}</div>
            <div style="color: #b45309; font-weight: 700;">
              Max Radius: ${formatKm(maxRangeKm)}${
                farthestNode ? ` → ${(farthestNode as any).name}` : ''
              }
            </div>
          </div>
        `;

        const popupHtml = `
          <div style="font-size: 12px; min-width: 255px;">
            <div style="font-weight: 700; font-size: 13px; margin-bottom: 5px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; color: #d97706;">
              ${rep.deviceName} — ${rep.role} ${isLastSeen ? '(Last Seen)' : '(Latest Payload)'}
            </div>
            <table style="width: 100%; border-collapse: collapse;">
              <tbody>
                <tr>
                  <td style="padding: 2px 0; color: #6b7280; width: 40%;">Terminal ID:</td>
                  <td style="padding: 2px 0; font-family: monospace; font-weight: 600;">${rep.terminalId}</td>
                </tr>
                <tr>
                  <td style="padding: 2px 0; color: #6b7280;">Channel:</td>
                  <td style="padding: 2px 0; font-family: monospace; font-weight: 600;">${rep.channel || 'Default / Unspecified'}</td>
                </tr>
                <tr>
                  <td style="padding: 2px 0; color: #6b7280;">Max Radius:</td>
                  <td style="padding: 2px 0; font-family: monospace; font-weight: 700; color: #d97706;">
                    ${formatKm(maxRangeKm)}${farthestNode ? ` (${(farthestNode as any).name})` : ''}
                  </td>
                </tr>
                <tr>
                  <td style="padding: 2px 0; color: #6b7280;">Battery:</td>
                  <td style="padding: 2px 0; font-weight: 600;">${batteryInfo.text}</td>
                </tr>
                <tr>
                  <td style="padding: 2px 0; color: #6b7280;">Coordinates:</td>
                  <td style="padding: 2px 0; font-family: monospace; font-weight: 600;">${latLngStr}</td>
                </tr>
                <tr>
                  <td style="padding: 2px 0; color: #6b7280; vertical-align: top;">Address:</td>
                  <td style="padding: 2px 0; font-weight: 600;">${log.address || 'N/A'}</td>
                </tr>
                <tr>
                  <td style="padding: 4px 0 2px 0; color: #6b7280; border-top: 1px solid #e5e7eb;">Received Time:</td>
                  <td style="padding: 4px 0 2px 0; border-top: 1px solid #e5e7eb; font-family: monospace; font-size: 11px;">${receivedTime}</td>
                </tr>
                <tr>
                  <td style="padding: 2px 0; color: #6b7280;">GPS Time:</td>
                  <td style="padding: 2px 0; font-family: monospace; font-size: 11px; color: #16a34a; font-weight: 700;">${gpsTime}</td>
                </tr>
              </tbody>
            </table>
            <div style="margin-top: 6px;">
              <a href="${googleMapsUrl}" target="_blank" rel="noopener noreferrer" style="padding: 2px 6px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 4px; text-decoration: none; font-size: 10px; color: #b45309;">
                View on Map
              </a>
            </div>
          </div>
        `;

        const marker = L.marker([lat, lng], {
          icon,
          pane: 'repeaterPane',
          zIndexOffset: isLastSeen ? 2000 : 1000,
        })
          .bindTooltip(tooltipHtml, {
            direction: 'top',
            offset: [0, -16],
            opacity: 0.98,
          })
          .bindPopup(popupHtml);

        repeaterGroup.addLayer(marker);
      });
    });
  }, [isClient, isActiveDeviceMeshtastic, showRepeaters, matchingRepeaters]);

  const otherDeviceGroups = useMemo(() => {
    const startMs = startDateTime ? getNormalizedDate(startDateTime).getTime() : null;
    const endMs = endDateTime ? getNormalizedDate(endDateTime).getTime() + 59999 : null;
    const grouped = new Map<string, any[]>();

    devices.forEach((item: any) => {
      const tid = String(item?.terminal_id || '').trim();
      if (!tid || tid === String(targetTerminal || '').trim()) return;
      if (isRepeaterDevice(tid, item)) return;

      const lat = parseFloat(item.latitude);
      const lng = parseFloat(item.longitude);
      if (isNaN(lat) || isNaN(lng)) return;

      const logMs = getGpsSortTime(item);
      if (startMs && !isNaN(startMs) && logMs < startMs) return;
      if (endMs && !isNaN(endMs) && logMs > endMs) return;

      if (selectedReason !== null) {
        const hasR = item.reason !== undefined && item.reason !== null && item.reason !== '';
        if (!hasR || Number(item.reason) !== selectedReason) return;
      }

      if (!grouped.has(tid)) grouped.set(tid, []);
      grouped.get(tid)!.push(item);
    });

    return Array.from(grouped.entries()).map(([terminalId, logs], idx) => ({
      terminalId,
      deviceName: getDeviceName(terminalId),
      color: OTHER_DEVICE_COLORS[idx % OTHER_DEVICE_COLORS.length],
      logs: logs.sort((a: any, b: any) => getGpsSortTime(a) - getGpsSortTime(b)),
    }));
  }, [devices, targetTerminal, startDateTime, endDateTime, selectedReason, registeredDevices]);

  const otherDevicesCount = otherDeviceGroups.length;

  useEffect(() => {
    if (
      selectedOtherTerminal !== 'ALL' &&
      !otherDeviceGroups.some((g) => g.terminalId === selectedOtherTerminal)
    ) {
      setSelectedOtherTerminal('ALL');
    }
  }, [otherDeviceGroups, selectedOtherTerminal]);

  const activeOtherDeviceGroups = useMemo(() => {
    if (!showOtherDevices) return [];
    if (selectedOtherTerminal === 'ALL') return otherDeviceGroups;
    return otherDeviceGroups.filter((g) => g.terminalId === selectedOtherTerminal);
  }, [showOtherDevices, selectedOtherTerminal, otherDeviceGroups]);

  const handleSelectOtherDevice = (terminalId: string) => {
    setSelectedOtherTerminal(terminalId);
    if (terminalId === 'ALL' || !mapRef.current) return;

    const group = otherDeviceGroups.find((g) => g.terminalId === terminalId);
    if (!group || group.logs.length === 0) return;

    const latest = group.logs[group.logs.length - 1];
    const lat = parseFloat(latest.latitude);
    const lng = parseFloat(latest.longitude);
    if (!isNaN(lat) && !isNaN(lng)) {
      userInteractedRef.current = true;
      hasFittedBoundsRef.current = true;
      const zoomLevel = Math.max(mapRef.current.getZoom() || 6, 15);
      mapRef.current.setView([lat, lng], zoomLevel, { animate: true });
    }
  };

  useEffect(() => {
    if (!isClient) return;
    const otherGroup = otherDevicesLayerGroupRef.current;
    if (!otherGroup) return;

    import('leaflet').then((L) => {
      otherGroup.clearLayers();
      if (!showOtherDevices || activeOtherDeviceGroups.length === 0) return;

      activeOtherDeviceGroups.forEach((group) => {
        const latLngs: [number, number][] = group.logs.map((log: any) => [
          parseFloat(log.latitude),
          parseFloat(log.longitude),
        ]);

        if (latLngs.length > 1) {
          const pathLine = L.polyline(latLngs, {
            color: group.color,
            weight: 2.5,
            opacity: 0.7,
            dashArray: '4, 8',
          });
          otherGroup.addLayer(pathLine);
        }

        group.logs.forEach((log: any, index: number) => {
          const lat = parseFloat(log.latitude);
          const lng = parseFloat(log.longitude);
          const waypointNum = index + 1;
          const isLatest = index === group.logs.length - 1;
          const gpsTime = formatGpsTimeToMalaysia12Hour(log);
          const receivedTime = formatServerTimeToMalaysia12Hour(log);
          const prevLog = index > 0 ? group.logs[index - 1] : null;
          const timeGapInfo = getPayloadTimeGap(prevLog, log);
          const batteryInfo = getBatteryStats(log.battery_voltage);
          const latLngStr = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
          const googleMapsUrl = `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;

          const icon = L.divIcon({
            className: 'other-device-waypoint-badge',
            html: `
              <div style="
                background-color: ${group.color};
                color: #ffffff;
                width: ${isLatest ? '28px' : '23px'};
                height: ${isLatest ? '28px' : '23px'};
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
                font-weight: 700;
                font-size: 10px;
                opacity: 0.95;
                box-shadow: 0 2px 6px rgba(0,0,0,0.35);
                border: 2px solid #ffffff;
                cursor: pointer;
              ">
                ${waypointNum}
              </div>
            `,
            iconSize: isLatest ? [28, 28] : [23, 23],
            iconAnchor: isLatest ? [14, 14] : [11.5, 11.5],
          });

          const tooltipHtml = `
            <div style="font-size: 11px; line-height: 1.4;">
              <div style="font-weight: 700; color: ${group.color};">
                ${group.deviceName} <span style="color: #6b7280; font-weight: 500;">(${group.terminalId})</span>
              </div>
              <div>Waypoint #${waypointNum} ${isLatest ? '(Latest)' : ''}</div>
              <div style="font-family: monospace;">${latLngStr}</div>
              <div>Battery: ${batteryInfo.text}</div>
              <div style="color: #16a34a; font-weight: 600;">GPS: ${gpsTime}</div>
              <div style="color: #d97706; font-weight: 600;">Time Gap: ${timeGapInfo.text}</div>
            </div>
          `;

          const popupHtml = `
            <div style="font-size: 12px; min-width: 240px;">
              <div style="font-weight: 700; font-size: 13px; margin-bottom: 5px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; color: ${group.color};">
                ${group.deviceName} — Waypoint #${waypointNum} ${isLatest ? '(Latest)' : ''}
              </div>
              <table style="width: 100%; border-collapse: collapse;">
                <tbody>
                  <tr>
                    <td style="padding: 2px 0; color: #6b7280; width: 38%;">Terminal ID:</td>
                    <td style="padding: 2px 0; font-family: monospace; font-weight: 600;">${group.terminalId}</td>
                  </tr>
                  <tr>
                    <td style="padding: 2px 0; color: #6b7280;">Battery:</td>
                    <td style="padding: 2px 0; font-weight: 600;">${batteryInfo.text}</td>
                  </tr>
                  <tr>
                    <td style="padding: 2px 0; color: #6b7280;">Coordinates:</td>
                    <td style="padding: 2px 0; font-family: monospace; font-weight: 600;">${latLngStr}</td>
                  </tr>
                  <tr>
                    <td style="padding: 2px 0; color: #6b7280; vertical-align: top;">Address:</td>
                    <td style="padding: 2px 0; font-weight: 600;">${log.address || 'N/A'}</td>
                  </tr>
                  <tr>
                    <td style="padding: 4px 0 2px 0; color: #6b7280; border-top: 1px solid #e5e7eb;">Received Time:</td>
                    <td style="padding: 4px 0 2px 0; border-top: 1px solid #e5e7eb; font-family: monospace; font-size: 11px;">${receivedTime}</td>
                  </tr>
                  <tr>
                    <td style="padding: 2px 0; color: #6b7280;">GPS Time:</td>
                    <td style="padding: 2px 0; font-family: monospace; font-size: 11px; color: #16a34a; font-weight: 700;">${gpsTime}</td>
                  </tr>
                  <tr>
                    <td style="padding: 2px 0; color: #6b7280;">Time Gap:</td>
                    <td style="padding: 2px 0; font-family: monospace; font-size: 11px; color: #d97706; font-weight: 700;">${timeGapInfo.text}</td>
                  </tr>
                </tbody>
              </table>
              <div style="margin-top: 6px;">
                <a href="${googleMapsUrl}" target="_blank" rel="noopener noreferrer" style="padding: 2px 6px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 4px; text-decoration: none; font-size: 10px; color: #1d4ed8;">
                  View on Map
                </a>
              </div>
            </div>
          `;

          const marker = L.marker([lat, lng], { icon })
            .bindTooltip(tooltipHtml, {
              direction: 'top',
              offset: [0, -10],
              opacity: 0.96,
            })
            .bindPopup(popupHtml);

          otherGroup.addLayer(marker);
        });
      });
    });
  }, [isClient, showOtherDevices, activeOtherDeviceGroups]);

  const dateFilteredLogs = useMemo(() => {
    const startMs = startDateTime ? getNormalizedDate(startDateTime).getTime() : null;
    const endMs = endDateTime ? getNormalizedDate(endDateTime).getTime() + 59999 : null;

    return allTerminalLogs.filter((log: any) => {
      const logMs = getGpsSortTime(log);
      if (startMs && !isNaN(startMs) && logMs < startMs) return false;
      if (endMs && !isNaN(endMs) && logMs > endMs) return false;
      return true;
    });
  }, [allTerminalLogs, startDateTime, endDateTime]);

  const reasonCounts = useMemo(() => {
    const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
    dateFilteredLogs.forEach((log: any) => {
      if (log.reason !== undefined && log.reason !== null && log.reason !== '') {
        const r = Number(log.reason);
        if (r >= 0 && r <= 7) {
          counts[r] = (counts[r] || 0) + 1;
        }
      }
    });
    return counts;
  }, [dateFilteredLogs]);

  const terminalLogs = useMemo(() => {
    if (selectedReason === null) return dateFilteredLogs;
    return dateFilteredLogs.filter((log: any) => {
      const hasReason = log.reason !== undefined && log.reason !== null && log.reason !== '';
      return hasReason && Number(log.reason) === selectedReason;
    });
  }, [dateFilteredLogs, selectedReason]);

  const outsideFlags = useMemo(() => {
    if (activePolygonRing.length < 3) {
      return terminalLogs.map(() => false);
    }
    return terminalLogs.map((log: any) => {
      const lat = parseFloat(log.latitude);
      const lng = parseFloat(log.longitude);
      if (isNaN(lat) || isNaN(lng)) return false;
      return !isPointInPolygon(lat, lng, activePolygonRing);
    });
  }, [terminalLogs, activePolygonRing]);

  useEffect(() => {
    if (!targetTerminal || activePolygonRing.length < 3 || terminalLogs.length === 0) return;

    const latestIdx = terminalLogs.length - 1;
    const isLatestOutside = Boolean(outsideFlags[latestIdx]);
    const key = String(targetTerminal).trim();
    const prevState = lastAlarmStateRef.current[key];

    if (prevState === isLatestOutside) return;
    if (prevState === undefined && !isLatestOutside) {
      lastAlarmStateRef.current[key] = false;
      return;
    }

    lastAlarmStateRef.current[key] = isLatestOutside;

    fetch('/api/mqtt/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        terminal_id: key,
        payload: { Alarm: isLatestOutside },
      }),
    }).catch((err) => {
      console.error('Failed to trigger geofence MQTT alarm:', err);
    });
  }, [targetTerminal, activePolygonRing.length, terminalLogs.length, outsideFlags]);

  const outsideCount = useMemo(() => outsideFlags.filter(Boolean).length, [outsideFlags]);

  const distanceMetrics = useMemo(() => {
    let cumulative = 0;
    return terminalLogs.map((log: any, idx: number) => {
      if (idx === 0) {
        return { legKm: 0, cumulativeKm: 0 };
      }
      const prev = terminalLogs[idx - 1];
      const legKm = calculateDistanceKm(
        parseFloat(prev.latitude),
        parseFloat(prev.longitude),
        parseFloat(log.latitude),
        parseFloat(log.longitude)
      );
      cumulative += legKm;
      return { legKm, cumulativeKm: cumulative };
    });
  }, [terminalLogs]);

  const payloadTimeGaps = useMemo(() => {
    return terminalLogs.map((log: any, idx: number) => {
      const prevLog = idx > 0 ? terminalLogs[idx - 1] : null;
      return getPayloadTimeGap(prevLog, log);
    });
  }, [terminalLogs]);

  const gapChartData = useMemo(() => {
    if (terminalLogs.length < 2) return null;

    const points: MapGapPoint[] = [];

    for (let i = 1; i < terminalLogs.length; i++) {
      const log = terminalLogs[i];
      const waypointNum = i + 1;
      const isLatest = i === terminalLogs.length - 1;
      const label = isLatest ? `Latest (#${waypointNum})` : `#${i} → #${waypointNum}`;
      const lat = parseFloat(log.latitude);
      const lng = parseFloat(log.longitude);

      if (gapMode === 'KM') {
        const legKm = distanceMetrics[i]?.legKm ?? 0;
        points.push({
          waypointNum,
          lat,
          lng,
          label,
          numericVal: legKm,
          fullLabel: formatFullKm(legKm),
          shortLabel: formatShortKm(legKm),
        });
      } else {
        const diffMs = payloadTimeGaps[i]?.diffMs ?? 0;
        points.push({
          waypointNum,
          lat,
          lng,
          label,
          numericVal: diffMs,
          fullLabel: formatDurationUnits(diffMs),
          shortLabel: formatShortDurationLabel(diffMs),
        });
      }
    }

    if (points.length === 0) return null;

    if (gapMode === 'KM') {
      return {
        points,
        unitLabel: 'km',
        latestLabel: points[points.length - 1].shortLabel,
      };
    }

    const maxGapMs = Math.max(...points.map((p) => p.numericVal), 0);
    const maxSecs = maxGapMs / 1000;
    const maxMins = maxGapMs / (1000 * 60);
    const maxHours = maxGapMs / (1000 * 60 * 60);

    let unitLabel = 'd';
    if (maxSecs < 60) unitLabel = 's';
    else if (maxMins < 60) unitLabel = 'm';
    else if (maxHours < 24) unitLabel = 'h';

    return {
      points,
      unitLabel,
      latestLabel: points[points.length - 1].shortLabel,
    };
  }, [terminalLogs, distanceMetrics, payloadTimeGaps, gapMode]);

  useEffect(() => {
    hasFittedBoundsRef.current = false;
    userInteractedRef.current = false;
    setIsPlaying(false);
    setCurrentPlaybackIndex(null);
    setHoveredWaypointNum(null);
  }, [startDateTime, endDateTime, selectedReason]);

  useEffect(() => {
    if (!isClient) return;
    const map = mapRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup) return;

    import('leaflet').then((L) => {
      layerGroup.clearLayers();
      markersRef.current = {};

      if (!Array.isArray(devices) || devices.length === 0 || terminalLogs.length === 0) return;

      const latLngs: [number, number][] = terminalLogs.map((log: any) => [
        parseFloat(log.latitude),
        parseFloat(log.longitude),
      ]);

      const dashedPolyline = L.polyline(latLngs, {
        color: '#94a3b8',
        weight: 3,
        opacity: 0.4,
        dashArray: '1, 12',
        lineCap: 'round',
      });
      layerGroup.addLayer(dashedPolyline);
      polylineRef.current = dashedPolyline;

      const activeProgressIndices =
        currentPlaybackIndex !== null ? Math.max(1, currentPlaybackIndex + 1) : terminalLogs.length;
      const currentSegmentLatLngs = latLngs.slice(0, activeProgressIndices);

      const animatedPolyline = L.polyline(currentSegmentLatLngs, {
        color: '#2563eb',
        weight: 4,
        opacity: 0.9,
        dashArray: '1, 12',
        lineCap: 'round',
      });
      layerGroup.addLayer(animatedPolyline);
      animatedPolylineRef.current = animatedPolyline;

      terminalLogs.forEach((log: any, index: number) => {
        const lat = parseFloat(log.latitude);
        const lng = parseFloat(log.longitude);
        const isLatest = index === terminalLogs.length - 1;
        const waypointNumber = index + 1;
        const isOutside = Boolean(outsideFlags[index]);
        const distInfo = distanceMetrics[index] || { legKm: 0, cumulativeKm: 0 };
        const deliveryGapInfo = getDeliveryTimeGap(log);

        const markerColor = isOutside
          ? '#ef4444'
          : isLatest
          ? '#16a34a'
          : WAYPOINT_COLORS[index % WAYPOINT_COLORS.length];
        const deviceName = getDeviceName(log.terminal_id);

        const gpsTime = formatGpsTimeToMalaysia12Hour(log);
        const receivedTime = formatServerTimeToMalaysia12Hour(log);
        const batteryInfo = getBatteryStats(log.battery_voltage);
        const elevationStr =
          log.elevation !== null && log.elevation !== undefined ? `${log.elevation} m` : 'N/A';
        const tempStr =
          log.temperature !== null && log.temperature !== undefined
            ? `${log.temperature} °C`
            : 'N/A';
        const hasReason = log.reason !== undefined && log.reason !== null && log.reason !== '';
        const reasonNum = hasReason ? Number(log.reason) : null;
        const reasonDesc =
          reasonNum !== null && MESSAGE_REASONS[reasonNum] ? `(${MESSAGE_REASONS[reasonNum]})` : '';
        const latLngStr = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
        const copyTextVal = `${latLngStr}, ${gpsTime}`;
        const copyKeyId = `waypoint-${waypointNumber}`;
        const isCopied = copiedKey === copyKeyId;
        const googleMapsUrl = `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;

        const zoneStatusHtml =
          activePolygonRing.length >= 3
            ? isOutside
              ? `<span style="color: #dc2626; font-weight: 700;">Outside (${activePolygon?.name || 'Active Zone'})</span>`
              : `<span style="color: #16a34a; font-weight: 700;">Inside (${activePolygon?.name || 'Active Zone'})</span>`
            : `<span style="color: #6b7280;">No active zone</span>`;

        const legDistanceText =
          index === 0
            ? 'Start point (0.00 km)'
            : `${formatKm(distInfo.legKm)} (from #${waypointNumber - 1})`;

        const popupContent = document.createElement('div');
        popupContent.style.fontSize = '12px';
        popupContent.style.fontFamily = 'inherit';
        popupContent.style.minWidth = '270px';

        popupContent.innerHTML = `
          <div style="font-weight: bold; font-size: 13px; margin-bottom: 6px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px;">
            Waypoint #${waypointNumber} ${isLatest ? '(Latest)' : ''}
          </div>
          <table style="width: 100%; border-collapse: collapse;">
            <tbody>
              <tr>
                <td style="padding: 2px 0; color: #6b7280; width: 38%;">Device:</td>
                <td style="padding: 2px 0; font-weight: 600;">${deviceName}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Zone Status:</td>
                <td style="padding: 2px 0;">${zoneStatusHtml}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Battery:</td>
                <td style="padding: 2px 0; font-weight: 600;">${batteryInfo.text}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Leg Distance:</td>
                <td style="padding: 2px 0; font-weight: 700; color: #d97706;">${legDistanceText}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Total Distance:</td>
                <td style="padding: 2px 0; font-weight: 600;">${formatKm(distInfo.cumulativeKm)}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Time Gap:</td>
                <td style="padding: 2px 0; font-weight: 700; color: #d97706; font-family: monospace; font-size: 11px;">${deliveryGapInfo.text}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Coordinates:</td>
                <td style="padding: 2px 0; font-family: monospace; font-weight: 600;">${latLngStr}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Elevation:</td>
                <td style="padding: 2px 0; font-weight: 600;">${elevationStr}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Temp:</td>
                <td style="padding: 2px 0; font-weight: 600;">${tempStr}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280;">Reason:</td>
                <td style="padding: 2px 0; font-weight: 600;">${hasReason ? `${log.reason} ${reasonDesc}` : 'N/A'}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280; font-weight: 600;">Received Time:</td>
                <td style="padding: 2px 0; font-weight: 600; font-family: monospace; font-size: 11px;">${receivedTime}</td>
              </tr>
              <tr>
                <td style="padding: 2px 0; color: #6b7280; vertical-align: top; font-weight: bold;">Address:</td>
                <td style="padding: 2px 0; font-weight: bold; line-height: 1.3;">${log.address || 'N/A'}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0 2px 0; color: #6b7280; border-top: 1px solid #e5e7eb; font-weight: bold; vertical-align: middle;">GPS Time:</td>
                <td style="padding: 6px 0 2px 0; border-top: 1px solid #e5e7eb; font-weight: bold; color: #16a34a; font-family: monospace; font-size: 11px; vertical-align: middle;">
                  <div id="seen-text-${waypointNumber}">${copyTextVal}</div>
                  <div style="margin-top: 4px; display: flex; align-items: center; gap: 6px;">
                    <button id="copy-btn-${waypointNumber}" style="padding: 2px 6px; background: #f3f4f6; border: 1px solid #d1d5db; border-radius: 4px; cursor: pointer; font-size: 10px; font-family: inherit; color: #000000;">
                      ${isCopied ? 'Copied' : 'Copy'}
                    </button>
                    <a href="${googleMapsUrl}" target="_blank" rel="noopener noreferrer" style="padding: 2px 6px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 4px; text-decoration: none; font-size: 10px; font-family: inherit; color: #1d4ed8;">
                      View on Map
                    </a>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        `;

        setTimeout(() => {
          const btn = popupContent.querySelector(`#copy-btn-${waypointNumber}`);
          if (btn) {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              handleCopyText(copyTextVal, copyKeyId);
            });
          }
        }, 50);

        const customIcon = L.divIcon({
          className: 'custom-waypoint-badge waypoint-draggable-cursor',
          html: `
            <div class="waypoint-draggable-cursor" style="position: relative; width: 28px; height: 28px;">
              ${
                isOutside
                  ? `<span style="
                      position: absolute;
                      inset: -5px;
                      border-radius: 50%;
                      border: 2.5px solid #ef4444;
                      background-color: rgba(239, 68, 68, 0.22);
                      box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.35);
                      pointer-events: none;
                    "></span>`
                  : ''
              }
              <div style="
                background-color: ${markerColor};
                color: white;
                width: 28px;
                height: 28px;
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
                font-weight: bold;
                font-size: 12px;
                box-shadow: 0 3px 6px rgba(0,0,0,0.3);
                border: 2px solid white;
                position: relative;
                z-index: 1;
              ">
                ${waypointNumber}
              </div>
            </div>
          `,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });

        const marker = L.marker([lat, lng], { icon: customIcon }).bindPopup(popupContent);

        marker.on('click', () => {
          userInteractedRef.current = true;
          hasFittedBoundsRef.current = true;
          const mapInstance = mapRef.current;
          if (mapInstance) {
            const targetPoint = mapInstance.project([lat, lng], 20).subtract([0, 100]);
            const targetLatLng = mapInstance.unproject(targetPoint, 20);
            mapInstance.setView(targetLatLng, 20, { animate: true });
          }
        });

        layerGroup.addLayer(marker);
        markersRef.current[waypointNumber] = marker;
      });

      if (latLngs.length > 0 && !hasFittedBoundsRef.current && !userInteractedRef.current) {
        if (latLngs.length === 1) {
          map.setView(latLngs[0], 17, { animate: true });
        } else {
          map.fitBounds(dashedPolyline.getBounds(), { padding: [50, 50] });
        }
        hasFittedBoundsRef.current = true;
      }
    });
  }, [
    devices,
    selectedDevice,
    registeredDevices,
    isClient,
    copiedKey,
    currentPlaybackIndex,
    terminalLogs,
    distanceMetrics,
    outsideFlags,
    activePolygon,
    activePolygonRing.length,
  ]);

  useEffect(() => {
    if (!isPlaying || terminalLogs.length === 0) {
      if (playbackTimerRef.current) clearInterval(playbackTimerRef.current);
      if (popupTimeoutRef.current) clearTimeout(popupTimeoutRef.current);
      return;
    }

    if (currentPlaybackIndex === null || currentPlaybackIndex >= terminalLogs.length - 1) {
      setCurrentPlaybackIndex(0);
    }

    playbackTimerRef.current = setInterval(() => {
      setCurrentPlaybackIndex((prevIndex) => {
        if (prevIndex === null || prevIndex + 1 >= terminalLogs.length) {
          setIsPlaying(false);
          clearInterval(playbackTimerRef.current);
          return terminalLogs.length - 1;
        }
        return prevIndex + 1;
      });
    }, 7000);

    return () => {
      if (playbackTimerRef.current) clearInterval(playbackTimerRef.current);
    };
  }, [isPlaying, terminalLogs.length]);

  useEffect(() => {
    if (currentPlaybackIndex === null || terminalLogs.length === 0) return;
    const log = terminalLogs[currentPlaybackIndex];
    if (!log) return;

    const waypointNum = currentPlaybackIndex + 1;
    const lat = parseFloat(log.latitude);
    const lng = parseFloat(log.longitude);

    const map = mapRef.current;
    if (map) {
      const targetPoint = map.project([lat, lng], 20).subtract([0, 100]);
      const targetLatLng = map.unproject(targetPoint, 20);
      map.setView(targetLatLng, 20, { animate: true });

      const marker = markersRef.current[waypointNum];
      if (marker) {
        marker.openPopup();
      }
    }
  }, [currentPlaybackIndex, terminalLogs]);

  const handlePresetChange = (value: string) => {
    setRangePreset(value);
    if (value === 'ALL') {
      setStartDateTime('');
      setEndDateTime('');
      return;
    }
    if (value === 'CUSTOM') {
      return;
    }
    const hours = Number(value);
    if (!isNaN(hours) && hours > 0) {
      const latestMs =
        allTerminalLogs.length > 0
          ? getGpsSortTime(allTerminalLogs[allTerminalLogs.length - 1])
          : Date.now();
      const end = new Date(latestMs);
      const start = new Date(latestMs - hours * 60 * 60 * 1000);
      setStartDateTime(toMytInputValue(start));
      setEndDateTime(toMytInputValue(end));
    }
  };

  const handleToggleReason = (reasonNum: number) => {
    setSelectedReason((prev) => (prev === reasonNum ? null : reasonNum));
  };

  const togglePlayAnimation = () => {
    if (isPlaying) {
      setIsPlaying(false);
      if (popupTimeoutRef.current) clearTimeout(popupTimeoutRef.current);
    } else {
      userInteractedRef.current = true;
      hasFittedBoundsRef.current = true;
      if (currentPlaybackIndex === null || currentPlaybackIndex >= terminalLogs.length - 1) {
        setCurrentPlaybackIndex(0);
      }
      setIsPlaying(true);
    }
  };

  const resetPlayAnimation = () => {
    userInteractedRef.current = true;
    hasFittedBoundsRef.current = true;
    setIsPlaying(false);
    setCurrentPlaybackIndex(0);
    if (popupTimeoutRef.current) clearTimeout(popupTimeoutRef.current);
    if (terminalLogs.length > 0) {
      handleZoomToWaypoint(
        1,
        parseFloat(terminalLogs[0].latitude),
        parseFloat(terminalLogs[0].longitude)
      );
    }
  };

  const handleToggleFullscreen = async () => {
    const wrapper = mapWrapperRef.current as any;
    const doc = document as any;

    if (!isFullscreen) {
      setIsFullscreen(true);
      try {
        if (wrapper?.requestFullscreen) {
          await wrapper.requestFullscreen();
        } else if (wrapper?.webkitRequestFullscreen) {
          await wrapper.webkitRequestFullscreen();
        }
      } catch {
        // Fallback to CSS fixed fullscreen
      }
    } else {
      setIsFullscreen(false);
      try {
        if (doc.fullscreenElement && doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Already exited
      }
    }

    setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 200);
  };

  const latestLog = terminalLogs.length > 0 ? terminalLogs[terminalLogs.length - 1] : null;
  const latestDistanceInfo =
    distanceMetrics.length > 0
      ? distanceMetrics[distanceMetrics.length - 1]
      : { legKm: 0, cumulativeKm: 0 };
  const latestTimeGapInfo =
    payloadTimeGaps.length > 0
      ? payloadTimeGaps[payloadTimeGaps.length - 1]
      : { text: 'Start (N/A)', minutes: null, daysDecimal: null, diffMs: 0 };
  const latestBattery = getBatteryStats(latestLog?.battery_voltage);
  const activeDeviceName = targetTerminal ? getDeviceName(targetTerminal) : 'N/A';
  const expectedDeletePhrase = `DELETE DEVICE ${activeDeviceName}`;

  const buildExportBaseName = () => {
    const safeDeviceName =
      activeDeviceName.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Device';
    const wpCount = terminalLogs.length;

    const firstLogMs = wpCount > 0 ? getGpsSortTime(terminalLogs[0]) : Date.now();
    const lastLogMs = wpCount > 0 ? getGpsSortTime(terminalLogs[wpCount - 1]) : Date.now();

    const startDateObj = startDateTime ? getNormalizedDate(startDateTime) : new Date(firstLogMs);
    const endDateObj = endDateTime ? getNormalizedDate(endDateTime) : new Date(lastLogMs);

    const startCode = formatDdMmyyyyHh(startDateObj);
    const endCode = formatDdMmyyyyHh(endDateObj);
    const reasonSuffix = selectedReason !== null ? `_R${selectedReason}` : '';

    return `${safeDeviceName}_${wpCount}WP${reasonSuffix}_AS_${startCode}_to_${endCode}`;
  };

  const handleExportMapImage = async () => {
    const map = mapRef.current;
    const container = mapContainerRef.current;
    if (!map || !container || isExportingImage) return;

    setIsExportingImage(true);
    try {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(0, 0, width, height);

      const containerRect = container.getBoundingClientRect();
      const tileImgs = Array.from(
        container.querySelectorAll('.leaflet-tile-pane img')
      ) as HTMLImageElement[];

      for (const img of tileImgs) {
        if (!img.complete || img.naturalWidth === 0) continue;
        const imgRect = img.getBoundingClientRect();
        const x = imgRect.left - containerRect.left;
        const y = imgRect.top - containerRect.top;
        const w = imgRect.width;
        const h = imgRect.height;

        try {
          ctx.drawImage(img, x, y, w, h);
        } catch {
          // Skip tainted tile
        }
      }

      if (activePolygonRing.length >= 3) {
        ctx.save();
        ctx.beginPath();
        activePolygonRing.forEach(([lat, lng], idx) => {
          const pt = map.latLngToContainerPoint([lat, lng]);
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        ctx.strokeStyle = activePolygon?.strokeColor || '#16a34a';
        ctx.lineWidth = 2.5;
        ctx.fillStyle = 'rgba(34, 197, 94, 0.15)';
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      if (showOtherDevices && activeOtherDeviceGroups.length > 0) {
        activeOtherDeviceGroups.forEach((group) => {
          const pts = group.logs.map((log: any) =>
            map.latLngToContainerPoint([parseFloat(log.latitude), parseFloat(log.longitude)])
          );
          if (pts.length > 1) {
            ctx.save();
            ctx.beginPath();
            pts.forEach((p, idx) => {
              if (idx === 0) ctx.moveTo(p.x, p.y);
              else ctx.lineTo(p.x, p.y);
            });
            ctx.strokeStyle = group.color;
            ctx.lineWidth = 2.5;
            ctx.setLineDash([4, 8]);
            ctx.stroke();
            ctx.restore();
          }
          pts.forEach((p, idx) => {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
            ctx.fillStyle = group.color;
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 9px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(idx + 1), p.x, p.y);
          });
        });
      }

      if (terminalLogs.length > 0) {
        const points = terminalLogs.map((log: any, idx: number) => {
          const pt = map.latLngToContainerPoint([
            parseFloat(log.latitude),
            parseFloat(log.longitude),
          ]);
          return { x: pt.x, y: pt.y, log, isOutside: Boolean(outsideFlags[idx]) };
        });

        ctx.save();
        ctx.beginPath();
        points.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 4;
        ctx.setLineDash([6, 8]);
        ctx.stroke();
        ctx.restore();

        points.forEach((p, idx) => {
          const isLatest = idx === points.length - 1;
          const badgeColor = p.isOutside
            ? '#ef4444'
            : isLatest
            ? '#16a34a'
            : WAYPOINT_COLORS[idx % WAYPOINT_COLORS.length];

          if (p.isOutside) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 2.5;
            ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
            ctx.fill();
            ctx.stroke();
          }

          ctx.beginPath();
          ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
          ctx.fillStyle = badgeColor;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(idx + 1), p.x, p.y);
        });
      }

      if (isActiveDeviceMeshtastic && showRepeaters && matchingRepeaters.length > 0) {
        matchingRepeaters.forEach((rep) => {
          const rLat = parseFloat(rep.log.latitude);
          const rLng = parseFloat(rep.log.longitude);
          const pt = map.latLngToContainerPoint([rLat, rLng]);

          if (rep.maxRangeKm > 0) {
            const edgeLatLng = L.latLng(rLat, rLng).toBounds(rep.maxRangeKm * 2000).getNorthEast();
            const edgePt = map.latLngToContainerPoint(edgeLatLng);
            const pxRadius = Math.hypot(edgePt.x - pt.x, edgePt.y - pt.y);
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, pxRadius, 0, Math.PI * 2);
            ctx.strokeStyle = rep.isLastSeen ? '#f59e0b' : '#d97706';
            ctx.lineWidth = rep.isLastSeen ? 2.5 : 1.5;
            ctx.setLineDash(rep.isLastSeen ? [] : [6, 6]);
            ctx.fillStyle = rep.isLastSeen ? 'rgba(245, 158, 11, 0.12)' : 'rgba(245, 158, 11, 0.05)';
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          ctx.save();
          ctx.translate(pt.x, pt.y);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = '#f59e0b';
          ctx.fillRect(-11, -11, 22, 22);
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#ffffff';
          ctx.strokeRect(-11, -11, 22, 22);
          ctx.restore();

          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 10px monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(rep.isLastSeen ? 'R★' : 'R', pt.x, pt.y);
        });
      }

      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `${buildExportBaseName()}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error('Export map image error:', err);
      alert('Unable to export map image in this browser/tile configuration.');
    } finally {
      setIsExportingImage(false);
    }
  };

  const latestElevation =
    latestLog?.elevation !== null && latestLog?.elevation !== undefined
      ? `${latestLog.elevation}m`
      : 'N/A';
  const latestTemp =
    latestLog?.temperature !== null && latestLog?.temperature !== undefined
      ? `${latestLog.temperature}°C`
      : 'N/A';
  const tempNum = latestLog?.temperature !== undefined ? Number(latestLog.temperature) : 0;
  const tempAnimClass =
    tempNum > 40
      ? 'text-destructive font-bold animate-pulse'
      : tempNum > 30
      ? 'text-amber-500 font-semibold'
      : 'text-amber-400';

  const handleZoomToWaypoint = (waypointNum: number, lat: number, lng: number) => {
    userInteractedRef.current = true;
    hasFittedBoundsRef.current = true;
    setIsPlaying(false);
    setCurrentPlaybackIndex(waypointNum - 1);
    if (popupTimeoutRef.current) clearTimeout(popupTimeoutRef.current);
    const map = mapRef.current;
    if (!map) return;

    const targetPoint = map.project([lat, lng], 20).subtract([0, 100]);
    const targetLatLng = map.unproject(targetPoint, 20);
    map.setView(targetLatLng, 20, { animate: true });

    const marker = markersRef.current[waypointNum];
    if (marker) {
      marker.openPopup();
    }
  };

  const handleResetMapView = () => {
    const map = mapRef.current;
    const polyline = polylineRef.current;
    if (map && polyline) {
      userInteractedRef.current = false;
      hasFittedBoundsRef.current = true;
      if (terminalLogs.length === 1) {
        map.setView(
          [parseFloat(terminalLogs[0].latitude), parseFloat(terminalLogs[0].longitude)],
          17,
          { animate: true }
        );
      } else {
        map.fitBounds(polyline.getBounds(), { padding: [50, 50], animate: true });
      }
    }
  };

  const handleExportExcel = async () => {
    if (!terminalLogs || terminalLogs.length === 0 || isExportingExcel) return;

    setIsExportingExcel(true);
    try {
      const ExcelJS = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Telemetry & Graphs');

      const headers = [
        'Waypoint #',
        'Device Name',
        'Terminal ID',
        'Zone Status',
        'Latitude',
        'Longitude',
        'GPS Gap (km)',
        'Cumulative Distance (km)',
        'Elevation (m)',
        'Temperature (°C)',
        'Battery (%)',
        'Reason Code',
        'Reason Description',
        'GPS Time (Transmit)',
        'Received Time (Server)',
        'Payload Gap (mins)',
        'Time Gap (vs Prev Payload)',
        'Address',
      ];

      const headerRow = sheet.addRow(headers);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1E293B' },
      };

      const wpLabels: string[] = [];
      const payloadGapVals: number[] = [];
      const gpsGapVals: number[] = [];

      terminalLogs.forEach((log: any, idx: number) => {
        const devName = getDeviceName(log.terminal_id);
        const lat = parseFloat(log.latitude);
        const lng = parseFloat(log.longitude);
        const zoneStatus =
          activePolygonRing.length < 3
            ? 'No Active Zone'
            : outsideFlags[idx]
            ? 'Outside Active Zone'
            : 'Inside Active Zone';
        const dist = distanceMetrics[idx] || { legKm: 0, cumulativeKm: 0 };
        const elevation =
          log.elevation !== null && log.elevation !== undefined ? Number(log.elevation) : null;
        const temperature =
          log.temperature !== null && log.temperature !== undefined ? Number(log.temperature) : null;
        const battPct =
          log.battery_voltage !== null && log.battery_voltage !== undefined
            ? getBatteryStats(log.battery_voltage).percent
            : null;

        const hasReason = log.reason !== undefined && log.reason !== null && log.reason !== '';
        const reasonCode = hasReason ? Number(log.reason) : null;
        const reasonDesc =
          reasonCode !== null
            ? MESSAGE_REASONS[reasonCode] || `Reason ${reasonCode}`
            : 'N/A';

        const gpsTime = formatGpsTimeToMalaysia12Hour(log);
        const receivedTime = formatServerTimeToMalaysia12Hour(log);
        const timeGapInfo = payloadTimeGaps[idx] || {
          text: 'Start (N/A)',
          minutes: null,
          daysDecimal: null,
          diffMs: 0,
        };

        const wpLabel = `#${idx + 1}`;
        wpLabels.push(wpLabel);
        payloadGapVals.push(timeGapInfo.minutes ?? 0);
        gpsGapVals.push(Number(dist.legKm.toFixed(2)));

        sheet.addRow([
          wpLabel,
          devName,
          log.terminal_id,
          zoneStatus,
          isNaN(lat) ? null : Number(lat.toFixed(6)),
          isNaN(lng) ? null : Number(lng.toFixed(6)),
          Number(dist.legKm.toFixed(2)),
          Number(dist.cumulativeKm.toFixed(2)),
          elevation,
          temperature,
          battPct,
          reasonCode,
          reasonDesc,
          gpsTime,
          receivedTime,
          timeGapInfo.minutes,
          timeGapInfo.text,
          log.address || 'N/A',
        ]);
      });

      const chartStartRow = terminalLogs.length + 3;

      const payloadGapChartBase64 = renderChartToPngBase64(
        'Time Gap vs Previous Payload (mins)',
        'Minutes',
        wpLabels,
        payloadGapVals,
        '#2563eb'
      );
      if (payloadGapChartBase64) {
        const imgId1 = workbook.addImage({
          base64: payloadGapChartBase64,
          extension: 'png',
        });
        sheet.addImage(imgId1, {
          tl: { col: 0, row: chartStartRow },
          ext: { width: 520, height: 260 },
        });
      }

      const gpsGapChartBase64 = renderChartToPngBase64(
        'GPS Gap Distance (km)',
        'Distance (km)',
        wpLabels,
        gpsGapVals,
        '#d97706'
      );
      if (gpsGapChartBase64) {
        const imgId2 = workbook.addImage({
          base64: gpsGapChartBase64,
          extension: 'png',
        });
        sheet.addImage(imgId2, {
          tl: { col: 8, row: chartStartRow },
          ext: { width: 520, height: 260 },
        });
      }

      sheet.columns.forEach((col: { width?: number }) => {
        col.width = 20;
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `${buildExportBaseName()}.xlsx`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export Excel error:', err);
      alert('Unable to generate Excel workbook.');
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleConfirmReset = async () => {
    if (confirmInput !== expectedDeletePhrase || !targetTerminal) return;

    setIsDeleting(true);
    try {
      const res = await fetch(
        `/api/webhook/myriota?terminal_id=${encodeURIComponent(targetTerminal)}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        setIsResetModalOpen(false);
        setConfirmInput('');
        if (onDataReset) onDataReset();
        window.location.reload();
      } else {
        alert('Failed to delete device data.');
      }
    } catch (err) {
      console.error('Reset error:', err);
      alert('An error occurred while deleting data.');
    } finally {
      setIsDeleting(false);
    }
  };

  const isFiltered = Boolean(startDateTime || endDateTime || selectedReason !== null);

  return (
    <div className="space-y-4">
      <style jsx>{`
        .no-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .no-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        .waypoint-scroll-bar {
          cursor: grab;
          user-select: none;
          -webkit-user-select: none;
        }
        .waypoint-scroll-bar.is-dragging {
          cursor: grabbing;
        }
        .waypoint-item {
          cursor: grab;
        }
        .waypoint-item:hover {
          cursor: grab;
        }
        .waypoint-item:active,
        .waypoint-scroll-bar.is-dragging .waypoint-item {
          cursor: grabbing;
        }
        :global(.waypoint-draggable-cursor),
        :global(.waypoint-draggable-cursor:hover) {
          cursor: grab !important;
        }
        :global(.waypoint-draggable-cursor:active) {
          cursor: grabbing !important;
        }
        @keyframes pulse {
          0%, 100% {
            transform: scale(0.95);
            opacity: 0.9;
          }
          50% {
            transform: scale(1.25);
            opacity: 0.25;
          }
        }
      `}</style>

      {/* Waypoint Bar Box */}
      <div className="bg-card border border-border p-3 rounded-xl shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-muted-foreground px-1">
          <div className="flex flex-wrap items-center gap-2">
            <span>Waypoint:</span>
            {activeNodeChannel && (
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">
                CH: {activeNodeChannel}
              </span>
            )}
            {lastSeenRepeater && (
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/40">
                Last Repeater: {lastSeenRepeater.deviceName} ({formatKm(lastSeenRepeater.maxRangeKm)} max)
              </span>
            )}
            {activePolygon && (
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                Zone: {activePolygon.name}
              </span>
            )}
            {selectedReason !== null && (
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/40">
                Reason {selectedReason}
              </span>
            )}
            {outsideCount > 0 && (
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/40">
                {outsideCount} Outside
              </span>
            )}
            {allTerminalLogs.length > 0 && (
              <div className="flex items-center gap-1.5 ml-1">
                <button
                  onClick={togglePlayAnimation}
                  disabled={terminalLogs.length === 0}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer shadow-xs disabled:opacity-40 ${
                    isPlaying
                      ? 'bg-amber-500 hover:bg-amber-600 text-black font-bold'
                      : 'bg-primary hover:bg-primary/90 text-primary-foreground'
                  }`}
                  title={isPlaying ? 'Pause Animation' : 'Play Waypoint Animation'}
                >
                  <FontAwesomeIcon icon={isPlaying ? faPause : faPlay} className="h-3 w-3" />
                  <span>{isPlaying ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  onClick={resetPlayAnimation}
                  disabled={terminalLogs.length === 0}
                  className="flex items-center gap-1 bg-muted hover:bg-muted/80 text-foreground px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer border border-border disabled:opacity-40"
                  title="Reset Playback"
                >
                  <FontAwesomeIcon icon={faRotateRight} className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <span className="font-mono">
              {terminalLogs.length}
              {isFiltered ? ` / ${allTerminalLogs.length}` : ''} Waypoints
            </span>
            {allTerminalLogs.length > 0 && (
              <>
                <button
                  onClick={handleExportExcel}
                  disabled={terminalLogs.length === 0 || isExportingExcel}
                  className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-md text-xs font-medium transition-colors shadow-xs cursor-pointer disabled:opacity-40"
                  title="Export filtered data and charts to Excel (.xlsx)"
                >
                  <FontAwesomeIcon icon={faFileExcel} className="h-3.5 w-3.5" />
                  <span>{isExportingExcel ? 'Exporting...' : 'Export'}</span>
                </button>
                <button
                  onClick={() => {
                    setConfirmInput('');
                    setIsResetModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 bg-destructive hover:bg-destructive/90 text-white px-2.5 py-1 rounded-md text-xs font-medium transition-colors shadow-xs cursor-pointer"
                  title="Reset / Delete all telemetry data"
                >
                  <FontAwesomeIcon icon={faTrashCan} className="h-3.5 w-3.5" />
                  <span>Reset Data</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div
          ref={waypointBarRef}
          onMouseDown={handleWaypointBarMouseDown}
          onMouseMove={handleWaypointBarMouseMove}
          onMouseUp={endWaypointBarDrag}
          onMouseLeave={endWaypointBarDrag}
          onScroll={handleWaypointBarScroll}
          className={`waypoint-scroll-bar no-scrollbar flex flex-row items-center overflow-x-auto py-2 px-1 gap-2 whitespace-nowrap ${
            isDraggingWaypointBar ? 'is-dragging' : ''
          }`}
        >
          {terminalLogs.map((log: any, idx: number) => {
            const isLast = idx === terminalLogs.length - 1;
            const isOutside = Boolean(outsideFlags[idx]);
            const color = isOutside
              ? '#ef4444'
              : isLast
              ? '#16a34a'
              : WAYPOINT_COLORS[idx % WAYPOINT_COLORS.length];
            const waypointNum = idx + 1;
            const isHighlighted = currentPlaybackIndex === idx;
            const isHovered = hoveredWaypointNum === waypointNum;
            const legKm = distanceMetrics[idx]?.legKm ?? 0;
            const timeGapInfo = payloadTimeGaps[idx] || {
              text: 'Start (N/A)',
              minutes: null,
              daysDecimal: null,
              diffMs: 0,
            };

            const transmitTimeAgo = getServerTimeAgo(log.timestamp_my);
            const fullTransmitMyt = formatServerTimeToMalaysia12Hour(log);
            const gpsTimeMyt = formatGpsTimeToMalaysia12Hour(log);

            const distanceTitle =
              idx === 0
                ? 'Start point'
                : `Point #${waypointNum - 1} to #${waypointNum}: ${formatKm(legKm)}`;

            const gapTitle =
              idx === 0
                ? 'Start point (no previous payload)'
                : `Time Gap since #${waypointNum - 1}: ${timeGapInfo.text}`;

            return (
              <React.Fragment key={idx}>
                {idx > 0 && (
                  <div className="flex flex-col items-center shrink-0 px-0.5 select-none">
                    <span className="text-[9px] font-mono font-semibold text-amber-400">
                      {formatKm(legKm)}
                    </span>
                    <span className="text-muted-foreground/40 font-mono leading-none">
                      ----
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onMouseEnter={() => setHoveredWaypointNum(waypointNum)}
                  onMouseLeave={() =>
                    setHoveredWaypointNum((prev) => (prev === waypointNum ? null : prev))
                  }
                  onClick={() => {
                    if (waypointDragRef.current.moved) return;
                    handleZoomToWaypoint(
                      waypointNum,
                      parseFloat(log.latitude),
                      parseFloat(log.longitude)
                    );
                  }}
                  className={`waypoint-item group flex items-center gap-2.5 border px-3 py-1.5 rounded-lg transition-all shadow-2xs shrink-0 ${
                    isOutside
                      ? 'bg-red-500/10 border-red-500/50 hover:bg-red-500/15'
                      : isHighlighted || isHovered
                      ? 'bg-primary/10 border-primary ring-2 ring-primary/30'
                      : 'bg-background hover:bg-muted/80 border-border'
                  }`}
                  title={`Focus on Waypoint #${waypointNum}${
                    isOutside ? ' (Outside Active Zone)' : ''
                  }\n${distanceTitle}\n${gapTitle}\nReason: ${
                    log.reason ?? 'N/A'
                  }\nGPS Time: ${gpsTimeMyt}\nReceived: ${fullTransmitMyt}`}
                >
                  <span className="relative h-6 w-6 flex items-center justify-center shrink-0">
                    {isOutside && (
                      <span className="absolute -inset-1 rounded-full border-2 border-red-500 bg-red-500/20 pointer-events-none" />
                    )}
                    <span
                      className="relative h-6 w-6 rounded-full text-white flex items-center justify-center font-bold text-xs shadow-xs"
                      style={{ backgroundColor: color }}
                    >
                      {waypointNum}
                    </span>
                  </span>
                  <div className="text-left font-mono">
                    <div className="text-xs font-bold text-foreground group-hover:text-primary transition-colors flex items-center gap-1.5">
                      <span>{isLast ? 'Latest' : `Step ${waypointNum}`}</span>
                      {log.reason !== undefined && log.reason !== null && log.reason !== '' && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-muted text-muted-foreground border border-border font-semibold">
                          R{log.reason}
                        </span>
                      )}
                      {isOutside && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-red-500 text-white font-semibold">
                          OUT
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-muted-foreground flex items-center gap-1.5">
                      <span>{transmitTimeAgo}</span>
                      {idx > 0 && (
                        <span className="text-amber-400 font-semibold">
                          +{formatKm(legKm)} · Δ{timeGapInfo.text}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Point Chart Box */}
      {gapChartData && gapChartData.points.length > 0 && (() => {
        const { points, unitLabel, latestLabel } = gapChartData;
        const values = points.map((p) => p.numericVal);
        const maxVal = Math.max(...values, 0.0001);
        const minVal = Math.min(...values, 0);
        const span = Math.max(maxVal - minVal, 0.0001);

        const stepPx = 56;
        const padX = 28;
        const padTop = 20;
        const padBottom = 10;
        const height = 64;
        const plotH = height - padTop - padBottom;
        const chartWidth = Math.max(
          640,
          padX * 2 + Math.max(points.length - 1, 1) * stepPx
        );
        const plotW = chartWidth - padX * 2;

        const coords = points.map((p, idx) => {
          const x =
            points.length === 1
              ? chartWidth / 2
              : padX + (idx / (points.length - 1)) * plotW;
          const norm = (values[idx] - minVal) / span;
          const y = padTop + plotH - norm * plotH;
          return { x, y, point: p };
        });

        const linePointsStr = coords
          .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
          .join(' ');

        return (
          <div
            className="bg-card border border-border p-3 rounded-xl shadow-xs space-y-1.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-mono text-muted-foreground px-1">
              <div className="relative inline-flex items-center">
                <select
                  value={gapMode}
                  onChange={(e) => {
                    e.stopPropagation();
                    setGapMode(e.target.value as GapMetricMode);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  aria-label="Select gap chart metric"
                  className="bg-background hover:bg-muted/60 text-foreground border border-border rounded-md px-2 py-1 pr-6 text-xs font-mono font-semibold appearance-none cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  <option value="TIME" className="bg-card text-foreground">
                    All {points.length} gaps ({unitLabel})
                  </option>
                  <option value="KM" className="bg-card text-foreground">
                    All {points.length} gaps (km)
                  </option>
                </select>
                <span className="pointer-events-none absolute right-2 text-[9px] text-muted-foreground">
                  ▼
                </span>
              </div>
              <span className="font-semibold text-foreground">{latestLabel}</span>
            </div>

            <div
              ref={pointChartScrollRef}
              onMouseDown={handleChartMouseDown}
              onMouseMove={handleChartMouseMove}
              onMouseUp={endChartDrag}
              onMouseLeave={() => {
                endChartDrag();
                setHoveredWaypointNum(null);
              }}
              onScroll={handleChartScroll}
              className={`waypoint-scroll-bar no-scrollbar overflow-x-auto ${
                isDraggingChartBar ? 'is-dragging' : ''
              }`}
            >
              <svg
                viewBox={`0 0 ${chartWidth} ${height}`}
                className="w-full min-w-full h-16 overflow-visible block"
                style={{ width: points.length > 10 ? `${chartWidth}px` : '100%' }}
                aria-label="Filtered payload gap point chart"
              >
                {coords.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    className="text-muted-foreground/50"
                    points={linePointsStr}
                  />
                )}
                {coords.map((c, idx) => {
                  const isLast = idx === coords.length - 1;
                  const isHovered = hoveredWaypointNum === c.point.waypointNum;
                  const isSelectedWp = currentPlaybackIndex === c.point.waypointNum - 1;
                  const labelY = Math.max(10, c.y - 7);
                  return (
                    <g
                      key={c.point.waypointNum}
                      className="waypoint-item"
                      onMouseEnter={() => setHoveredWaypointNum(c.point.waypointNum)}
                      onMouseLeave={() =>
                        setHoveredWaypointNum((prev) =>
                          prev === c.point.waypointNum ? null : prev
                        )
                      }
                      onClick={() => {
                        if (chartDragRef.current.moved) return;
                        handleZoomToWaypoint(
                          c.point.waypointNum,
                          c.point.lat,
                          c.point.lng
                        );
                      }}
                    >
                      <title>{`${c.point.label}: ${c.point.fullLabel} (Click to focus)`}</title>
                      <text
                        x={c.x}
                        y={labelY}
                        textAnchor="middle"
                        fontSize={isHovered ? '11' : '10'}
                        className={
                          isHovered
                            ? 'fill-primary font-mono font-bold'
                            : isLast
                            ? 'fill-emerald-400 font-mono font-bold'
                            : isSelectedWp
                            ? 'fill-primary font-mono font-semibold'
                            : 'fill-muted-foreground font-mono'
                        }
                      >
                        {c.point.shortLabel}
                      </text>
                      <circle
                        cx={c.x}
                        cy={c.y}
                        r={isHovered ? 5.2 : isLast ? 4.2 : 3.2}
                        className={
                          isHovered
                            ? 'fill-primary stroke-background'
                            : isLast
                            ? 'fill-emerald-500 stroke-background'
                            : isSelectedWp
                            ? 'fill-primary stroke-background'
                            : 'fill-muted-foreground stroke-background'
                        }
                        strokeWidth="1.3"
                      />
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        );
      })()}

      <div
        ref={mapWrapperRef}
        className={`w-full overflow-hidden shadow-sm border border-border bg-background ${
          isFullscreen
            ? 'fixed inset-0 z-[9999] rounded-none border-0 h-[100dvh] w-screen'
            : 'relative rounded-xl z-0'
        }`}
      >
        <div
          ref={mapContainerRef}
          className="w-full z-0"
          style={{ height: isFullscreen ? '100dvh' : '450px', minHeight: '400px' }}
        />

        {allTerminalLogs.length > 0 && (
          <div className="absolute top-3 left-3 z-[20] max-w-[calc(100%-240px)] flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-950/60 hover:bg-slate-950/75 text-white border border-white/15 backdrop-blur-md shadow-lg text-xs transition-colors">
              <span className="font-mono text-[11px] font-semibold text-white">Filter:</span>

              <select
                value={rangePreset}
                onChange={(e) => handlePresetChange(e.target.value)}
                className="bg-slate-900/70 text-white border border-white/15 rounded-md px-2 py-1 text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-amber-400/60 cursor-pointer"
              >
                <option value="ALL" className="bg-slate-900 text-white">
                  All Time
                </option>
                <option value="1" className="bg-slate-900 text-white">
                  Last 1 Hour
                </option>
                <option value="3" className="bg-slate-900 text-white">
                  Last 3 Hours
                </option>
                <option value="6" className="bg-slate-900 text-white">
                  Last 6 Hours
                </option>
                <option value="12" className="bg-slate-900 text-white">
                  Last 12 Hours
                </option>
                <option value="24" className="bg-slate-900 text-white">
                  Last 24 Hours
                </option>
                <option value="CUSTOM" className="bg-slate-900 text-white">
                  Custom Range
                </option>
              </select>

              <label className="flex items-center gap-1 text-[11px] font-mono text-white/80">
                <span>From</span>
                <input
                  type="datetime-local"
                  value={startDateTime}
                  onChange={(e) => {
                    setStartDateTime(e.target.value);
                    setRangePreset('CUSTOM');
                  }}
                  className="bg-slate-900/70 text-white border border-white/15 rounded-md px-2 py-0.5 text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-amber-400/60"
                />
              </label>

              <label className="flex items-center gap-1 text-[11px] font-mono text-white/80">
                <span>To</span>
                <input
                  type="datetime-local"
                  value={endDateTime}
                  onChange={(e) => {
                    setEndDateTime(e.target.value);
                    setRangePreset('CUSTOM');
                  }}
                  className="bg-slate-900/70 text-white border border-white/15 rounded-md px-2 py-0.5 text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-amber-400/60"
                />
              </label>

              {isFiltered && (
                <button
                  type="button"
                  onClick={() => {
                    handlePresetChange('ALL');
                    setSelectedReason(null);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-400/30 cursor-pointer transition-colors font-mono text-[10px] font-semibold"
                >
                  <FontAwesomeIcon icon={faRotateLeft} className="h-2.5 w-2.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950/60 hover:bg-slate-950/75 text-white border border-white/15 backdrop-blur-md shadow-lg text-xs transition-colors w-fit">
              <span className="font-mono text-[11px] font-semibold text-white mr-0.5">
                Reason:
              </span>
              <button
                type="button"
                onClick={() => setSelectedReason(null)}
                title="Show all reasons (0–7)"
                className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                  selectedReason === null
                    ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold'
                    : 'bg-slate-900/70 text-white/80 hover:text-white border-white/15 hover:bg-slate-800/80'
                }`}
              >
                All
              </button>
              {REASON_NUMBERS.map((num) => {
                const count = reasonCounts[num] || 0;
                const isActive = selectedReason === num;
                return (
                  <button
                    key={num}
                    type="button"
                    onClick={() => handleToggleReason(num)}
                    title={`Reason ${num}: ${MESSAGE_REASONS[num]} (${count} waypoint${
                      count === 1 ? '' : 's'
                    })`}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-amber-500 text-slate-950 border-amber-300 font-bold shadow-xs'
                        : count > 0
                        ? 'bg-slate-900/80 text-white hover:bg-slate-800 border-white/20'
                        : 'bg-slate-900/40 text-white/45 hover:text-white/75 border-white/10'
                    }`}
                  >
                    <span>{num}</span>
                    <span
                      className={`text-[9px] px-1 rounded ${
                        isActive
                          ? 'bg-slate-950/20 text-slate-950'
                          : count > 0
                          ? 'bg-white/10 text-amber-300'
                          : 'text-white/40'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="absolute top-3 right-3 z-[20] flex items-center gap-2">
          <button
            onClick={handleExportMapImage}
            disabled={isExportingImage}
            className="flex items-center gap-1.5 bg-slate-900/90 hover:bg-slate-900 text-white px-3 py-2 rounded-lg shadow-lg border border-white/20 text-xs font-medium transition-all backdrop-blur cursor-pointer disabled:opacity-60"
            title="Export map view as PNG image"
          >
            <FontAwesomeIcon icon={faCamera} className="h-3.5 w-3.5 text-emerald-400" />
            <span>{isExportingImage ? 'Exporting...' : 'Export Image'}</span>
          </button>

          <button
            onClick={handleToggleFullscreen}
            className="flex items-center gap-1.5 bg-slate-900/90 hover:bg-slate-900 text-white px-3 py-2 rounded-lg shadow-lg border border-white/20 text-xs font-medium transition-all backdrop-blur cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Map'}
          >
            <FontAwesomeIcon
              icon={isFullscreen ? faCompress : faExpand}
              className="h-3.5 w-3.5 text-amber-400"
            />
            <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
          </button>
        </div>

        <div className="absolute bottom-4 left-4 z-[20] flex flex-wrap items-center gap-2">
          {isActiveDeviceMeshtastic && (
            <button
              type="button"
              onClick={() => setShowRepeaters((prev) => !prev)}
              disabled={matchingRepeaters.length === 0}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg shadow-lg border text-xs font-medium transition-all backdrop-blur cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                showRepeaters
                  ? 'bg-amber-500/95 hover:bg-amber-500 text-slate-950 font-semibold border-amber-300/60'
                  : 'bg-slate-900/90 hover:bg-slate-900 text-white border-white/20'
              }`}
              title="Show or hide matching repeaters/routers on the map"
            >
              <FontAwesomeIcon
                icon={faTowerBroadcast}
                className={`h-3.5 w-3.5 ${showRepeaters ? 'text-slate-950' : 'text-amber-400'}`}
              />
              <span>
                Repeaters ({matchingRepeaters.length})
                {lastSeenRepeater ? ` · Max ${formatKm(lastSeenRepeater.maxRangeKm)}` : ''}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowOtherDevices((prev) => !prev)}
            disabled={otherDevicesCount === 0}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg shadow-lg border text-xs font-medium transition-all backdrop-blur cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              showOtherDevices
                ? 'bg-cyan-600/95 hover:bg-cyan-600 text-white border-cyan-300/50'
                : 'bg-slate-900/90 hover:bg-slate-900 text-white border-white/20'
            }`}
            title="Show or hide waypoints from other device IDs"
          >
            <FontAwesomeIcon
              icon={faLayerGroup}
              className={`h-3.5 w-3.5 ${showOtherDevices ? 'text-white' : 'text-cyan-400'}`}
            />
            <span>
              {showOtherDevices ? 'Hide Other Devices' : 'Show Other Devices'}
              {otherDevicesCount > 0 ? ` (${otherDevicesCount})` : ''}
            </span>
          </button>

          {showOtherDevices && otherDeviceGroups.length > 0 && (
            <div className="flex items-center gap-2 bg-slate-900/90 text-white px-2.5 py-1.5 rounded-lg border border-white/20 backdrop-blur text-[11px] font-mono shadow-lg">
              <span className="text-white/75">Hover Device:</span>
              <select
                value={selectedOtherTerminal}
                onChange={(e) => handleSelectOtherDevice(e.target.value)}
                className="bg-slate-800 text-white border border-white/20 rounded-md px-2 py-1 text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-cyan-400 cursor-pointer"
                title="Choose which other device ID waypoints to display and hover"
              >
                <option value="ALL" className="bg-slate-900 text-white">
                  All Other Devices ({otherDevicesCount})
                </option>
                {otherDeviceGroups.map((group) => (
                  <option
                    key={group.terminalId}
                    value={group.terminalId}
                    className="bg-slate-900 text-white"
                  >
                    {group.deviceName} ({group.terminalId}) — {group.logs.length} WPs
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <button
          onClick={handleResetMapView}
          className="absolute bottom-4 right-4 z-[20] flex items-center gap-2 bg-slate-900/90 hover:bg-slate-900 text-white px-3.5 py-2 rounded-lg shadow-lg border border-white/20 text-xs font-medium transition-all backdrop-blur cursor-pointer"
          title="Reset map view to fit all waypoints"
        >
          <FontAwesomeIcon icon={faCrosshairs} className="h-3.5 w-3.5 text-amber-400" />
          <span>Reset View</span>
        </button>
      </div>

      {!latestLog ? (
        <div className="text-xs bg-destructive/10 text-destructive p-3 rounded-lg border border-destructive/20 flex items-center justify-between gap-2">
          <span>
            {selectedReason !== null
              ? `No waypoints found for Reason ${selectedReason} (${MESSAGE_REASONS[selectedReason]}).`
              : isFiltered
              ? 'No waypoints match the selected filter range.'
              : 'No waypoints found. Select a device from the sidebar or wait for incoming packets.'}
          </span>
          {isFiltered && (
            <button
              type="button"
              onClick={() => {
                handlePresetChange('ALL');
                setSelectedReason(null);
              }}
              className="px-2.5 py-1 rounded bg-background text-foreground border border-border text-[11px] font-mono cursor-pointer shrink-0"
            >
              Clear Filter
            </button>
          )}
        </div>
      ) : (
        <div className="text-xs text-muted-foreground bg-muted p-4 rounded-lg space-y-2.5 border border-border relative">
          <div className="absolute top-3 right-4 flex items-center gap-2 bg-background/90 backdrop-blur px-3 py-1.5 rounded-full border border-border shadow-sm font-mono z-20 -mt-1">
            <FontAwesomeIcon
              icon={latestBattery.icon}
              className={`h-4 w-4 ${latestBattery.color}`}
            />
            <span className="font-bold text-sm text-foreground">{latestBattery.percent}%</span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 border-b border-border/60 pb-2.5 pr-28">
            <div>
              Device Name:{' '}
              <span className="font-bold text-foreground text-sm">{activeDeviceName}</span>
            </div>
            <div className="flex flex-col sm:items-end gap-1 font-mono">
              <div>
                Total Waypoints:{' '}
                <span className="font-bold text-foreground">{terminalLogs.length}</span>
              </div>
              <div className="inline-flex items-center gap-1.5 text-amber-400 font-bold">
                <FontAwesomeIcon icon={faRoute} className="h-3 w-3" />
                <span>Total Distance: {formatKm(latestDistanceInfo.cumulativeKm)}</span>
              </div>
              {terminalLogs.length > 1 && (
                <div className="text-[11px] text-amber-400 font-semibold">
                  Latest Time Gap: {latestTimeGapInfo.text} (since #{terminalLogs.length - 1})
                </div>
              )}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 font-mono">
            <div>
              <span className="text-muted-foreground/80">Latest Coordinates:</span>{' '}
              <span className="font-bold text-foreground">
                {latestLog.latitude}, {latestLog.longitude}
              </span>
              {terminalLogs.length > 1 && (
                <span className="ml-2 text-amber-400 font-semibold">
                  (+{formatKm(latestDistanceInfo.legKm)} from #{terminalLogs.length - 1})
                </span>
              )}
              {outsideFlags[terminalLogs.length - 1] && (
                <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/40">
                  Outside Active Zone
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-muted-foreground/80">Elevation & Temp:</span>{' '}
              <div className="inline-flex items-center gap-2">
                <span className="inline-flex items-center gap-1 font-bold text-amber-600">
                  <FontAwesomeIcon icon={faMountain} className="h-3 w-3" />
                  {latestElevation}
                </span>
                <span className="text-muted-foreground">/</span>
                <span className={`inline-flex items-center gap-1 font-bold ${tempAnimClass}`}>
                  <FontAwesomeIcon
                    icon={tempNum > 35 ? faTemperatureHigh : faTemperatureLow}
                    className="h-3 w-3"
                  />
                  {latestTemp}
                </span>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 font-mono border-t border-border/60 pt-2 items-start">
            <div>
              <span className="text-muted-foreground/80">Last Updated:</span>{' '}
              <span className="font-bold text-foreground">
                {formatServerTimeToMalaysia12Hour(latestLog)}{' '}
                <span className="text-muted-foreground font-normal">
                  ({getServerTimeAgo(latestLog.timestamp_my)})
                </span>
              </span>
            </div>
            <div>
              <span className="text-muted-foreground/80">Last Address:</span>{' '}
              <span className="font-bold text-foreground leading-relaxed block sm:inline">
                {latestLog.address || 'N/A'}
              </span>
            </div>
          </div>
        </div>
      )}

      {isResetModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs animate-in fade-in-50">
          <div className="bg-card border border-border rounded-xl max-w-md w-full p-6 shadow-2xl space-y-4 text-card-foreground">
            <div className="flex items-center gap-3 text-destructive">
              <div className="p-3 bg-destructive/10 rounded-full">
                <FontAwesomeIcon icon={faTriangleExclamation} className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-base font-bold">Reset Device Telemetry Data</h3>
                <p className="text-xs text-muted-foreground">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-muted-foreground leading-relaxed">
              You are about to permanently delete all telemetry history and waypoints for{' '}
              <strong className="text-foreground">{activeDeviceName}</strong>.
            </p>

            <div className="space-y-2 pt-2">
              <label className="text-xs font-medium text-foreground block">
                To confirm, type{' '}
                <span className="font-mono font-bold text-destructive select-all">
                  {expectedDeletePhrase}
                </span>{' '}
                below:
              </label>
              <input
                type="text"
                value={confirmInput}
                onChange={(e) => setConfirmInput(e.target.value)}
                placeholder={expectedDeletePhrase}
                className="w-full bg-background border border-input rounded-md px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-destructive"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-border">
              <button
                onClick={() => setIsResetModalOpen(false)}
                className="px-4 py-2 rounded-md border border-border bg-background text-foreground hover:bg-muted text-xs font-medium transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmReset}
                disabled={confirmInput !== expectedDeletePhrase || isDeleting}
                className="px-4 py-2 rounded-md bg-destructive text-white hover:bg-destructive/90 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isDeleting ? 'Deleting...' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}