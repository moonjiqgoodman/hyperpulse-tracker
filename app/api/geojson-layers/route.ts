import { NextRequest, NextResponse } from 'next/server';
import mysql from 'mysql2/promise';

const globalForDb = globalThis as unknown as {
  polygonDbPool?: mysql.Pool;
};

function getPool(): mysql.Pool {
  if (!globalForDb.polygonDbPool) {
    globalForDb.polygonDbPool = mysql.createPool({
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
  return globalForDb.polygonDbPool;
}

export async function GET() {
  try {
    const pool = getPool();
    const [rows] = await pool.query(
      `SELECT
         id,
         name,
         category,
         description,
         coordinates_json,
         geojson_data,
         stroke_color,
         fill_color,
         fill_opacity,
         is_visible,
         created_at,
         updated_at
       FROM geojson_polygons
       WHERE is_visible = 1
       ORDER BY id DESC`
    );

    return NextResponse.json(rows, { status: 200 });
  } catch (error) {
    console.error('GET /api/geojson-layers error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch polygon records' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const name = String(body?.name || '').trim();
    const category = String(body?.category || 'zone').trim();
    const description = body?.description ? String(body.description).trim() : null;
    const points = Array.isArray(body?.points) ? body.points : [];
    const geojson = body?.geojson;
    const strokeColor = String(body?.stroke_color || '#2563eb').trim();
    const fillColor = String(body?.fill_color || '#3b82f6').trim();
    const fillOpacity =
      body?.fill_opacity !== undefined && !isNaN(Number(body.fill_opacity))
        ? Math.max(0, Math.min(1, Number(body.fill_opacity)))
        : 0.25;

    if (!name || points.length < 3 || !geojson) {
      return NextResponse.json(
        { error: 'Name, at least 3 coordinate points, and polygon geometry are required.' },
        { status: 400 }
      );
    }

    const pool = getPool();
    const [result]: any = await pool.query(
      `INSERT INTO geojson_polygons
         (name, category, description, coordinates_json, geojson_data, stroke_color, fill_color, fill_opacity, is_visible)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        name,
        category,
        description,
        JSON.stringify(points),
        JSON.stringify(geojson),
        strokeColor,
        fillColor,
        fillOpacity,
      ]
    );

    return NextResponse.json(
      {
        id: result.insertId,
        name,
        category,
        description,
        coordinates_json: points,
        geojson_data: geojson,
        stroke_color: strokeColor,
        fill_color: fillColor,
        fill_opacity: fillOpacity,
        is_visible: 1,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('POST /api/geojson-layers error:', error);
    return NextResponse.json(
      { error: 'Failed to save polygon record' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const pool = getPool();
  const conn = await pool.getConnection();

  try {
    const body = await req.json();
    const rawId = body?.id;
    const id = Number(rawId);

    if (rawId === undefined || rawId === null || rawId === '' || Number.isNaN(id)) {
      return NextResponse.json({ error: 'Valid Polygon ID is required.' }, { status: 400 });
    }

    // Set Active only mode
    if (body?.set_active === true) {
      await conn.beginTransaction();
      await conn.query('UPDATE geojson_polygons SET is_active = 0');
      const [upd]: any = await conn.query(
        'UPDATE geojson_polygons SET is_active = 1 WHERE id = ?',
        [id]
      );
      await conn.commit();

      if (upd.affectedRows === 0) {
        return NextResponse.json({ error: 'Polygon not found.' }, { status: 404 });
      }

      return NextResponse.json({ success: true, id, is_active: 1 }, { status: 200 });
    }

    const name = String(body?.name || '').trim();
    const category = String(body?.category || 'green-area').trim();
    const description = body?.description ? String(body.description).trim() : null;
    const points = Array.isArray(body?.points) ? body.points : [];
    const geojson = body?.geojson;
    const strokeColor = String(body?.stroke_color || '#16a34a').trim();
    const fillColor = String(body?.fill_color || '#22c55e').trim();
    const fillOpacity =
      body?.fill_opacity !== undefined && !isNaN(Number(body.fill_opacity))
        ? Math.max(0, Math.min(1, Number(body.fill_opacity)))
        : 0.25;

    if (!name || points.length < 3 || !geojson) {
      return NextResponse.json(
        { error: 'Polygon ID, name, at least 3 points, and geometry are required.' },
        { status: 400 }
      );
    }

    await conn.beginTransaction();

    if (body?.is_active) {
      await conn.query('UPDATE geojson_polygons SET is_active = 0');
    }

    await conn.query(
      `UPDATE geojson_polygons
       SET name = ?,
           category = ?,
           description = ?,
           coordinates_json = ?,
           geojson_data = ?,
           stroke_color = ?,
           fill_color = ?,
           fill_opacity = ?
           ${body?.is_active ? ', is_active = 1' : ''}
       WHERE id = ?`,
      [
        name,
        category,
        description,
        JSON.stringify(points),
        JSON.stringify(geojson),
        strokeColor,
        fillColor,
        fillOpacity,
        id,
      ]
    );

    await conn.commit();

    return NextResponse.json({ success: true, id }, { status: 200 });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('PUT /api/geojson-layers error:', error);
    return NextResponse.json(
      { error: 'Failed to update polygon record' },
      { status: 500 }
    );
  } finally {
    conn.release();
  }
}