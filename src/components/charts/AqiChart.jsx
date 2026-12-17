import React, { useState } from 'react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from 'recharts';
import { Activity, TrendingUp, TrendingDown, Clock, ChevronDown, ChevronUp } from 'lucide-react';
import { getAqiInfo } from '../../utils/aqi';
import { airCategory, airTrendSummary, dailyAirStrip, plainAirSentence } from '../../utils/airTrend.js';
import { ecoDateKey } from '../../utils/ecoTrend.js';
import { translations } from '../../utils/i18n';

/**
 * Tren kualitas udara bahasa awam.
 * Tampilan utama: satu kalimat kondisi hari ini + strip warna 7 hari
 * (rata-rata harian US AQI dari data per jam Open-Meteo) + ringkasan
 * tren satu kalimat. Warna tidak pernah sendirian: tiap hari ada kata
 * kategorinya. Grafik per jam lama tetap ada di bagian detail.
 */
export function AqiChart({ hourlyData, timezone, current, locationName = '', ecoScore = null, stale = false, loading = false }) {
  const [metric, setMetric] = useState('aqi'); // 'aqi' | 'pm25'
  const [showDetail, setShowDetail] = useState(false);
  const t = translations;

  const currentAqi = Number.isFinite(current?.aqi) ? current.aqi : null;
  const currentPm25 = Number.isFinite(current?.pm25) ? current.pm25 : null;
  const todayKey = String(current?.time || '').slice(0, 10)
    || ecoDateKey(new Date(), null)
    || '';
  const strip = dailyAirStrip(hourlyData, todayKey);
  const sentence = loading && currentAqi === null
    ? 'Memuat data kualitas udara…'
    : plainAirSentence({ aqi: currentAqi, locationName, stale });
  const todayCategory = stale ? null : airCategory(currentAqi);
  const summary = airTrendSummary(strip);
  const stripCoverage = strip.filter((day) => day.aqi !== null).length;
  const dataTime = current?.time ? String(current.time).slice(11, 16) : null;

  // Grafik detail: jam-jam hari ini saja (hourly kini memuat 6 hari
  // ke belakang untuk strip + prakiraan; jangan ambil 24 jam pertama).
  const todayHours = (hourlyData?.time || [])
    .map((timeStr, index) => ({ timeStr, index }))
    .filter(({ timeStr }) => String(timeStr).slice(0, 10) === todayKey);
  const chartRows = (todayHours.length ? todayHours : (hourlyData?.time || []).map((timeStr, index) => ({ timeStr, index })).slice(-24))
    .map(({ timeStr, index }) => {
      const hour = String(timeStr).slice(11, 13).padStart(2, '0') + ':00';
      const aqiRaw = hourlyData?.us_aqi?.[index];
      const pm25Raw = hourlyData?.pm2_5?.[index];
      const aqiVal = Number.isFinite(aqiRaw) ? Math.round(aqiRaw) : null;
      const pm25Val = Number.isFinite(pm25Raw) ? Math.round(pm25Raw * 10) / 10 : null;
      const aqiMeta = aqiVal === null ? { label: 'Belum ada data', color: '#64748b', advice: '' } : getAqiInfo(aqiVal);
      return {
        time: hour,
        fullTime: `${hour}${timezone ? ` (${timezone})` : ''}`,
        aqi: aqiVal,
        pm25: pm25Val,
        label: aqiMeta.label,
        color: aqiMeta.color,
        advice: aqiMeta.advice
      };
    })
    .filter((row) => row.aqi !== null || row.pm25 !== null);

  const aqiValues = chartRows.map((d) => d.aqi).filter((v) => v !== null);
  const avgAqi = aqiValues.length ? Math.round(aqiValues.reduce((a, b) => a + b, 0) / aqiValues.length) : null;
  const avgInfo = avgAqi === null ? { label: 'Belum ada data', color: '#64748b' } : getAqiInfo(avgAqi);
  const pm25Values = chartRows.map((d) => d.pm25).filter((v) => v !== null);
  let maxItem = chartRows[0] || null;
  let minItem = chartRows[0] || null;
  chartRows.forEach((item) => {
    if (item.aqi !== null && (maxItem?.aqi === null || item.aqi > maxItem.aqi)) maxItem = item;
    if (item.aqi !== null && (minItem?.aqi === null || item.aqi < minItem.aqi)) minItem = item;
  });

  const isAqi = metric === 'aqi';
  const strokeColor = isAqi ? avgInfo.color : '#0284c7';
  const gradientId = isAqi ? 'dynamicAqiGradient' : 'dynamicPm25Gradient';

  const CustomTooltip = ({ active, payload }) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      return (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: 'var(--border-thick)',
            borderRadius: 'var(--radius-md)',
            padding: '0.75rem 0.95rem',
            boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
            minWidth: '190px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem', borderBottom: '1px solid var(--border-flat)', paddingBottom: '0.25rem' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: '800', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Clock size={12} /> {data.fullTime}
            </span>
            <span
              style={{
                fontSize: '0.675rem',
                fontWeight: '800',
                padding: '2px 6px',
                borderRadius: '4px',
                backgroundColor: `${data.color}22`,
                color: data.color
              }}
            >
              {data.label}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', margin: '0.35rem 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: '600' }}>US AQI:</span>
              <strong style={{ fontSize: '0.95rem', color: data.color, fontWeight: '900' }}>{data.aqi ?? '--'}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: '600' }}>PM2.5:</span>
              <strong style={{ fontSize: '0.85rem', color: 'var(--text-main)', fontWeight: '800' }}>{data.pm25 ?? '--'} µg/m³</strong>
            </div>
          </div>
          {data.advice ? (
            <div style={{ marginTop: '0.35rem', paddingTop: '0.3rem', borderTop: '1px dashed var(--border-flat)', fontSize: '0.675rem', color: 'var(--text-muted)', lineHeight: 1.3 }}>
              {data.advice}
            </div>
          ) : null}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="flat-card" style={{ padding: '1.5rem' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', marginBottom: '0.85rem' }}>
        <div style={{
          width: '32px',
          height: '32px',
          borderRadius: 'var(--radius-full)',
          backgroundColor: todayCategory ? todayCategory.color : 'rgba(100, 116, 139, 0.15)',
          color: todayCategory ? todayCategory.textColor : 'var(--text-muted)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0
        }}>
          <Activity size={18} strokeWidth={2.5} />
        </div>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ fontSize: '1.05rem', fontWeight: '800', margin: 0, color: 'var(--text-main)' }}>
            Kualitas udara minggu ini
          </h3>
          <span style={{ fontSize: '0.725rem', color: 'var(--text-muted)', fontWeight: '600' }}>
            Bahasa sederhana dari US AQI (Open-Meteo, model Copernicus) — bukan ISPU
          </span>
        </div>
      </div>

      {/* Kalimat utama bahasa awam */}
      <p style={{ fontSize: '1.15rem', fontWeight: '800', lineHeight: 1.35, color: 'var(--text-main)', margin: '0 0 1rem 0' }}>
        {sentence}
      </p>

      {/* Strip warna per hari, selalu dengan kata kategori */}
      {strip.length ? (
        <div
          role="list"
          aria-label={`Kualitas udara 7 hari terakhir${locationName ? ` di ${locationName}` : ''}: ${stripCoverage} dari ${strip.length} hari punya data`}
          style={{ display: 'grid', gridTemplateColumns: `repeat(${strip.length}, minmax(0, 1fr))`, gap: '0.35rem' }}
        >
          {strip.map((day) => {
            const hasData = day.aqi !== null && day.category;
            return (
              <div
                key={day.dateKey}
                role="listitem"
                aria-label={hasData
                  ? `${day.dayName} ${day.dateNumber}${day.isToday ? ' (hari ini)' : ''}: ${day.category.word}, rata-rata US AQI ${day.aqi}, kategori ${day.category.official}`
                  : `${day.dayName} ${day.dateNumber}${day.isToday ? ' (hari ini)' : ''}: belum ada data`}
                title={hasData
                  ? `${day.dayName} ${day.dateNumber}: ${day.category.word} (rata-rata US AQI ${day.aqi})`
                  : `${day.dayName} ${day.dateNumber}: belum ada data`}
                style={{
                  borderRadius: 'var(--radius-sm)',
                  padding: '0.45rem 0.15rem',
                  textAlign: 'center',
                  backgroundColor: hasData ? day.category.color : 'var(--bg-muted)',
                  color: hasData ? day.category.textColor : 'var(--text-muted)',
                  border: hasData
                    ? (day.isToday ? '2px solid var(--text-main)' : '2px solid transparent')
                    : '2px dashed var(--border-flat, #d1d5db)',
                  minWidth: 0
                }}
              >
                <span style={{ display: 'block', fontSize: '0.65rem', fontWeight: '800', lineHeight: 1.2 }}>
                  {day.isToday ? 'Hari ini' : day.dayName}
                </span>
                <span style={{ display: 'block', fontSize: '0.8rem', fontWeight: '900', lineHeight: 1.25 }}>
                  {day.dateNumber}
                </span>
                <span style={{ display: 'block', fontSize: '0.62rem', fontWeight: '800', lineHeight: 1.2, overflowWrap: 'break-word' }}>
                  {hasData ? day.category.word : 'Belum ada data'}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Ringkasan tren satu kalimat */}
      <p style={{ fontSize: '0.9rem', fontWeight: '700', color: 'var(--text-main)', margin: '0.85rem 0 0 0', lineHeight: 1.45 }}>
        {summary}
      </p>
      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: '600', margin: '0.35rem 0 0 0', lineHeight: 1.45 }}>
        Warna tiap hari dari rata-rata US AQI hari itu. “Kurang sehat” berarti tidak sehat bagi kelompok sensitif
        (anak, lansia, asma). Hari abu-abu berarti datanya belum cukup, bukan berarti udaranya bersih.
      </p>

      {/* Angka detail kecil */}
      <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: '600', margin: '0.85rem 0 0 0', lineHeight: 1.55 }}>
        Detail: US AQI saat ini {currentAqi === null ? 'belum tersedia' : `${currentAqi} (${getAqiInfo(currentAqi).label})`}
        {' • '}PM2.5 {currentPm25 === null ? 'belum tersedia' : `${currentPm25} µg/m³`}
        {Number.isFinite(ecoScore) ? ` • Skor Eco-Health perkiraan GeoSiaga ${ecoScore}/100 (bukan indeks resmi)` : ''}
        {' • '}Sumber Open-Meteo (model Copernicus), bukan ISPU
        {dataTime ? ` • data pukul ${dataTime}${timezone ? ` ${timezone}` : ''}` : ''}
        {stale ? ' • data terakhir yang tersimpan, belum tentu keadaan sekarang' : ''}
      </p>

      {/* Grafik lama sebagai detail yang bisa dibuka */}
      <button
        type="button"
        onClick={() => setShowDetail((value) => !value)}
        aria-expanded={showDetail}
        className="flat-btn-secondary"
        style={{ minHeight: '44px', padding: '0.4rem 0.85rem', fontSize: '0.8rem', fontWeight: '800', marginTop: '0.85rem' }}
      >
        <span>Lihat grafik per jam hari ini</span>
        {showDetail ? <ChevronUp size={15} strokeWidth={2.5} /> : <ChevronDown size={15} strokeWidth={2.5} />}
      </button>

      {showDetail ? (
        chartRows.length ? (
          <div style={{ marginTop: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: '800', color: 'var(--text-main)' }}>
                {t.aqiTrend || 'Tren Kualitas Udara'} (per jam, hari ini)
              </span>
              <div style={{ display: 'flex', gap: '0.3rem', backgroundColor: 'var(--bg-muted)', padding: '3px', borderRadius: 'var(--radius-sm)' }}>
                <button
                  type="button"
                  onClick={() => setMetric('aqi')}
                  style={{
                    minHeight: '44px',
                    padding: '4px 12px',
                    fontSize: '0.75rem',
                    fontWeight: '800',
                    borderRadius: 'var(--radius-sm)',
                    border: metric === 'aqi' ? '1px solid var(--color-primary)' : 'none',
                    backgroundColor: metric === 'aqi' ? 'var(--bg-card)' : 'transparent',
                    color: metric === 'aqi' ? 'var(--color-primary)' : 'var(--text-muted)',
                    cursor: 'pointer'
                  }}
                >
                  {t.metricAqi || 'US AQI'}
                </button>
                <button
                  type="button"
                  onClick={() => setMetric('pm25')}
                  style={{
                    minHeight: '44px',
                    padding: '4px 12px',
                    fontSize: '0.75rem',
                    fontWeight: '800',
                    borderRadius: 'var(--radius-sm)',
                    border: metric === 'pm25' ? '1px solid #0284c7' : 'none',
                    backgroundColor: metric === 'pm25' ? 'var(--bg-card)' : 'transparent',
                    color: metric === 'pm25' ? '#0284c7' : 'var(--text-muted)',
                    cursor: 'pointer'
                  }}
                >
                  PM2.5 (µg/m³)
                </button>
              </div>
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
              gap: '0.5rem',
              marginBottom: '1rem'
            }}>
              <div style={{ padding: '0.55rem 0.75rem', backgroundColor: 'var(--bg-muted)', borderRadius: 'var(--radius-sm)', border: 'var(--border-thick)' }}>
                <span style={{ fontSize: '0.675rem', fontWeight: '700', color: 'var(--text-muted)', display: 'block' }}>Rata-rata hari ini</span>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                  <strong style={{ fontSize: '1rem', fontWeight: '900', color: avgInfo.color }}>
                    {isAqi ? (avgAqi ?? '--') : (pm25Values.length ? (pm25Values.reduce((a, b) => a + b, 0) / pm25Values.length).toFixed(1) : '--')}
                  </strong>
                  <span style={{ fontSize: '0.7rem', fontWeight: '700', color: avgInfo.color }}>
                    {isAqi ? `(${avgInfo.label})` : 'µg/m³'}
                  </span>
                </div>
              </div>
              <div style={{ padding: '0.55rem 0.75rem', backgroundColor: 'var(--bg-muted)', borderRadius: 'var(--radius-sm)', border: 'var(--border-thick)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                  <TrendingUp size={12} color="#ef4444" />
                  <span style={{ fontSize: '0.675rem', fontWeight: '700', color: 'var(--text-muted)' }}>Puncak tertinggi</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                  <strong style={{ fontSize: '1rem', fontWeight: '900', color: maxItem?.color || 'var(--text-main)' }}>
                    {isAqi ? (maxItem?.aqi ?? '--') : (maxItem?.pm25 ?? '--')}
                  </strong>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: '600' }}>
                    {maxItem ? `pukul ${maxItem.time}` : ''}
                  </span>
                </div>
              </div>
              <div style={{ padding: '0.55rem 0.75rem', backgroundColor: 'var(--bg-muted)', borderRadius: 'var(--radius-sm)', border: 'var(--border-thick)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                  <TrendingDown size={12} color="#10b981" />
                  <span style={{ fontSize: '0.675rem', fontWeight: '700', color: 'var(--text-muted)' }}>Terendah / terbersih</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '2px' }}>
                  <strong style={{ fontSize: '1rem', fontWeight: '900', color: minItem?.color || 'var(--text-main)' }}>
                    {isAqi ? (minItem?.aqi ?? '--') : (minItem?.pm25 ?? '--')}
                  </strong>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: '600' }}>
                    {minItem ? `pukul ${minItem.time}` : ''}
                  </span>
                </div>
              </div>
            </div>

            <div style={{ width: '100%', height: 195 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartRows} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dynamicAqiGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={strokeColor} stopOpacity={0.45} />
                      <stop offset="95%" stopColor={strokeColor} stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="dynamicPm25Gradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0284c7" stopOpacity={0.45} />
                      <stop offset="95%" stopColor="#0284c7" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-flat)" vertical={false} />
                  <XAxis
                    dataKey="time"
                    stroke="var(--text-muted)"
                    fontSize={11}
                    fontWeight={600}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    stroke="var(--text-muted)"
                    fontSize={11}
                    fontWeight={600}
                    tickLine={false}
                    domain={[0, 'auto']}
                  />
                  {isAqi && <ReferenceLine y={50} stroke="#10b981" strokeDasharray="2 2" opacity={0.6} />}
                  {isAqi && <ReferenceLine y={100} stroke="#eab308" strokeDasharray="2 2" opacity={0.6} />}
                  {isAqi && <ReferenceLine y={150} stroke="#ef4444" strokeDasharray="2 2" opacity={0.6} />}
                  <Tooltip content={<CustomTooltip />} />
                  <Area
                    type="monotone"
                    dataKey={metric}
                    stroke={strokeColor}
                    strokeWidth={3}
                    fillOpacity={1}
                    fill={`url(#${gradientId})`}
                    name={isAqi ? 'US AQI' : 'PM2.5 (µg/m³)'}
                    connectNulls={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', fontWeight: '600', marginTop: '1rem' }}>
            Data per jam hari ini belum tersedia.
          </p>
        )
      ) : null}
    </div>
  );
}
