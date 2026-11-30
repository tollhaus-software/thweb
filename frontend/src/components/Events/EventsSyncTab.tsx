import React, { useState, useEffect, useCallback } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  RefreshCw,
  Settings,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { t, formatDisplayDate } from '../../utils/i18n';
import './Events.css';

interface UserSyncTokenInfo {
  has_token: boolean;
  token?: string;
  ics_url?: string;
  webcal_url?: string;
  google_cal_url?: string;
  label?: string;
  created_at?: string;
  updated_at?: string;
}

interface UserSyncTokenIssuedResponse {
  token: string;
  ics_url: string;
  webcal_url: string;
  google_cal_url: string;
  label: string;
  created_at: string;
  updated_at: string;
}

export const EventsSyncTab: React.FC = () => {
  const { user, token: authToken } = useAuth();
  const givenName = (user?.first_name || '').trim();
  const calendarName = givenName ? `Tollhaus (${givenName})` : 'Tollhaus';
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [revokedSuccess, setRevokedSuccess] = useState<boolean>(false);
  const [tokenInfo, setTokenInfo] = useState<UserSyncTokenInfo | null>(null);
  const [issued, setIssued] = useState<UserSyncTokenIssuedResponse | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [appleExpanded, setAppleExpanded] = useState<boolean>(false);
  const [googleExpanded, setGoogleExpanded] = useState<boolean>(false);
  const [advancedExpanded, setAdvancedExpanded] = useState<boolean>(false);

  const buildAuthHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = {};
    if (authToken && authToken !== 'null' && authToken !== 'undefined') {
      h['Authorization'] = `Bearer ${authToken}`;
    }
    return h;
  }, [authToken]);

  useEffect(() => {
    let ignore = false;
    const loadInfo = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/sync-tokens', {
          headers: buildAuthHeaders(),
        });
        if (!res.ok) {
          throw new Error(`Fehler beim Laden (${res.status})`);
        }
        const data: UserSyncTokenInfo = await res.json();
        if (!ignore) {
          setTokenInfo(data);
          setLoading(false);
        }
      } catch (err) {
        if (!ignore) {
          setError(err instanceof Error ? err.message : 'Fehler beim Laden');
          setLoading(false);
        }
      }
    };
    void loadInfo();
    return () => {
      ignore = true;
    };
  }, [buildAuthHeaders]);

  const handleIssueToken = useCallback(async () => {
    setActionLoading(true);
    setError(null);
    setRevokedSuccess(false);
    setCopied(false);
    try {
      const res = await fetch('/api/sync-tokens', {
        method: 'POST',
        headers: {
          ...buildAuthHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ label: 'Kalender Sync' }),
      });
      if (!res.ok) {
        throw new Error(`Fehler beim Erstellen (${res.status})`);
      }
      const data: UserSyncTokenIssuedResponse = await res.json();
      setIssued(data);
      setTokenInfo({
        has_token: true,
        token: data.token,
        ics_url: data.ics_url,
        webcal_url: data.webcal_url,
        google_cal_url: data.google_cal_url,
        label: data.label,
        created_at: data.created_at,
        updated_at: data.updated_at,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Erstellen des Abo-Links');
    } finally {
      setActionLoading(false);
    }
  }, [buildAuthHeaders]);

  const activeToken = issued?.token || tokenInfo?.token || '';
  const rawIcsUrl = issued?.ics_url || tokenInfo?.ics_url || '';
  const activeIcsUrl =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? rawIcsUrl.replace(/^http:\/\//i, 'https://')
      : rawIcsUrl;
  const activeWebcalUrl = issued?.webcal_url || tokenInfo?.webcal_url || '';
  const activeGoogleCalUrl = 'https://calendar.google.com/calendar/r/settings/addbyurl';

  const handleDownloadMobileConfig = useCallback(async () => {
    setError(null);
    try {
      const query = activeToken ? `?token=${encodeURIComponent(activeToken)}` : '';
      const res = await fetch(`/api/sync-tokens/mobileconfig${query}`, {
        headers: buildAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error(`Fehler beim Herunterladen (${res.status})`);
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'tollhaus-kalender.mobileconfig';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);

      if (!activeToken) {
        const infoRes = await fetch('/api/sync-tokens', {
          headers: buildAuthHeaders(),
        });
        if (infoRes.ok) {
          const data: UserSyncTokenInfo = await infoRes.json();
          setTokenInfo(data);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Herunterladen des Profils');
    }
  }, [buildAuthHeaders, activeToken]);

  const handleCopyUrl = useCallback(async () => {
    if (!activeIcsUrl) return;
    try {
      await navigator.clipboard.writeText(activeIcsUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      const el = document.createElement('textarea');
      el.value = activeIcsUrl;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      el.remove();
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  }, [activeIcsUrl]);

  const handleRevokeToken = useCallback(async () => {
    setActionLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/sync-tokens', {
        method: 'DELETE',
        headers: buildAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error(`Fehler beim Widerrufen (${res.status})`);
      }
      setIssued(null);
      setTokenInfo({ has_token: false });
      setRevokedSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Widerrufen');
    } finally {
      setActionLoading(false);
    }
  }, [buildAuthHeaders]);

  const hasActiveToken = Boolean(tokenInfo?.has_token || issued);
  const createdDateStr = (issued?.created_at || tokenInfo?.created_at || '').slice(0, 10);
  const updatedDateStr = (issued?.updated_at || tokenInfo?.updated_at || '').slice(0, 10);

  return (
    <div className="events-import-page" data-testid="events-sync-tab">
      <div className="events-import-card">
        <div className="events-import-page-header">
          <h2 className="events-import-page-title">{t('eventsSyncModalTitle')}</h2>
          <p className="events-import-page-subtitle">{t('eventsSyncModalIntro')}</p>
        </div>

        <div className="events-import-page-body">
          {error && (
            <div className="events-error-banner" role="alert" data-testid="events-sync-error">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          {revokedSuccess && (
            <div className="events-success-banner" role="status" data-testid="events-sync-revoked-banner">
              <CheckCircle2 size={16} />
              <span>{t('eventsSyncRevokedMsg')}</span>
            </div>
          )}

          {/* Synchronization Status Card */}
          <div className="events-sync-status-bar" data-testid="events-sync-status-bar">
            {hasActiveToken ? (
              <div className="events-sync-status-badge" data-testid="events-sync-status-active">
                <Check size={15} />
                <span>{t('eventsSyncActiveBadge')}</span>
              </div>
            ) : (
              <div className="events-sync-status-badge inactive" data-testid="events-sync-status-inactive">
                <span>{t('eventsSyncStatusInactiveBadge')}</span>
              </div>
            )}

            {hasActiveToken && (createdDateStr || updatedDateStr) && (
              <div className="events-sync-status-dates">
                {createdDateStr && (
                  <span className="events-sync-status-date">
                    {t('eventsSyncCreatedLabel')} <strong>{formatDisplayDate(createdDateStr)}</strong>
                  </span>
                )}
                {updatedDateStr && updatedDateStr !== createdDateStr && (
                  <span className="events-sync-status-date">
                    {' · '}
                    {t('eventsSyncUpdatedLabel')} <strong>{formatDisplayDate(updatedDateStr)}</strong>
                  </span>
                )}
              </div>
            )}
          </div>

          {!loading && !hasActiveToken && (
            <div className="events-sync-rotate-box" data-testid="events-sync-inactive-box">
              <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                {t('eventsSyncStatusInactiveDesc')}
              </p>
              <button
                type="button"
                className="events-primary-btn"
                onClick={handleIssueToken}
                disabled={actionLoading}
                data-testid="events-sync-generate-btn"
              >
                <RefreshCw size={16} />
                <span>{t('eventsSyncGenerateBtn')}</span>
              </button>
            </div>
          )}

          {hasActiveToken && (
            <>
              <div className="events-sync-url-box" data-testid="events-sync-issued-box">
                <label className="events-form-label" htmlFor="events-sync-ics-url-input">
                  {t('eventsSyncCopyLabel')}
                </label>
                <div className="events-sync-url-row">
                  <input
                    id="events-sync-ics-url-input"
                    type="text"
                    readOnly
                    className="events-input events-sync-url-input"
                    value={activeIcsUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    data-testid="events-sync-ics-url-input"
                  />
                  <button
                    type="button"
                    className="events-secondary-btn"
                    onClick={handleCopyUrl}
                    disabled={!activeIcsUrl}
                    data-testid="events-sync-copy-btn"
                  >
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                    <span>{copied ? t('eventsSyncCopiedBtn') : t('eventsSyncCopyBtn')}</span>
                  </button>
                </div>
              </div>

              <div
                className={`events-sync-platform-card ${appleExpanded ? 'is-expanded' : ''}`}
                data-testid="events-sync-apple-card"
              >
                <button
                  type="button"
                  className="events-sync-platform-toggle"
                  onClick={() => setAppleExpanded((prev) => !prev)}
                  aria-expanded={appleExpanded}
                  data-testid="events-sync-apple-toggle"
                >
                  <div className="events-sync-platform-header">
                    <Smartphone size={17} />
                    <strong>{t('eventsSyncAppleTitle')}</strong>
                  </div>
                  <span className="events-sync-platform-expand-cta">
                    <span>{appleExpanded ? t('eventsSyncCollapseLabel') : t('eventsSyncExpandLabel')}</span>
                    {appleExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </span>
                </button>
                {appleExpanded && (
                  <div className="events-sync-platform-body" data-testid="events-sync-apple-body">
                    <p className="events-sync-platform-desc">{t('eventsSyncAppleDesc')}</p>
                    <div className="events-sync-platform-actions">
                      <button
                        type="button"
                        className="events-primary-btn"
                        onClick={handleDownloadMobileConfig}
                        data-testid="events-sync-apple-profile-btn"
                      >
                        <Smartphone size={15} />
                        <span>{t('eventsSyncAppleProfileBtn')}</span>
                      </button>
                      {activeWebcalUrl && (
                        <a
                          href={activeWebcalUrl}
                          className="events-secondary-btn events-sync-link-btn"
                          data-testid="events-sync-webcal-link"
                        >
                          <ExternalLink size={15} />
                          <span>{t('eventsSyncWebcalBtn')}</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div
                className={`events-sync-platform-card ${googleExpanded ? 'is-expanded' : ''}`}
                data-testid="events-sync-google-card"
              >
                <button
                  type="button"
                  className="events-sync-platform-toggle"
                  onClick={() => setGoogleExpanded((prev) => !prev)}
                  aria-expanded={googleExpanded}
                  data-testid="events-sync-google-toggle"
                >
                  <div className="events-sync-platform-header">
                    <Calendar size={17} />
                    <strong>{t('eventsSyncGoogleTitle')}</strong>
                  </div>
                  <span className="events-sync-platform-expand-cta">
                    <span>{googleExpanded ? t('eventsSyncCollapseLabel') : t('eventsSyncExpandLabel')}</span>
                    {googleExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </span>
                </button>
                {googleExpanded && (
                  <div className="events-sync-platform-body" data-testid="events-sync-google-body">
                    <div className="events-sync-google-steps">
                      <div className="events-sync-google-step">
                        <p className="events-sync-google-step-label">
                          <strong>{t('eventsSyncGoogleStep1Prefix')}</strong> {t('eventsSyncGoogleStep1Label')}
                        </p>
                        <button
                          type="button"
                          className="events-secondary-btn events-sync-google-step-btn"
                          onClick={handleCopyUrl}
                          disabled={!activeIcsUrl}
                          data-testid="events-sync-google-copy-btn"
                        >
                          {copied ? <Check size={15} /> : <Copy size={15} />}
                          <span>{copied ? t('eventsSyncCopiedBtn') : t('eventsSyncGoogleCopyBtn')}</span>
                        </button>
                      </div>
                      <div className="events-sync-google-step">
                        <p className="events-sync-google-step-label">
                          <strong>{t('eventsSyncGoogleStep2Prefix')}</strong> {t('eventsSyncGoogleStep2Label')}
                        </p>
                        <a
                          href={activeGoogleCalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="events-secondary-btn events-sync-link-btn events-sync-google-step-btn"
                          data-testid="events-sync-google-link"
                        >
                          <ExternalLink size={15} />
                          <span>{t('eventsSyncGoogleOpenBtn')}</span>
                        </a>
                        <p className="events-sync-platform-hint" data-testid="events-sync-google-hints">
                          <b>{t('eventsSyncGoogleHintMobilePrefix')}</b>: {t('eventsSyncGoogleHintMobileSuffix')}
                        </p>
                      </div>
                      <div className="events-sync-google-step" data-testid="events-sync-google-step3">
                        <p className="events-sync-google-step-label">
                          <strong>{t('eventsSyncGoogleStep3Prefix')}</strong> {t('eventsSyncGoogleStep3Label')}
                        </p>
                        <div className="events-sync-google-substeps" data-testid="events-sync-google-substeps">
                          <p className="events-sync-google-substep">{t('eventsSyncGoogleStep3Sub1')}</p>
                          <p className="events-sync-google-substep">{t('eventsSyncGoogleStep3Sub2')}</p>
                          <p className="events-sync-google-substep">
                            {t('eventsSyncGoogleStep3Sub3').replace('{calendarName}', calendarName)}
                          </p>
                          <p className="events-sync-google-substep">{t('eventsSyncGoogleStep3Sub4')}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div
                className={`events-sync-platform-card ${advancedExpanded ? 'is-expanded' : ''}`}
                data-testid="events-sync-existing-notice"
              >
                <button
                  type="button"
                  className="events-sync-platform-toggle"
                  onClick={() => setAdvancedExpanded((prev) => !prev)}
                  aria-expanded={advancedExpanded}
                  data-testid="events-sync-advanced-toggle"
                >
                  <div className="events-sync-platform-header">
                    <Settings size={17} />
                    <strong>{t('eventsSyncAdvancedTitle')}</strong>
                  </div>
                  <span className="events-sync-platform-expand-cta">
                    <span>{advancedExpanded ? t('eventsSyncCollapseLabel') : t('eventsSyncAdvancedExpandLabel')}</span>
                    {advancedExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </span>
                </button>
                {advancedExpanded && (
                  <div className="events-sync-platform-body" data-testid="events-sync-advanced-body">
                    <p className="events-sync-platform-desc">
                      {t('eventsSyncRotateHint')}
                    </p>
                    <div className="events-sync-platform-actions">
                      <button
                        type="button"
                        className="events-secondary-btn"
                        onClick={handleIssueToken}
                        disabled={actionLoading}
                        data-testid="events-sync-rotate-btn"
                      >
                        <RefreshCw size={15} />
                        <span>{t('eventsSyncRotateBtn')}</span>
                      </button>
                      <button
                        type="button"
                        className="events-secondary-btn events-sync-revoke-btn"
                        onClick={handleRevokeToken}
                        disabled={actionLoading}
                        data-testid="events-sync-revoke-btn"
                      >
                        <Trash2 size={15} />
                        <span>{t('eventsSyncRevokeBtn')}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
