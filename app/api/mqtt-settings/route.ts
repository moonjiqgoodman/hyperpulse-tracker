import { NextRequest, NextResponse } from 'next/server';
import mysql from 'mysql2/promise';

const globalForMqttDb = globalThis as unknown as {
  mqttDbPool?: mysql.Pool;
};

function getPool(): mysql.Pool {
  if (!globalForMqttDb.mqttDbPool) {
    globalForMqttDb.mqttDbPool = mysql.createPool({
      host: process.env.DB_HOST || process.env.MYSQL_HOST || 'localhost',
      port: Number(process.env.DB_PORT || process.env.MYSQL_PORT || 3306),
      user: process.env.DB_USER || process.env.MYSQL_USER || 'root',
      password: process.env.DB_PASSWORD ?? process.env.MYSQL_PASSWORD ?? '',
      database: process.env.DB_NAME || process.env.MYSQL_DATABASE || 'hyperpulse_db',
      waitForConnections: true,
      connectionLimit: 3,
      queueLimit: 0,
      idleTimeout: 30000,
    });
  }
  return globalForMqttDb.mqttDbPool;
}

export async function GET() {
  try {
    const pool = getPool();
    const [rows]: any = await pool.query(
      `SELECT
         id,
         broker_host,
         broker_port,
         protocol,
         client_id,
         username,
         password,
         telemetry_topic,
         qos,
         keepalive,
         use_tls,
         is_enabled,
         updated_at
       FROM mqtt_settings
       WHERE id = 1
       LIMIT 1`
    );

    const row = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    return NextResponse.json(
      row || {
        id: 1,
        broker_host: 'localhost',
        broker_port: 1883,
        protocol: 'mqtt',
        client_id: 'hyperpulse-tracker',
        username: '',
        password: '',
        telemetry_topic: 'hyperpulse/+/telemetry',
        qos: 1,
        keepalive: 60,
        use_tls: 0,
        is_enabled: 1,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('GET /api/mqtt-settings error:', error);
    return NextResponse.json({ error: 'Failed to load MQTT settings' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const broker_host = String(body?.broker_host || '').trim();
    const broker_port = Number(body?.broker_port ?? 1883);
    const protocol = ['mqtt', 'mqtts', 'ws', 'wss'].includes(body?.protocol)
      ? body.protocol
      : 'mqtt';
    const client_id = String(body?.client_id || 'hyperpulse-tracker').trim();
    const username = body?.username ? String(body.username).trim() : null;
    const password = body?.password !== undefined && body?.password !== null ? String(body.password) : null;
    const telemetry_topic = String(body?.telemetry_topic || 'hyperpulse/+/telemetry').trim();
    const qos = [0, 1, 2].includes(Number(body?.qos)) ? Number(body.qos) : 1;
    const keepalive = Number(body?.keepalive ?? 60);
    const use_tls = body?.use_tls ? 1 : 0;
    const is_enabled = body?.is_enabled === undefined ? 1 : body.is_enabled ? 1 : 0;

    if (!broker_host || Number.isNaN(broker_port) || broker_port <= 0 || broker_port > 65535) {
      return NextResponse.json(
        { error: 'Valid broker host and port (1-65535) are required.' },
        { status: 400 }
      );
    }

    const pool = getPool();
    await pool.query(
      `INSERT INTO mqtt_settings
         (id, broker_host, broker_port, protocol, client_id, username, password, telemetry_topic, qos, keepalive, use_tls, is_enabled)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         broker_host = VALUES(broker_host),
         broker_port = VALUES(broker_port),
         protocol = VALUES(protocol),
         client_id = VALUES(client_id),
         username = VALUES(username),
         password = VALUES(password),
         telemetry_topic = VALUES(telemetry_topic),
         qos = VALUES(qos),
         keepalive = VALUES(keepalive),
         use_tls = VALUES(use_tls),
         is_enabled = VALUES(is_enabled)`,
      [
        broker_host,
        broker_port,
        protocol,
        client_id,
        username,
        password,
        telemetry_topic,
        qos,
        keepalive,
        use_tls,
        is_enabled,
      ]
    );

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error('POST /api/mqtt-settings error:', error);
    return NextResponse.json({ error: 'Failed to save MQTT settings' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  return POST(req);
}