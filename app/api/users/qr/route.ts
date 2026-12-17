import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';

const TEMP_EMAIL_REGEX = /^user(\d+)@ipinfra\.com\.my$/i;
const QR_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body?.email || '').trim().toLowerCase();
    const forceRotate = Boolean(body?.forceRotate);

    if (!TEMP_EMAIL_REGEX.test(email)) {
      return NextResponse.json(
        { success: false, message: 'QR login is only available for temporary accounts.' },
        { status: 400 }
      );
    }

    const [rows]: any = await pool.query(
      'SELECT id, email, qr_expires_at FROM users WHERE LOWER(email) = ? LIMIT 1',
      [email]
    );

    if (!rows || rows.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Temporary account not found.' },
        { status: 404 }
      );
    }

    const now = Date.now();
    const rawExpiry = rows[0].qr_expires_at;
    const existingMs = rawExpiry ? new Date(rawExpiry).getTime() : 0;

    if (!forceRotate && existingMs > now) {
      return NextResponse.json({
        success: true,
        email,
        expiresAt: existingMs,
        rotated: false,
      });
    }

    const nextExpiresAt = now + QR_TTL_MS;
    await pool.query(
      'UPDATE users SET qr_expires_at = ? WHERE id = ?',
      [new Date(nextExpiresAt), rows[0].id]
    );

    return NextResponse.json({
      success: true,
      email,
      expiresAt: nextExpiresAt,
      rotated: true,
    });
  } catch (error) {
    console.error('Failed to sync temporary QR expiry:', error);
    return NextResponse.json(
      { success: false, message: 'Internal Server Error' },
      { status: 500 }
    );
  }
}