import { useEffect, useState, useCallback } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  PieChart, Pie, Cell,
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar,
} from 'recharts';
import { adminApi } from '../services/api';
import './AnalyticsDashboard.css';

// ── Colour palette ─────────────────────────────────────────────────────────
const DEPT_COLORS   = ['#4f8ef7', '#34c983', '#f7c948', '#f7634f'];
const SLA_COLORS    = { met: '#34c983', breached: '#f7634f', overdue: '#f7c948', onSchedule: '#4f8ef7' };
const STATUS_COLORS = ['#34c983', '#f7c948', '#4f8ef7', '#f7634f', '#a78bfa'];

function kpiCard(label, value, sub, color) {
  return (
    <div className="kpi-card" style={{ '--kpi-color': color }}>
      <span className="kpi-value">{value}</span>
      <span className="kpi-label">{label}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </div>
  );
}

const RADIAN = Math.PI / 180;
function PieLabel({ cx, cy, midAngle, innerRadius, outerRadius, percent }) {
  if (percent < 0.05) return null;
  const r  = innerRadius + (outerRadius - innerRadius) * 0.5;
  const x  = cx + r * Math.cos(-midAngle * RADIAN);
  const y  = cy + r * Math.sin(-midAngle * RADIAN);
  return (
    <text x={x} y={y} fill="white" textAnchor="middle" dominantBaseline="central" fontSize={12} fontWeight={600}>
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  );
}

