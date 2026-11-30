'use client';

import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import 'leaflet/dist/leaflet.css';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faCrosshairs,
  faExpand,
  faCompress,
  faCamera,
  faDownload,
  faDrawPolygon,
  faUndo,
  faTrash,
  faFloppyDisk,
  faMousePointer,
  faPlus,
  faPen,
  faXmark,
  faCheck,
} from '@fortawesome/free-solid-svg-icons';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface PolygonLayerItem {
  id: string | number;
  name: string;
  category?: string;
  description?: string | null;
  isActive?: boolean;
  points: LatLngPoint[];
  geojson: any;
  strokeColor?: string;
  fillColor?: string;
  fillOpacity?: number;
}

interface PolygonMapProps {
  layers?: PolygonLayerItem[];
  apiEndpoint?: string;
  selectedLayerId?: string | number | null;
  onSelectLayer?: (id: string | number | null) => void;
  onSavePolygon?: (payload: {
    id?: string | number;
    name: string;
    category: string;
    description: string;
    points: LatLngPoint[];
    geojson: any;
    stroke_color: string;
    fill_color: string;
    fill_opacity: number;
    is_active?: boolean;
  }) => Promise<boolean> | boolean | void;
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

function extractPointsFromGeojson(geojson: any): LatLngPoint[] {
  const parsed = parseJsonSafe(geojson);
  if (!parsed) return [];

  const feature =
    parsed.type === 'FeatureCollection'
      ? parsed.features?.[0]
      : parsed.type === 'Feature'
      ? parsed
      : null;

  const coords = feature?.geometry?.coordinates?.[0];
  if (!Array.isArray(coords) || coords.length === 0) return [];

  const ring =
    coords.length > 3 &&
    coords[0]?.[0] === coords[coords.length - 1]?.[0] &&
    coords[0]?.[1] === coords[coords.length - 1]?.[1]
      ? coords.slice(0, -1)
      : coords;

  return ring
    .filter((pair: any) => Array.isArray(pair) && pair.length >= 2)
    .map((pair: any) => ({
      lat: Number(Number(pair[1]).toFixed(6)),
      lng: Number(Number(pair[0]).toFixed(6)),
    }));
}

export function buildPolygonFeature(
  points: LatLngPoint[],
  properties: Record<string, any> = {}
) {
  if (!points || points.length < 3) return null;

  const ring: [number, number][] = points.map((p) => [
    Number(p.lng.toFixed(6)),
    Number(p.lat.toFixed(6)),
  ]);

  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!last || first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          vertex_count: points.length,
          ...properties,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      },
    ],
  };
}

