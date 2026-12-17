import React, { useState, useEffect } from 'react';
import { Activity, AlertTriangle, ShieldCheck, MapPin, Clock, ChevronDown, ChevronUp, List } from 'lucide-react';
import { getEarthquakeColor } from '../../utils/aqi';
import { translations } from '../../utils/i18n';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { calculateDistance } from '../../utils/geo.js';
import { estimateMmi, formatMmiEstimate, MMI_ESTIMATE_LABEL } from '../../utils/mmi.js';

export function EarthquakeCard({ earthquake, recentQuakes = [], onFocusQuake, loading, location }) {
  const [showList, setShowList] = useState(false);
  const [shakemapFailed, setShakemapFailed] = useState(false);
  useEffect(() => { setShakemapFailed(false); }, [earthquake?.shakemap]);
  const t = translations;

  

  if (!earthquake) {
    return (
      <div className="flat-card" style={{ padding: '1.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
          <div style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--color-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
            <Activity size={18} strokeWidth={2.5} />
          </div>
          <h3 style={{ fontSize: '1.05rem', fontWeight: '800', margin: 0 }}>{t.quakeTitle}</h3>
        </div>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', fontWeight: '500' }}>Data gempa belum berhasil dimuat. Ini bukan berarti tidak ada gempa. Coba muat ulang.</p>
        <DataSourceBadge meta={recentQuakes?.meta} source="BMKG + USGS + EMSC" />
      </div>
    );
  }

  const magColor = getEarthquakeColor(earthquake.magnitude);
  const isMajor = earthquake.magnitude >= 5.0;

  return (
    <div className="flat-card" style={{ padding: '1.5rem' }}>
      
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <div style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', backgroundColor: magColor, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
            <Activity size={18} strokeWidth={2.5} />
          </div>
          <h3 style={{ fontSize: '1.05rem', fontWeight: '800', margin: 0, color: 'var(--text-main)' }}>{t.quakeTitle}</h3>
        </div>
        <span style={{
          fontSize: '0.75rem',
          fontWeight: '800',
          padding: '3px 10px',
          borderRadius: 'var(--radius-sm)',
          backgroundColor: magColor,
          color: '#ffffff'
        }}>
          M {earthquake.magnitude}
        </span>
      </div>

      {/* Magnitude & Depth */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', margin: '1rem 0' }}>
        <div style={{
          fontSize: '3.2rem',
          fontWeight: '800',
          lineHeight: '1',
          color: magColor,
          letterSpacing: '-0.04em'
        }}>
          {earthquake.magnitude}
          <span style={{ fontSize: '1.2rem', fontWeight: '700', marginLeft: '4px' }}>M</span>
        </div>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.775rem', color: 'var(--text-muted)', fontWeight: '600' }}>
            <Clock size={13} strokeWidth={2.2} />
            <span>{earthquake.date} - {earthquake.time}</span>
          </div>
          <div style={{ fontSize: '0.9rem', fontWeight: '800', color: 'var(--text-main)', marginTop: '0.2rem' }}>
            {t.depth}: {earthquake.depth}
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: '600', marginTop: '0.15rem' }}>
            M = magnitudo, kekuatan gempa di sumbernya.
          </div>
        </div>
      </div>

      {/* Location Area */}
      <div style={{
        padding: '0.7rem 0.85rem',
        borderRadius: 'var(--radius-md)',
        backgroundColor: 'var(--bg-muted)',
        border: 'var(--border-thick)',
        marginBottom: '1rem',
        fontSize: '0.825rem',
        fontWeight: '600',
        color: 'var(--text-main)',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '0.5rem'
      }}>
        <MapPin size={16} color={magColor} strokeWidth={2.5} style={{ flexShrink: 0, marginTop: '1px' }} />
        <span>{earthquake.wilayah}</span>
      </div>

      {/* Jarak + perkiraan guncangan di lokasi pengguna (kota/GPS) */}
      {location && Number.isFinite(location.lat) && Number.isFinite(location.lon) ? (() => {
        const distanceKm = calculateDistance(location.lat, location.lon, earthquake.lat, earthquake.lon);
        const estimate = Number.isFinite(distanceKm)
          ? estimateMmi({ magnitude: earthquake.magnitude, depth: earthquake.depth, distanceKm })
          : null;
        return (
          <div style={{
            padding: '0.7rem 0.85rem',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--bg-muted)',
            border: 'var(--border-thick)',
            marginBottom: '1rem',
            fontSize: '0.825rem',
            fontWeight: '600',
            color: 'var(--text-main)',
            lineHeight: 1.55
          }}>
            {Number.isFinite(distanceKm) ? (
              <div>
                Sekitar {Math.round(distanceKm)} km dari {location.name}
                {location.isGps ? ' (lokasi GPS Anda)' : ''}.
              </div>
            ) : null}
            {estimate ? (
              <div>
                Guncangan di {location.name} diperkirakan <strong>{formatMmiEstimate(estimate)}</strong> (MMI = skala guncangan yang terasa).
                Tanah dan bangunan bisa membuat rasanya beda.
              </div>
            ) : (
              <div>
                Guncangan di {location.name} belum bisa diperkirakan: data kedalaman
                atau jarak tidak ada. GeoSiaga tidak mengarang angka
                ({MMI_ESTIMATE_LABEL}).
              </div>
            )}
            {earthquake.dirasakan && earthquake.dirasakan !== '-' ? (
              <div>
                Laporan dirasakan BMKG: <strong>{earthquake.dirasakan}</strong> (resmi BMKG).
              </div>
            ) : null}
          </div>
        );
      })() : null}

      {/* Shakemap resmi BMKG: hanya bila field Shakemap ada di umpan */}
      {earthquake.shakemap && !shakemapFailed ? (
        <figure style={{ margin: '0 0 1rem 0' }}>
          <a href={earthquake.shakemap} target="_blank" rel="noreferrer">
            <img
              src={earthquake.shakemap}
              alt={`Peta guncangan resmi BMKG untuk gempa M ${earthquake.magnitude} di ${earthquake.wilayah}`}
              loading="lazy"
              onError={() => setShakemapFailed(true)}
              style={{ width: '100%', borderRadius: 'var(--radius-md)', border: 'var(--border-thick)', display: 'block' }}
            />
          </a>
          <figcaption style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: '600', marginTop: '0.4rem', lineHeight: 1.45 }}>
            Peta guncangan resmi BMKG, {earthquake.date} {earthquake.time}.
            Sumber: BMKG. Ketuk untuk ukuran penuh.
          </figcaption>
        </figure>
      ) : (
        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: '600', margin: '0 0 1rem 0', lineHeight: 1.5 }}>
          {shakemapFailed
            ? 'Peta guncangan BMKG gagal dimuat. Ini bukan berarti guncangannya ringan. Cek laporan resmi BMKG.'
            : 'Peta guncangan BMKG tidak ada di data gempa ini.'}
        </p>
      )}

      {/* Tsunami Status & List Toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.4rem',
          fontSize: '0.8rem',
          fontWeight: '800',
          color: isMajor ? 'var(--color-accent)' : 'var(--color-secondary)'
        }}>
          {isMajor ? <AlertTriangle size={16} strokeWidth={2.5} /> : <ShieldCheck size={16} strokeWidth={2.5} />}
          <span>{earthquake.potensi || 'Potensi tsunami belum diketahui'}</span>
        </div>

        {recentQuakes.length > 0 && (
          <button
            onClick={() => setShowList(!showList)}
            className="flat-btn-secondary"
            style={{
              minHeight: '32px',
              padding: '0.35rem 0.75rem',
              fontSize: '0.75rem'
            }}
          >
            <List size={13} strokeWidth={2.2} />
            <span>{showList ? t.closeQuakesBtn : t.recentQuakesBtn}</span>
            {showList ? <ChevronUp size={13} strokeWidth={2.2} /> : <ChevronDown size={13} strokeWidth={2.2} />}
          </button>
        )}
      </div>

      {/* Collapsible History */}
      {showList && (
        <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: 'var(--border-thick)', display: 'flex', flexDirection: 'column', gap: '0.4rem', maxHeight: '18rem', overflowY: 'auto' }}>
          {recentQuakes.map((q, idx) => {
            const color = getEarthquakeColor(q.magnitude);
            return (
              <button
                type="button"
                key={q.id || idx}
                onClick={() => onFocusQuake && onFocusQuake(q)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 8px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--bg-muted)',
                  border: 'var(--border-thick)',
                  cursor: onFocusQuake ? 'pointer' : 'default',
                  fontSize: '0.75rem',
                  gap: '0.5rem',
                  transition: 'transform var(--anim-fast)'
                }}
              >
                <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>
                  <span style={{ fontWeight: '800', color: color, marginRight: '6px' }}>M {q.magnitude}</span>
                  <span style={{ color: 'var(--text-main)', fontWeight: '600' }}>{q.wilayah}</span>
                  <span style={{ color: 'var(--text-muted)', fontSize: '0.62rem', marginLeft: '6px', fontWeight: '600' }}>{q.sumber || 'BMKG'}</span>
                  {location && Number.isFinite(location.lat) && Number.isFinite(location.lon) ? (() => {
                    const d = calculateDistance(location.lat, location.lon, q.lat, q.lon);
                    const est = Number.isFinite(d)
                      ? estimateMmi({ magnitude: q.magnitude, depth: q.depth, distanceKm: d })
                      : null;
                    return est ? (
                      <span
                        title={`Perkiraan guncangan di ${location.name}: ${formatMmiEstimate(est)}`}
                        style={{ color: 'var(--text-muted)', fontSize: '0.62rem', marginLeft: '6px', fontWeight: '700' }}
                      >
                        ≈MMI {est.roman} (perkiraan)
                      </span>
                    ) : null;
                  })() : null}
                </div>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem', whiteSpace: 'nowrap', fontWeight: '500' }}>{q.time}</span>
              </button>
            );
          })}
        </div>
      )}

      <DataSourceBadge data={earthquake} source="BMKG" />
    </div>
  );
}
