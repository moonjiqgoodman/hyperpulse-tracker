import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';

const ALLOWED_MESH_ROLES = new Set([
  'CLIENT',
  'CLIENT_MUTE',
  'ROUTER',
  'ROUTER_CLIENT',
  'REPEATER',
  'TRACKER',
  'SENSOR',
  'TAK',
  'TAK_TRACKER',
]);

function normalizeTransportType(raw: unknown, terminalId: string): 'meshtastic' | 'satellite' {
  const cleaned = String(raw ?? '').trim().toLowerCase();
  if (cleaned === 'meshtastic') return 'meshtastic';
  if (cleaned === 'satellite') return 'satellite';
  return terminalId.startsWith('!') ? 'meshtastic' : 'satellite';
}

function normalizeMeshRole(raw: unknown): string {
  const cleaned = String(raw ?? '').trim().toUpperCase();
  return ALLOWED_MESH_ROLES.has(cleaned) ? cleaned : 'CLIENT';
}

export async function GET() {
  try {
    const [devices]: any = await pool.query('SELECT * FROM devices ORDER BY created_at DESC');
    const [logs]: any = await pool.query('SELECT DISTINCT terminal_id FROM telemetry_logs');

    return NextResponse.json({
      registered: devices,
      telemetryTerminals: logs.map((l: any) => l.terminal_id),
    });
  } catch (error) {
    console.error('Failed to fetch device registry:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const terminalId = String(body?.terminal_id ?? '').trim();
    const deviceName = String(body?.device_name ?? '').trim();

    if (!terminalId || !deviceName) {
      return NextResponse.json(
        { success: false, message: 'Terminal ID and Device Name are required' },
        { status: 400 }
      );
    }

    const transportType = normalizeTransportType(body?.transport_type, terminalId);
    const isMesh = transportType === 'meshtastic';

    const hasMeshRoleField =
      body?.mesh_role !== undefined && body?.mesh_role !== null && String(body.mesh_role).trim() !== '';
    const meshRole = isMesh ? normalizeMeshRole(body?.mesh_role) : null;

    const hasChannelField =
      body?.channel_name !== undefined &&
      body?.channel_name !== null &&
      String(body.channel_name).trim() !== '';
    const channelName = isMesh
      ? String(body?.channel_name ?? '').trim() || null
      : null;

    await pool.query(
      `INSERT INTO devices (
         terminal_id,
         device_name,
         transport_type,
         mesh_role,
         channel_name
       ) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         device_name = VALUES(device_name),
         transport_type = VALUES(transport_type),
         mesh_role = CASE
           WHEN VALUES(transport_type) = 'meshtastic' THEN COALESCE(
             NULLIF(TRIM(VALUES(mesh_role)), ''),
             ${hasMeshRoleField ? 'VALUES(mesh_role)' : 'mesh_role'},
             'CLIENT'
           )
           ELSE NULL
         END,
         channel_name = CASE
           WHEN VALUES(transport_type) = 'meshtastic' THEN COALESCE(
             NULLIF(TRIM(VALUES(channel_name)), ''),
             ${hasChannelField ? 'VALUES(channel_name)' : 'channel_name'}
           )
           ELSE NULL
         END`,
      [terminalId, deviceName, transportType, meshRole, channelName]
    );

    return NextResponse.json({
      success: true,
      message: 'Device successfully registered',
      device: {
        terminal_id: terminalId,
        device_name: deviceName,
        transport_type: transportType,
        mesh_role: meshRole,
        channel_name: channelName,
      },
    });
  } catch (error) {
    console.error('Failed to register device:', error);
    return NextResponse.json({ success: false, message: 'Internal Server Error' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const terminal_id = searchParams.get('terminal_id');

    if (!terminal_id) {
      return NextResponse.json({ success: false, message: 'Terminal ID is required' }, { status: 400 });
    }

    await pool.query('DELETE FROM devices WHERE terminal_id = ?', [terminal_id]);

    return NextResponse.json({ success: true, message: 'Device unregistered successfully' });
  } catch (error) {
    console.error('Failed to delete device registration:', error);
    return NextResponse.json({ success: false, message: 'Internal Server Error' }, { status: 500 });
  }
}