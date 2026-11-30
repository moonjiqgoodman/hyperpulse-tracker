'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { faTree } from '@fortawesome/free-solid-svg-icons';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import Sidebar from '@/components/sidebar';
import Topbar from '@/components/topbar';
import type { PolygonLayerItem, LatLngPoint } from '@/components/map/geosjson-map';

const GeosjsonMap = dynamic(() => import('@/components/map/geosjson-map'), {
  ssr: false,
  loading: () => (
    <div className="h-[480px] w-full flex items-center justify-center bg-muted rounded-xl text-muted-foreground text-xs font-mono">
      Loading green area zone map...
    </div>
  ),
});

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

export default function GeosjsonMapClient() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);
  const [layers, setLayers] = useState<PolygonLayerItem[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | number | null>(null);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const router = useRouter();

  useEffect(() => {
    const auth = localStorage.getItem('isAuthenticated');
    if (!auth) {
      router.push('/login');
    } else {
      setIsAuthenticated(true);
    }
    setIsCheckingAuth(false);
  }, [router]);

  const fetchPolygons = async () => {
    try {
      const res = await fetch('/api/geojson-layers');
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data) ? data : data?.data || [];

      const mapped: PolygonLayerItem[] = list
        .filter((row: any) => row.is_visible === undefined || Boolean(row.is_visible))
        .map((row: any) => {
          const parsedCoords = parseJsonSafe(row.coordinates_json ?? row.points);
          return {
            id: row.id,
            name: row.name,
            category: row.category,
            description: row.description,
            points: Array.isArray(parsedCoords) ? parsedCoords : [],
            geojson: parseJsonSafe(row.geojson_data ?? row.geojson),
            strokeColor: row.stroke_color ?? row.strokeColor ?? '#2563eb',
            fillColor: row.fill_color ?? row.fillColor ?? '#3b82f6',
            fillOpacity:
              row.fill_opacity !== undefined
                ? Number(row.fill_opacity)
                : row.fillOpacity !== undefined
                ? Number(row.fillOpacity)
                : 0.25,
          };
        })
        .filter((item: PolygonLayerItem) => Boolean(item.geojson));

      setLayers(mapped);
    } catch (err) {
      console.error('Failed to load polygon data:', err);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    fetchPolygons();
  }, [isAuthenticated]);

  const handleSavePolygon = async (payload: {
    name: string;
    category: string;
    description: string;
    points: LatLngPoint[];
    geojson: any;
    stroke_color: string;
    fill_color: string;
    fill_opacity: number;
  }) => {
    const res = await fetch('/api/geojson-layers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      return false;
    }

    await fetchPolygons();
    return true;
  };

  if (isCheckingAuth || !isAuthenticated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-foreground font-sans">
        <p className="text-xs font-mono text-muted-foreground animate-pulse">Verifying session...</p>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground font-sans">
      <Sidebar
        devices={[]}
        selectedDevice={null}
        onSelectDevice={() => {}}
        isOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      <main className="flex-1 h-full overflow-y-auto flex flex-col">
        <Topbar
          pageTitle="Green Area Zone"
          pageIcon={faTree}
          onToggleSidebar={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
        />

        <div className="flex-1 p-6 md:p-8 pt-6 space-y-4">
          <div className="flex items-center justify-between space-y-2">
            <h2 className="text-2xl font-bold tracking-tight">Green Area Zone</h2>
          </div>

          <Card className="border-border shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-semibold">Green Area Zone Boundary</CardTitle>
              <CardDescription className="text-xs">
                Tick coordinates on the map where the green area zone should be placed, adjust points, and save.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <GeosjsonMap
                layers={layers}
                apiEndpoint="/api/geojson-layers"
                selectedLayerId={selectedLayerId}
                onSelectLayer={setSelectedLayerId}
                onSavePolygon={handleSavePolygon}
              />
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}