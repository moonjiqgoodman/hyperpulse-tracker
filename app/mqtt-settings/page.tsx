import type { Metadata } from 'next';
import MqttClient from '@/components/mqtt/mqtt-client';

export const metadata: Metadata = {
  title: 'MQTT Settings',
  description: 'Configure MQTT broker connection and telemetry settings.',
};

export default function MqttSettingsPage() {
  return <MqttClient />;
}