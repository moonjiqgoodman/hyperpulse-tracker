'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faUsers,
  faUserPlus,
  faKey,
  faTrash,
  faCheckCircle,
  faExclamationTriangle,
  faSun,
  faMoon,
  faRightFromBracket,
  faShareNodes,
  faCopy,
  faShieldHalved,
  faBars,
  faChevronDown,
  faUserCircle,
  faQrcode,
  faRotateRight,
  faClock,
  faXmark,
  faBan,
} from '@fortawesome/free-solid-svg-icons';
import Sidebar from '@/components/sidebar';

interface UserAccount {
  id: number;
  email: string;
  created_at: string;
  qr_expires_at?: string | null;
}

interface TelemetryLog {
  id: number;
  terminal_id: string;
  latitude: number;
  longitude: number;
  address: string;
  recorded_at: string;
}

const QR_TTL_SECONDS = 300; // 5 minutes
const TEMP_EMAIL_REGEX = /^user(\d+)@ipinfra\.com\.my$/i;

function isTemporaryAccount(email: string | null | undefined): boolean {
  if (!email) return false;
  return TEMP_EMAIL_REGEX.test(email.trim());
}

function generateRandomPassword(length = 12): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const array = new Uint32Array(length);
  crypto.getRandomValues(array);
  return Array.from(array, (val) => chars[val % chars.length]).join('');
}

function createQrPayload(userEmail: string, expiresAtMs: number): string {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const token = btoa(
    JSON.stringify({
      email: userEmail,
      exp: expiresAtMs,
      nonce,
      type: 'temp-qr',
    })
  );
  return `${origin}/login?qr=${encodeURIComponent(token)}`;
}

