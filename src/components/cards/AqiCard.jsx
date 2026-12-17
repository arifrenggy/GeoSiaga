import React from 'react';
import { Wind } from 'lucide-react';
import { getAqiInfo } from '../../utils/aqi';
import { translations } from '../../utils/i18n';
import { DataSourceBadge } from '../common/DataSourceBadge';

export function AqiCard({ data, loading }) {
  const t = translations;

  

  const current = data?.current || {};
  // Nilai ini US AQI dari Open-Meteo (model Copernicus), bukan ISPU.
  // Data kosong tampil "belum tersedia", bukan AQI 0 "Baik".
  const aqi = Number.isFinite(current.aqi) ? current.aqi : null;
  const aqiInfo = aqi === null
    ? { label: loading ? 'Memuat…' : 'Belum tersedia', color: '#64748b', advice: 'Data US AQI belum ada, jadi udara belum bisa dinilai.' }
    : getAqiInfo(aqi);
  const pollutant = (value) => (Number.isFinite(value) ? value : '--');

  // Position percentage on standard 0-500 US AQI scale
  const needlePercent = aqi === null ? 0 : Math.min(100, Math.max(0, (aqi / 500) * 100));

  return (
    <div className="flat-card" style={{ padding: '1.5rem' }}>
      
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <div style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', backgroundColor: aqiInfo.color, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
            <Wind size={18} strokeWidth={2.5} />
          </div>
          <div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: '800', margin: 0, color: 'var(--text-main)' }}>{t.aqiTitle}</h3>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: '600' }}>{t.aqiSubtitle}</span>
          </div>
        </div>
        <span style={{
          fontSize: '0.75rem',
          fontWeight: '800',
          padding: '3px 10px',
          borderRadius: 'var(--radius-sm)',
          backgroundColor: aqiInfo.color,
          color: '#ffffff'
        }}>
          {aqiInfo.label}
        </span>
      </div>

      {/* Main AQI Numeric Readout */}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.85rem', margin: '0.85rem 0 0.5rem 0' }}>
        <div style={{
          fontSize: '3.4rem',
          fontWeight: '800',
          lineHeight: '1',
          color: aqiInfo.color,
          letterSpacing: '-0.04em'
        }}>
          {aqi === null ? '--' : aqi}
        </div>
        <div>
          <strong style={{ fontSize: '1.15rem', color: 'var(--text-main)', display: 'block', fontWeight: '800', lineHeight: 1.2 }}>
            {aqiInfo.label}
          </strong>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: '600' }}>
            Angka US AQI dari Open-Meteo (model Copernicus), bukan ISPU Indonesia
          </span>
        </div>
      </div>

      {/* Official 0-500 Continuous Gauge Scale Bar with Needle Position Marker */}
      <div style={{ margin: '1.25rem 0 0.5rem 0' }}>
        <div
          style={{
            height: '10px',
            width: '100%',
            borderRadius: '4px',
            background: 'linear-gradient(to right, #10b981 0%, #10b981 10%, #eab308 10%, #eab308 20%, #f97316 20%, #f97316 30%, #ef4444 30%, #ef4444 40%, #a855f7 40%, #a855f7 60%, #7f1d1d 60%, #7f1d1d 100%)',
            position: 'relative',
            border: '1px solid rgba(0, 0, 0, 0.1)'
          }}
          title={aqi === null ? 'US AQI belum tersedia' : `US AQI ${aqi} dari skala 0–500. Makin besar, makin kotor udaranya.`}
        >
          {/* Vertical Needle / Pointer Indicator */}
          <div
            style={{
              position: 'absolute',
              top: '-6px',
              left: `${needlePercent}%`,
              width: '4px',
              height: '22px',
              backgroundColor: 'var(--text-main)',
              border: '1px solid #ffffff',
              borderRadius: '2px',
              transform: 'translateX(-50%)',
              transition: 'left 600ms cubic-bezier(0.16, 1, 0.3, 1)',
              boxShadow: '0 1px 3px rgba(0,0,0,0.3)'
            }}
          />
        </div>

        {/* Scale Ticks / Threshold Indicators */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '0.675rem',
          color: 'var(--text-muted)',
          fontWeight: '600',
          marginTop: '0.45rem'
        }}>
          <span>0 Baik</span>
          <span>100 Sedang</span>
          <span>150 Sensitif</span>
          <span>200 Tidak sehat</span>
          <span>500 Berbahaya</span>
        </div>
      </div>

      {/* Advice */}
      <p style={{ fontSize: '0.825rem', color: 'var(--text-muted)', margin: '0.85rem 0 1.15rem 0', lineHeight: '1.45', fontWeight: '500' }}>
        {aqiInfo.advice}
      </p>

      {/* Pollutant Breakdown Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0.5rem' }}>
        <div style={{ padding: '0.5rem 0.35rem', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-muted)', textAlign: 'center', border: 'var(--border-thick)' }}>
          <span style={{ fontSize: '0.675rem', color: 'var(--text-muted)', fontWeight: '700' }}>PM2.5</span>
          <div style={{ fontSize: '0.875rem', fontWeight: '800', color: 'var(--text-main)' }}>{pollutant(current.pm25)}</div>
        </div>
        <div style={{ padding: '0.5rem 0.35rem', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-muted)', textAlign: 'center', border: 'var(--border-thick)' }}>
          <span style={{ fontSize: '0.675rem', color: 'var(--text-muted)', fontWeight: '700' }}>PM10</span>
          <div style={{ fontSize: '0.875rem', fontWeight: '800', color: 'var(--text-main)' }}>{pollutant(current.pm10)}</div>
        </div>
        <div style={{ padding: '0.5rem 0.35rem', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-muted)', textAlign: 'center', border: 'var(--border-thick)' }}>
          <span style={{ fontSize: '0.675rem', color: 'var(--text-muted)', fontWeight: '700' }}>NO₂</span>
          <div style={{ fontSize: '0.875rem', fontWeight: '800', color: 'var(--text-main)' }}>{pollutant(current.no2)}</div>
        </div>
        <div style={{ padding: '0.5rem 0.35rem', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-muted)', textAlign: 'center', border: 'var(--border-thick)' }}>
          <span style={{ fontSize: '0.675rem', color: 'var(--text-muted)', fontWeight: '700' }}>SO₂</span>
          <div style={{ fontSize: '0.875rem', fontWeight: '800', color: 'var(--text-main)' }}>{pollutant(current.so2)}</div>
        </div>
      </div>

      <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', margin: '0.55rem 0 0 0', fontWeight: '600', lineHeight: 1.45 }}>
        PM2.5/PM10: debu halus di udara (µg/m³), makin kecil makin baik. NO₂/SO₂: gas polusi.
      </p>

      <DataSourceBadge data={data} source="Open-Meteo (US AQI, model Copernicus)" />
    </div>
  );
}