export default function GeosjsonMap({
  layers = [],
  apiEndpoint = '/api/geojson-layers',
  selectedLayerId = null,
  onSelectLayer,
  onSavePolygon,
}: PolygonMapProps) {
  const mapRef = useRef<any | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const savedGroupRef = useRef<any | null>(null);
  const draftGroupRef = useRef<any | null>(null);
  const hasFittedBoundsRef = useRef(false);
  const hasLoadedInitialRef = useRef(false);

  const [isClient, setIsClient] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isExportingImage, setIsExportingImage] = useState(false);
  const [savedPolygons, setSavedPolygons] = useState<PolygonLayerItem[]>(layers);
  const [activePolygonId, setActivePolygonId] = useState<string | number | null>(
    selectedLayerId ?? null
  );
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isEditingExistingPolygon = activePolygonId !== null;
  const [isPickingMode, setIsPickingMode] = useState<boolean>(true);
  const [draftPoints, setDraftPoints] = useState<LatLngPoint[]>([]);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  const [coordLatInput, setCoordLatInput] = useState<string>('');
  const [coordLngInput, setCoordLngInput] = useState<string>('');

  const [polygonName, setPolygonName] = useState<string>('');
  const [polygonCategory, setPolygonCategory] = useState<string>('green-area');
  const [polygonDescription, setPolygonDescription] = useState<string>('');
  const [strokeColor, setStrokeColor] = useState<string>('#16a34a');
  const [fillColor, setFillColor] = useState<string>('#22c55e');
  const [fillOpacity, setFillOpacity] = useState<number>(0.25);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isSettingActive, setIsSettingActive] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState<boolean>(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState<string>('');
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const canAddPoints = !isEditingExistingPolygon && isPickingMode;
  const canAddPointsRef = useRef(canAddPoints);
  canAddPointsRef.current = canAddPoints;

  const onSelectLayerRef = useRef(onSelectLayer);
  onSelectLayerRef.current = onSelectLayer;

  const loadPolygonsFromApi = useCallback(
    async (autoSelectActive = false, showLoading = false) => {
      if (!apiEndpoint) return;
      if (showLoading) setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch(apiEndpoint);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const list = Array.isArray(data) ? data : data?.data || [];
        const mapped: PolygonLayerItem[] = list
          .filter((row: any) => row.is_visible === undefined || Boolean(row.is_visible))
          .map((row: any) => {
            const parsedGeo = parseJsonSafe(row.geojson_data ?? row.geojson);
            const parsedCoords = parseJsonSafe(row.coordinates_json ?? row.points);
            const resolvedPoints =
              Array.isArray(parsedCoords) && parsedCoords.length > 0
                ? parsedCoords
                : extractPointsFromGeojson(parsedGeo);
            return {
              id: row.id,
              name: row.name,
              category: row.category,
              description: row.description,
              isActive: Boolean(row.is_active),
              points: resolvedPoints,
              geojson: parsedGeo,
              strokeColor: row.stroke_color ?? row.strokeColor ?? '#16a34a',
              fillColor: row.fill_color ?? row.fillColor ?? '#22c55e',
              fillOpacity:
                row.fill_opacity !== undefined
                  ? Number(row.fill_opacity)
                  : row.fillOpacity !== undefined
                  ? Number(row.fillOpacity)
                  : 0.25,
            };
          })
          .filter((item: PolygonLayerItem) => Boolean(item.geojson));

        setSavedPolygons(mapped);

        if (autoSelectActive && mapped.length > 0) {
          const activeRow = mapped.find((m) => m.isActive) || mapped[0];
          setActivePolygonId(activeRow.id);
          onSelectLayerRef.current?.(activeRow.id);
          setIsPickingMode(false);
          setDraftPoints(activeRow.points);
          setPolygonName(activeRow.name || '');
          setPolygonCategory(activeRow.category || 'green-area');
          setPolygonDescription(activeRow.description || '');
          setStrokeColor(activeRow.strokeColor || '#16a34a');
          setFillColor(activeRow.fillColor || '#22c55e');
          setFillOpacity(activeRow.fillOpacity ?? 0.25);
        }
      } catch (err) {
        console.error('Failed to load polygon data:', err);
        setErrorMsg('Unable to load saved polygons.');
      } finally {
        if (showLoading) setIsLoading(false);
      }
    },
    [apiEndpoint]
  );

  const pickPolygon = useCallback((poly: PolygonLayerItem) => {
    const pts =
      Array.isArray(poly.points) && poly.points.length > 0
        ? poly.points
        : extractPointsFromGeojson(poly.geojson);

    setActivePolygonId(poly.id);
    onSelectLayerRef.current?.(poly.id);
    setIsPickingMode(false);
    setEditingIndex(null);
    setDraftPoints(pts);
    setPolygonName(poly.name || '');
    setPolygonCategory(poly.category || 'green-area');
    setPolygonDescription(poly.description || '');
    setStrokeColor(poly.strokeColor || '#16a34a');
    setFillColor(poly.fillColor || '#22c55e');
    setFillOpacity(poly.fillOpacity ?? 0.25);
    setStatusMessage(
      `Picked "${poly.name}". Click Set Active to make it the active polygon, or click another polygon to switch.`
    );
  }, []);

  const pickPolygonRef = useRef(pickPolygon);
  pickPolygonRef.current = pickPolygon;

  useEffect(() => {
    setIsClient(true);
  }, []);

  useEffect(() => {
    if (selectedLayerId !== undefined) {
      setActivePolygonId(selectedLayerId);
    }
  }, [selectedLayerId]);

  useEffect(() => {
    if (layers && layers.length > 0) {
      setSavedPolygons(layers);
      return;
    }
    if (!hasLoadedInitialRef.current) {
      hasLoadedInitialRef.current = true;
      loadPolygonsFromApi(true, true);
    }
  }, [layers, loadPolygonsFromApi]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === mapWrapperRef.current);
      setTimeout(() => {
        mapRef.current?.invalidateSize();
      }, 150);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  useEffect(() => {
    hasFittedBoundsRef.current = false;
  }, [activePolygonId, savedPolygons.length]);

  const currentPolygon = useMemo(() => {
    if (!savedPolygons.length || activePolygonId === null) return null;
    return savedPolygons.find((l) => String(l.id) === String(activePolygonId)) || null;
  }, [savedPolygons, activePolygonId]);

  const draftPolygonData = useMemo(() => {
    return buildPolygonFeature(draftPoints, {
      name: polygonName || 'Polygon',
      category: polygonCategory,
      description: polygonDescription,
    });
  }, [draftPoints, polygonName, polygonCategory, polygonDescription]);

  useEffect(() => {
    if (!isClient || !mapContainerRef.current || mapRef.current) return;

    import('leaflet').then((L) => {
      if (!mapContainerRef.current || mapRef.current) return;

      const map = L.map(mapContainerRef.current, {
        center: [2.9213, 101.6559],
        zoom: 13,
        maxZoom: 22,
        scrollWheelZoom: true,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 22,
        maxNativeZoom: 19,
        crossOrigin: true,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);

      const savedGroup = L.featureGroup().addTo(map);
      const draftGroup = L.featureGroup().addTo(map);

      savedGroupRef.current = savedGroup;
      draftGroupRef.current = draftGroup;
      mapRef.current = map;

      map.on('click', (e: any) => {
        if (!canAddPointsRef.current) return;
        const lat = Number(e.latlng.lat.toFixed(6));
        const lng = Number(e.latlng.lng.toFixed(6));
        setDraftPoints((prev) => [...prev, { lat, lng }]);
        setStatusMessage(null);
      });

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
    const map = mapRef.current;
    const savedGroup = savedGroupRef.current;
    if (!map || !savedGroup) return;

    import('leaflet').then((L) => {
      savedGroup.clearLayers();
      if (!savedPolygons.length) return;

      savedPolygons.forEach((poly) => {
        const parsed = parseJsonSafe(poly.geojson);
        if (!parsed) return;

        const isPicked =
          activePolygonId !== null && String(poly.id) === String(activePolygonId);
        const color = poly.strokeColor || '#16a34a';
        const fill = poly.fillColor || color;
        const opacity = poly.isActive
          ? Math.min(0.6, (poly.fillOpacity ?? 0.25) + 0.15)
          : 0.15;

        const geoLayer = L.geoJSON(parsed, {
          style: () => ({
            color: isPicked ? '#f59e0b' : poly.isActive ? color : '#64748b',
            weight: isPicked || poly.isActive ? 3.5 : 2,
            opacity: 0.95,
            fillColor: fill,
            fillOpacity: opacity,
          }),
          onEachFeature: (_feature, leafletLayer) => {
            leafletLayer.bindTooltip(
              `${poly.name}${poly.isActive ? ' (Active)' : ''} Click to pick`,
              { sticky: true }
            );
            leafletLayer.on('click', (ev: any) => {
              L.DomEvent.stopPropagation(ev);
              pickPolygonRef.current(poly);
            });
          },
        });

        savedGroup.addLayer(geoLayer);
      });

      const bounds = savedGroup.getBounds();
      if (bounds.isValid() && !hasFittedBoundsRef.current) {
        map.fitBounds(bounds, { padding: [50, 50] });
        hasFittedBoundsRef.current = true;
      }
    });
  }, [savedPolygons, activePolygonId, isClient]);

  useEffect(() => {
    if (!isClient) return;
    const map = mapRef.current;
    const draftGroup = draftGroupRef.current;
    if (!map || !draftGroup) return;

    import('leaflet').then((L) => {
      draftGroup.clearLayers();
      if (!draftPoints.length) return;

      const latLngs: [number, number][] = draftPoints.map((p) => [p.lat, p.lng]);

      if (draftPoints.length >= 3) {
        const polygonShape = L.polygon(latLngs, {
          color: strokeColor,
          weight: 3,
          opacity: 0.95,
          fillColor,
          fillOpacity,
        });
        draftGroup.addLayer(polygonShape);
      } else if (draftPoints.length >= 2) {
        const lineShape = L.polyline(latLngs, {
          color: strokeColor,
          weight: 3,
          opacity: 0.9,
          dashArray: '6, 6',
        });
        draftGroup.addLayer(lineShape);
      }

      draftPoints.forEach((pt, idx) => {
        const isEditingThis = editingIndex === idx;
        const badge = L.divIcon({
          className: 'custom-coord-marker',
          html: `
            <div style="
              background-color: ${isEditingThis ? '#f59e0b' : idx === 0 ? '#16a34a' : '#2563eb'};
              color: #ffffff;
              width: 26px;
              height: 26px;
              border-radius: 50%;
              display: flex;
              align-items: center;
              justify-content: center;
              font-weight: 700;
              font-size: 11px;
              border: 2px solid #ffffff;
              box-shadow: 0 2px 6px rgba(0,0,0,0.35);
              cursor: ${isEditingThis ? 'grab' : 'pointer'};
            ">
              ${idx + 1}
            </div>
          `,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });

        const marker = L.marker([pt.lat, pt.lng], {
          icon: badge,
          draggable: isEditingThis,
        }).bindTooltip(
          `#${idx + 1}: ${pt.lat.toFixed(6)}, ${pt.lng.toFixed(6)} ${
            isEditingThis ? '(Drag to move)' : '(Click to edit)'
          }`,
          { direction: 'top' }
        );

        marker.on('click', (ev: any) => {
          L.DomEvent.stopPropagation(ev);
          setEditingIndex((prev) => (prev === idx ? null : idx));
          setStatusMessage(
            editingIndex === idx
              ? null
              : `Editing point #${idx + 1}. Drag the marker on the map to move it.`
          );
        });

        marker.on('dragend', (ev: any) => {
          const nextLatLng = ev.target.getLatLng();
          const updatedLat = Number(nextLatLng.lat.toFixed(6));
          const updatedLng = Number(nextLatLng.lng.toFixed(6));
          setDraftPoints((prev) =>
            prev.map((item, i) => (i === idx ? { lat: updatedLat, lng: updatedLng } : item))
          );
          setStatusMessage(`Updated point #${idx + 1} to ${updatedLat}, ${updatedLng}.`);
        });

        draftGroup.addLayer(marker);
      });
    });
  }, [draftPoints, editingIndex, strokeColor, fillColor, fillOpacity, isClient]);

  const handleSetActivePolygon = async () => {
    if (!currentPolygon || isSettingActive) return;

    setIsSettingActive(true);
    try {
      const targetId = currentPolygon.id;
      const isPersisted = !String(targetId).startsWith('poly-');

      if (apiEndpoint && isPersisted) {
        const res = await fetch(apiEndpoint, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: Number(targetId), set_active: true }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      }

      setSavedPolygons((prev) =>
        prev.map((item) => ({
          ...item,
          isActive: String(item.id) === String(targetId),
        }))
      );
      setStatusMessage(`"${currentPolygon.name}" is now the active polygon.`);
    } catch (err) {
      console.error('Set active polygon error:', err);
      setStatusMessage('Failed to set active polygon.');
    } finally {
      setIsSettingActive(false);
    }
  };

  const handleStartNewPolygon = () => {
    setActivePolygonId(null);
    onSelectLayerRef.current?.(null);
    setEditingIndex(null);
    setDraftPoints([]);
    setPolygonName('');
    setPolygonCategory('green-area');
    setPolygonDescription('');
    setIsPickingMode(true);
    setStatusMessage('New polygon mode: click on the map or use Add Coordinate.');
  };

  const handleAddByCoordinate = (e: React.FormEvent) => {
    e.preventDefault();
    if (isEditingExistingPolygon) {
      setStatusMessage(
        'Cannot add new coordinates while a polygon is picked. Click New Polygon first.'
      );
      return;
    }

    const lat = Number(coordLatInput);
    const lng = Number(coordLngInput);

    if (
      Number.isNaN(lat) ||
      Number.isNaN(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      setStatusMessage('Enter valid latitude (-90 to 90) and longitude (-180 to 180).');
      return;
    }

    const roundedLat = Number(lat.toFixed(6));
    const roundedLng = Number(lng.toFixed(6));

    setDraftPoints((prev) => [...prev, { lat: roundedLat, lng: roundedLng }]);
    setCoordLatInput('');
    setCoordLngInput('');
    setStatusMessage(`Added coordinate ${roundedLat}, ${roundedLng}.`);

    if (mapRef.current) {
      mapRef.current.panTo([roundedLat, roundedLng]);
    }
  };

  const handleUndoPoint = () => {
    setEditingIndex(null);
    setDraftPoints((prev) => prev.slice(0, -1));
  };

  const handleClearPoints = () => {
    setEditingIndex(null);
    setDraftPoints([]);
    setStatusMessage(null);
  };

  const handleRemoveSinglePoint = (indexToRemove: number) => {
    if (editingIndex === indexToRemove) {
      setEditingIndex(null);
    } else if (editingIndex !== null && editingIndex > indexToRemove) {
      setEditingIndex(editingIndex - 1);
    }
    setDraftPoints((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const handleSavePolygonClick = async () => {
    if (draftPoints.length < 3) {
      setStatusMessage('Add at least 3 coordinates to form a polygon.');
      return;
    }

    const nameToUse = polygonName.trim() || `Green Zone ${savedPolygons.length + 1}`;
    const featurePayload = buildPolygonFeature(draftPoints, {
      name: nameToUse,
      category: polygonCategory,
      description: polygonDescription.trim(),
    });

    if (!featurePayload) return;

    setIsSaving(true);
    setStatusMessage(null);

    try {
      const isUpdating = activePolygonId !== null && !String(activePolygonId).startsWith('poly-');
      const bodyPayload = {
        ...(isUpdating ? { id: activePolygonId } : {}),
        name: nameToUse,
        category: polygonCategory,
        description: polygonDescription.trim(),
        points: draftPoints,
        geojson: featurePayload,
        stroke_color: strokeColor,
        fill_color: fillColor,
        fill_opacity: fillOpacity,
        is_active: true,
      };

      if (onSavePolygon) {
        const result = await onSavePolygon(bodyPayload);
        if (result === false) {
          setStatusMessage('Failed to save polygon.');
          return;
        }
      } else if (apiEndpoint) {
        const res = await fetch(apiEndpoint, {
          method: isUpdating ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      }

      hasFittedBoundsRef.current = false;
      setEditingIndex(null);
      await loadPolygonsFromApi(true, false);
      setStatusMessage(`${isUpdating ? 'Updated' : 'Saved'} "${nameToUse}" as active polygon.`);
    } catch (err) {
      console.error('Save polygon error:', err);
      setStatusMessage('Error saving polygon.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDeletePolygon = async () => {
    if (!currentPolygon || deleteConfirmText !== 'DELETE') return;

    setIsDeleting(true);
    try {
      const targetId = currentPolygon.id;
      const isPersisted = !String(targetId).startsWith('poly-');

      if (apiEndpoint && isPersisted) {
        const res = await fetch(
          `${apiEndpoint}?id=${encodeURIComponent(String(targetId))}`,
          { method: 'DELETE' }
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      }

      setIsDeleteModalOpen(false);
      setDeleteConfirmText('');
      setActivePolygonId(null);
      onSelectLayerRef.current?.(null);
      setDraftPoints([]);
      setEditingIndex(null);
      setPolygonName('');
      setPolygonDescription('');
      setIsPickingMode(true);
      hasFittedBoundsRef.current = false;
      await loadPolygonsFromApi(true, false);
      setStatusMessage(`Deleted polygon "${currentPolygon.name}".`);
    } catch (err) {
      console.error('Delete polygon error:', err);
      setStatusMessage('Failed to delete polygon.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportData = () => {
    const exportObj =
      draftPolygonData || (currentPolygon ? parseJsonSafe(currentPolygon.geojson) : null);
    if (!exportObj) return;

    const blob = new Blob([JSON.stringify(exportObj, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = (polygonName.trim() || currentPolygon?.name || 'polygon').replace(
      /[^a-zA-Z0-9]+/g,
      '_'
    );
    link.href = url;
    link.download = `${safeName}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportMapImage = async () => {
    const container = mapContainerRef.current;
    if (!container || isExportingImage) return;
    setIsExportingImage(true);
    try {
      const rect = container.getBoundingClientRect();
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(rect.width));
      canvas.height = Math.max(1, Math.round(rect.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const tileImgs = Array.from(container.querySelectorAll('.leaflet-tile-pane img')) as HTMLImageElement[];
      for (const img of tileImgs) {
        if (!img.complete || img.naturalWidth === 0) continue;
        const imgRect = img.getBoundingClientRect();
        try {
          ctx.drawImage(
            img,
            imgRect.left - rect.left,
            imgRect.top - rect.top,
            imgRect.width,
            imgRect.height
          );
        } catch {
          // Skip CORS-tainted tiles
        }
      }

      const link = document.createElement('a');
      const safeName = (polygonName.trim() || currentPolygon?.name || 'polygon_map').replace(
        /[^a-zA-Z0-9]+/g,
        '_'
      );
      link.download = `${safeName}.png`;
      link.href = canvas.toDataURL('image/png');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setIsExportingImage(false);
    }
  };

  const handleResetView = () => {
    const map = mapRef.current;
    const draftGroup = draftGroupRef.current;
    const savedGroup = savedGroupRef.current;
    if (!map) return;

    if (draftGroup && draftGroup.getBounds().isValid()) {
      map.fitBounds(draftGroup.getBounds(), { padding: [50, 50], animate: true });
    } else if (savedGroup && savedGroup.getBounds().isValid()) {
      map.fitBounds(savedGroup.getBounds(), { padding: [50, 50], animate: true });
    }
  };

  const handleToggleFullscreen = async () => {
    const wrapper = mapWrapperRef.current;
    if (!wrapper) return;
    try {
      if (!document.fullscreenElement && !isFullscreen) {
        await wrapper.requestFullscreen?.();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen?.();
      }
    } catch {
      setIsFullscreen((prev) => !prev);
    }
    setTimeout(() => mapRef.current?.invalidateSize(), 150);
  };

  const activePolygonItem = useMemo(
    () => savedPolygons.find((p) => Boolean(p.isActive)) || null,
    [savedPolygons]
  );

  return (
    <div className="space-y-4">
      {savedPolygons.length > 0 && (
        <div className="bg-card border border-border p-3 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold text-muted-foreground">
              Polygons ({savedPolygons.length})
            </span>
            {savedPolygons.map((poly) => {
              const isPicked =
                activePolygonId !== null && String(poly.id) === String(activePolygonId);
              return (
                <button
                  key={poly.id}
                  type="button"
                  onClick={() => pickPolygon(poly)}
                  className={`px-2.5 py-1 rounded-md font-medium border transition-colors cursor-pointer ${
                    isPicked
                      ? 'bg-amber-500/20 text-amber-400 border-amber-500/50'
                      : 'bg-background text-foreground hover:bg-muted border-border'
                  }`}
                >
                  {poly.name} {poly.isActive ? '(Active)' : ''}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {currentPolygon && !currentPolygon.isActive && (
              <button
                type="button"
                disabled={isSettingActive}
                onClick={handleSetActivePolygon}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-medium cursor-pointer disabled:opacity-50"
              >
                <FontAwesomeIcon icon={faCheck} className="h-3 w-3" />
                <span>{isSettingActive ? 'Setting...' : 'Set Active'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleStartNewPolygon}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 font-medium cursor-pointer"
            >
              <FontAwesomeIcon icon={faPlus} className="h-3 w-3" />
              <span>New Polygon</span>
            </button>
          </div>
        </div>
      )}

      <div className="bg-card border border-border p-3 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isEditingExistingPolygon}
            onClick={() => setIsPickingMode((p) => !p)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              canAddPoints
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-foreground border border-border'
            }`}
          >
            <FontAwesomeIcon
              icon={canAddPoints ? faMousePointer : faDrawPolygon}
              className="h-3.5 w-3.5"
            />
            <span>
              {isEditingExistingPolygon
                ? 'Picked Polygon Locked (Click Polygon to Switch)'
                : isPickingMode
                ? 'Click Map to Add: ON'
                : 'Click Map to Add: OFF'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleUndoPoint}
            disabled={draftPoints.length === 0 || isEditingExistingPolygon}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-muted hover:bg-muted/80 text-foreground border border-border font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <FontAwesomeIcon icon={faUndo} className="h-3.5 w-3.5" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            onClick={handleClearPoints}
            disabled={draftPoints.length === 0 || isEditingExistingPolygon}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-destructive/10 hover:bg-destructive/20 text-destructive border border-destructive/20 font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <FontAwesomeIcon icon={faTrash} className="h-3.5 w-3.5" />
            <span>Clear</span>
          </button>

          {currentPolygon && (
            <button
              type="button"
              onClick={() => {
                setDeleteConfirmText('');
                setIsDeleteModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-destructive text-destructive-foreground hover:bg-destructive/90 font-medium cursor-pointer"
            >
              <FontAwesomeIcon icon={faTrash} className="h-3.5 w-3.5" />
              <span>Delete Polygon</span>
            </button>
          )}
        </div>

        <div className="font-mono text-muted-foreground">
          Active: <span className="font-bold text-foreground">{activePolygonItem?.name || 'None'}</span>{' '}
          | Points: <span className="font-bold text-foreground">{draftPoints.length}</span>
        </div>
      </div>

      <form
        onSubmit={handleAddByCoordinate}
        className={`bg-muted/60 border border-border p-3 rounded-xl flex flex-wrap items-center gap-2 text-xs ${
          isEditingExistingPolygon ? 'opacity-60' : ''
        }`}
      >
        <span className="font-mono font-semibold text-foreground">Add Coordinate:</span>
        <input
          type="number"
          step="any"
          disabled={isEditingExistingPolygon}
          value={coordLatInput}
          onChange={(e) => setCoordLatInput(e.target.value)}
          placeholder="Latitude (e.g. 2.921300)"
          className="bg-background border border-input rounded-md px-3 py-1.5 text-xs font-mono text-foreground w-44 disabled:cursor-not-allowed"
        />
        <input
          type="number"
          step="any"
          disabled={isEditingExistingPolygon}
          value={coordLngInput}
          onChange={(e) => setCoordLngInput(e.target.value)}
          placeholder="Longitude (e.g. 101.655900)"
          className="bg-background border border-input rounded-md px-3 py-1.5 text-xs font-mono text-foreground w-44 disabled:cursor-not-allowed"
        />
        <button
          type="submit"
          disabled={isEditingExistingPolygon}
          className="inline-flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground px-3 py-1.5 rounded-md font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <FontAwesomeIcon icon={faPlus} className="h-3 w-3" />
          <span>Add Point</span>
        </button>
        {isEditingExistingPolygon && (
          <span className="text-[11px] font-mono text-amber-400">
            Locked while polygon is picked
          </span>
        )}
      </form>

      <div
        ref={mapWrapperRef}
        className={`relative w-full rounded-xl overflow-hidden shadow-sm border border-border bg-background ${
          isFullscreen ? 'fixed inset-0 z-[9999] rounded-none border-0 h-screen w-screen' : 'z-0'
        }`}
      >
        <div
          ref={mapContainerRef}
          className="w-full z-0"
          style={{ height: isFullscreen ? '100vh' : '480px', minHeight: '400px' }}
        />

        <div className="absolute top-3 right-3 z-[20] flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportData}
            disabled={!draftPolygonData && !currentPolygon}
            className="flex items-center gap-1.5 bg-slate-900/90 hover:bg-slate-900 text-white px-3 py-2 rounded-lg shadow-lg border border-white/20 text-xs font-medium transition-all backdrop-blur cursor-pointer disabled:opacity-50"
            title="Export polygon data"
          >
            <FontAwesomeIcon icon={faDownload} className="h-3.5 w-3.5 text-amber-400" />
            <span>Export</span>
          </button>

          <button
            type="button"
            onClick={handleExportMapImage}
            disabled={isExportingImage}
            className="flex items-center gap-1.5 bg-slate-900/90 hover:bg-slate-900 text-white px-3 py-2 rounded-lg shadow-lg border border-white/20 text-xs font-medium transition-all backdrop-blur cursor-pointer disabled:opacity-60"
            title="Export map view as PNG image"
          >
            <FontAwesomeIcon icon={faCamera} className="h-3.5 w-3.5 text-emerald-400" />
            <span>{isExportingImage ? 'Exporting...' : 'Export Image'}</span>
          </button>

          <button
            type="button"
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

        <button
          type="button"
          onClick={handleResetView}
          className="absolute bottom-4 right-4 z-[20] flex items-center gap-2 bg-slate-900/90 hover:bg-slate-900 text-white px-3.5 py-2 rounded-lg shadow-lg border border-white/20 text-xs font-medium transition-all backdrop-blur cursor-pointer"
          title="Reset map view"
        >
          <FontAwesomeIcon icon={faCrosshairs} className="h-3.5 w-3.5 text-amber-400" />
          <span>Reset View</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-muted border border-border rounded-xl p-4 space-y-3 text-xs">
          <div className="font-semibold text-sm text-foreground">
            Coordinates ({draftPoints.length}) Click Edit to Drag
          </div>

          {draftPoints.length === 0 ? (
            <p className="text-muted-foreground font-mono">
              Click on the map or use Add Coordinate above to place points, or pick a polygon.
            </p>
          ) : (
            <div className="max-h-48 overflow-y-auto space-y-1.5 font-mono">
              {draftPoints.map((pt, idx) => {
                const isEditing = editingIndex === idx;
                return (
                  <div
                    key={`${pt.lat}-${pt.lng}-${idx}`}
                    className={`flex items-center justify-between rounded-lg px-3 py-1.5 border ${
                      isEditing
                        ? 'bg-amber-500/15 border-amber-500/40'
                        : 'bg-background border-border'
                    }`}
                  >
                    <span>
                      <strong className="text-foreground">#{idx + 1}</strong> ({pt.lat.toFixed(6)},{' '}
                      {pt.lng.toFixed(6)})
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const nextEdit = isEditing ? null : idx;
                          setEditingIndex(nextEdit);
                          if (nextEdit !== null && mapRef.current) {
                            mapRef.current.panTo([pt.lat, pt.lng]);
                          }
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                          isEditing
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'bg-muted hover:bg-muted/80 text-foreground border border-border'
                        }`}
                      >
                        <FontAwesomeIcon icon={faPen} className="h-2.5 w-2.5" />
                        <span>{isEditing ? 'Dragging' : 'Edit'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRemoveSinglePoint(idx)}
                        className="text-destructive hover:underline text-[11px] cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-muted border border-border rounded-xl p-4 space-y-3 text-xs">
          <div className="font-semibold text-sm text-foreground">
            {isEditingExistingPolygon ? `Update Polygon (${currentPolygon?.name})` : 'Save Polygon'}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={polygonName}
              onChange={(e) => setPolygonName(e.target.value)}
              placeholder="Polygon name (e.g. Green Zone A)"
              className="bg-background border border-input rounded-md px-3 py-2 text-xs text-foreground"
            />
            <input
              type="text"
              value={polygonCategory}
              onChange={(e) => setPolygonCategory(e.target.value)}
              placeholder="Category (e.g. green-area, zone)"
              className="bg-background border border-input rounded-md px-3 py-2 text-xs text-foreground"
            />
          </div>

          <input
            type="text"
            value={polygonDescription}
            onChange={(e) => setPolygonDescription(e.target.value)}
            placeholder="Description / notes (optional)"
            className="w-full bg-background border border-input rounded-md px-3 py-2 text-xs text-foreground"
          />

          <div className="flex flex-wrap items-center gap-4 font-mono">
            <label className="flex items-center gap-1.5">
              <span>Border:</span>
              <input
                type="color"
                value={strokeColor}
                onChange={(e) => setStrokeColor(e.target.value)}
                className="h-6 w-8 cursor-pointer bg-transparent border-0"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span>Fill:</span>
              <input
                type="color"
                value={fillColor}
                onChange={(e) => setFillColor(e.target.value)}
                className="h-6 w-8 cursor-pointer bg-transparent border-0"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span>Opacity:</span>
              <input
                type="range"
                min={0.05}
                max={0.8}
                step={0.05}
                value={fillOpacity}
                onChange={(e) => setFillOpacity(Number(e.target.value))}
                className="w-24 cursor-pointer"
              />
              <span>{Math.round(fillOpacity * 100)}%</span>
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="font-mono text-[11px] text-muted-foreground">
              {isLoading ? 'Loading polygons...' : errorMsg || statusMessage || ''}
            </div>
            <button
              type="button"
              onClick={handleSavePolygonClick}
              disabled={draftPoints.length < 3 || isSaving}
              className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-md font-medium cursor-pointer disabled:opacity-50"
            >
              <FontAwesomeIcon icon={faFloppyDisk} className="h-3.5 w-3.5" />
              <span>
                {isSaving
                  ? 'Saving...'
                  : isEditingExistingPolygon
                  ? 'Update Polygon'
                  : 'Save Polygon'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {isDeleteModalOpen && currentPolygon && (
        <div className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-sm font-bold text-destructive flex items-center gap-2">
                <FontAwesomeIcon icon={faTrash} className="h-3.5 w-3.5" />
                <span>Delete Polygon</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsDeleteModalOpen(false);
                  setDeleteConfirmText('');
                }}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <FontAwesomeIcon icon={faXmark} className="h-4 w-4" />
              </button>
            </div>

            <p className="text-muted-foreground leading-relaxed">
              You are about to delete{' '}
              <strong className="text-foreground font-mono">{currentPolygon.name}</strong>. This
              action cannot be undone. Type <strong className="text-destructive font-mono">DELETE</strong>{' '}
              below to confirm.
            </p>

            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder='Type "DELETE" to confirm'
              className="w-full bg-background border border-input rounded-md px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-destructive"
              autoFocus
            />

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setIsDeleteModalOpen(false);
                  setDeleteConfirmText('');
                }}
                className="px-3.5 py-2 rounded-md border border-border bg-background hover:bg-muted text-foreground font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteConfirmText !== 'DELETE' || isDeleting}
                onClick={handleConfirmDeletePolygon}
                className="px-4 py-2 rounded-md bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}