export default function UserManagementPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [telemetryLogs, setTelemetryLogs] = useState<TelemetryLog[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Account creation mode: 'standard' (no QR) | 'temporary' (user(n)@ipinfra.com.my + 5-min QR)
  const [accountMode, setAccountMode] = useState<'standard' | 'temporary'>('standard');

  // New User Form State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // Modal / Feedback State
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [tempCredentials, setTempCredentials] = useState<{
    email: string;
    pass: string;
    isTemporary: boolean;
  } | null>(null);

  // Active QR Modal State (synced with DB via /api/users/qr)
  const [qrModalUser, setQrModalUser] = useState<string | null>(null);
  const [qrExpiresAt, setQrExpiresAt] = useState<number>(0);
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number>(QR_TTL_SECONDS);
  const [qrValue, setQrValue] = useState<string>('');
  const [qrSyncing, setQrSyncing] = useState<boolean>(false);

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [isProfileDropdownOpen, setIsProfileDropdownOpen] = useState<boolean>(false);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  const isCurrentUserTemp = isTemporaryAccount(currentUserEmail);

  const getNextTempEmail = (existingUsers: UserAccount[]) => {
    let maxNum = 0;
    existingUsers.forEach((u) => {
      const match = u.email.trim().match(TEMP_EMAIL_REGEX);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNum) {
          maxNum = num;
        }
      }
    });
    return `user${maxNum + 1}@ipinfra.com.my`;
  };

  useEffect(() => {
    const auth = localStorage.getItem('isAuthenticated');
    const userEmail = localStorage.getItem('userEmail');
    if (!auth) {
      router.push('/login');
    } else {
      setIsAuthenticated(true);
      if (userEmail) setCurrentUserEmail(userEmail);
    }
  }, [router]);

  useEffect(() => {
    const root = document.documentElement;
    if (root.classList.contains('light')) {
      setIsDarkMode(false);
    } else {
      setIsDarkMode(true);
      root.classList.add('dark');
    }
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsProfileDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch existing DB expiry if still valid, or rotate in DB when expired / forceRotate = true
  const syncTemporaryQr = async (targetEmail: string, forceRotate = false) => {
    const normalized = targetEmail.trim().toLowerCase();
    if (!isTemporaryAccount(normalized) || isCurrentUserTemp) return;

    setQrModalUser(normalized);
    setQrSyncing(true);

    try {
      const res = await fetch('/api/users/qr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalized, forceRotate }),
      });
      const data = await res.json();

      if (res.ok && data.success && data.expiresAt) {
        const expiresMs = Number(data.expiresAt);
        const remaining = Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000));
        setQrExpiresAt(expiresMs);
        setQrSecondsLeft(remaining);
        setQrValue(createQrPayload(normalized, expiresMs));
        return;
      }
    } catch (err) {
      console.error('Failed to sync QR expiry from server:', err);
    } finally {
      setQrSyncing(false);
    }

    const fallbackExpiresAt = Date.now() + QR_TTL_SECONDS * 1000;
    setQrExpiresAt(fallbackExpiresAt);
    setQrSecondsLeft(QR_TTL_SECONDS);
    setQrValue(createQrPayload(normalized, fallbackExpiresAt));
  };

  // Tick down every second while modal is open; rotate in DB when reaching 0
  useEffect(() => {
    if (!qrModalUser || !qrExpiresAt || isCurrentUserTemp) return;

    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((qrExpiresAt - Date.now()) / 1000));
      setQrSecondsLeft(remaining);

      if (remaining <= 0) {
        clearInterval(interval);
        syncTemporaryQr(qrModalUser, true);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [qrModalUser, qrExpiresAt, isCurrentUserTemp]);

  const toggleTheme = () => {
    const root = document.documentElement;
    if (isDarkMode) {
      root.classList.remove('dark');
      root.classList.add('light');
      setIsDarkMode(false);
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
      setIsDarkMode(true);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('isAuthenticated');
    localStorage.removeItem('userEmail');
    router.push('/login');
  };

  const fetchData = async () => {
    const activeEmail = currentUserEmail ?? localStorage.getItem('userEmail');
    const tempSession = isTemporaryAccount(activeEmail);

    try {
      if (tempSession) {
        setUsers([]);
      } else {
        const res = await fetch('/api/users');
        if (res.ok) {
          const data = await res.json();
          setUsers(data.users || []);
        }
      }

      const logRes = await fetch('/api/webhook/myriota');
      const logData = await logRes.json();
      if (Array.isArray(logData)) {
        setTelemetryLogs(logData);
      }
    } catch (err) {
      console.error('Failed to fetch data', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    fetchData();
  }, [isAuthenticated, currentUserEmail]);

  const handleSelectMode = (mode: 'standard' | 'temporary') => {
    if (isCurrentUserTemp) return;
    setAccountMode(mode);
    setMessage(null);
    if (mode === 'temporary') {
      setEmail(getNextTempEmail(users));
      setPassword(generateRandomPassword(12));
    } else {
      setEmail('');
      setPassword('');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCurrentUserTemp) {
      setMessage({
        type: 'error',
        text: 'Temporary accounts cannot view anything or perform actions.',
      });
      return;
    }

    const finalEmail =
      accountMode === 'temporary' ? getNextTempEmail(users) : email.trim();
    const finalPassword =
      accountMode === 'temporary' ? password || generateRandomPassword(12) : password;

    if (!finalEmail || !finalPassword) {
      setMessage({ type: 'error', text: 'Email and password are required.' });
      return;
    }

    setIsCreating(true);
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: finalEmail,
          password: finalPassword,
          accountType: accountMode,
        }),
      });

      const data = await res.json();
      if (data.success) {
        const isTemp = accountMode === 'temporary';
        setMessage({
          type: 'success',
          text: isTemp
            ? `Temporary account ${finalEmail} created (5-minute rotating QR enabled).`
            : `Account for ${finalEmail} created successfully!`,
        });

        if (isTemp) {
          setTempCredentials({
            email: finalEmail,
            pass: finalPassword,
            isTemporary: true,
          });
          await syncTemporaryQr(finalEmail, false);
        } else {
          setTempCredentials(null);
        }

        setEmail('');
        setPassword('');
        setAccountMode('standard');
        await fetchData();
      } else {
        setMessage({ type: 'error', text: data.message || 'Failed to create user.' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: 'An unexpected error occurred.' });
    } finally {
      setIsCreating(false);
    }
  };

  const handleResetPassword = async (userId: number, userEmail: string) => {
    if (!currentUserEmail || isCurrentUserTemp) return;
    if (!confirm(`Are you sure you want to reset password for ${userEmail}?`)) return;

    try {
      const res = await fetch('/api/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId: userId, actorEmail: currentUserEmail }),
      });

      const data = await res.json();
      if (data.success) {
        setTempCredentials({
          email: userEmail,
          pass: data.newPassword,
          isTemporary: isTemporaryAccount(userEmail),
        });
        setMessage({ type: 'success', text: `Password reset successfully for ${userEmail}.` });
      } else {
        setMessage({ type: 'error', text: data.message || 'Failed to reset password.' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: 'An unexpected error occurred.' });
    }
  };

  const handleDeleteUser = async (userId: number, userEmail: string) => {
    if (!currentUserEmail || isCurrentUserTemp) return;
    if (!confirm(`Are you sure you want to delete user ${userEmail}?`)) return;

    try {
      const res = await fetch(
        `/api/users?id=${userId}&actorEmail=${encodeURIComponent(currentUserEmail)}`,
        { method: 'DELETE' }
      );

      const data = await res.json();
      if (data.success) {
        if (qrModalUser === userEmail.trim().toLowerCase()) {
          setQrModalUser(null);
        }
        setMessage({ type: 'success', text: `User ${userEmail} deleted successfully.` });
        fetchData();
      } else {
        setMessage({ type: 'error', text: data.message || 'Failed to delete user.' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: 'An unexpected error occurred.' });
    }
  };

  const handleShareCredentials = (credEmail: string, credPass: string) => {
    const text = `Hi, your Hyperpulse tracker account has been created.\nEmail: ${credEmail}\nPassword: ${credPass}\nPlease login and change your password securely.`;

    if (navigator.share) {
      navigator
        .share({
          title: 'Hyperpulse Account Credentials',
          text: text,
        })
        .catch(() => {});
    } else {
      navigator.clipboard.writeText(text);
      alert('Credentials copied to clipboard!');
    }
  };

  const formatCountdown = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  if (!isAuthenticated) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-background text-foreground font-sans">
        <p className="text-xs font-mono text-muted-foreground animate-pulse">Checking session...</p>
      </div>
    );
  }

  const loggedInUserObj = users.find(
    (u) => u.email.toLowerCase() === currentUserEmail?.toLowerCase()
  );
  const isActorSeniorAdmin = loggedInUserObj ? loggedInUserObj.id === 1 : false;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground font-sans">
      <Sidebar
        devices={telemetryLogs}
        selectedDevice={null}
        onSelectDevice={() => router.push('/')}
        isOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      <main className="flex-1 h-full overflow-y-auto flex flex-col">
        {/* Top Header Bar */}
        <header className="h-14 border-b border-border bg-card/30 backdrop-blur px-4 md:px-6 flex items-center justify-between shrink-0 z-10">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
              className="md:hidden h-8 w-8 flex items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted transition-colors cursor-pointer"
              title="Toggle Menu"
            >
              <FontAwesomeIcon icon={faBars} className="h-3.5 w-3.5" />
            </button>

            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <FontAwesomeIcon icon={faUsers} className="text-primary text-[11px]" />
              <span className="hidden sm:inline">User Management</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={toggleTheme}
              className="h-8 w-8 flex items-center justify-center rounded-md border border-border bg-background text-foreground hover:bg-muted transition-colors cursor-pointer shrink-0"
              title={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              <FontAwesomeIcon icon={isDarkMode ? faSun : faMoon} className="h-3.5 w-3.5" />
            </button>

            {/* Profile Dropdown */}
            <div className="relative" ref={dropdownRef}>
              <button
                onClick={() => setIsProfileDropdownOpen(!isProfileDropdownOpen)}
                className="h-8 px-2.5 flex items-center gap-2 rounded-md border border-border bg-background text-foreground hover:bg-muted transition-colors cursor-pointer text-xs font-medium"
              >
                <FontAwesomeIcon icon={faUserCircle} className="h-3.5 w-3.5 text-primary" />
                <span className="hidden sm:inline font-mono truncate max-w-[150px]">
                  {currentUserEmail || 'Account'}
                </span>
                <FontAwesomeIcon icon={faChevronDown} className="h-2.5 w-2.5 opacity-60" />
              </button>

              {isProfileDropdownOpen && (
                <div className="absolute right-0 mt-1.5 w-56 rounded-lg border border-border bg-card shadow-lg py-1.5 z-50 text-xs animate-in fade-in-50 zoom-in-95">
                  <div className="px-3 py-2 border-b border-border mb-1">
                    <p className="text-[10px] text-muted-foreground">Signed in as</p>
                    <p className="font-mono font-bold truncate text-foreground">{currentUserEmail}</p>
                  </div>

                  <button
                    onClick={handleLogout}
                    className="w-full px-3 py-2 text-left flex items-center gap-2 text-destructive hover:bg-destructive/10 transition-colors cursor-pointer font-medium"
                  >
                    <FontAwesomeIcon icon={faRightFromBracket} className="h-3 w-3" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Content Body */}
        <div className="flex-1 p-4 md:p-6 max-w-4xl w-full mx-auto space-y-6">
          {isCurrentUserTemp ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-6 text-center space-y-3">
              <div className="mx-auto h-10 w-10 rounded-full bg-destructive/15 text-destructive flex items-center justify-center">
                <FontAwesomeIcon icon={faBan} className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-bold text-destructive">
                Temporary Account Restricted
              </h2>
              <p className="text-xs font-mono text-foreground max-w-md mx-auto leading-relaxed">
                You cannot
                view anything or perform any actions.
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => router.push('/')}
                  className="px-4 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Back to Dashboard
                </button>
              </div>
            </div>
          ) : (
            <>
              {message && (
                <div
                  className={`p-3 rounded-md text-xs font-medium border flex items-center justify-between ${
                    message.type === 'success'
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                      : 'bg-destructive/10 text-destructive border-destructive/20'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <FontAwesomeIcon
                      icon={message.type === 'success' ? faCheckCircle : faExclamationTriangle}
                      className="h-3.5 w-3.5 shrink-0"
                    />
                    <span>{message.text}</span>
                  </div>
                  <button
                    onClick={() => setMessage(null)}
                    className="text-[10px] opacity-70 hover:opacity-100 font-mono cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {tempCredentials && (
                <div className="p-4 rounded-lg bg-primary/10 border border-primary/20 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-primary flex items-center gap-1.5">
                      <FontAwesomeIcon icon={faKey} /> Credentials for {tempCredentials.email}
                    </span>
                    <button
                      onClick={() => setTempCredentials(null)}
                      className="text-[10px] text-muted-foreground hover:text-foreground font-mono cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-background/80 p-3 rounded-md border border-border">
                    <div className="font-mono text-xs">
                      <div>
                        <span className="text-muted-foreground">Email:</span> {tempCredentials.email}
                      </div>
                      <div>
                        <span className="text-muted-foreground">Password:</span>{' '}
                        <span className="text-foreground font-bold">{tempCredentials.pass}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {tempCredentials.isTemporary && (
                        <button
                          onClick={() => syncTemporaryQr(tempCredentials.email, false)}
                          className="px-3 py-1 bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                        >
                          <FontAwesomeIcon icon={faQrcode} className="h-3 w-3" />
                          <span>View QR (5m)</span>
                        </button>
                      )}
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(tempCredentials.pass);
                          alert('Password copied!');
                        }}
                        className="px-3 py-1 bg-secondary text-secondary-foreground hover:bg-secondary/80 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                      >
                        <FontAwesomeIcon icon={faCopy} className="h-3 w-3" />
                        <span>Copy Password</span>
                      </button>
                      <button
                        onClick={() =>
                          handleShareCredentials(tempCredentials.email, tempCredentials.pass)
                        }
                        className="px-3 py-1 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                      >
                        <FontAwesomeIcon icon={faShareNodes} className="h-3 w-3" />
                        <span>Share Details</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Create Account Form (Standard vs Temporary) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    Create Account
                  </h2>

                  <div className="inline-flex rounded-md border border-border bg-card p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => handleSelectMode('standard')}
                      className={`px-2.5 py-1 rounded transition-colors cursor-pointer ${
                        accountMode === 'standard'
                          ? 'bg-primary text-primary-foreground font-semibold'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      Username & Password
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectMode('temporary')}
                      className={`px-2.5 py-1 rounded transition-colors flex items-center gap-1.5 cursor-pointer ${
                        accountMode === 'temporary'
                          ? 'bg-amber-500 text-black font-semibold'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <FontAwesomeIcon icon={faQrcode} className="h-3 w-3" />
                      <span>Temporary (5m QR)</span>
                    </button>
                  </div>
                </div>

                <form
                  onSubmit={handleCreateUser}
                  className="border border-border rounded-lg bg-card p-4 space-y-3"
                >
                  {accountMode === 'temporary' ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                            Generated Temporary Email
                          </label>
                          <input
                            type="text"
                            readOnly
                            value={email || getNextTempEmail(users)}
                            className="w-full bg-muted/60 text-xs text-foreground px-3 py-2 rounded-md border border-input font-mono select-all"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                            Generated Random Password
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              readOnly
                              value={password}
                              className="w-full bg-muted/60 text-xs text-foreground px-3 py-2 rounded-md border border-input font-mono select-all"
                            />
                            <button
                              type="button"
                              onClick={() => setPassword(generateRandomPassword(12))}
                              className="px-2.5 py-2 rounded-md border border-border bg-background hover:bg-muted text-xs text-foreground transition-colors cursor-pointer shrink-0"
                              title="Regenerate random password"
                            >
                              <FontAwesomeIcon icon={faRotateRight} className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 font-mono flex items-center gap-1.5">
                        <FontAwesomeIcon icon={faClock} className="h-3 w-3 shrink-0" />
                        <span>
                          Temporary accounts include QR login that automatically resets every 5 minutes.
                          Standard accounts do not have QR login.
                        </span>
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                          Email Address
                        </label>
                        <input
                          type="email"
                          required
                          placeholder="user@ipinfra.com.my"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                          Initial Password
                        </label>
                        <input
                          type="password"
                          required
                          placeholder="**************"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full bg-background text-xs text-foreground px-3 py-2 rounded-md border border-input focus:outline-none focus:ring-1 focus:ring-ring font-mono"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={isCreating}
                      className="px-4 py-1.5 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <FontAwesomeIcon icon={faUserPlus} className="h-3 w-3" />
                      <span>
                        {isCreating
                          ? 'Creating...'
                          : accountMode === 'temporary'
                          ? 'Create Temporary Account'
                          : 'Create Account'}
                      </span>
                    </button>
                  </div>
                </form>
              </div>

              {/* Existing Users List */}
              <div className="space-y-2 pt-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Registered Accounts ({users.length})
                </h2>

                <div className="border border-border rounded-lg bg-card overflow-hidden">
                  {loading ? (
                    <div className="p-6 text-center text-xs font-mono text-muted-foreground animate-pulse">
                      Loading users...
                    </div>
                  ) : users.length === 0 ? (
                    <div className="p-6 text-center text-xs text-muted-foreground">
                      No accounts found.
                    </div>
                  ) : (
                    <div className="divide-y divide-border">
                      {users.map((user) => {
                        const isSeniorAdmin = user.id === 1;
                        const isSelf =
                          user.email.toLowerCase() === currentUserEmail?.toLowerCase();
                        const canModify = isActorSeniorAdmin && !isSelf;
                        const isTempUser = isTemporaryAccount(user.email);

                        return (
                          <div
                            key={user.id}
                            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-foreground font-mono">
                                  {user.email}
                                </span>
                                {isTempUser && (
                                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 font-semibold">
                                    TEMP QR (5m)
                                  </span>
                                )}
                                {isSelf && (
                                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                                    You
                                  </span>
                                )}
                                {isSeniorAdmin && (
                                  <span
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[10px] font-semibold tracking-wide"
                                    title="Senior Administrator (Protected)"
                                  >
                                    <FontAwesomeIcon
                                      icon={faShieldHalved}
                                      className="h-3 w-3 text-amber-500"
                                    />
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-muted-foreground font-mono mt-0.5 block">
                                Created: {new Date(user.created_at).toLocaleDateString()}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {isTempUser && (
                                <button
                                  type="button"
                                  onClick={() => syncTemporaryQr(user.email, false)}
                                  className="px-2.5 py-1 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 shrink-0 bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 border border-amber-500/30 cursor-pointer"
                                  title="View temporary QR code (resets every 5 minutes)"
                                >
                                  <FontAwesomeIcon icon={faQrcode} className="h-3 w-3" />
                                  <span>View QR</span>
                                </button>
                              )}

                              <button
                                onClick={() => handleResetPassword(user.id, user.email)}
                                disabled={!canModify}
                                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 shrink-0 ${
                                  !canModify
                                    ? 'opacity-40 cursor-not-allowed bg-muted text-muted-foreground border border-border'
                                    : 'bg-secondary text-secondary-foreground hover:bg-secondary/80 cursor-pointer'
                                }`}
                                title={
                                  isSelf
                                    ? 'You cannot reset your own password here'
                                    : !isActorSeniorAdmin
                                    ? 'Only ID 1 can reset passwords'
                                    : 'Reset password'
                                }
                              >
                                <FontAwesomeIcon icon={faKey} className="h-3 w-3" />
                                <span>Reset Password</span>
                              </button>

                              <button
                                onClick={() => handleDeleteUser(user.id, user.email)}
                                disabled={!canModify || isSeniorAdmin}
                                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 shrink-0 ${
                                  !canModify || isSeniorAdmin
                                    ? 'opacity-40 cursor-not-allowed bg-muted text-muted-foreground border border-border'
                                    : 'bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/20 cursor-pointer'
                                }`}
                                title={
                                  isSelf
                                    ? 'You cannot delete your own account'
                                    : isSeniorAdmin
                                    ? 'Senior admin account cannot be deleted'
                                    : 'Delete account'
                                }
                              >
                                <FontAwesomeIcon icon={faTrash} className="h-3 w-3" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </main>

      {/* Temporary Account 5-Minute Rotating QR Modal */}
      {qrModalUser && !isCurrentUserTemp && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-xl border border-border bg-card text-card-foreground p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <FontAwesomeIcon icon={faQrcode} className="text-amber-500" />
                  <span>Temporary QR Login</span>
                </h3>
                <p className="text-xs font-mono text-muted-foreground mt-0.5">{qrModalUser}</p>
              </div>
              <button
                type="button"
                onClick={() => setQrModalUser(null)}
                className="h-7 w-7 rounded-md border border-border bg-background hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                title="Close QR Modal"
              >
                <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-col items-center justify-center bg-white p-4 rounded-lg border border-border min-h-[212px]">
              {qrSyncing || !qrValue ? (
                <span className="text-xs font-mono text-zinc-600 animate-pulse">
                  Syncing QR timer...
                </span>
              ) : (
                <QRCodeSVG value={qrValue} size={180} level="M" />
              )}
            </div>

            <div className="flex items-center justify-between text-xs font-mono bg-muted/60 px-3 py-2 rounded-md border border-border">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <FontAwesomeIcon icon={faClock} className="text-amber-500 h-3 w-3" />
                <span>Auto-resets in:</span>
              </span>
              <span className="font-bold text-foreground">{formatCountdown(qrSecondsLeft)}</span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={qrSyncing}
                onClick={() => syncTemporaryQr(qrModalUser, true)}
                className="flex-1 px-3 py-1.5 rounded-md border border-border bg-background hover:bg-muted text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FontAwesomeIcon icon={faRotateRight} className="h-3 w-3" />
                <span>Reset QR Now</span>
              </button>
              <button
                type="button"
                disabled={!qrValue}
                onClick={() => {
                  navigator.clipboard.writeText(qrValue);
                  alert('QR login link copied!');
                }}
                className="flex-1 px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FontAwesomeIcon icon={faCopy} className="h-3 w-3" />
                <span>Copy Link</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}