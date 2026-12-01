import { NextRequest, NextResponse } from 'next/server';
import mysql from 'mysql2/promise';
import mqtt from 'mqtt';

type QosLevel = 0 | 1 | 2;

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

function normalizeQos(value: unknown): QosLevel {
  const num = Number(value);
  return num === 0 || num === 2 ? num : 1;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const terminalId = String(body?.terminal_id || 'device').trim();
    const payload = body?.payload ?? { Alarm: true };

    // Load saved broker config from MySQL
    const pool = getPool();
    const [rows]: any = await pool.query(
      `SELECT broker_host, broker_port, protocol, client_id, username, password, telemetry_topic, qos, is_enabled
       FROM mqtt_settings
       WHERE id = 1
       LIMIT 1`
    );

    const cfg = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (cfg && !Boolean(cfg.is_enabled)) {
      return NextResponse.json({ skipped: true, reason: 'MQTT integration is disabled' }, { status: 200 });
    }

    const host = cfg?.broker_host || 'broker.emqx.io';
    const port = Number(cfg?.broker_port || 8084);
    const protocol = ['mqtt', 'mqtts', 'ws', 'wss'].includes(cfg?.protocol) ? cfg.protocol : 'wss';
    const rawTopic = String(body?.topic || cfg?.telemetry_topic || 'hyperpulse/+/telemetry').trim();
    const topic = rawTopic.includes('+') ? rawTopic.replace('+', terminalId) : rawTopic;
    const qos: QosLevel = normalizeQos(body?.qos ?? cfg?.qos ?? 1);

    const brokerUrl =
      protocol === 'ws' || protocol === 'wss'
        ? `${protocol}://${host}:${port}/mqtt`
        : `${protocol}://${host}:${port}`;

    await new Promise<void>((resolve, reject) => {
      const client = mqtt.connect(brokerUrl, {
        clientId: `${cfg?.client_id || 'hyperpulse-tracker'}-${Date.now()}`,
        username: cfg?.username || undefined,
        password: cfg?.password || undefined,
        connectTimeout: 4000,
      });

      const timer = setTimeout(() => {
        client.end(true);
        reject(new Error('MQTT publish timeout'));
      }, 5000);

      client.on('connect', () => {
        client.publish(
          topic,
          typeof payload === 'string' ? payload : JSON.stringify(payload),
          { qos },
          (err) => {
            clearTimeout(timer);
            client.end(true);
            if (err) reject(err);
            else resolve();
          }
        );
      });

      client.on('error', (err) => {
        clearTimeout(timer);
        client.end(true);
        reject(err);
      });
    });

    return NextResponse.json({ success: true, topic, payload });
  } catch (err: any) {
    console.error('POST /api/mqtt/publish error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to publish to MQTT broker' },
      { status: 500 }
    );
  }
}