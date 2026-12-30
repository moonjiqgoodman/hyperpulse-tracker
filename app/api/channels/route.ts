import { NextResponse } from 'next/server';
import mysql from 'mysql2/promise';

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'hyperpulse_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

interface ChannelItem {
  name: string;
  device_count: number;
  roles: string[];
}

function normalizeChannel(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).trim();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeRole(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

async function queryDeviceRows(): Promise<any[]> {
  const candidates = [
    'SELECT terminal_id, device_name, channel, mesh_channel, channel_name, mesh_role, transport_type FROM registered_devices',
    'SELECT terminal_id, device_name, channel, mesh_channel, channel_name, mesh_role, transport_type FROM devices',
    'SELECT terminal_id, channel, mesh_role FROM registered_devices',
    'SELECT terminal_id, channel, mesh_role FROM devices',
  ];

  for (const sql of candidates) {
    try {
      const [rows]: any = await pool.query(sql);
      if (Array.isArray(rows)) return rows;
    } catch {
      // Try next schema variant
    }
  }

  return [];
}

export async function GET() {
  try {
    const rows = await queryDeviceRows();

    const channelMap = new Map<
      string,
      { name: string; terminals: Set<string>; roles: Set<string> }
    >();

    for (const row of rows) {
      const ch =
        normalizeChannel(row.channel) ||
        normalizeChannel(row.mesh_channel) ||
        normalizeChannel(row.channel_name);
      if (!ch) continue;

      const key = ch.toLowerCase();
      if (!channelMap.has(key)) {
        channelMap.set(key, {
          name: ch,
          terminals: new Set<string>(),
          roles: new Set<string>(),
        });
      }

      const entry = channelMap.get(key)!;
      if (row.terminal_id) {
        entry.terminals.add(String(row.terminal_id).trim());
      }
      const role = normalizeRole(row.mesh_role);
      if (role) {
        entry.roles.add(role);
      }
    }

    const items: ChannelItem[] = Array.from(channelMap.values())
      .map((entry) => ({
        name: entry.name,
        device_count: entry.terminals.size,
        roles: Array.from(entry.roles).sort(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const channels = items.map((item) => item.name);

    return NextResponse.json(
      {
        status: 'success',
        count: items.length,
        channels,
        data: items,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('GET /api/channels error:', error);
    return NextResponse.json(
      { status: 'error', message: 'Internal Server Error', channels: [], data: [] },
      { status: 500 }
    );
  }
}