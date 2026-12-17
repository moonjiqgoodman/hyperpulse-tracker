// app/api/auth/qr-login/route.ts
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

const TEMP_EMAIL_REGEX = /^user(\d+)@ipinfra\.com\.my$/i;
const MAX_QR_LIFETIME_MS = 5 * 60 * 1000; // 5 minutes

interface QrTokenPayload {
  email: string;
  exp: number;
  nonce: string;
  type: 'temp-qr';
}

function getSigningSecret(): string {
  return (
    process.env.QR_LOGIN_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.JWT_SECRET ||
    'dev-hyperpulse-qr-secret-change-in-prod'
  );
}

export function signQrToken(payload: QrTokenPayload): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

function verifyQrToken(token: string): { valid: boolean; payload?: QrTokenPayload; reason?: string } {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'Missing QR token.' };
  }

  // Supports both "signedPayload.signature" and legacy base64 JSON payload if needed
  const parts = token.split('.');
  let rawJson = '';

  if (parts.length === 2) {
    const [encodedPayload, providedSig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(encodedPayload)
      .digest('base64url');

    const providedBuf = Buffer.from(providedSig);
    const expectedBuf = Buffer.from(expectedSig);

    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return { valid: false, reason: 'Invalid QR token signature.' };
    }

    rawJson = Buffer.from(encodedPayload, 'base64url').toString('utf8');
  } else {
    try {
      rawJson = Buffer.from(decodeURIComponent(token), 'base64').toString('utf8');
    } catch {
      return { valid: false, reason: 'Malformed QR token.' };
    }
  }

  let parsed: QrTokenPayload;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { valid: false, reason: 'Invalid QR token payload.' };
  }

  if (parsed.type !== 'temp-qr' || !parsed.email || typeof parsed.exp !== 'number') {
    return { valid: false, reason: 'Unsupported QR login token format.' };
  }

  const normalizedEmail = parsed.email.trim().toLowerCase();
  if (!TEMP_EMAIL_REGEX.test(normalizedEmail)) {
    return {
      valid: false,
      reason: 'QR login is only allowed for temporary accounts (user(n)@ipinfra.com.my).',
    };
  }

  const now = Date.now();
  if (now > parsed.exp) {
    return { valid: false, reason: 'This QR code has expired (valid for 5 minutes).' };
  }

  // Guard against tokens claiming a lifetime longer than 5 minutes
  if (parsed.exp - now > MAX_QR_LIFETIME_MS + 5000) {
    return { valid: false, reason: 'Invalid QR expiration window.' };
  }

  return {
    valid: true,
    payload: {
      ...parsed,
      email: normalizedEmail,
    },
  };
}

async function handleQrAuth(token: string) {
  const result = verifyQrToken(token);
  if (!result.valid || !result.payload) {
    return NextResponse.json(
      { success: false, message: result.reason || 'Invalid or expired QR code.' },
      { status: 401 }
    );
  }

  // Optional: If you want to verify against your DB or /api/users before allowing login,
  // query your database here for `result.payload.email`.

  const response = NextResponse.json({
    success: true,
    email: result.payload.email,
    expiresAt: result.payload.exp,
    message: 'Temporary QR login verified.',
  });

  // Set a short-lived HTTP cookie if your middleware/app checks cookies
  response.cookies.set('hyperpulse_temp_session', result.payload.email, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 8, // 8 hours session after valid QR scan
  });

  return response;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    return await handleQrAuth(body?.token);
  } catch {
    return NextResponse.json(
      { success: false, message: 'Invalid request body.' },
      { status: 400 }
    );
  }
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || '';
  return await handleQrAuth(token);
}