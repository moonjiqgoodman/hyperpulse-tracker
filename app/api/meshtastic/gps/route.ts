import { NextRequest, NextResponse } from 'next/server';
import mysql from 'mysql2/promise';
import mqtt from 'mqtt';

type QosLevel = 0 | 1 | 2;

const TABLE_NAME = 'telemetry_logs';

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'hyperpulse_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

const globalForAlarm = globalThis as unknown as {
  lastBgAlarmState?: Record<string, boolean>;
};
const lastBgAlarmState = globalForAlarm.lastBgAlarmState ?? (globalForAlarm.lastBgAlarmState = {});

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
      (f: any) => f?.geometry?.type === 'Polygon' || f?.geometry?.type === 'MultiPolygon'
    );
    if (feat?.geometry?.type === 'Polygon') coords = feat.geometry.coordinates?.[0];
    else if (feat?.geometry?.type === 'MultiPolygon') coords = feat.geometry.coordinates?.[0]?.[0];
  } else if (parsed.type === 'Feature') {
    if (parsed.geometry?.type === 'Polygon') coords = parsed.geometry.coordinates?.[0];
    else if (parsed.geometry?.type === 'MultiPolygon') coords = parsed.geometry.coordinates?.[0]?.[0];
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

function normalizeQos(value: unknown): QosLevel {
  const num = Number(value);
  return num === 0 || num === 2 ? num : 1;
}

async function getActiveZoneRing(): Promise<[number, number][]> {
  try {
    const [rows]: any = await pool.query(
      `SELECT geojson_data
       FROM geojson_layers
       WHERE (is_visible IS NULL OR is_visible = 1)
       ORDER BY is_active DESC, id ASC
       LIMIT 1`
    );
    if (!Array.isArray(rows) || rows.length === 0) return [];
    return extractPolygonRingLatLng(rows[0]?.geojson_data);
  } catch (err) {
    console.error('Failed to load active GeoJSON zone for geofence check:', err);
    return [];
  }
}

async function publishAlarmMqtt(terminalId: string, alarmOn: boolean) {
  try {
    const [rows]: any = await pool.query(
      `SELECT broker_host, broker_port, protocol, client_id, username, password, telemetry_topic, qos, is_enabled
       FROM mqtt_settings
       WHERE id = 1
       LIMIT 1`
    );

    const cfg = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!cfg || !Boolean(cfg.is_enabled)) return;

    const host = cfg.broker_host || 'broker.emqx.io';
    const port = Number(cfg.broker_port || 8084);
    const protocol = ['mqtt', 'mqtts', 'ws', 'wss'].includes(cfg.protocol) ? cfg.protocol : 'wss';
    const rawTopic = String(cfg.telemetry_topic || 'hyperpulse/+/telemetry').trim();
    const topic = rawTopic.includes('+') ? rawTopic.replace('+', terminalId) : rawTopic;
    const qos: QosLevel = normalizeQos(cfg.qos ?? 1);
    const payload = JSON.stringify({ Alarm: alarmOn });

    const brokerUrl =
      protocol === 'ws' || protocol === 'wss'
        ? `${protocol}://${host}:${port}/mqtt`
        : `${protocol}://${host}:${port}`;

    await new Promise<void>((resolve, reject) => {
      const client = mqtt.connect(brokerUrl, {
        clientId: `${cfg.client_id || 'hyperpulse-bg'}-${Date.now()}`,
        username: cfg.username || undefined,
        password: cfg.password || undefined,
        connectTimeout: 4000,
      });

      const timer = setTimeout(() => {
        client.end(true);
        reject(new Error('Background MQTT publish timeout'));
      }, 5000);

      client.on('connect', () => {
        client.publish(topic, payload, { qos }, (err) => {
          clearTimeout(timer);
          client.end(true);
          if (err) reject(err);
          else resolve();
        });
      });

      client.on('error', (err) => {
        clearTimeout(timer);
        client.end(true);
        reject(err);
      });
    });
  } catch (err) {
    console.error('Background MQTT alarm publish error:', err);
  }
}

