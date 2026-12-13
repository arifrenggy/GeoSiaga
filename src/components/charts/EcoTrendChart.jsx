import React from 'react';
import { ecoTrendCoverage } from '../../utils/ecoTrend.js';

const BULAN_SINGKAT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function labelTanggal(dateKey) {
  const [, bulan, hari] = String(dateKey || '').split('-').map(Number);
  if (!bulan || !hari) return dateKey || '';
  return `${hari} ${BULAN_SINGKAT[bulan - 1]}`;
}

function warnaSkor(score) {
  if (score >= 80) return '#10b981';
  if (score >= 60) return '#f59e0b';
  if (score >= 40) return '#f97316';
  return '#ef4444';
}

/**
 * Grafik batang tren Eco-Health 7 hari dari snapshot lokal.
 * Hari tanpa snapshot digambar sebagai slot kosong berlabel
 * "tidak ada data" — tidak diinterpolasi, tidak diisi perkiraan.
 * Komponen ini di-lazy-load dari EcoHealthCard.
 */
export function EcoTrendChart({ series = [], locationName = '' }) {
  const coverage = ecoTrendCoverage(series);
  const width = 560;
  const height = 180;
  const padding = { top: 24, right: 12, bottom: 34, left: 12 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const slot = series.length ? plotWidth / series.length : plotWidth;
  const barWidth = Math.min(44, slot * 0.62);

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Tren Eco-Health 7 hari${locationName ? ` di ${locationName}` : ''}: ${coverage} dari ${series.length} hari punya data di perangkat ini`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
      >
        {/* Garis dasar */}
        <line
          x1={padding.left}
          x2={width - padding.right}
          y1={padding.top + plotHeight}
          y2={padding.top + plotHeight}
          stroke="var(--border-color, #d1d5db)"
          strokeWidth="2"
        />
        {series.map((point, index) => {
          const centerX = padding.left + slot * index + slot / 2;
          const hasData = point.score !== null && point.score !== undefined;
          const barHeight = hasData ? Math.max(3, (point.score / 100) * plotHeight) : 0;
          const y = padding.top + plotHeight - barHeight;
          return (
            <g key={point.dateKey}>
              {hasData ? (
                <>
                  <rect
                    x={centerX - barWidth / 2}
                    y={y}
                    width={barWidth}
                    height={barHeight}
                    rx="5"
                    fill={warnaSkor(point.score)}
                  />
                  <text
                    x={centerX}
                    y={y - 6}
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="800"
                    fill="var(--text-main)"
                  >
                    {point.score}
                  </text>
                </>
              ) : (
                <>
                  <rect
                    x={centerX - barWidth / 2}
                    y={padding.top + 6}
                    width={barWidth}
                    height={plotHeight - 6}
                    rx="5"
                    fill="none"
                    stroke="var(--border-color, #d1d5db)"
                    strokeDasharray="4 4"
                    strokeWidth="1.5"
                  />
                  <text
                    x={centerX}
                    y={padding.top + plotHeight / 2}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="var(--text-muted)"
                  >
                    tidak
                  </text>
                  <text
                    x={centerX}
                    y={padding.top + plotHeight / 2 + 13}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="var(--text-muted)"
                  >
                    ada data
                  </text>
                </>
              )}
              <text
                x={centerX}
                y={height - 12}
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                fill="var(--text-muted)"
              >
                {labelTanggal(point.dateKey)}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Daftar teks: aksesibel dan tidak bergantung pada grafik */}
      <ul style={{ margin: '0.4rem 0 0 0', paddingLeft: '1.1rem', fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: '600', lineHeight: 1.6 }}>
        {series.map((point) => (
          <li key={point.dateKey}>
            {labelTanggal(point.dateKey)}:{' '}
            {point.score === null || point.score === undefined
              ? 'tidak ada data di perangkat ini'
              : `skor ${point.score}/100`}
          </li>
        ))}
      </ul>

      <p style={{ margin: '0.6rem 0 0 0', fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: '600', lineHeight: 1.55 }}>
        Riwayat ini hanya dari perangkat ini ({coverage} dari {series.length} hari tercatat).
        Hari kosong berarti aplikasi tidak dibuka atau data tidak segar hari itu — celah
        tidak diisi perkiraan. Skor hari ini tercatat saat data cuaca dan kualitas udara segar.
      </p>
    </div>
  );
}
