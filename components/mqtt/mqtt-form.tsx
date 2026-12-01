'use client';

import React, { useEffect, useState } from 'react';

interface MqttConfig {
  broker_host: string;
  broker_port: number;
  protocol: 'mqtt' | 'mqtts' | 'ws' | 'wss';
  client_id: string;
  username: string;
  password: string;
  telemetry_topic: string;
  qos: number;
  keepalive: number;
  use_tls: boolean;
  is_enabled: boolean;
}

type QosLevel = 0 | 1 | 2;

const DEFAULT_CONFIG: MqttConfig = {
  broker_host: 'localhost',
  broker_port: 1883,
  protocol: 'mqtt',
  client_id: 'hyperpulse-tracker',
  username: '',
  password: '',
  telemetry_topic: 'hyperpulse/+/telemetry',
  qos: 1,
  keepalive: 60,
  use_tls: false,
  is_enabled: true,
};

function normalizeQos(value: unknown): QosLevel {
  const num = Number(value);
  return num === 0 || num === 2 ? num : 1;
}

export default function MqttSettingsForm() {
  const [form, setForm] = useState<MqttConfig>(DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/mqtt-settings')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setForm({
          broker_host: data.broker_host ?? 'localhost',
          broker_port: Number(data.broker_port ?? 1883),
          protocol: data.protocol ?? 'mqtt',
          client_id: data.client_id ?? 'hyperpulse-tracker',
          username: data.username ?? '',
          password: data.password ?? '',
          telemetry_topic: data.telemetry_topic ?? 'hyperpulse/+/telemetry',
          qos: normalizeQos(data.qos ?? 1),
          keepalive: Number(data.keepalive ?? 60),
          use_tls: Boolean(data.use_tls),
          is_enabled: data.is_enabled === undefined ? true : Boolean(data.is_enabled),
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);

    try {
      const res = await fetch('/api/mqtt-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setMessage({ type: 'success', text: 'MQTT settings saved.' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err?.message || 'Failed to save MQTT settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setMessage(null);

    const testDeviceId = form.client_id?.trim() || 'hyperpulse-tracker';
    const rawTopic = (form.telemetry_topic || 'hyperpulse/+/telemetry').trim();
    const publishTopic = rawTopic.includes('+') ? rawTopic.replace('+', testDeviceId) : rawTopic;
    const qos: QosLevel = normalizeQos(form.qos);

    const testPayload = {
      type: 'mqtt_connection_test',
      source: 'hyperpulse-dashboard',
      terminal_id: testDeviceId,
      broker: `${form.protocol}://${form.broker_host}:${form.broker_port}`,
      client_id: form.client_id,
      latitude: 2.9213,
      longitude: 101.6559,
      timestamp: new Date().toISOString(),
    };

    try {
      const res = await fetch('/api/mqtt/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: publishTopic,
          qos,
          payload: testPayload,
          config: form,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setMessage({
        type: 'success',
        text: `Test payload sent to "${publishTopic}" (${form.broker_host}:${form.broker_port}). Check MQTTX Web.`,
      });
    } catch (err: any) {
      setMessage({ type: 'error', text: err?.message || 'Connection / publish test failed.' });
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="py-8 text-center text-xs font-mono text-muted-foreground animate-pulse">
        Loading MQTT settings...
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="w-full space-y-4 text-xs">
      <div className="flex items-center justify-between pb-3 border-b border-border">
        <span className="font-mono text-[11px] text-muted-foreground">
          {form.protocol}://{form.broker_host || 'localhost'}:{form.broker_port}
        </span>

        <label className="flex items-center gap-2 font-mono text-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={form.is_enabled}
            onChange={(e) => setForm({ ...form, is_enabled: e.target.checked })}
            className="rounded border-input cursor-pointer"
          />
          <span>Enabled</span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            Broker Host
          </label>
          <input
            type="text"
            required
            value={form.broker_host}
            onChange={(e) => setForm({ ...form, broker_host: e.target.value })}
            placeholder="broker.example.com or 127.0.0.1"
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            Port
          </label>
          <input
            type="number"
            required
            min={1}
            max={65535}
            value={form.broker_port}
            onChange={(e) => setForm({ ...form, broker_port: Number(e.target.value) })}
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            Protocol
          </label>
          <select
            value={form.protocol}
            onChange={(e) => {
              const nextProto = e.target.value as MqttConfig['protocol'];
              const isTls = nextProto === 'mqtts' || nextProto === 'wss';
              setForm({
                ...form,
                protocol: nextProto,
                use_tls: isTls,
                broker_port: isTls && form.broker_port === 1883 ? 8883 : form.broker_port,
              });
            }}
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono cursor-pointer"
          >
            <option value="mqtt">mqtt (TCP)</option>
            <option value="mqtts">mqtts (TLS)</option>
            <option value="ws">ws (WebSocket)</option>
            <option value="wss">wss (Secure WS)</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            QoS Level
          </label>
          <select
            value={form.qos}
            onChange={(e) => setForm({ ...form, qos: normalizeQos(e.target.value) })}
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono cursor-pointer"
          >
            <option value={0}>0 - At most once</option>
            <option value={1}>1 - At least once</option>
            <option value={2}>2 - Exactly once</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            Keepalive (sec)
          </label>
          <input
            type="number"
            min={5}
            max={3600}
            value={form.keepalive}
            onChange={(e) => setForm({ ...form, keepalive: Number(e.target.value) })}
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            Client ID
          </label>
          <input
            type="text"
            required
            value={form.client_id}
            onChange={(e) => setForm({ ...form, client_id: e.target.value })}
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            Telemetry Topic
          </label>
          <input
            type="text"
            required
            value={form.telemetry_topic}
            onChange={(e) => setForm({ ...form, telemetry_topic: e.target.value })}
            placeholder="hyperpulse/+/telemetry"
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            Username
          </label>
          <input
            type="text"
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
            placeholder="Optional"
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
            Password
          </label>
          <input
            type="password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            placeholder="Optional"
            className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono"
          />
        </div>
      </div>

      <div className="flex items-center gap-2 pt-0.5">
        <input
          id="use_tls"
          type="checkbox"
          checked={form.use_tls}
          onChange={(e) => setForm({ ...form, use_tls: e.target.checked })}
          className="rounded border-input cursor-pointer"
        />
        <label htmlFor="use_tls" className="text-xs font-medium text-foreground cursor-pointer select-none">
          Enable TLS / SSL encryption
        </label>
      </div>

      {message && (
        <div
          className={`p-3 rounded-md text-xs font-medium border ${
            message.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
              : 'bg-destructive/10 text-destructive border-destructive/20'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
        <button
          type="button"
          onClick={handleTestConnection}
          disabled={testing || saving}
          className="px-3.5 py-1.5 rounded-md bg-secondary text-secondary-foreground hover:bg-secondary/80 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
        >
          {testing ? 'Sending Test...' : 'Test Connection'}
        </button>
        <button
          type="submit"
          disabled={saving || testing}
          className="px-4 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save MQTT Settings'}
        </button>
      </div>
    </form>
  );
}