'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { faServer } from '@fortawesome/free-solid-svg-icons';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import Sidebar from '@/components/sidebar';
import Topbar from '@/components/topbar';
import MqttSettingsForm from '@/components/mqtt/mqtt-form';

interface TelemetryLog {
  id: number;
  terminal_id: string;
  latitude: number;
  longitude: number;
  address: string;
  recorded_at: string;
}

export default function MqttClient() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);
  const [devices, setDevices] = useState<TelemetryLog[]>([]);
  const [selectedDevice, setSelectedDevice] = useState<string | null>(null);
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

  useEffect(() => {
    if (!isAuthenticated) return;

    async function fetchLogs() {
      try {
        const res = await fetch('/api/webhook/myriota');
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data)) {
          setDevices(data);
        }
      } catch (err) {
        console.error('Failed to load telemetry logs:', err);
      }
    }

    fetchLogs();
    const interval = setInterval(fetchLogs, 10000);
    return () => clearInterval(interval);
  }, [isAuthenticated]);

  const handleSelectDevice = (terminalId: string | null) => {
    setSelectedDevice(terminalId);
    router.push('/');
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
        devices={devices}
        selectedDevice={selectedDevice}
        onSelectDevice={handleSelectDevice}
        isOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      <main className="flex-1 h-full overflow-y-auto flex flex-col">
        <Topbar
          pageTitle="MQTT Settings"
          pageIcon={faServer}
          onToggleSidebar={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
        />

        <div className="flex-1 p-4 md:p-6 max-w-4xl w-full mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              MQTT Broker Configuration
            </h2>
          </div>

          <Card className="border-border shadow-none bg-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Broker Connection</CardTitle>
              <CardDescription className="text-xs">
                Configure broker host, port, credentials, and telemetry subscription topic.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <MqttSettingsForm />
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}