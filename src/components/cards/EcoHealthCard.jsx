import React, { useEffect, useMemo, useState, lazy, Suspense } from 'react';
import { HeartPulse, Bike, Footprints, Baby, Wind, ShieldCheck, TrendingUp, ChevronDown, ChevronUp } from 'lucide-react';
import { calculateEcoHealthScore } from '../../utils/healthIndex';
import { translations } from '../../utils/i18n';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { combineMeta } from '../../utils/dataMeta.js';
import {
  ecoDateKey,
  ecoTrendForCity,
  loadEcoHistory,
  recordEcoSnapshot,
  saveEcoHistory
} from '../../utils/ecoTrend.js';

// Grafik tren hanya dimuat saat pengguna membukanya (lazy-load).
const EcoTrendChart = lazy(() =>
  import('../charts/EcoTrendChart.jsx').then((m) => ({ default: m.EcoTrendChart }))
);

export function EcoHealthCard({ aqiData, weatherData, loading, location }) {
  const t = translations;

  

  const numOrNull = (value) => (Number.isFinite(value) ? value : null);
  const aqi = numOrNull(aqiData?.current?.aqi);
  const pm25 = numOrNull(aqiData?.current?.pm25);
  const temp = numOrNull(weatherData?.current?.temp);
  const humidity = numOrNull(weatherData?.current?.humidity);
  const uvIndex = numOrNull(weatherData?.current?.uvIndex);

  // Skor hanya dihitung dari nilai nyata; nilai kosong tidak diganti
  // angka bawaan (AQI 0 / 28°C / 70% / UV 0).
  const dataTersedia = [aqi, pm25, temp, humidity, uvIndex].every((v) => v !== null);
  const health = calculateEcoHealthScore(aqi ?? 0, temp ?? 0, humidity ?? 0, uvIndex ?? 0, pm25 ?? 0);
  const meta = combineMeta([aqiData?.meta, weatherData?.meta].filter(Boolean), 'Open-Meteo (cuaca + US AQI)');
  // Snapshot harian hanya dari data segar: data lama/gagal tidak boleh
  // menjadi "riwayat" seolah teramati hari ini.
  const dataSegar = dataTersedia && !meta.stale && !meta.error && Boolean(meta.fetchedAt);
  const timeZone = weatherData?.timezone || weatherData?.meta?.timezone || null;
  const todayKey = ecoDateKey(new Date(), timeZone);
  const [showTrend, setShowTrend] = useState(false);
  const [ecoHistory, setEcoHistory] = useState(() => loadEcoHistory());

  useEffect(() => {
    if (!dataSegar || !location || !todayKey) return;
    setEcoHistory((prev) => {
      const next = recordEcoSnapshot(prev, {
        location,
        score: health.score,
        dateKey: todayKey,
        recordedAt: meta.fetchedAt
      });
      if (JSON.stringify(next) === JSON.stringify(prev)) return prev;
      return saveEcoHistory(next);
    });
    // health.score + meta.fetchedAt menandai data segar baru; location
    // diwakili koordinatnya agar ganti kota mencatat kota yang benar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSegar, health.score, meta.fetchedAt, location?.lat, location?.lon, location?.name, todayKey]);

  const trendSeries = useMemo(
    () => (location && todayKey ? ecoTrendForCity(ecoHistory, location, todayKey) : []),
    [ecoHistory, location, todayKey]
  );

  if (!dataTersedia && !loading) {
    return (
      <div className="flat-card" style={{ padding: '1.75rem', marginBottom: '1.5rem' }}>
        <h2 style={{ fontSize: '1.1rem', fontWeight: '800', margin: '0 0 0.4rem 0', color: 'var(--text-main)' }}>{t.ecoTitle}</h2>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: 0, fontWeight: '500' }}>
          Skor belum dapat dihitung karena data cuaca atau kualitas udara belum berhasil dimuat.
        </p>
        <DataSourceBadge meta={meta} />
      </div>
    );
  }

  return (
    <div
      className="flat-card"
      style={{
        padding: '1.75rem',
        marginBottom: '1.5rem',
        backgroundColor: 'var(--bg-card)'
      }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1.5rem' }}>
        
        {/* Top: Score & Summary */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1.25rem' }}>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
            
            {/* Flat Score Badge */}
            <div
              style={{
                width: '68px',
                height: '68px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: health.color,
                color: '#ffffff',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <span style={{ fontSize: '1.75rem', fontWeight: '800', lineHeight: 1 }}>
                {health.score}
              </span>
              <span style={{ fontSize: '0.65rem', fontWeight: '700', opacity: 0.9 }}>
                /100
              </span>
            </div>

            <div>
              <span style={{ fontSize: '0.75rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.06em', color: health.color, display: 'block' }}>
                {t.ecoTitle}
              </span>
              <h2 style={{ fontSize: '1.35rem', fontWeight: '800', margin: '0.1rem 0', color: 'var(--text-main)', letterSpacing: '-0.02em' }}>
                {health.category}
              </h2>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: 0, fontWeight: '500' }}>
                {t.ecoSubtitle}
              </p>
            </div>

          </div>

          {/* Exposure Block */}
          <div
            style={{
              padding: '0.65rem 1.15rem',
              borderRadius: 'var(--radius-md)',
              backgroundColor: health.cigs > 1.5 ? 'var(--color-danger-bg)' : 'var(--bg-muted)',
              border: health.cigs > 1.5 ? '2px solid var(--color-danger)' : 'var(--border-thick)',
              display: 'flex',
              alignItems: 'center',
              gap: '0.65rem'
            }}
          >
            <div style={{
              width: '36px',
              height: '36px',
              borderRadius: 'var(--radius-full)',
              backgroundColor: health.cigs > 1.5 ? 'var(--color-danger)' : 'var(--color-secondary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#ffffff'
            }}>
              <HeartPulse size={20} strokeWidth={2.5} />
            </div>
            <div>
              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>
                {t.exposure}
              </span>
              <strong style={{ fontSize: '0.9rem', color: 'var(--text-main)', fontWeight: '800' }}>
                {health.cigs > 0
                  ? `${health.cigs} ${t.cigsUnit}`
                  : t.cleanAir}
              </strong>
            </div>
          </div>

        </div>

        {/* Outdoor Activities Matrix */}
        <div style={{ paddingTop: '1.25rem', borderTop: 'var(--border-thick)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.85rem' }}>
            <ShieldCheck size={16} color="var(--color-secondary)" strokeWidth={2.5} />
            <span style={{ fontSize: '0.75rem', fontWeight: '800', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              {t.activitiesTitle}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.65rem' }}>
            
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.65rem 0.85rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', backgroundColor: health.activities.jogging.color, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', flexShrink: 0 }}>
                <Footprints size={16} strokeWidth={2.5} />
              </div>
              <div style={{ minWidth: 0 }}>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>Jogging</span>
                <strong style={{ fontSize: '0.825rem', color: 'var(--text-main)', fontWeight: '800' }}>
                  {health.activities.jogging.status}
                </strong>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.65rem 0.85rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', backgroundColor: health.activities.cycling.color, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', flexShrink: 0 }}>
                <Bike size={16} strokeWidth={2.5} />
              </div>
              <div style={{ minWidth: 0 }}>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>Sepeda</span>
                <strong style={{ fontSize: '0.825rem', color: 'var(--text-main)', fontWeight: '800' }}>
                  {health.activities.cycling.status}
                </strong>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.65rem 0.85rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', backgroundColor: health.activities.kidsAndSeniors.color, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', flexShrink: 0 }}>
                <Baby size={16} strokeWidth={2.5} />
              </div>
              <div style={{ minWidth: 0 }}>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>Anak & Lansia</span>
                <strong style={{ fontSize: '0.825rem', color: 'var(--text-main)', fontWeight: '800' }}>
                  {health.activities.kidsAndSeniors.status}
                </strong>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.65rem 0.85rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', backgroundColor: health.activities.ventilation.color, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', flexShrink: 0 }}>
                <Wind size={16} strokeWidth={2.5} />
              </div>
              <div style={{ minWidth: 0 }}>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', fontWeight: '600' }}>Ventilasi</span>
                <strong style={{ fontSize: '0.825rem', color: 'var(--text-main)', fontWeight: '800' }}>
                  {health.activities.ventilation.status}
                </strong>
              </div>
            </div>

          </div>
        </div>

        <details>
          <summary style={{ cursor: 'pointer', fontSize: '0.8rem', fontWeight: '800', color: 'var(--color-primary)' }}>
            Kenapa skornya {health.score}? Komponen terlemah: {health.worstComponent.label} ({health.worstComponent.score}/100)
          </summary>
          <ul style={{ margin: '0.6rem 0 0 0', paddingLeft: '1.1rem', fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: '600', lineHeight: 1.6 }}>
            {health.components.map((c) => (
              <li key={c.key}>{c.label}: {c.score}/100 (bobot {Math.round(c.weight * 100)}%, {c.detail})</li>
            ))}
            <li>Komponen kualitas udara memakai US AQI dari Open-Meteo (model Copernicus), bukan ISPU Indonesia.</li>
            <li>Skor Eco-Health adalah skor perkiraan GeoSiaga, bukan indeks kesehatan resmi.</li>
            <li>PM2.5 dipakai untuk estimasi ekuivalensi rokok pasif harian, bukan bobot skor.</li>
          </ul>
        </details>

        <div>
          <button
            type="button"
            onClick={() => setShowTrend((value) => !value)}
            aria-expanded={showTrend}
            className="flat-btn-secondary"
            style={{ minHeight: '36px', padding: '0.4rem 0.85rem', fontSize: '0.8rem', fontWeight: '800' }}
          >
            <TrendingUp size={15} strokeWidth={2.5} />
            <span>Tren Eco-Health 7 hari (perangkat ini)</span>
            {showTrend ? <ChevronUp size={15} strokeWidth={2.5} /> : <ChevronDown size={15} strokeWidth={2.5} />}
          </button>
          {showTrend ? (
            <div style={{ marginTop: '0.85rem' }}>
              <Suspense fallback={<p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: '600', margin: 0 }}>Memuat grafik tren…</p>}>
                <EcoTrendChart series={trendSeries} locationName={location?.name || ''} />
              </Suspense>
            </div>
          ) : null}
        </div>

      </div>
      <DataSourceBadge meta={meta} />
    </div>
  );
}
