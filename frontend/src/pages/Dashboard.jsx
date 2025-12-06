import { useEffect, useState } from 'react';
import api from '../api';
import {
  LineChart, Line, AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer,
  BarChart, Bar, CartesianGrid, Legend, PieChart, Pie, Cell,
} from 'recharts';
import { useNavigate } from 'react-router-dom';

const COLORS = ['#8884d8', '#82ca9d', '#ffc658', '#ff7c7c', '#8dd1e1'];

export default function Dashboard() {
  const [metrics, setMetrics] = useState(null);
  const [revenueTrend, setRevenueTrend] = useState(null);
  const [newCustomers, setNewCustomers] = useState(null);
  const [ltv, setLtv] = useState(null);
  const [productInsights, setProductInsights] = useState(null);
  const [abandonedCarts, setAbandonedCarts] = useState(null);
  const [checkoutConversion, setCheckoutConversion] = useState(null);
  const [qualityReport, setQualityReport] = useState(null);
  const [error, setError] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [tab, setTab] = useState('overview'); 
  const navigate = useNavigate();

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      navigate('/login');
      return;
    }
    loadAllMetrics();
  }, [navigate]);

  async function loadAllMetrics() {
    try {
      const [summary, revenue, newCust, ltvData, products, carts, checkouts, quality] = await Promise.all([
        api.get('/metrics'),
        api.get('/metrics/revenue-trend'),
        api.get('/metrics/new-customers'),
        api.get('/metrics/ltv'),
        api.get('/metrics/product-insights'),
        api.get('/metrics/events/abandoned-carts'),
        api.get('/metrics/events/checkout-conversion'),
        api.get('/quality/report'),
      ]);

      setMetrics(summary.data.data);
      setRevenueTrend(revenue.data.data);
      setNewCustomers(newCust.data.data);
      setLtv(ltvData.data.data);
      setProductInsights(products.data.data);
      setAbandonedCarts(carts.data.data);
      setCheckoutConversion(checkouts.data.data);
      setQualityReport(quality.data.data);
      setError(null);
    } catch (err) {
      if (err.response?.status === 401 || err.response?.status === 403) {
        localStorage.removeItem('token');
        navigate('/login');
      } else {
        setError(err?.response?.data?.message || err.message || 'Failed to load metrics');
      }
    }
  }

  async function handleSync(type) {
    setSyncing(true);
    try {
      await api.post(`/sync/${type}`);
      await loadAllMetrics();
    } catch (err) {
      if (err.response?.status === 401 || err.response?.status === 403) {
        localStorage.removeItem('token');
        navigate('/login');
      } else {
        setError(err?.response?.data?.message || err.message || 'Sync failed');
      }
    } finally {
      setSyncing(false);
    }
  }

  if (error) return <div className="container"><div style={{ color: 'red', padding: '20px' }}>Error: {error}</div></div>;
  if (!metrics || !revenueTrend) return <div className="container"><div style={{ padding: '20px' }}>Loading...</div></div>;

  return (
    <div className="container">
      <div className="header">
        <h1>Xeno Insights Dashboard</h1>
        <div className="header-actions">
          <button onClick={() => navigate('/connect-shopify')} className="btn-secondary">
            Connect Store
          </button>
          <button onClick={() => {
            localStorage.removeItem('token');
            navigate('/login');
          }} className="btn-danger">
            Logout
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="tabs" style={{ display: 'flex', gap: '10px', marginBottom: '20px', borderBottom: '2px solid #eee', paddingBottom: '10px' }}>
        {['overview', 'revenue', 'customers', 'products', 'events', 'quality'].map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              padding: '8px 16px',
              background: tab === t ? '#8884d8' : '#f0f0f0',
              color: tab === t ? 'white' : 'black',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontWeight: tab === t ? 'bold' : 'normal',
            }}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {/* OVERVIEW TAB */}
      {tab === 'overview' && (
        <>
          <div className="cards">
            <div className="card">
              <h3>Customers</h3>
              <p className="metric">{metrics.customersCount}</p>
            </div>
            <div className="card">
              <h3>Orders</h3>
              <p className="metric">{metrics.ordersCount}</p>
            </div>
            <div className="card">
              <h3>Revenue</h3>
              <p className="metric">${metrics.totalRevenue.toFixed(2)}</p>
            </div>
            {ltv && (
              <>
                <div className="card">
                  <h3>Avg Order Value</h3>
                  <p className="metric">${ltv.averageOrderValue.toFixed(2)}</p>
                </div>
                <div className="card">
                  <h3>Repeat Purchase Rate</h3>
                  <p className="metric">{(ltv.repeatPurchaseRate * 100).toFixed(1)}%</p>
                </div>
              </>
            )}
          </div>

          <section>
            <div className="section-header">
              <h3>Orders (last 30 days)</h3>
              <button onClick={() => handleSync('orders')} disabled={syncing} className="btn-sync">
                {syncing ? 'Syncing...' : 'Sync Orders'}
              </button>
            </div>
            {metrics.ordersByDate && metrics.ordersByDate.length > 0 ? (
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={metrics.ordersByDate}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="count" fill="#8884d8" name="Order Count" />
                  <Bar dataKey="revenue" fill="#82ca9d" name="Revenue" />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p>No order data available</p>
            )}
          </section>

          <section>
            <div className="section-header">
              <h3>Top 5 Customers by Spend</h3>
              <button onClick={() => handleSync('customers')} disabled={syncing} className="btn-sync">
                {syncing ? 'Syncing...' : 'Sync Customers'}
              </button>
            </div>
            {metrics.topCustomers && metrics.topCustomers.length > 0 ? (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={metrics.topCustomers} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" />
                  <YAxis dataKey="email" type="category" width={150} />
                  <Tooltip />
                  <Bar dataKey="spend" fill="#82ca9d" />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p>No customer data available</p>
            )}
          </section>
        </>
      )}

      {/* REVENUE TAB */}
      {tab === 'revenue' && revenueTrend && (
        <section>
          <h2>Revenue Trend (Last 30 Days)</h2>
          {revenueTrend.length > 0 ? (
            <ResponsiveContainer width="100%" height={350}>
              <AreaChart data={revenueTrend}>
                <defs>
                  <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#8884d8" stopOpacity={0.8} />
                    <stop offset="95%" stopColor="#8884d8" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" />
                <YAxis />
                <Tooltip formatter={(value) => `$${parseFloat(value).toFixed(2)}`} />
                <Area type="monotone" dataKey="revenue" stroke="#8884d8" fillOpacity={1} fill="url(#colorRevenue)" />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <p>No revenue data available</p>
          )}
        </section>
      )}

      {/* CUSTOMERS TAB */}
      {tab === 'customers' && (
        <>
          <section>
            <h2>New Customers (Last 30 Days)</h2>
            {newCustomers && newCustomers.length > 0 ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={newCustomers}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="newCustomers" fill="#82ca9d" name="New Customers" />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p>No new customer data available</p>
            )}
          </section>

          {ltv && ltv.customers && (
            <section>
              <h2>Top 10 Customers by Lifetime Value</h2>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#f5f5f5' }}>
                      <th style={{ padding: '12px', textAlign: 'left', borderBottom: '1px solid #ddd' }}>Email</th>
                      <th style={{ padding: '12px', textAlign: 'left', borderBottom: '1px solid #ddd' }}>Total Spend</th>
                      <th style={{ padding: '12px', textAlign: 'left', borderBottom: '1px solid #ddd' }}>Orders</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ltv.customers.slice(0, 10).map((cust, i) => (
                      <tr key={i}>
                        <td style={{ padding: '12px', borderBottom: '1px solid #eee' }}>{cust.email}</td>
                        <td style={{ padding: '12px', borderBottom: '1px solid #eee' }}>${cust.totalSpend.toFixed(2)}</td>
                        <td style={{ padding: '12px', borderBottom: '1px solid #eee' }}>{cust.ordersCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {/* PRODUCTS TAB */}
      {tab === 'products' && productInsights && (
        <section>
          <h2>Top 5 Products</h2>
          {productInsights.length > 0 ? (
            <>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={productInsights}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="title" angle={-45} textAnchor="end" height={100} />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="quantitySold" fill="#ffc658" name="Qty Sold" />
                  <Bar dataKey="revenue" fill="#8884d8" name="Revenue" />
                </BarChart>
              </ResponsiveContainer>
              <div style={{ marginTop: '20px' }}>
                {productInsights.map((prod, i) => (
                  <div key={i} style={{ padding: '12px', borderBottom: '1px solid #eee' }}>
                    <strong>{prod.title}</strong> — {prod.quantitySold} sold, ${prod.revenue.toFixed(2)}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p>No product data available</p>
          )}
        </section>
      )}

      {/* EVENTS TAB */}
      {tab === 'events' && (
        <>
          {abandonedCarts && (
            <section>
              <h2>Abandoned Carts (Last 30 Days)</h2>
              {abandonedCarts.length > 0 ? (
                <ResponsiveContainer width="100%" height={250}>
                  <LineChart data={abandonedCarts}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" />
                    <YAxis />
                    <Tooltip />
                    <Line type="monotone" dataKey="abandonedCarts" stroke="#ff7c7c" />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <p>No abandoned cart data available</p>
              )}
            </section>
          )}

          {checkoutConversion && (
            <section>
              <h2>Checkout Conversion (Last 30 Days)</h2>
              {checkoutConversion.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={checkoutConversion}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" />
                    <YAxis yAxisId="left" />
                    <YAxis yAxisId="right" orientation="right" />
                    <Tooltip />
                    <Legend />
                    <Bar yAxisId="left" dataKey="checkoutsStarted" fill="#8884d8" name="Checkouts Started" />
                    <Bar yAxisId="left" dataKey="ordersCreated" fill="#82ca9d" name="Orders Created" />
                    <Line yAxisId="right" type="monotone" dataKey="conversionRate" stroke="#ff7c7c" name="Conversion Rate" />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <p>No checkout conversion data available</p>
              )}
            </section>
          )}
        </>
      )}

      {/* QUALITY TAB */}
      {tab === 'quality' && qualityReport && (
        <section>
          <h2>Data Quality Report</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '20px', marginBottom: '20px' }}>
            <div className="card">
              <h3>Missing Emails</h3>
              <p className="metric">{qualityReport.missingCustomerEmails.count}</p>
            </div>
            <div className="card">
              <h3>Orders w/o Line Items</h3>
              <p className="metric">{qualityReport.ordersWithoutLineItems.count}</p>
            </div>
            <div className="card">
              <h3>Products w/o Price</h3>
              <p className="metric">{qualityReport.productsWithoutPrice.count}</p>
            </div>
            <div className="card">
              <h3>Duplicate Customers</h3>
              <p className="metric">{qualityReport.duplicateCustomers.groupsCount}</p>
            </div>
          </div>

          <div style={{ background: '#f9f9f9', padding: '16px', borderRadius: '4px', marginBottom: '20px' }}>
            <h3>Recommendations</h3>
            {qualityReport.recommendations.map((rec, i) => (
              <p key={i} style={{ margin: '8px 0' }}>• {rec}</p>
            ))}
          </div>

          {qualityReport.duplicateCustomers.groups.length > 0 && (
            <div>
              <h3>Duplicate Customer Groups</h3>
              {qualityReport.duplicateCustomers.groups.map((group, i) => (
                <div key={i} style={{ padding: '12px', background: '#fff3cd', marginBottom: '8px', borderRadius: '4px' }}>
                  <strong>{group.email}</strong> — {group.count} occurrences
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
