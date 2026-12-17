import React from 'react';
import { Droplets, Wind, Gauge } from 'lucide-react';
import { getWeatherVisual } from '../../utils/weatherIcons';
import { translations } from '../../utils/i18n';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { displayLocationLabel } from '../../utils/locationLabel';

export function WeatherCard({ data, locationName, location, bmkg, loading }) {
  const labelLengkap = displayLocationLabel(location || { name: locationName });
  const koordinat = Number.isFinite(Number(location?.lat)) && Number.isFinite(Number(location?.lon))
    ? `${Number(location.lat).toFixed(4)}, ${Number(location.lon).toFixed(4)}`
    : null;
  const t = translations;

  

  const current = data?.current || {};
  const adaData = Number.isFinite(current.temp);
  const visual = adaData && Number.isFinite(current.weatherCode) ? getWeatherVisual(current.weatherCode) : { icon: getWeatherVisual(3).icon, label: 'Belum tersedia', bg: 'var(--bg-muted)', color: 'var(--text-muted)' };
  const CurrentIcon = visual.icon;

  return (
    <div className="flat-card" style={{ padding: '1.5rem' }}>
      
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <div style={{
            width: '34px',
            height: '34px',
            borderRadius: 'var(--radius-full)',
            backgroundColor: visual.bg,
            border: `1px solid ${visual.color}40`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <CurrentIcon size={19} color={visual.color} strokeWidth={2.5} />
          </div>
          <h3 style={{ fontSize: '1.05rem', fontWeight: '800', margin: 0, color: 'var(--text-main)' }}>{t.weatherTitle}</h3>
        </div>
        <span style={{
          fontSize: '0.75rem',
          fontWeight: '800',
          padding: '3px 8px',
          borderRadius: 'var(--radius-sm)',
          backgroundColor: visual.bg,
          color: visual.color,
          border: `1px solid ${visual.color}35`
        }}>
          {visual.label}
        </span>
      </div>

      {/* Main Temp with Weather Icon */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.85rem 0' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.85rem' }}>
          <div style={{
            fontSize: '3.2rem',
            fontWeight: '800',
            lineHeight: '1',
            color: 'var(--text-main)',
            letterSpacing: '-0.04em'
          }}>
            {adaData ? `${current.temp}°C` : '--°C'}
          </div>
          <div>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>{t.feelsLike}</span>
            <strong style={{ fontSize: '1.05rem', color: 'var(--text-main)', fontWeight: '800' }}>{Number.isFinite(current.feelsLike) ? `${current.feelsLike}°C` : '--°C'}</strong>
          </div>
        </div>

        <div style={{
          width: '54px',
          height: '54px',
          borderRadius: 'var(--radius-md)',
          backgroundColor: visual.bg,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          border: `1px solid ${visual.color}30`
        }}>
          <CurrentIcon size={32} color={visual.color} strokeWidth={2.5} />
        </div>
      </div>

      {/* Summary */}
      <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: '0 0 1.25rem 0', fontWeight: '500' }}>
        {adaData ? `Kondisi cuaca di ${labelLengkap} terpantau ${visual.label.toLowerCase()}.` : 'Data cuaca belum berhasil dimuat dari sumber.'}
      </p>

      {/* Weather Metrics */}
      <div className="weather-metrics" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.5rem', minWidth: 0, borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
          <Droplets size={17} color="var(--color-primary)" strokeWidth={2.5} style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '0.675rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>{t.humidity}</span>
            <strong style={{ fontSize: '0.85rem', color: 'var(--text-main)', fontWeight: '800' }}>{Number.isFinite(current.humidity) ? `${current.humidity}%` : '--%'}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.5rem', minWidth: 0, borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
          <Wind size={17} color="var(--color-secondary)" strokeWidth={2.5} style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '0.675rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>{t.windSpeed}</span>
            <strong style={{ fontSize: '0.85rem', color: 'var(--text-main)', fontWeight: '800' }}>{Number.isFinite(current.windSpeed) ? `${current.windSpeed} km/j` : '-- km/j'}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.5rem', minWidth: 0, borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
          <Gauge size={17} color="var(--color-accent)" strokeWidth={2.5} style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '0.675rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>{t.pressure}</span>
            <strong style={{ fontSize: '0.85rem', color: 'var(--text-main)', fontWeight: '800' }}>{Number.isFinite(current.pressure) ? `${Math.round(current.pressure)} hPa` : '-- hPa'}</strong>
          </div>
        </div>
      </div>

      {/* Asal-usul suhu: lokasi persis, koordinat, sumber, jam data */}
      <div style={{ marginTop: '0.85rem', fontSize: '0.75rem', color: 'var(--text-muted)', lineHeight: 1.55 }}>
        <div><strong style={{ color: 'var(--text-main)' }}>Lokasi:</strong> {labelLengkap}{koordinat ? ` (${koordinat})` : ''}</div>
        {adaData && (
          <div>
            Suhu aktual Open-Meteo{Number.isFinite(current.tempExact) ? ` ${String(current.tempExact).replace('.', ',')}°C (ditampilkan ${current.temp}°C)` : ` ${current.temp}°C`}
            {Number.isFinite(current.feelsLike) ? `; terasa seperti ${current.feelsLike}°C karena kelembapan/angin, bukan suhu udara sebenarnya` : ''}.
            {current.time ? ` Data model pukul ${String(current.time).slice(11, 16)} waktu setempat${data?.timezone ? ` (${data.timezone})` : ''}.` : ''}
            {' '}Suhu model bisa berbeda 1–3°C dari aplikasi lain karena titik dan model prakiraannya berbeda.
          </div>
        )}
      </div>

      {/* Pembanding resmi BMKG per kelurahan/desa */}
      <div style={{ marginTop: '0.65rem', padding: '0.65rem 0.75rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)', fontSize: '0.8rem', lineHeight: 1.55 }}>
        <strong style={{ color: 'var(--text-main)' }}>Pembanding resmi BMKG</strong>
        {bmkg?.available ? (
          <div style={{ color: 'var(--text-muted)' }}>
            Prakiraan BMKG untuk {[bmkg.location?.desa, bmkg.location?.kecamatan, bmkg.location?.kotkab].filter(Boolean).join(', ')}:
            {' '}<strong style={{ color: 'var(--text-main)' }}>{bmkg.temp}°C</strong>
            {bmkg.weatherDesc ? `, ${bmkg.weatherDesc.toLowerCase()}` : ''}
            {Number.isFinite(bmkg.humidity) ? `, kelembapan ${bmkg.humidity}%` : ''}
            {bmkg.slotLocal ? ` — slot prakiraan ${String(bmkg.slotLocal).slice(0, 16)} waktu setempat` : ''}.
            {' '}Sumber: BMKG (prakiraan cuaca per kelurahan/desa).
          </div>
        ) : (
          <div style={{ color: 'var(--text-muted)' }}>
            {bmkg?.error || 'Prakiraan BMKG per kelurahan/desa belum dimuat untuk lokasi ini.'}
          </div>
        )}
      </div>

      <DataSourceBadge data={data} source="Open-Meteo (cuaca)" />
    </div>
  );
}
