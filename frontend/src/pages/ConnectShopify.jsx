import { useState } from 'react';
import api from '../api';
import { useNavigate } from 'react-router-dom';

export default function ConnectShopify() {
  const [storeUrl, setStoreUrl] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiPassword, setApiPassword] = useState('');
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await api.post('/tenants/connect-shopify', {
        storeUrl,
        accessToken,
        apiKey,
        apiPassword,
      });
      setSuccess('Shopify store connected successfully!');
      setTimeout(() => navigate('/dashboard'), 2000);
    } catch (err) {
      setError(err?.response?.data?.message || err.message);
    }
  }

  return (
    <div className="auth-container">
      <h2>Connect Shopify Store</h2>
      <form onSubmit={handleSubmit}>
        <label>
          Store URL (e.g., my-store.myshopify.com)
          <input
            value={storeUrl}
            onChange={(e) => setStoreUrl(e.target.value)}
            placeholder="your-store.myshopify.com"
            required
          />
        </label>
        <label>
          Access Token
          <input
            value={accessToken}
            onChange={(e) => setAccessToken(e.target.value)}
            placeholder="shpat_xxxxx"
            required
          />
        </label>
        <label>
          API Key (optional)
          <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </label>
        <label>
          API Password (optional)
          <input value={apiPassword} onChange={(e) => setApiPassword(e.target.value)} />
        </label>
        <button type="submit">Connect Store</button>
        {error && <p className="error">{error}</p>}
        {success && <p className="success">{success}</p>}
      </form>
    </div>
  );
}
