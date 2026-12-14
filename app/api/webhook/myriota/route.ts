import { NextResponse } from 'next/server';
import mysql from 'mysql2/promise';
import mqtt from 'mqtt';

type QosLevel = 0 | 1 | 2;

const TABLE_NAME = 'telemetry_logs';

const REASON_DESCRIPTIONS: Record<number, string> = {
  0: 'The first message sent after boot. Triggered ~60 seconds after startup.',
  1: 'Stationary interval elapsed: the device has been stationary for the configured stationary interval.',
  2: 'Movement started: the device was stationary, and movement has now been detected.',
  3: 'Movement stopped: the device was in motion and has since stopped.',
  4: 'Movement interval elapsed: The device was in motion and remains in motion.',
  5: 'Reserved for future use.',
  6: 'The device has been tampered with. Sent once when tamper is first detected.',
  7: 'Alert interval elapsed: an ongoing report while the device remains in the alerted state.',
};

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'hyperpulse_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

const VALID_CERT_URL =
  process.env.MYRIOTA_CERT_URL ||
  'https://security.myriota.com/data-13f7751f3c5df569a6c9c42a9ce73a8a.crt';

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

function parseReasonCode(rawReason: any): number | null {
  if (rawReason === undefined || rawReason === null || rawReason === '') return null;
  const num = Number(rawReason);
  if (!Number.isInteger(num) || num < 0) return null;
  return num;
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

    console.log(`Background MQTT alarm published -> Topic: ${topic}, Payload: ${payload}`);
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
  } catch (error) {
    return 'Address lookup failed';
  }
}

export async function POST(request: Request) {
  try {
    const payload = await request.json();
    console.log('REC Payload:', JSON.stringify(payload, null, 2));

    // 1. Strict Certificate URL Validation
    if (payload.CertificateUrl !== VALID_CERT_URL) {
      console.warn(
        `[Security Warning] Rejected payload with invalid or missing CertificateUrl: ${payload.CertificateUrl}`
      );
      return NextResponse.json(
        { status: 'error', message: 'Invalid or unauthorized CertificateUrl' },
        { status: 403 }
      );
    }

    let parsedData = payload;

    if (parsedData.Data && typeof parsedData.Data === 'string') {
      try {
        parsedData = JSON.parse(parsedData.Data);
      } catch (e) {
        // Keep raw payload if Data is not valid JSON
      }
    }

    const packet = parsedData.Packets?.[0] || parsedData;

    const terminalId =
      packet.TerminalId ||
      packet.terminal_id ||
      parsedData.TerminalId ||
      parsedData.terminal_id ||
      payload.TerminalId ||
      'UNKNOWN_ASSET';

    let innerVal = packet.Value || packet.Data || packet.message || packet;
    if (typeof innerVal === 'string') {
      try {
        innerVal = JSON.parse(innerVal);
      } catch (e) {
        // Keep string if not JSON
      }
    }

    const dataObj = Array.isArray(innerVal)
      ? innerVal[0]
      : Array.isArray(packet.Data)
      ? packet.Data[0]
      : innerVal;

    const lat = parseFloat(dataObj?.latitude || dataObj?.lat || 0);
    const lng = parseFloat(dataObj?.longitude || dataObj?.lng || dataObj?.lon || 0);
    const elevation =
      dataObj?.elevation !== undefined && dataObj?.elevation !== null
        ? parseFloat(dataObj.elevation)
        : null;
    const temperature =
      dataObj?.temperature !== undefined && dataObj?.temperature !== null
        ? parseFloat(dataObj.temperature)
        : null;
    const batteryVoltage =
      dataObj?.battery_voltage !== undefined && dataObj?.battery_voltage !== null
        ? parseFloat(dataObj.battery_voltage)
        : null;

    const rawReason =
      dataObj?.reason ??
      dataObj?.Reason ??
      packet?.Reason ??
      packet?.reason ??
      parsedData?.Reason ??
      parsedData?.reason ??
      null;
    const reason = parseReasonCode(rawReason);
    const reasonDescription =
      reason !== null ? REASON_DESCRIPTIONS[reason] || `Unknown reason (${reason})` : null;

    const currentAddress = await getAddressFromCoords(lat, lng);

    const gpsTimeSec = dataObj?.time;
    const serverTimestampMs = packet.Timestamp || Date.now();

    const gpsEpochMs = gpsTimeSec ? Number(gpsTimeSec) * 1000 : Number(serverTimestampMs);
    const serverEpochMs = Number(serverTimestampMs);

    const formatToMytSqlString = (ms: number) => {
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
    };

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
      temperature,
      batteryVoltage,
      reason,
      reasonDescription,
      currentAddress,
      recordedAtMyt,
      timestampMy,
    ]);

    console.log(
      `DB saved to ${TABLE_NAME} for ${terminalId} -> Lat: ${lat}, Lng: ${lng}, Reason: ${reason}, GPS Time (MYT): ${recordedAtMyt}, Server Time (MYT): ${timestampMy}`
    );

    // Background Geofence Check -> MQTT Siren Alarm
    if (!(lat === 0 && lng === 0) && !isNaN(lat) && !isNaN(lng)) {
      const ring = await getActiveZoneRing();
      if (ring.length >= 3) {
        const isOutside = !isPointInPolygon(lat, lng, ring);
        const key = String(terminalId).trim();
        const prevState = lastBgAlarmState[key];

        if (prevState !== isOutside && !(prevState === undefined && !isOutside)) {
          lastBgAlarmState[key] = isOutside;
          await publishAlarmMqtt(key, isOutside);
        } else if (prevState === undefined) {
          lastBgAlarmState[key] = false;
        }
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
        temperature,
        batteryVoltage,
        reason,
        reasonDescription,
        recordedAt: recordedAtMyt,
        timestampMy,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Database save error:', error);
    return NextResponse.json(
      { status: 'error', message: 'Internal Server Error' },
      { status: 500 }
    );
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const terminalId = searchParams.get('terminal_id');

    if (terminalId) {
      const [rows] = await pool.execute(
        `SELECT * FROM ${TABLE_NAME}
         WHERE terminal_id = ?
           AND latitude <> 0
           AND longitude <> 0
         ORDER BY id ASC`,
        [terminalId]
      );
      return NextResponse.json(rows, { status: 200 });
    }

    const [rows] = await pool.execute(
      `SELECT * FROM ${TABLE_NAME}
       WHERE latitude <> 0
         AND longitude <> 0
       ORDER BY id ASC`
    );
    return NextResponse.json(rows, { status: 200 });
  } catch (error) {
    console.error('Database fetch error:', error);
    return NextResponse.json({ error: 'Failed to fetch history' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const terminalId = searchParams.get('terminal_id');

    if (!terminalId) {
      return NextResponse.json({ error: 'Missing terminal_id' }, { status: 400 });
    }

    await pool.execute(`DELETE FROM ${TABLE_NAME} WHERE terminal_id = ?`, [terminalId]);
    return NextResponse.json(
      { status: 'success', message: `Deleted logs for ${terminalId} from ${TABLE_NAME}` },
      { status: 200 }
    );
  } catch (error) {
    console.error('Database delete error:', error);
    return NextResponse.json({ error: 'Failed to delete telemetry logs' }, { status: 500 });
  }
}