function AnalyticsDashboard({ token, onAuthRequired }) {
  const [analytics,  setAnalytics]  = useState(null);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState('');
  const [pieSector,  setPieSector]  = useState(0);

  const load = useCallback(async () => {
    if (!token) { onAuthRequired?.(); return; }
    setLoading(true);
    setError('');
    try {
      const res = await adminApi.getAnalytics(token);
      setAnalytics(res.data);
    } catch (e) {
      if (e.status === 401 || e.status === 403) onAuthRequired?.();
      else setError(e.message || 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  }, [token, onAuthRequired]);

  // Fetch analytics on mount and when token changes.
  // eslint-disable-next-line react-compiler/react-compiler -- intentional async data-fetch
  // oxlint-disable-next-line react/set-state-in-effect -- standard async fetch pattern
  useEffect(() => { load(); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleExportCsv = async () => {
    try {
      const res = await fetch('/api/admin/export/csv', {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url; a.download = 'seefixit_issues.csv'; a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert(e.message);
    }
  };

  if (loading) return <div className="analytics-loading"><span className="spin">⏳</span> Loading analytics…</div>;
  if (error)   return <div className="analytics-error">⚠️ {error} <button onClick={load}>Retry</button></div>;
  if (!analytics) return null;

  const { departments = [], satisfaction = {}, hazards = {}, overallSla = {}, wardScoreboard = [] } = analytics;

  // ── Derived chart data ──────────────────────────────────────────────────
  const deptBarData = departments.map((d) => ({
    name:     d.department_name.replace(' Department', ''),
    Total:    Number(d.total_issues),
    Resolved: Number(d.resolved_count),
    Overdue:  Number(d.overdue_active),
  }));

  const slaPieData = [
    { name: 'SLA Met',     value: Number(overallSla.sla_met)         || 0, color: SLA_COLORS.met       },
    { name: 'SLA Breached',value: Number(overallSla.sla_breached)    || 0, color: SLA_COLORS.breached  },
    { name: 'Overdue',     value: Number(overallSla.currently_overdue)|| 0, color: SLA_COLORS.overdue   },
    { name: 'On Schedule', value: Number(overallSla.on_schedule)     || 0, color: SLA_COLORS.onSchedule },
  ].filter(d => d.value > 0);

  const satisfactionPieData = [
    { name: '5 ★', value: Number(satisfaction.five_star) || 0  },
    { name: '4 ★', value: Number(satisfaction.four_star) || 0  },
    { name: '3 ★', value: Number(satisfaction.three_star)|| 0  },
    { name: '1-2 ★',value: Number(satisfaction.low_star) || 0  },
  ].filter(d => d.value > 0);

  const radarData = departments.map((d) => {
    const total = Number(d.total_issues) || 1;
    return {
      dept:         d.department_name.replace(' Department', ''),
      ResolutionRate: Math.round((Number(d.resolved_count) / total) * 100),
      SlaCompliance:  total > 0 ? Math.round((Number(d.resolved_within_sla) / total) * 100) : 0,
    };
  });

  const topWards = wardScoreboard
    .slice()
    .sort((a, b) => Number(b.resolution_rate_percent) - Number(a.resolution_rate_percent))
    .slice(0, 6);

  const totalIssues = departments.reduce((s, d) => s + Number(d.total_issues), 0);
  const totalResolved = departments.reduce((s, d) => s + Number(d.resolved_count), 0);
  const globalResolutionRate = totalIssues > 0 ? ((totalResolved / totalIssues) * 100).toFixed(1) : '0.0';
  const avgResoHrs = overallSla.avg_resolution_hours ? Number(overallSla.avg_resolution_hours).toFixed(1) : '—';

  return (
    <div className="analytics-dashboard">
      {/* ── Header ── */}
      <div className="analytics-header">
        <div>
          <h1>📊 Municipal Analytics Dashboard</h1>
          <p>Live performance intelligence across all civic departments, wards &amp; SLA compliance</p>
        </div>
        <div className="analytics-actions">
          <button className="btn-refresh" onClick={load}>🔄 Refresh</button>
          <button className="btn-export" onClick={handleExportCsv}>⬇️ Export CSV</button>
        </div>
      </div>

      {/* ── KPI Row ── */}
      <section className="kpi-row">
        {kpiCard('Total Issues',        totalIssues,                               'All departments',              '#4f8ef7')}
        {kpiCard('Resolved',            totalResolved,                             `${globalResolutionRate}% rate`, '#34c983')}
        {kpiCard('Currently Overdue',   overallSla.currently_overdue ?? '—',       'SLA breach alert',             '#f7634f')}
        {kpiCard('Avg Resolution',      `${avgResoHrs}h`,                          'Mean time to resolve',         '#f7c948')}
        {kpiCard('Satisfaction',        `${Number(satisfaction.average_rating || 0).toFixed(1)} ★`,
                                                                                   `${satisfaction.total_reviews || 0} reviews`, '#a78bfa')}
        {kpiCard('Active Hazards',      hazards.active_hazards ?? '—',             'Safety-critical issues',       '#f97316')}
      </section>

      {/* ── Charts Row 1 ── */}
      <div className="charts-row">
        {/* Department Workload Bar */}
        <div className="chart-card chart-wide">
          <h2>Department Workload</h2>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={deptBarData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2a2f45" />
              <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 12 }} />
              <YAxis tick={{ fill: '#94a3b8', fontSize: 12 }} allowDecimals={false} />
              <Tooltip
                contentStyle={{ background: '#1e2335', border: '1px solid #2a2f45', borderRadius: 8 }}
                labelStyle={{ color: '#e2e8f0', fontWeight: 600 }}
                itemStyle={{ color: '#94a3b8' }}
              />
              <Legend wrapperStyle={{ color: '#94a3b8', fontSize: 12 }} />
              <Bar dataKey="Total"    fill={DEPT_COLORS[0]} radius={[4, 4, 0, 0]} />
              <Bar dataKey="Resolved" fill={DEPT_COLORS[1]} radius={[4, 4, 0, 0]} />
              <Bar dataKey="Overdue"  fill={DEPT_COLORS[3]} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* SLA Compliance Pie */}
        <div className="chart-card">
          <h2>SLA Compliance</h2>
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie
                data={slaPieData}
                cx="50%" cy="50%"
                outerRadius={90}
                activeIndex={pieSector}
                onMouseEnter={(_, i) => setPieSector(i)}
                labelLine={false}
                label={PieLabel}
                dataKey="value"
              >
                {slaPieData.map((entry, i) => (
                  <Cell key={i} fill={entry.color} stroke="none" />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{ background: '#1e2335', border: '1px solid #2a2f45', borderRadius: 8 }}
                itemStyle={{ color: '#94a3b8' }}
              />
              <Legend wrapperStyle={{ color: '#94a3b8', fontSize: 12 }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* ── Charts Row 2 ── */}
      <div className="charts-row">
        {/* Department Performance Radar */}
        <div className="chart-card">
          <h2>Department Performance Radar</h2>
          <ResponsiveContainer width="100%" height={260}>
            <RadarChart data={radarData} cx="50%" cy="50%" outerRadius={90}>
              <PolarGrid stroke="#2a2f45" />
              <PolarAngleAxis dataKey="dept" tick={{ fill: '#94a3b8', fontSize: 11 }} />
              <PolarRadiusAxis domain={[0, 100]} tick={{ fill: '#64748b', fontSize: 10 }} />
              <Radar name="Resolution %" dataKey="ResolutionRate" stroke="#4f8ef7" fill="#4f8ef7" fillOpacity={0.35} />
              <Radar name="SLA Compliance %" dataKey="SlaCompliance" stroke="#34c983" fill="#34c983" fillOpacity={0.25} />
              <Legend wrapperStyle={{ color: '#94a3b8', fontSize: 12 }} />
              <Tooltip
                contentStyle={{ background: '#1e2335', border: '1px solid #2a2f45', borderRadius: 8 }}
                itemStyle={{ color: '#94a3b8' }}
              />
            </RadarChart>
          </ResponsiveContainer>
        </div>

        {/* Citizen Satisfaction */}
        <div className="chart-card">
          <h2>Citizen Satisfaction</h2>
          {satisfactionPieData.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie
                  data={satisfactionPieData}
                  cx="50%" cy="50%"
                  innerRadius={50} outerRadius={80}
                  paddingAngle={3}
                  dataKey="value"
                  label={PieLabel}
                  labelLine={false}
                >
                  {satisfactionPieData.map((_, i) => (
                    <Cell key={i} fill={STATUS_COLORS[i % STATUS_COLORS.length]} stroke="none" />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ background: '#1e2335', border: '1px solid #2a2f45', borderRadius: 8 }}
                  itemStyle={{ color: '#94a3b8' }}
                />
                <Legend wrapperStyle={{ color: '#94a3b8', fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <p className="no-data">No satisfaction ratings yet.</p>
          )}
          <div className="satisfaction-meta">
            <span>Avg: <strong>{Number(satisfaction.average_rating || 0).toFixed(1)} ★</strong></span>
            <span>Rate: <strong>{satisfaction.satisfaction_rate_percent ?? '—'}%</strong></span>
            <span>Reviews: <strong>{satisfaction.total_reviews ?? 0}</strong></span>
          </div>
        </div>

        {/* Hazard Summary */}
        <div className="chart-card chart-narrow">
          <h2>🚨 Active Hazards</h2>
          <div className="hazard-grid">
            <div className="hazard-item">
              <span className="hazard-icon">⚡</span>
              <span className="hazard-count">{hazards.electrical_hazards ?? 0}</span>
              <span className="hazard-label">Electrical</span>
            </div>
            <div className="hazard-item">
              <span className="hazard-icon">🏗️</span>
              <span className="hazard-count">{hazards.structural_hazards ?? 0}</span>
              <span className="hazard-label">Structural</span>
            </div>
            <div className="hazard-item">
              <span className="hazard-icon">🦠</span>
              <span className="hazard-count">{hazards.health_hazards ?? 0}</span>
              <span className="hazard-label">Health</span>
            </div>
            <div className="hazard-item total">
              <span className="hazard-icon">🔴</span>
              <span className="hazard-count">{hazards.active_hazards ?? 0}</span>
              <span className="hazard-label">Active Total</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Ward Scoreboard Table ── */}
      <div className="chart-card chart-full">
        <h2>🏆 Top Ward Performance Scoreboard</h2>
        <div className="ward-table-wrap">
          <table className="ward-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Ward</th>
                <th>Total Issues</th>
                <th>Resolved</th>
                <th>Active</th>
                <th>Escalated</th>
                <th>Avg Resolution</th>
                <th>Resolution Rate</th>
              </tr>
            </thead>
            <tbody>
              {topWards.map((w, i) => {
                const rate = Number(w.resolution_rate_percent);
                const rateClass = rate >= 70 ? 'rate-good' : rate >= 40 ? 'rate-mid' : 'rate-low';
                return (
                  <tr key={w.ward_id}>
                    <td><span className="rank-badge">{i + 1}</span></td>
                    <td>
                      <span className="ward-name">{w.ward_name || w.ward_number}</span>
                    </td>
                    <td>{w.total_issues}</td>
                    <td className="cell-green">{w.resolved_issues}</td>
                    <td>{w.active_issues}</td>
                    <td className={w.escalated_issues > 0 ? 'cell-red' : ''}>{w.escalated_issues}</td>
                    <td>{w.avg_resolution_hours ? `${Number(w.avg_resolution_hours).toFixed(1)}h` : '—'}</td>
                    <td>
                      <div className="rate-bar-wrap">
                        <div className={`rate-bar ${rateClass}`} style={{ width: `${Math.min(rate, 100)}%` }} />
                        <span className={`rate-label ${rateClass}`}>{rate.toFixed(1)}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Department SLA Detail Table ── */}
      <div className="chart-card chart-full">
        <h2>📋 Department SLA Detail</h2>
        <div className="ward-table-wrap">
          <table className="ward-table">
            <thead>
              <tr>
                <th>Department</th>
                <th>Total</th>
                <th>Resolved</th>
                <th>Within SLA</th>
                <th>Breached SLA</th>
                <th>Overdue</th>
                <th>Avg Resolution</th>
              </tr>
            </thead>
            <tbody>
              {departments.map((d) => (
                <tr key={d.department_id}>
                  <td><strong>{d.department_name}</strong></td>
                  <td>{d.total_issues}</td>
                  <td className="cell-green">{d.resolved_count}</td>
                  <td className="cell-green">{d.resolved_within_sla}</td>
                  <td className={d.resolved_breached_sla > 0 ? 'cell-red' : ''}>{d.resolved_breached_sla}</td>
                  <td className={d.overdue_active > 0 ? 'cell-orange' : ''}>{d.overdue_active}</td>
                  <td>{d.avg_resolution_hours ? `${Number(d.avg_resolution_hours).toFixed(1)}h` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default AnalyticsDashboard;