async function getAddressFromCoords(lat: number, lng: number) {
  if (lat === 0 && lng === 0) return 'Unknown Location';
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
      { headers: { 'User-Agent': 'MyriotaAssetHawkTracker/1.0' } }
    );
    const data = await response.json();
    return data.display_name || 'Address not found';
  } catch {
    return 'Address lookup failed';
  }
}

function formatToMytSqlString(ms: number) {
  const date = new Date(ms);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(/(\d{2})\/(\d{2})\/(\d{4}), (\d{2}):(\d{2}):(\d{2})/, '$3-$2-$1 $4:$5:$6');
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const terminalId = searchParams.get('terminal_id')?.trim();
    const rawLimit = Number(searchParams.get('limit') || '200');
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 1000)
      : 200;

    let sql = `
      SELECT
        id,
        terminal_id,
        latitude,
        longitude,
        elevation,
        temperature,
        battery_voltage,
        reason,
        reason_description,
        address,
        recorded_at,
        timestamp_my
      FROM ${TABLE_NAME}
    `;
    const params: any[] = [];

    if (terminalId) {
      sql += ` WHERE terminal_id = ?`;
      params.push(terminalId);
    }

    sql += ` ORDER BY COALESCE(recorded_at, timestamp_my) DESC, id DESC LIMIT ?`;
    params.push(limit);

    const [rows]: any = await pool.query(sql, params);

    return NextResponse.json(
      {
        status: 'success',
        count: Array.isArray(rows) ? rows.length : 0,
        data: Array.isArray(rows) ? rows : [],
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Meshtastic GPS fetch error:', error);
    return NextResponse.json(
      { status: 'error', message: 'Internal Server Error' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const apiKey = request.headers.get('x-api-key');
    if (
      process.env.MESHTASTIC_INGEST_API_KEY &&
      apiKey !== process.env.MESHTASTIC_INGEST_API_KEY
    ) {
      return NextResponse.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const terminalId = String(body.from_id || body.terminal_id || '').trim();
    const lat = Number(body.latitude);
    const lng = Number(body.longitude);

    if (!terminalId || Number.isNaN(lat) || Number.isNaN(lng) || (lat === 0 && lng === 0)) {
      return NextResponse.json(
        { status: 'error', message: 'Invalid or zero GPS coordinates' },
        { status: 400 }
      );
    }

    const elevation =
      body.altitude !== undefined && body.altitude !== null
        ? Number(body.altitude)
        : body.elevation !== undefined && body.elevation !== null
        ? Number(body.elevation)
        : null;

    const currentAddress = await getAddressFromCoords(lat, lng);

    const parsedGpsMs = body.timestamp ? new Date(body.timestamp).getTime() : Date.now();
    const gpsEpochMs = Number.isFinite(parsedGpsMs) && parsedGpsMs > 0 ? parsedGpsMs : Date.now();
    const serverEpochMs = Date.now();

    const recordedAtMyt = formatToMytSqlString(gpsEpochMs);
    const timestampMy = formatToMytSqlString(serverEpochMs);

    const query = `
      INSERT INTO ${TABLE_NAME} (
        terminal_id,
        latitude,
        longitude,
        elevation,
        temperature,
        battery_voltage,
        reason,
        reason_description,
        address,
        recorded_at,
        timestamp_my
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    await pool.execute(query, [
      terminalId,
      lat,
      lng,
      elevation,
      null,
      null,
      null,
      null,
      currentAddress,
      recordedAtMyt,
      timestampMy,
    ]);

    const ring = await getActiveZoneRing();
    if (ring.length >= 3) {
      const isOutside = !isPointInPolygon(lat, lng, ring);
      const prevState = lastBgAlarmState[terminalId];

      if (prevState !== isOutside && !(prevState === undefined && !isOutside)) {
        lastBgAlarmState[terminalId] = isOutside;
        await publishAlarmMqtt(terminalId, isOutside);
      } else if (prevState === undefined) {
        lastBgAlarmState[terminalId] = false;
      }
    }

    return NextResponse.json(
      {
        status: 'success',
        table: TABLE_NAME,
        terminalId,
        latitude: lat,
        longitude: lng,
        elevation,
        recordedAt: recordedAtMyt,
        timestampMy,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Meshtastic GPS save error:', error);
    return NextResponse.json(
      { status: 'error', message: 'Internal Server Error' },
      { status: 500 }
    );
  }
}