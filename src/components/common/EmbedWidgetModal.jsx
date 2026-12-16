import React, { useState } from 'react';
import { X, Copy, Check, Globe, Code2, Leaf } from 'lucide-react';
import { getAqiInfo } from '../../utils/aqi';
import { useModalA11y } from '../../hooks/useModalA11y.js';

export function EmbedWidgetModal({ isOpen, onClose, location, airQualityData, weatherData }) {
  const [copiedType, setCopiedType] = useState(null);

  const modalRef = useModalA11y({ isOpen, onClose });

  if (!isOpen) return null;

  const cityName = location?.name || location?.city || null;
  const cityLabel = cityName || 'Lokasi belum dipilih';
  const aqiVal = Number.isFinite(airQualityData?.current?.aqi) ? airQualityData.current.aqi : null;
  const aqiInfo = aqiVal === null ? { label: 'Belum tersedia' } : getAqiInfo(aqiVal);
  const temp = Number.isFinite(weatherData?.current?.temp) ? weatherData.current.temp : null;
  const weatherLabel = Number.isFinite(weatherData?.current?.weatherCode) ? 'Cuaca Open-Meteo' : 'Data belum tersedia';

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://geosiaga-app.arifrenggy.site';
  
  // Web Iframe & Markdown Badge
  const cityParam = cityName ? `&city=${encodeURIComponent(cityName)}` : '';
  const iframeUrl = `${baseUrl}/?embed=true${cityParam}`;
  const iframeCode = `<iframe src="${iframeUrl}" width="340" height="190" frameborder="0" style="border-radius: 12px; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,0.1);" title="GeoSiaga Live Widget - ${cityLabel}"></iframe>`;
  const badgeParams = new URLSearchParams();
  if (cityName) badgeParams.set('city', cityName);
  if (aqiVal !== null) badgeParams.set('aqi', String(aqiVal));
  if (temp !== null) badgeParams.set('temp', String(temp));
  const badgeUrl = `${baseUrl}/api/badge${badgeParams.toString() ? `?${badgeParams}` : ''}`;
  const markdownBadge = `[![GeoSiaga US AQI & Cuaca ${cityLabel}](${badgeUrl})](${baseUrl})`;

  const handleCopy = (text, type) => {
    navigator.clipboard.writeText(text);
    setCopiedType(type);
    setTimeout(() => setCopiedType(null), 2500);
  };

  return (
    <div className="modal-overlay animate-fade-in" onClick={onClose}>
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Pasang Widget Web GeoSiaga"
        tabIndex={-1}
        className="modal-content animate-scale-up"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '560px',
          width: '95%',
          padding: '1.5rem',
          maxHeight: '90vh',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.15rem',
          position: 'relative',
          borderRadius: 'var(--radius-lg)'
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: 'var(--border-thick)', paddingBottom: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <div style={{ padding: '7px', backgroundColor: 'var(--color-primary-bg)', color: 'var(--color-primary)', borderRadius: 'var(--radius-sm)' }}>
              <Globe size={19} strokeWidth={2.5} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: 'var(--text-main)' }}>
                Pasang Widget Web GeoSiaga
              </h3>
              <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                Sematkan kartu kualitas udara & cuaca live di website, blog, atau GitHub README Anda
              </p>
            </div>
          </div>
          <button onClick={onClose} className="flat-btn-secondary" style={{ padding: '6px', minWidth: '44px', minHeight: '44px' }} aria-label="Tutup Modal">
            <X size={18} />
          </button>
        </div>

        {/* Live Preview Box */}
        <div style={{ padding: '1rem', backgroundColor: 'var(--bg-muted)', borderRadius: 'var(--radius-md)', border: 'var(--border-thick)' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: '800', color: 'var(--text-muted)', display: 'block', marginBottom: '0.6rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            Pratinjau Widget Live ({cityLabel})
          </span>

          {/* Mini Card Preview */}
          <div
            style={{
              padding: '0.85rem 1.15rem',
              backgroundColor: 'var(--bg-card)',
              borderRadius: '12px',
              border: 'var(--border-thick)',
              boxShadow: '0 4px 14px rgba(0,0,0,0.06)',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.65rem'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Leaf size={16} color="var(--color-primary)" />
                <strong style={{ fontSize: '0.9rem', color: 'var(--text-main)', fontWeight: '800' }}>
                  GeoSiaga • {cityLabel}
                </strong>
              </div>
              <span
                style={{
                  fontSize: '0.725rem',
                  padding: '3px 9px',
                  borderRadius: '6px',
                  backgroundColor: aqiInfo.bg || '#f1f5f9',
                  color: aqiInfo.color || '#64748b',
                  fontWeight: '800'
                }}
              >
                {aqiVal === null ? 'US AQI belum tersedia' : `US AQI ${aqiVal} (${aqiInfo.label})`}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                backgroundColor: 'var(--bg-muted)',
                padding: '0.55rem 0.85rem',
                borderRadius: '8px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <strong style={{ fontSize: '1.05rem', fontWeight: '900', color: 'var(--text-main)' }}>
                  {temp === null ? 'Belum tersedia' : `${temp}°C`}
                </strong>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  {weatherLabel}
                </span>
              </div>
              <span style={{ fontSize: '0.725rem', color: 'var(--text-muted)', fontWeight: '500' }}>
                Sumber: Open-Meteo (US AQI)
              </span>
            </div>
          </div>

          {/* Pratinjau Markdown / SVG Badge */}
          <div style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.725rem', fontWeight: '700', color: 'var(--text-muted)' }}>
              Pratinjau Markdown / SVG Badge:
            </span>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: '6px',
                overflow: 'hidden',
                fontSize: '0.775rem',
                fontWeight: '800',
                boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                lineHeight: '1.2'
              }}
            >
              <div style={{ backgroundColor: '#10b981', color: '#ffffff', padding: '5px 10px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Leaf size={14} color="var(--color-primary)" />
                <span>GeoSiaga</span>
              </div>
              <div style={{ backgroundColor: '#1e293b', color: '#f8fafc', padding: '5px 10px' }}>
                {cityName} ({temp === null ? 'Belum tersedia' : `${temp}°C`})
              </div>
              <div style={{ backgroundColor: aqiInfo.color || '#64748b', color: '#ffffff', padding: '5px 10px' }}>
                {aqiVal === null ? 'US AQI belum tersedia' : `US AQI ${aqiVal} • ${aqiInfo.label}`}
              </div>
            </div>
          </div>
        </div>

        {/* Code Snippet 1: Iframe */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <label style={{ fontSize: '0.775rem', fontWeight: '700', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Code2 size={14} color="var(--color-primary)" />
              <span>1. HTML Iframe (Untuk WordPress, Web & Blog)</span>
            </label>
            <button
              onClick={() => handleCopy(iframeCode, 'iframe')}
              className="flat-btn-secondary"
              style={{ padding: '3px 8px', fontSize: '0.7rem', gap: '4px' }}
            >
              {copiedType === 'iframe' ? <Check size={12} color="var(--color-primary)" /> : <Copy size={12} />}
              <span>{copiedType === 'iframe' ? 'Tersalin!' : 'Salin Kode'}</span>
            </button>
          </div>
          <textarea
            readOnly
            value={iframeCode}
            rows={2}
            style={{
              width: '100%',
              padding: '0.5rem',
              fontSize: '0.725rem',
              fontFamily: 'monospace',
              backgroundColor: 'var(--bg-muted)',
              border: 'var(--border-flat)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--text-main)',
              resize: 'none',
              lineHeight: 1.4
            }}
          />
        </div>

        {/* Code Snippet 2: Markdown */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <label style={{ fontSize: '0.775rem', fontWeight: '700', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Globe size={14} color="var(--color-secondary)" />
              <span>2. Markdown Badge (Untuk GitHub README / Notion)</span>
            </label>
            <button
              onClick={() => handleCopy(markdownBadge, 'markdown')}
              className="flat-btn-secondary"
              style={{ padding: '3px 8px', fontSize: '0.7rem', gap: '4px' }}
            >
              {copiedType === 'markdown' ? <Check size={12} color="var(--color-primary)" /> : <Copy size={12} />}
              <span>{copiedType === 'markdown' ? 'Tersalin!' : 'Salin Markdown'}</span>
            </button>
          </div>
          <input
            readOnly
            value={markdownBadge}
            style={{
              width: '100%',
              padding: '0.5rem',
              fontSize: '0.725rem',
              fontFamily: 'monospace',
              backgroundColor: 'var(--bg-muted)',
              border: 'var(--border-flat)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--text-main)'
            }}
          />
        </div>

        {/* Footer info */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.5rem', borderTop: 'var(--border-thick)', fontSize: '0.725rem', color: 'var(--text-muted)' }}>
          <span>Gratis • Data BMKG, PVMBG, NASA FIRMS & Open-Meteo</span>
          <button onClick={onClose} className="flat-btn-primary" style={{ padding: '5px 14px', fontSize: '0.775rem' }}>
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
}
