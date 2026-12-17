import React from 'react';
import { Sun, Moon, MapPin, RefreshCw, Compass, Bell, BellRing, Search, Calendar, Share2, ShieldAlert, Settings, Backpack } from 'lucide-react';
import { formatFullCurrentDate } from '../../utils/format';
import { timezoneForLongitude } from '../../utils/timezone.js';
import { i18n } from '../../utils/i18n';

export function Header({
  location,
  onOpenSearch,
  onGpsClick,
  gpsLoading,
  gpsStatus,
  isDark,
  onToggleDark,
  onRefresh,
  sourceSummary,
  notificationsEnabled,
  onRequestNotification,
  onOpenNotificationSettings,
  onOpenShare,
  onOpenEmergency,
  onOpenFamilyPreparedness
}) {
  const t = i18n.id;

  const displayName = location?.name || 'Jakarta Pusat';
  const displayProvince = (location?.province && location?.province !== displayName)
    ? location.province
    : (displayName.includes('Jakarta') ? 'DKI Jakarta' : (location?.province || 'Indonesia'));

  return (
    <header className="app-header" style={{ marginBottom: '1.75rem' }}>

      {/* Top Bar: Brand & Primary Action Badges */}
      <div className="header-top" style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '1rem'
      }}>

        {/* Brand & Subtitle */}
        <div className="brand-row" style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', minWidth: 0 }}>
          <img
            src="/logo.svg"
            alt="Logo GeoSiaga"
            width="44"
            height="44"
            style={{ flexShrink: 0, display: 'block' }}
          />
          <div>
            <div className="brand-title-row" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: '1.4rem', fontWeight: '900', letterSpacing: '-0.03em', margin: 0, color: 'var(--text-main)' }}>
                {t.appName}
              </h1>
              <span style={{
                fontSize: '0.65rem',
                fontWeight: '900',
                padding: '2px 6px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--color-secondary)',
                color: 'var(--text-inverse)',
                textTransform: 'uppercase',
                letterSpacing: '0.04em'
              }}>
                {t.liveBadge}
              </span>
            </div>
            <div className="brand-subtitle" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '2px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: '500' }}>
                {t.appSubtitle}
              </span>
              <span className="brand-dot" style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>•</span>
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.3rem',
                fontSize: '0.75rem',
                fontWeight: '700',
                color: 'var(--color-primary)'
              }}>
                <Calendar size={12} strokeWidth={2.5} />
                <span>{formatFullCurrentDate(new Date(), timezoneForLongitude(location?.lon))}{sourceSummary ? ` • ${sourceSummary}` : ''}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Priority Actions: Share & Emergency */}
        <div className="header-actions" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            onClick={onOpenShare}
            aria-label="Bagikan Laporan"
            className="flat-btn-secondary"
            style={{
              padding: '0.5rem 0.95rem',
              minHeight: '44px',
              color: 'var(--color-primary)',
              borderColor: 'var(--color-primary)',
              backgroundColor: 'var(--color-primary-bg)',
              fontWeight: '700'
            }}
          >
            <Share2 size={16} strokeWidth={2.5} />
            <span>{t.share || 'Bagikan'}</span>
          </button>

          <button
            onClick={onOpenEmergency}
            aria-label="Kontak Darurat & Tanggap Bencana"
            className="flat-btn-secondary"
            style={{
              padding: '0.5rem 0.95rem',
              minHeight: '44px',
              color: 'var(--color-danger)',
              borderColor: 'var(--color-danger)',
              backgroundColor: 'var(--color-danger-bg)',
              fontWeight: '700'
            }}
          >
            <ShieldAlert size={16} strokeWidth={2.5} />
            <span>{t.emergency || 'Darurat 112'}</span>
          </button>

          <button
            onClick={onOpenFamilyPreparedness}
            aria-label="Kesiapsiagaan keluarga: tas siaga, kontak, dan fasilitas terdekat"
            className="flat-btn-secondary"
            style={{
              padding: '0.5rem 0.95rem',
              minHeight: '44px',
              color: 'var(--color-secondary)',
              borderColor: 'var(--color-secondary)',
              backgroundColor: 'var(--color-secondary-bg)',
              fontWeight: '700'
            }}
          >
            <Backpack size={16} strokeWidth={2.5} />
            <span>Siaga Keluarga</span>
          </button>
        </div>

      </div>

      {/* Bottom Bar: Search & Compact Utility Toolbar */}
      <div className="header-bottom" style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '0.75rem',
        marginTop: '1rem'
      }}>

        {/* City Search Bar with integrated GPS trigger */}
        <div className="location-bar" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: '1 1 280px', minWidth: 0 }}>

          <button
            onClick={onOpenSearch}
            className="flat-btn-secondary"
            style={{
              flex: 1,
              justifyContent: 'space-between',
              padding: '0.6rem 0.9rem',
              minHeight: '48px',
              backgroundColor: 'var(--bg-card)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
              <MapPin size={16} color="var(--color-secondary)" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0, textAlign: 'left' }}>
                <span style={{ fontSize: '0.875rem', fontWeight: '700', color: 'var(--text-main)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {displayName}
                </span>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {displayProvince}
                </span>
              </div>
            </div>
            <div className="search-pill" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', color: 'var(--text-muted)', fontSize: '0.725rem', backgroundColor: 'var(--bg-muted)', padding: '2px 7px', borderRadius: 'var(--radius-sm)', border: 'var(--border-thick)', flexShrink: 0 }}>
              <Search size={12} />
              <span>{t.searchCity}</span>
            </div>
          </button>

          <button
            onClick={onGpsClick}
            disabled={gpsLoading}
            aria-label={gpsLoading && gpsStatus ? gpsStatus : 'Gunakan lokasi saat ini (GPS)'}
            title={gpsLoading && gpsStatus ? gpsStatus : 'Gunakan lokasi saat ini (GPS) — penjelasan privasi ditampilkan dulu'}
            className={`flat-btn-secondary ${location?.isGps ? 'active' : ''}`}
            style={{
              minWidth: '48px',
              minHeight: '48px',
              padding: '0',
              flexShrink: 0
            }}
          >
            <Compass size={17} strokeWidth={2.2} className={gpsLoading ? 'animate-spin' : ''} />
          </button>

        </div>

        {/* Compact Utility Icons Toolbar */}
        <div className="utility-toolbar" style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.4rem',
          backgroundColor: 'var(--bg-muted)',
          padding: '3px',
          borderRadius: 'var(--radius-md)',
          border: 'var(--border-thick)'
        }}>

          {/* Notification */}
          <button
            onClick={onRequestNotification}
            aria-label={notificationsEnabled ? t.notifyActive : t.notifyEnable}
            title={notificationsEnabled ? t.notifyActive : t.notifyEnable}
            style={{
              width: '44px',
              height: '44px',
              borderRadius: 'var(--radius-sm)',
              border: notificationsEnabled ? '1px solid var(--color-secondary)' : 'none',
              backgroundColor: notificationsEnabled ? 'var(--color-secondary-bg)' : 'transparent',
              color: notificationsEnabled ? 'var(--color-secondary)' : 'var(--text-main)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'transform var(--anim-fast)'
            }}
          >
            {notificationsEnabled ? <BellRing size={16} strokeWidth={2.5} /> : <Bell size={16} strokeWidth={2.2} />}
          </button>

          {/* Pengaturan Notifikasi: jenis, jam tenang, favorit, riwayat */}
          <button
            onClick={onOpenNotificationSettings}
            aria-label="Pengaturan notifikasi"
            title="Pengaturan notifikasi"
            style={{
              height: '44px',
              padding: '0 12px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-secondary)',
              backgroundColor: 'var(--color-secondary-bg)',
              color: 'var(--color-secondary)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '0.75rem',
              fontWeight: '800'
            }}
          >
            <Settings size={15} strokeWidth={2.5} />
            <span>Atur</span>
          </button>

          {/* Refresh */}
          <button
            onClick={onRefresh}
            aria-label={t.refresh}
            title={t.refresh}
            style={{
              width: '44px',
              height: '44px',
              borderRadius: 'var(--radius-sm)',
              border: 'none',
              backgroundColor: 'transparent',
              color: 'var(--text-main)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <RefreshCw size={15} strokeWidth={2.2} />
          </button>

          {/* Theme Toggle */}
          <button
            onClick={onToggleDark}
            aria-label={t.themeToggle}
            title={isDark ? "Beralih ke Mode Terang" : "Beralih ke Mode Gelap"}
            style={{
              height: '44px',
              padding: '0 12px',
              borderRadius: 'var(--radius-sm)',
              border: isDark ? '1px solid var(--color-accent)' : '1px solid var(--color-primary)',
              backgroundColor: isDark ? 'var(--color-accent-bg)' : 'var(--color-primary-bg)',
              color: isDark ? 'var(--color-accent)' : 'var(--color-primary)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '0.75rem',
              fontWeight: '800'
            }}
          >
            {isDark ? (
              <>
                <Sun size={15} strokeWidth={2.5} />
                <span>Terang</span>
              </>
            ) : (
              <>
                <Moon size={15} strokeWidth={2.5} />
                <span>Gelap</span>
              </>
            )}
          </button>

        </div>

      </div>

    </header>
  );
}
